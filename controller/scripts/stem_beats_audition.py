"""Render a short audition from two source-verified Stem Beats windows."""
from pathlib import Path
import shutil
import subprocess
import tempfile
import time

import numpy as np
import soundfile as sf

SR = 44_100
STEMS = ("vocals", "bass", "drums", "other")


def _read(folder, side, frames):
    parts = {}
    for name in STEMS:
        data, rate = sf.read(Path(folder) / f"{side}-{name}.flac", dtype="float32", always_2d=True)
        if rate != SR or data.shape != (frames, 2) or not np.isfinite(data).all():
            raise ValueError(f"Invalid {side} {name} audition stem")
        parts[name] = data.T
    return parts


def _stretch(parts, total, anchors, scratch, deadline):
    """Apply one Rubber Band time map to all stems and channels together."""
    source = np.concatenate([parts[name] for name in STEMS], axis=0).T
    if total <= 0 or source.shape[0] <= 0 or not np.isfinite(source).all():
        raise ValueError("Invalid Stem Beats audition time map")
    binary = shutil.which("rubberband")
    if not binary:
        raise RuntimeError("Stem Beats audition renderer is unavailable")
    if any(a[0] >= b[0] or a[1] >= b[1] for a, b in zip([(0, 0)] + anchors, anchors)):
        raise ValueError("Stem Beats audition time map is not monotonic")
    scale = min(1.0, .125 / max(1e-8, float(np.max(np.abs(source)))))
    input_path, output_path, map_path = (scratch / name for name in ("input.wav", "output.wav", "time-map.txt"))
    sf.write(input_path, source * scale, SR, subtype="FLOAT")
    map_path.write_text("".join(f"{x} {y}\n" for x, y in anchors))
    try:
        subprocess.run([binary, "-q", "-3", "--no-threads", "--ignore-clipping",
                        "--time", format(total / len(source), ".17g"), "--timemap", str(map_path),
                        str(input_path), str(output_path)], check=True, capture_output=True,
                        timeout=max(.1, deadline - time.monotonic()))
    except subprocess.TimeoutExpired as error:
        raise TimeoutError("Stem Beats audition rendering exceeded its time budget") from error
    except (subprocess.SubprocessError, OSError) as error:
        raise RuntimeError("Stem Beats audition rendering failed") from error
    audio, rate = sf.read(output_path, dtype="float32", always_2d=True)
    if rate != SR or audio.shape != (total, source.shape[1]) or not np.isfinite(audio).all():
        raise ValueError("Stem Beats audition renderer returned an invalid clip")
    if float(np.max(np.abs(audio))) >= .999:
        raise ValueError("Stem Beats audition renderer clipped")
    audio /= scale
    return {name: audio[:, index * 2:index * 2 + 2].T for index, name in enumerate(STEMS)}


