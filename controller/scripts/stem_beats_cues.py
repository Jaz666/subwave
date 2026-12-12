"""Fit Stem Beats cues using measured beats and the complete source audio."""

TAIL_SECONDS = 16
OPENING_WINDOW_BEATS = 32
OPENING_WINDOW_STEP = 4
SPAN_FIT_MAX_P95_SECONDS = .1


def stable_beat_windows(beats, downbeats):
    """Locally steady Beat This! windows with a supported bar phase."""
    import numpy as np
    beats, downbeats = np.asarray(beats, dtype=float), np.asarray(downbeats, dtype=float)
    indices = np.searchsorted(beats, downbeats)
    valid = indices < len(beats)
    indices, matched = indices[valid], downbeats[valid]
    exact = np.abs(beats[indices] - matched) < .02
    indices = indices[exact]
    windows = []
    for start in range(0, len(beats) - OPENING_WINDOW_BEATS + 1, OPENING_WINDOW_STEP):
        times = beats[start:start + OPENING_WINDOW_BEATS]
        period, origin = np.polyfit(np.arange(OPENING_WINDOW_BEATS), times, 1)
        error = np.abs(times - (origin + period * np.arange(OPENING_WINDOW_BEATS)))
        if (not 60 <= 60 / period <= 190 or np.percentile(error, 95) > .045
                or np.mean(np.abs(np.diff(times) / period - 1) < .2) < .9):
            continue
        local = indices[(indices >= start) & (indices < start + OPENING_WINDOW_BEATS)]
        if len(local) < 5:
            continue
        phases, counts = np.unique(local % 4, return_counts=True)
        winner = int(np.argmax(counts))
        support = float(counts[winner] / len(local))
        if support >= .75:
            windows.append(dict(start_index=start, end_index=start + OPENING_WINDOW_BEATS - 1,
                start_seconds=float(times[0]), end_seconds=float(times[-1]), bpm=float(60 / period),
                p95_error_ms=float(np.percentile(error, 95) * 1000),
                downbeat_phase=int(phases[winner]), downbeat_phase_support=support))
    return windows, indices


