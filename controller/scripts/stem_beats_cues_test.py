"""Exercise the worker facet on a source-matched whole-track grid."""
import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import patch

import numpy as np

import analyze_worker as worker
from beat_this_grid import BT_SR, PREPROCESSING_VERSION, SMALL0_SHA256


class StemBeatsCueTests(unittest.TestCase):
    def test_cue_fitting_reuses_grid_and_rejects_a_different_source(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "steady.wav"
            pcm = np.zeros(64 * BT_SR, dtype="<i2")
            attack = np.arange(round(.15 * BT_SR)) / BT_SR
            pulse = (16000 * np.sin(2 * np.pi * 60 * attack)).astype("<i2")
            for at in range(0, 64000, 500):
                start = round(at * BT_SR / 1000)
                pcm[start:start + len(pulse)] = pulse
            with wave.open(str(path), "wb") as handle:
                handle.setparams((1, 2, BT_SR, len(pcm), "NONE", "not compressed"))
                handle.writeframes(pcm.tobytes())

            source = worker.source_fingerprint(str(path), True)
            grid = {
                "version": 1, "backend": "beat-this-onnx", "model": "small0",
                "modelSha256": SMALL0_SHA256, "preprocessingVersion": PREPROCESSING_VERSION,
                "source": source, "durationMs": 64000,
                "beatsMs": list(range(0, 64000, 500)),
                "downbeatsMs": list(range(0, 64000, 2000)),
            }
            request = dict(path=str(path), complete=True, whole_beat_grid_opt_in=True,
                           facets=["stem_beats_cues"], stem_beats_grid=grid)

            def analyze():
                return worker.analyze_facet_request(None, request)["facets"]["stem_beats_cues"]

            with patch.object(worker, "get_downbeat_tracker", side_effect=AssertionError("unexpected inference")):
                ready = analyze()
                self.assertEqual(ready["status"], "ok", ready)
                self.assertTrue(ready["data"]["stem_beats_cues"]["incoming"])
                self.assertTrue(ready["data"]["stem_beats_cues"]["outgoing"])
                grid["source"] = dict(source, sha256="0" * 64)
                self.assertEqual(analyze()["status"], "failed")
                grid["source"] = source
                grid["beatsMs"] = [0]
                grid["downbeatsMs"] = [0]
                self.assertEqual(analyze()["data"]["stem_beats_cues"], {"incoming": [], "outgoing": []})


    def test_extraction_separates_only_the_verified_window(self):
        import librosa
        from types import SimpleNamespace

        with tempfile.TemporaryDirectory() as folder:
            workspace = Path(folder)
            path = workspace / "complete.wav"
            with wave.open(str(path), "wb") as handle:
                handle.setparams((1, 2, worker.DEMUCS_SR, 44100, "NONE", "not compressed"))
                handle.writeframes(np.zeros(44100, dtype="<i2").tobytes())
            source = worker.source_fingerprint(str(path), True)
            (workspace / ".subwave-stembeats").touch()
            destination = workspace / "tail"
            destination.mkdir()
            window = dict(side="tail", startSample=1000, endSample=20348, source=source,
                          destination=str(destination))
            request = dict(path=str(path), complete=True, facets=["stem_beats_window"], stem_beats_window=window)

            def separate(audio):
                self.assertEqual(audio.shape, (2, 19348))
                return dict.fromkeys(("bass", "other", "drums", "vocals"), audio)

            def extract():
                return worker.analyze_facet_request(librosa, request)["facets"]["stem_beats_window"]

            with patch.object(worker, "get_vocal_detector", return_value=SimpleNamespace(separate=separate)) as model:
                window["source"] = dict(source, sha256="0" * 64)
                self.assertEqual(extract()["status"], "failed")
                model.assert_not_called()
                window["source"] = source
                window["endSample"] = 44101
                self.assertEqual(extract()["status"], "failed")
                model.assert_not_called()
                self.assertEqual(list(destination.iterdir()), [])
                window["endSample"] = 20348
                result = extract()
                self.assertEqual(result["status"], "ok", result)
                self.assertEqual(result["data"]["stem_beats_window"]["source"], source)
                self.assertEqual(len(list(destination.glob("*.flac"))), 4)


if __name__ == "__main__":
    unittest.main()
