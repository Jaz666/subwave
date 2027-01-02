import { liveStemBeatsTiming, type StemBeatsTempoMode } from './stem-beats-tempo.js';
import { anchorStemBeats } from './stem-beats-anchor.js';
import type { selectStemTiming } from './stem-beats-selection.js';

type Candidate = NonNullable<ReturnType<typeof selectStemTiming>['candidate']>;
type Outgoing = Parameters<typeof anchorStemBeats>[1] & Parameters<typeof selectStemTiming>[0];
type Incoming = Parameters<typeof selectStemTiming>[1];

/** Refit the legacy winning cues without changing their rank. The symmetric
 * 16-segment smoothstep has the same integrated rate as the linear release.
 * The renderer uses the version marker to select its piecewise clock. */
export function smoothStemTiming(selected: Candidate, outgoing: Outgoing, incoming: Incoming) {
  const od = (Math.floor((outgoing.grid.durationMs - .5) * 44.1) - 1) / 44100;
  const cue = selected.outCue;
  const end = cue.phraseEndSeconds;
  const bounded = end != null && end <= outgoing.grid.durationMs / 1000 + .001
    ? { ...cue, phraseEndSeconds: Math.min(end, od) } : cue;
  const modes: StemBeatsTempoMode[] = ['incoming-only', 'split'];
  for (const mode of modes) {
    for (const beats of [128, 96, 64]) {
      const fit = liveStemBeatsTiming(bounded, selected.inCue, od, incoming.grid.durationMs / 1000, mode, beats);
      if (!fit) continue;
      if (fit.rampStartSeconds != null) {
        const start = outgoing.grid.beatsMs.findIndex(at => at >= fit.rampStartSeconds! * 1000);
        const last = outgoing.grid.beatsMs[start + 23];
        if (start < 0 || last === undefined || last >= cue.sourceSeconds * 1000) continue;
      }
      const anchored = anchorStemBeats({ ...selected, tempo: fit.tempo, timing: fit.timing }, outgoing, incoming.grid.durationMs);
      const base = { ...anchored.timing, releaseCurve: 'smoothstep-16-v1' as const };
      const timing = base;
      if (timing) return { base, timing, tempo: fit.tempo, raw: fit.timing };
    }
  }
  return null;
}
