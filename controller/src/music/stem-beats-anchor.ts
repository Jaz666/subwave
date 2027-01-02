// A natural finish can carry physical padding after its fitted musical end.
// Correct only a small displacement on the same supported bar grid. Selection,
// tempo, the physical tail and the shared output clock remain unchanged.
import { isDeepStrictEqual } from 'node:util';
import type { StemBeatsEvidence, StemBeatsCue } from './stem-beats-evidence.js';
import { selectStemTiming } from './stem-beats-selection.js';
import { roundStemBeatsSample as roundEven } from './stem-beats-tempo.js';

type Candidate = NonNullable<ReturnType<typeof selectStemTiming>['candidate']>;
type Side = {
  revision?: string;
  grid: { durationMs: number; beatsMs: number[]; source?: { sha256: string; bytes: number; complete: boolean | null } };
  cues: { outgoing: StemBeatsCue[]; outgoingEvidence?: StemBeatsEvidence };
};

function closestBeat(beats: number[], seconds: number): number {
  let lo = 0, hi = beats.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (beats[mid] < seconds * 1000) lo = mid + 1;
    else hi = mid;
  }
  if (lo === beats.length) return lo - 1;
  return lo > 0 && seconds * 1000 - beats[lo - 1] <= beats[lo] - seconds * 1000 ? lo - 1 : lo;
}

/** Operates on the selected plan only. Every uncertainty retains that plan. */
export function anchorStemBeats(candidate: Candidate, outgoing: Side, incomingDurationMs: number): Candidate {
  const { outCue: cue, tempo, timing: t } = candidate;
  const e = outgoing.cues.outgoingEvidence, g = outgoing.grid;
  const index = outgoing.cues.outgoing.indexOf(cue);
  if (!Number.isFinite(g.durationMs) || !Number.isFinite(incomingDurationMs) || incomingDurationMs <= 0
    || index < 0 || !e || !outgoing.revision || e.gridRevision !== outgoing.revision
    || e.version !== 1 || e.durationMs !== g.durationMs || !g.source
    || e.source.sha256 !== g.source.sha256 || e.source.bytes !== g.source.bytes
    || e.source.complete !== g.source.complete) return candidate;
  const entry = e.entries.find(v => v.index === index);
  if (!entry || entry.origin !== 'natural' || !isDeepStrictEqual(entry.timing, cue)
    || cue.timingValidated === false || cue.phraseEndSeconds == null
    || entry.F == null || !Number.isFinite(entry.F) || !Number.isFinite(cue.bpm) || cue.bpm <= 0
    || !Number.isFinite(tempo.outgoingRate) || tempo.outgoingRate <= 0) return candidate;
  const F = entry.F, E = cue.phraseEndSeconds, period = 60 / cue.bpm, bar = period * 4;
  const D = (t.outgoingRamp?.sourceEndSample ?? t.outgoingStartSample + t.outgoingEndFrame) / t.sampleRate;
  if (!(F > cue.sourceSeconds && F < D && F < E && E * 1000 <= g.durationMs + 1
    && Math.abs(E * 1000 - g.durationMs) <= 1 && D <= E + .001 && D >= E - .001)) return candidate;

  // The natural fitter used a supported downbeat span. Check the saved grid
  // still supports its numbered bar origin, and has no later rhythmic body
  // extending far beyond that endpoint. A full extra bar is conflicting.
  const q = closestBeat(g.beatsMs, cue.sourceSeconds), f = closestBeat(g.beatsMs, F);
  const last = closestBeat(g.beatsMs, E);
  if (q < 0 || f <= q || last < f || ![56, 64, 80, 96].includes(f - q)
    || Math.abs(g.beatsMs[q] / 1000 - cue.sourceSeconds) > period / 8
    || Math.abs(g.beatsMs[f] / 1000 - F) > period / 8
    || Math.abs((F - cue.sourceSeconds) - (f - q) * period) > period / 4
    || (g.beatsMs[last] / 1000 - F) >= bar - period / 8) return candidate;

  // Compare against the nominal end before its conservative EOF rounding.
  // A quarter beat is the nearest-subdivision boundary. Never wrap a whole
  // beat into a small residual, since that would change beat identity.
  const bars = roundEven((E - F) / bar);
  if (!Number.isSafeInteger(bars) || bars < 0) return candidate;
  const musicalEnd = F + bars * bar;
  if (Math.abs(musicalEnd - E) > period / 4 + 1 / t.sampleRate) return candidate;
  const shift = roundEven((musicalEnd - D) * t.sampleRate / tempo.outgoingRate);
  if (!Number.isSafeInteger(shift) || shift === 0) return candidate;
  const incomingEntryFrame = t.incomingEntryFrame + shift;
  const incomingResumeSample = roundEven(t.incomingRate * (t.outgoingEndFrame - incomingEntryFrame)
    + (t.incomingRate + 1) * .5 * (t.releaseEndFrame - t.outgoingEndFrame)
    + t.clipFrames - t.releaseEndFrame);
  const commonPeriod = t.tempoPeriodSeconds;
  if (!Number.isSafeInteger(incomingEntryFrame) || !Number.isSafeInteger(incomingResumeSample)
    || incomingEntryFrame < t.sampleRate || incomingEntryFrame >= t.handoverFrame
    || (t.handoverFrame - incomingEntryFrame) < 4 * commonPeriod * t.sampleRate
    || (t.handoverFrame - t.incomingEntryFrame >= 32 * commonPeriod * t.sampleRate
      && t.handoverFrame - incomingEntryFrame < 32 * commonPeriod * t.sampleRate)
    || incomingResumeSample <= 0 || incomingResumeSample > Math.floor((incomingDurationMs - .5) * t.sampleRate / 1000) - 1
    || incomingResumeSample > 120 * t.sampleRate || t.clipFrames > 120 * t.sampleRate
    || incomingEntryFrame >= t.outgoingEndFrame) return candidate;
  return { ...candidate, timing: { ...t, incomingEntryFrame, incomingResumeSample } };
}

/** Re-evaluate cached evidence before publishing a render, even at the same revision. */
export function stemBeatsTimingCurrent(
  plan: { timing: Candidate['timing']; outgoing: { cue: StemBeatsCue }; incoming: { cue: StemBeatsCue } },
  outgoing: (Parameters<typeof selectStemTiming>[0] & Side) | null | undefined,
  incoming: Parameters<typeof selectStemTiming>[1] | null | undefined,
): boolean {
  if (!outgoing || !incoming) return false;
  const selected = selectStemTiming(outgoing, incoming).candidate;
  if (!selected) return false;
  const current = anchorStemBeats(selected, outgoing, incoming.grid.durationMs);
  return isDeepStrictEqual(current.timing, plan.timing)
    && isDeepStrictEqual(current.outCue, plan.outgoing.cue)
    && isDeepStrictEqual(current.inCue, plan.incoming.cue);
}
