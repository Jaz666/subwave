import type { StemBeatsCue } from './stem-beats-evidence.js';
import { liveStemBeatsTiming, planStemBeatsTempo, type StemBeatsTempoMode } from './stem-beats-tempo.js';

type Side = { grid: { durationMs: number; beatsMs: number[] }; cues: { outgoing: StemBeatsCue[]; incoming: StemBeatsCue[] } };
export function selectStemTiming(outgoing: Side, incoming: Side) {
  const outCues = outgoing.cues.outgoing, inCues = incoming.cues.incoming;
  const outGridDuration = outgoing.grid.durationMs / 1000;
  // Grid durations are rounded milliseconds. Use the last definite sample
  // so a complete recording cannot fail extraction for a sub-ms EOF overrun.
  const outDuration = (Math.floor((outgoing.grid.durationMs - 0.5) * 44.1) - 1) / 44_100;
  const inDuration = incoming.grid.durationMs / 1000;
  let tempoCompatible = false;
  const candidates = outCues.flatMap(outCue => inCues.flatMap(inCue => {
    if (!planStemBeatsTempo(outCue.bpm, inCue.bpm, true)) return [];
    tempoCompatible = true;
    const modes: StemBeatsTempoMode[] = Math.abs(outCue.bpm / inCue.bpm - 1) < 0.0001
      ? ['incoming-only'] : ['split', 'incoming-only'];
    for (const mode of modes) {
      const phraseEnd = outCue.phraseEndSeconds;
      const boundedCue = phraseEnd != null && phraseEnd <= outGridDuration + 0.001
        ? { ...outCue, phraseEndSeconds: Math.min(phraseEnd, outDuration) } : outCue;
      const fitted = liveStemBeatsTiming(boundedCue, inCue, outDuration, inDuration, mode);
      if (!fitted) continue;
      const rampStart = fitted.rampStartSeconds;
      if (rampStart != null) {
        const start = outgoing.grid.beatsMs.findIndex(at => at >= rampStart * 1000);
        const lastBeatMs = outgoing.grid.beatsMs[start + 23];
        if (start < 0 || lastBeatMs === undefined || lastBeatMs >= outCue.sourceSeconds * 1000) continue;
      }
      const { tempo, timing } = fitted;
      const rampEnd = timing.outgoingRamp?.endFrame
        ?? outCue.sourceSeconds * timing.sampleRate - timing.outgoingStartSample;
      const stretch = Math.max(Math.abs(tempo.outgoingRate - 1), Math.abs(tempo.incomingRate - 1));
      const alignment = Math.abs((timing.handoverFrame - rampEnd) / timing.sampleRate
        - inCue.sourceSeconds / tempo.incomingRate);
      return [{ outCue, inCue, tempo, timing, stretch, alignment }];
    }
    return [];
  })).sort((a, b) => a.stretch - b.stretch || a.alignment - b.alignment);
  const candidate = candidates[0];
  return { candidate, tempoCompatible };
}