def render(req):
    """Write a bounded WAV audition; callers own and remove its workspace."""
    timing, out_spec, in_spec = (req.get(key) for key in ("timing", "outgoing", "incoming"))
    output = req.get("output")
    if not isinstance(timing, dict) or not isinstance(out_spec, dict) or not isinstance(in_spec, dict):
        raise ValueError("Missing Stem Beats audition plan")
    if timing.get("sampleRate") != SR or type(timing.get("clipFrames")) is not int:
        raise ValueError("Invalid Stem Beats audition clock")
    frames = timing["clipFrames"]
    entry = timing.get("incomingEntryFrame")
    handover = timing.get("handoverFrame")
    out_end = timing.get("outgoingEndFrame")
    resume = timing.get("incomingResumeSample")
    if (type(entry) is not int or type(handover) is not int or type(out_end) is not int
            or type(resume) is not int or not 0 <= entry < handover < out_end <= frames
            or not 0 < resume <= 120 * SR or frames > 120 * SR
            or not isinstance(output, str) or not Path(output).is_absolute()):
        raise ValueError("Stem Beats audition plan is outside supported bounds")
    workspace = Path(out_spec.get("directory", "")).parent
    if (Path(output).name != "audition.wav" or Path(output).parent.resolve() != workspace.resolve()
            or workspace.is_symlink() or not (workspace / ".subwave-stembeats").is_file()
            or Path(in_spec.get("directory", "")).parent.resolve() != workspace.resolve()):
        raise ValueError("Stem Beats audition workspace is not owned by this request")
    out_ramp = timing.get("outgoingRamp")
    out_source = out_spec.get("endSample") - out_spec.get("startSample")
    if type(out_source) is not int or out_source <= 0:
        raise ValueError("Invalid outgoing Stem Beats window")
    outgoing = _read(out_spec["directory"], "tail", out_source)
    incoming = _read(in_spec["directory"], "head", resume)
    out_gain = req.get("out_gain_db", 0)
    in_gain = req.get("in_gain_db", 0)
    if (not isinstance(out_gain, (int, float)) or not np.isfinite(out_gain) or not -120 <= out_gain <= 40
            or not isinstance(in_gain, (int, float)) or not np.isfinite(in_gain) or not -120 <= in_gain <= 40):
        raise ValueError("Invalid Stem Beats audition gain")
    out_level, in_level = 10 ** (out_gain / 20), 10 ** (in_gain / 20)
    deadline = time.monotonic() + 90
    with tempfile.TemporaryDirectory(prefix="stembeats-render-") as temp:
        scratch = Path(temp)
        if out_ramp:
            start, finish, rate = (out_ramp.get(k) for k in ("startFrame", "endFrame", "rate"))
            if (type(start) is not int or type(finish) is not int or not isinstance(rate, (int, float))
                    or not np.isfinite(rate) or abs(rate - 1) > .06 + 1e-9
                    or not 0 < start < finish <= out_end or out_source != out_ramp.get("sourceEndSample") - out_spec["startSample"]):
                raise ValueError("Invalid outgoing Stem Beats ramp")
            prefix = max(0, start - SR)
            targets = sorted({start, finish, *range(start, finish, round(.05 * SR))} - {out_end - 1, out_end})
            anchors = [(round(t + (rate - 1) * (t - start) ** 2 / (2 * (finish - start))) - prefix, t - prefix)
                       for t in targets if prefix < t < out_end - 1]
            anchors.append((out_source - prefix - 1, out_end - prefix - 1))
            sliced = {name: data[:, prefix:] for name, data in outgoing.items()}
            warped = _stretch(sliced, out_end - prefix, anchors, scratch, deadline)
            outgoing = {name: np.concatenate((data[:, :prefix], warped[name]), axis=1)
                        for name, data in outgoing.items()}
        incoming_frames = frames - entry
        release_start = timing.get("releaseStartFrame") - entry
        release_end = timing.get("releaseEndFrame") - entry
        rate = timing.get("incomingRate")
        if (not isinstance(rate, (int, float)) or not np.isfinite(rate) or abs(rate - 1) > .08 + 1e-9
                or not 0 <= release_start <= release_end < incoming_frames):
            raise ValueError("Invalid incoming Stem Beats release")
        if abs(rate - 1) < 1e-8:
            if resume != incoming_frames:
                raise ValueError("Native tempo Stem Beats clock does not match its source")
            warped_in = incoming
        else:
            targets = sorted({release_start, release_end, incoming_frames - 1,
                              *range(release_start, release_end, round(.05 * SR))})
            anchors = []
            for target in targets:
                ramp = min(release_end - release_start, max(0, target - release_start))
                source = rate * min(target, release_start) + rate * ramp + (1 - rate) * ramp * ramp / (2 * (release_end - release_start))
                source += max(0, target - release_end)
                anchors.append((round(source), target))
            anchors[-1] = (resume - 1, incoming_frames - 1)
            warped_in = _stretch(incoming, incoming_frames, anchors, scratch, deadline)
        mix = np.zeros((2, frames), dtype=np.float32)
        if any(outgoing[name].shape[1] < out_end for name in STEMS):
            raise ValueError("Outgoing Stem Beats window is shorter than the planned passage")
        overlap_start = entry
        out_env = np.ones(frames, dtype=np.float32)
        in_env = np.zeros(frames, dtype=np.float32)
        span = out_end - overlap_start
        if span <= 0:
            raise ValueError("Stem Beats audition has no overlap")
        phase = np.clip((np.arange(span, dtype=np.float32) / span), 0, 1)
        out_env[overlap_start:out_end] = np.cos(phase * np.pi / 2)
        in_env[entry:frames] = np.sin(np.clip((np.arange(frames - entry, dtype=np.float32) + entry - overlap_start) / span, 0, 1) * np.pi / 2)
        for name in STEMS:
            mix[:, :out_end] += outgoing[name][:, :out_end] * (out_level * out_env[:out_end])
            mix[:, entry:] += warped_in[name] * (in_level * in_env[entry:])
        peak = float(np.max(np.abs(mix)))
        if not np.isfinite(mix).all() or peak < 1e-8:
            raise ValueError("Stem Beats audition contains no usable audio")
        mix *= min(1, .98 / peak)
        sf.write(output, mix.T, SR, subtype="PCM_16")
    return {"ok": True, "path": output, "clip_sec": frames / SR}