def fitted_passages(y, sr, beats, downbeats):
    """Estimated phrase grid, full opening and natural-ending hypotheses.

    Audio origin is never a cue-in. Four-bar ending alignment is a conservative
    phrase hypothesis, not proof of structure; retain the recording's whole tail.
    """
    import numpy as np
    from scipy.signal import butter, sosfiltfilt
    beats, downbeats = np.asarray(beats), np.asarray(downbeats)
    if (beats.ndim != 1 or downbeats.ndim != 1 or not np.isfinite(beats).all()
            or not np.isfinite(downbeats).all() or np.any(np.diff(beats)<=0)
            or np.any(np.diff(downbeats)<=0) or not np.isin(downbeats,beats).all()
            or np.any(beats<0) or np.any(beats>=len(y)/sr)):
        raise ValueError('Invalid learned beat/bar grid')
    empty = dict(incoming=[],outgoing=[],grid=None,ending=None)
    if len(beats)<64 or len(downbeats)<8:
        return empty
    steps = np.diff(beats)
    median = float(np.median(steps))
    period = float(np.mean(steps[abs(steps/median-1)<.2]))
    if not 60<=60/period<=190:
        return empty
    low = sosfiltfilt(butter(3,[35,160],btype='bandpass',fs=sr,output='sos'),y)
    power = np.r_[0.,np.cumsum(low*low,dtype=np.float64)]
    first = np.rint(beats*sr).astype(int)
    stop = np.minimum(len(y),first+round(.16*sr))
    strength = np.sqrt(np.maximum(0,power[stop]-power[first])/np.maximum(1,stop-first))
    reference = float(np.percentile(strength,75))
    if reference<1e-5:
        return empty
    late_first=np.minimum(len(y),first+round(.55*period*sr))
    late_stop=np.minimum(len(y),first+round(.9*period*sr))
    late=np.sqrt(np.maximum(0,power[late_stop]-power[late_first])/np.maximum(1,late_stop-late_first))
    strong=(strength>=reference*.75)&(strength-late>=reference*.15)
    # An established entry needs sustained beat-spaced low-frequency support.
    # A single bass note or a model downbeat in a beatless intro is insufficient.
    entry = None
    for at in downbeats:
        i = int(np.searchsorted(beats,at))
        if (i+16<=len(beats) and strong[i] and np.mean(strong[i:i+16])>=.85
                and np.mean(abs(np.diff(beats[i:i+16])/period-1)<.2)>=.85):
            entry=float(at)
            break
    if entry is None:
        return empty
    # Short pickups use the earliest consistent bar phase. A long beatless
    # opening is projected back sixteen bars from its established entry instead.
    anchor = entry
    if entry<16*period:
        earlier = downbeats[(downbeats<=entry)&(abs((entry-downbeats)/(4*period)-np.rint((entry-downbeats)/(4*period)))<.08)]
        if len(earlier):
            anchor=float(earlier[0])
    fit = beats[beats>=anchor]
    for _ in range(5):
        ordinals = np.rint((fit-anchor)/period)
        good = abs(fit-(anchor+ordinals*period))<.06
        if good.sum()<64 or np.dot(ordinals[good],ordinals[good])==0:
            return empty
        period = float(np.dot(ordinals[good],fit[good]-anchor)/np.dot(ordinals[good],ordinals[good]))
    residual = abs(fit-(anchor+np.rint((fit-anchor)/period)*period))
    if not 60<=60/period<=190 or np.mean(residual<.06)<.85:
        return empty
    bars_before=max(0,round((anchor-float(downbeats[0]))/(4*period)))
    origin=anchor-bars_before*4*period
    # Long openings retain at least sixteen bars before the established entry.
    # Shift only whole four-bar groups, keeping the earlier phrase phase instead
    # of assigning every late entry a new universal bar-zero phase.
    if bars_before>16:
        origin+=((bars_before-16)//4)*16*period
    if origin<0:
        origin+=4*period
    bpm = 60/period
    grid = dict(originSeconds=origin,anchorSeconds=anchor,drivingBeatSeconds=entry,bpm=bpm,
                fitFraction=float(np.mean(residual<.06)),p95ErrorSeconds=float(np.percentile(residual[residual<.06],95)),
                phaseDisagreements=int(np.sum(abs((downbeats-origin)/(4*period)-np.rint((downbeats-origin)/(4*period)))>.15)),
                confidence='estimated')
    def point(seconds,width,role):
        return dict(sourceSeconds=float(seconds),bpm=bpm,strength=grid['fitFraction'],
                    reason='opening' if role=='incoming' else 'ending',phraseBars=width,
                    barNumber=int(round((seconds-origin)/(4*period))),timingSource='fitted-grid',
                    **({'phraseStartSeconds':origin} if role=='incoming' else {'phraseEndSeconds':endpoint}))
    duration=len(y)/sr
    incoming=[]
    for width in (16,8):
        arrival=origin+width*4*period
        if (arrival+8*period<duration and arrival<130-TAIL_SECONDS*1.08-.05
                and (arrival>=entry-.1 or entry<16*period
                     or float(np.interp(arrival,beats,strength))>=reference*.75)):
            incoming.append(point(arrival,width,'incoming'))
    if (entry-origin>=32*period and entry<130-TAIL_SECONDS*1.08-.05
            and all(abs(entry-c['sourceSeconds'])>.1 for c in incoming)):
        arrival=point(entry,16,'incoming')
        arrival.pop('phraseBars')  # An observed entry need not be 8 or 16 bars.
        incoming.insert(0,arrival)
    # Last audible body/decay evidence is separate from EOF and the last model
    # prediction. Relative threshold tolerates fades; an absolute floor avoids
    # retaining digital noise as a musical ending. The complete tail stays saved.
    hop=max(1,round(.05*sr));count=len(y)//hop
    rms=np.sqrt(np.mean(y[:count*hop].reshape(count,hop)**2,axis=1))
    audible=np.flatnonzero(rms>=max(1e-3,float(np.percentile(rms,75))*.01))
    if not len(audible):
        return {**empty,'grid':grid}
    audible_end=min(duration,(int(audible[-1])+1)*hop/sr)
    # ponytail: four-bar phrase continuation is an explicit hypothesis; section
    # recognition can replace this after a broader set of listening references.
    body=np.flatnonzero(rms>=max(1e-3,float(np.percentile(rms,75))*.4))
    body_end=min(duration,(int(body[-1])+1)*hop/sr) if len(body) else audible_end
    phrase=round((body_end-origin)/(16*period))
    endpoint=origin+phrase*16*period
    if endpoint>=duration:
        endpoint-=16*period
    outgoing=[];ending=None
    if (audible_end<duration-.15 and duration*.5<endpoint<duration and 0<duration-endpoint<=TAIL_SECONDS
            and abs(endpoint-body_end)<=8*period):
        ending=dict(phraseEndSeconds=endpoint,audibleEndSeconds=audible_end,
                    tailSeconds=duration-endpoint,bodyEndSeconds=body_end,confidence='estimated')
        for width in (16,8):
            start=endpoint-width*4*period
            if start>=duration*.5:
                outgoing.append(point(start,width,'outgoing'))
    return dict(incoming=incoming,outgoing=outgoing,grid=grid,ending=ending)


def fit_closing_span(beats, endpoint, period, width):
    """Refit expected closing beats without counting extra tracker events as beats."""
    import numpy as np
    ordinals = np.arange(-width * 4, 1)
    initial_endpoint, initial_period = endpoint, period
    for _ in range(5):
        expected = endpoint + ordinals * period
        indices = np.searchsorted(beats, expected)
        before = np.clip(indices - 1, 0, len(beats) - 1)
        after = np.clip(indices, 0, len(beats) - 1)
        nearest = np.where(abs(beats[before] - expected) <= abs(beats[after] - expected), before, after)
        errors = abs(beats[nearest] - expected)
        good = errors <= .1
        if good.sum() < len(ordinals) * .8:
            return None
        period, endpoint = np.polyfit(ordinals[good], beats[nearest][good], 1)
        if abs(period / initial_period - 1) > .02 or abs(endpoint - initial_endpoint) > initial_period * .25:
            return None
    expected = endpoint + ordinals * period
    indices = np.searchsorted(beats, expected)
    errors = np.minimum(abs(beats[np.clip(indices - 1, 0, len(beats) - 1)] - expected),
                        abs(beats[np.clip(indices, 0, len(beats) - 1)] - expected))
    support, p95 = float(np.mean(errors <= .08)), float(np.percentile(errors, 95))
    if support < .9 or p95 > SPAN_FIT_MAX_P95_SECONDS or errors[-1] > .08:
        return None
    return dict(endpoint=float(endpoint), period=float(period), support=support, p95=p95)


def natural_finish_grid_cues(y, sr, beats, downbeats, grid=None):
    """Offer locally fitted closing starts when fade/phrase checks cannot decide.

    The cue remains on the learned bar grid; each candidate's handover is the
    complete source end so preview can match its natural remaining length.
    """
    import numpy as np
    beats, downbeats = np.asarray(beats, dtype=float), np.asarray(downbeats, dtype=float)
    duration = len(y) / sr
    if len(beats) < 64 or len(downbeats) < 8:
        return [], dict(reason='Insufficient terminal grid evidence')

    windows, _ = stable_beat_windows(beats, downbeats)
    seeds = [(float(grid['originSeconds']), 60 / float(grid['bpm']))] if grid else []
    for window in windows[:8] + windows[-12:]:
        indices = np.searchsorted(beats, downbeats)
        exact = (indices < len(beats)) & (np.abs(beats[np.minimum(indices, len(beats) - 1)] - downbeats) < .02)
        matched = [float(at) for at, index in zip(downbeats[exact], indices[exact])
                   if window['start_index'] <= index <= window['end_index']
                   and index % 4 == window['downbeat_phase']]
        if matched:
            seeds.append((matched[-1], 60 / window['bpm']))
    if not seeds:
        return [], dict(reason='No stable terminal grid')

    hop = max(1, round(.05 * sr))
    count = len(y) // hop
    rms = np.sqrt(np.mean(y[:count * hop].reshape(count, hop) ** 2, axis=1))
    reference = float(np.percentile(rms, 75))
    body = np.flatnonzero(rms >= max(.001, reference * .2))
    if not len(body):
        return [], dict(reason='No audible terminal body')
    body_end = (int(body[-1]) + 1) * hop / sr
    candidates = []
    for width in (16, 14, 20, 24):
        fits = []
        for trial_endpoint in downbeats[-8:]:
            for _, period in seeds:
                if not 0 < duration - trial_endpoint <= TAIL_SECONDS or trial_endpoint > body_end + period:
                    continue
                fit = fit_closing_span(beats, float(trial_endpoint), period, width)
                if fit is None:
                    continue
                fit_endpoint, fitted_period = fit['endpoint'], fit['period']
                if (not 60 <= 60 / fitted_period <= 190
                        or not 0 < duration - fit_endpoint <= TAIL_SECONDS
                        or fit_endpoint - width * 4 * fitted_period < duration * .5
                        or fit_endpoint > min(duration, body_end + fitted_period)):
                    continue
                expected_bars = fit_endpoint + np.arange(-width, 1) * 4 * fitted_period
                bar_support = float(np.mean([np.min(abs(downbeats - at)) <= .1 for at in expected_bars]))
                if bar_support >= .65:
                    fits.append(dict(**fit, width=width, barSupport=bar_support,
                                     distance=abs(fit_endpoint - body_end)))
        if not fits:
            continue
        fit = min(fits, key=lambda item: (item['distance'], item['p95']))
        source = fit['endpoint'] - fit['width'] * 4 * fit['period']
        nearest_beat = int(np.argmin(abs(beats - source)))
        if abs(float(beats[nearest_beat]) - source) > .1:
            continue
        source = float(beats[nearest_beat])
        candidates.append(dict(sourceSeconds=float(source), bpm=float(60 / fit['period']),
            strength=float(fit['support']), reason='ending',
            timingSource='fitted-grid', timingValidated=True,
            phraseEndSeconds=float(duration), _width=width,
            _fit=dict(width=width, endpoint=fit['endpoint'], support=fit['support'],
                      p95=fit['p95'], barSupport=fit['barSupport'])))

    unique = []
    for cue in sorted(candidates, key=lambda item: (abs(item['_width'] - 16), item['sourceSeconds'])):
        if all(abs(cue['sourceSeconds'] - previous['sourceSeconds']) > .5 * 60 / cue['bpm']
               for previous in unique):
            unique.append(cue)
    evidence = [cue['_fit'] for cue in unique[:8]]
    for cue in unique:
        cue.pop('_width')
        cue.pop('_fit')
    return unique[:8], dict(reason='Natural finish on the supported terminal grid',
                            candidates=evidence)


def independent_rhythm_incoming(y, sr, beats, downbeats, duration):
    """Recover an opening cue only when Librosa independently supports its grid."""
    import librosa
    import numpy as np

    windows, _ = stable_beat_windows(beats, downbeats)
    if not windows:
        return []
    preferred_bpm = float(np.median([window['bpm'] for window in windows[:8]]))
    hop = 256
    percussive = _opening_percussive_audio(y, hop, librosa)
    onset = librosa.onset.onset_strength(y=percussive, sr=sr, hop_length=hop)
    downbeat_indices = np.searchsorted(beats, downbeats)
    exact = ((downbeat_indices < len(beats))
             & (np.abs(beats[np.minimum(downbeat_indices, len(beats) - 1)] - downbeats) < .02))
    cues = []

    for bpm in (preferred_bpm, preferred_bpm / 2, preferred_bpm * 2):
        if not 60 <= bpm <= 190:
            continue
        _, frames = librosa.beat.beat_track(onset_envelope=onset, sr=sr, hop_length=hop, bpm=bpm)
        independent = librosa.frames_to_time(frames, sr=sr, hop_length=hop)
        for window in windows:
            grid = beats[(beats >= window['start_seconds']) & (beats <= window['end_seconds'])]
            other = independent[(independent >= window['start_seconds']) & (independent <= window['end_seconds'])]
            if len(grid) < 16 or len(other) < 16:
                continue
            independent_bpm = 60 / float(np.median(np.diff(other)))
            relation = min(abs(independent_bpm / (window['bpm'] * factor) - 1) for factor in (.5, 1., 2.))
            if relation > .02:
                continue
            slow, fast = (other, grid) if independent_bpm < window['bpm'] else (grid, other)
            indices = np.searchsorted(fast, slow)
            errors = np.minimum(abs(slow - fast[np.clip(indices, 0, len(fast) - 1)]),
                                abs(slow - fast[np.clip(indices - 1, 0, len(fast) - 1)]))
            tolerance = min(.08, .2 * 60 / max(independent_bpm, window['bpm']))
            if np.mean(errors <= tolerance) < .8 or np.percentile(errors, 95) > tolerance:
                continue

            phase_downbeats = downbeats[exact & (downbeat_indices >= window['start_index'])
                                        & (downbeat_indices <= window['end_index'])
                                        & (downbeat_indices % 4 == window['downbeat_phase'])]
            if not len(phase_downbeats):
                continue
            period = 60 / window['bpm']
            bar = 4 * period
            anchor = float(phase_downbeats[0])
            first_downbeat = float(downbeats[0])
            bars_back = round((anchor - first_downbeat) / bar)
            origin = None
            projected = anchor - bars_back * bar
            tolerance = max(.08, .12 * period)
            if bars_back > 0 and abs(projected - first_downbeat) <= tolerance:
                # Long-grid drift can put a phrase that starts on the first
                # measured beat just before t=0. Keep the measured opening
                # downbeat as its origin instead of emitting a negative time.
                if projected >= 0:
                    origin = projected
                elif first_downbeat <= tolerance and abs(projected) <= tolerance:
                    origin = first_downbeat
            else:
                bars_back = round(anchor / bar)
                projected = anchor - bars_back * bar
                if bars_back > 0 and 0 <= projected <= max(.08, .12 * period):
                    origin = projected
            if origin is None:
                continue
            if not len(beats) or abs(float(beats[0]) - origin) > max(.2, .5 * period):
                continue

            for bars in (8, 16):
                source = origin + bars * bar
                if (source + 8 * period >= duration or source >= 130 - TAIL_SECONDS * 1.08 - .05
                        or np.min(abs(beats - source)) > .08):
                    continue
                observed = beats[(beats >= origin - .08) & (beats <= source + .06)]
                ordinals = np.rint((observed - origin) / period)
                residual = np.abs(observed - (origin + ordinals * period))
                if len(observed) < bars * 4 * .9 or np.mean(residual < .06) < .8:
                    continue
                cues.append(dict(sourceSeconds=float(source), bpm=float(window['bpm']),
                    strength=float(window['downbeat_phase_support']), reason='opening', phraseBars=bars,
                    barNumber=bars, timingSource='fitted-grid', phraseStartSeconds=origin,
                    timingValidated=True))
            if cues:
                return sorted(cues, key=lambda cue: cue['sourceSeconds'])
    return []


def _opening_percussive_audio(y, hop, librosa):
    """Apply the percussive half of Librosa HPSS with 1-D median filters."""
    import numpy as np
    from scipy.ndimage import median_filter

    magnitude, phase = librosa.magphase(librosa.stft(y, hop_length=hop))
    harmonic = np.empty_like(magnitude, order="C")
    percussive = np.empty_like(magnitude, order="F")
    # Each HPSS filter covers one axis. Passing contiguous vectors allows
    # SciPy to use its rolling rank filter instead of the general 2-D filter.
    for row, filtered in zip(magnitude, harmonic):
        median_filter(np.ascontiguousarray(row), size=31, mode="reflect", output=filtered)
    for column, filtered in zip(magnitude.T, percussive.T):
        median_filter(np.ascontiguousarray(column), size=31, mode="reflect", output=filtered)
    mask = librosa.util.softmask(percussive, harmonic * 3.0, power=2.0)
    spectrum = (magnitude * mask) * phase
    return librosa.istft(spectrum, hop_length=hop, dtype=y.dtype, length=len(y))


def cues_from_whole_grid(grid, source, audio, sr):
    """Use the library grid as evidence for this exact recording."""
    from beat_this_grid import PREPROCESSING_VERSION, SMALL0_SHA256, validate_grid
    import numpy as np

    duration = len(audio) / sr
    if (grid.get("version") != 1 or grid.get("source") != source
            or grid.get("backend") != "beat-this-onnx" or grid.get("model") != "small0"
            or grid.get("modelSha256") != SMALL0_SHA256
            or grid.get("preprocessingVersion") != PREPROCESSING_VERSION
            or grid.get("durationMs") != round(duration * 1000)):
        raise ValueError("Stem Beats requires a current whole-track grid for this recording")
    markers = [grid.get("beatsMs"), grid.get("downbeatsMs")]
    if any(not isinstance(values, list)
           or any(type(at) is not int or not 0 <= at <= grid["durationMs"] for at in values)
           for values in markers):
        raise ValueError("Stem Beats grid markers must be measured milliseconds")
    beats, bars = (np.asarray(values, dtype=float) / 1000 for values in markers)
    validate_grid(beats, bars, duration)
    # Beat This can report the final frame at the decoded end. A cue needs audio after it.
    beats, bars = beats[beats < duration], bars[bars < duration]
    if len(beats) < 64 or len(bars) < 8:
        return {"incoming": [], "outgoing": []}
    fitted = fitted_passages(audio, sr, beats, bars)
    incoming = fitted['incoming'][:8]
    if not incoming:
        incoming = independent_rhythm_incoming(audio, sr, beats, bars, duration)
    outgoing = fitted["outgoing"]
    terminal, _ = natural_finish_grid_cues(audio, sr, beats, bars, fitted["grid"])
    for cue in terminal:
        if all(abs(cue["sourceSeconds"] - other["sourceSeconds"]) > 1 for other in outgoing):
            outgoing.append(cue)
    return {"incoming": incoming[:8], "outgoing": outgoing[:8]}
