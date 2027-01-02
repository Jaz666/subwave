import assert from 'node:assert/strict';
import test from 'node:test';
import { anchorStemBeats } from '../src/music/stem-beats-anchor.js';
import { parseStemBeatsEvidence, type StemBeatsCue } from '../src/music/stem-beats-evidence.js';
import { selectStemTiming } from '../src/music/stem-beats-selection.js';
import { roundStemBeatsSample } from '../src/music/stem-beats-tempo.js';
import type { WholeTrackBeatGrid } from '../src/schemas/beat-grid.js';

function fixture(pad = 0, filtered = false) {
  const source = { sha256: 'a'.repeat(64), bytes: 123, complete: true as const };
  const grid = { source, durationMs: 104000 + pad * 1000,
    beatsMs: Array.from({ length: 193 }, (_, i) => i * 500) };
  const cue: StemBeatsCue = { bpm: 120, sourceSeconds: 68, phraseEndSeconds: 104 + pad,
    reason: 'ending', timingSource: 'fitted-grid', timingValidated: true, strength: 1 };
  const rawCues = filtered ? [{ ...cue, sourceSeconds: 60, timingValidated: false }, cue] : [cue];
  const no = { reason: 'unavailable' };
  const raw = { version: 1, method: 'mono-k-3s-v1', sampleRate: 22050, firstSample: 66150,
    stepSamples: 11025, source, durationMs: grid.durationMs,
    entries: rawCues.map((q, index) => ({ index, timing: q, origin: 'natural', F: 96, L: 96,
      levels: { E: no, L: no, F: no, tail: no } })) };
  const evidence = parseStemBeatsEvidence(raw, rawCues, grid as WholeTrackBeatGrid, 'rev', false);
  assert.ok(evidence);
  const outgoing = { grid, revision: 'rev', cues: { outgoing: [cue], incoming: [], outgoingEvidence: evidence } };
  const incoming = { grid: { durationMs: 250000, beatsMs: [] },
    cues: { outgoing: [], incoming: [{ bpm: 120, sourceSeconds: 34, reason: 'opening' as const,
      timingSource: 'opening-grid' as const, strength: 1 }] } };
  const candidate = selectStemTiming(outgoing, incoming).candidate;
  assert.ok(candidate);
  return { outgoing, incoming, candidate };
}

test('natural finish removes physical padding without changing the shared clock', () => {
  const a = fixture(), b = fixture(.125, true);
  const x = anchorStemBeats(a.candidate, a.outgoing, a.incoming.grid.durationMs);
  const y = anchorStemBeats(b.candidate, b.outgoing, b.incoming.grid.durationMs);
  assert.notEqual(x, a.candidate);
  assert.notEqual(y, b.candidate);
  assert.equal(x.timing.incomingEntryFrame, y.timing.incomingEntryFrame);
  assert.equal(y.timing.incomingResumeSample - x.timing.incomingResumeSample,
    y.timing.outgoingEndFrame - x.timing.outgoingEndFrame);
  for (const [base, fixed] of [[a.candidate, x], [b.candidate, y]]) {
    assert.deepEqual({ ...fixed.timing, incomingEntryFrame: base.timing.incomingEntryFrame,
      incomingResumeSample: base.timing.incomingResumeSample }, base.timing);
    assert.equal(fixed.tempo, base.tempo);
  }
});

test('unsupported or stale natural anchors retain the selected plan by identity', () => {
  const changes: Array<(f: ReturnType<typeof fixture>) => void> = [
    f => { f.outgoing.revision = 'old'; },
    f => { f.outgoing.grid.source.sha256 = 'b'.repeat(64); },
    f => { f.outgoing.cues.outgoingEvidence.entries[0]!.origin = 'ordinary'; },
    f => { f.outgoing.cues.outgoingEvidence.entries[0]!.F = null; },
    f => { f.outgoing.cues.outgoingEvidence.entries[0]!.F = NaN; },
    f => { f.outgoing.cues.outgoingEvidence.entries[0]!.timing.bpm++; },
    f => { f.outgoing.grid.beatsMs[192] = 96080; },
    f => { f.outgoing.grid.beatsMs[192] = 95500; },
    f => { f.outgoing.cues.outgoingEvidence.entries[0]!.index = 1; },
  ];
  for (const change of changes) {
    const f = fixture(.125);
    change(f);
    assert.equal(anchorStemBeats(f.candidate, f.outgoing, f.incoming.grid.durationMs), f.candidate);
  }
  const f = fixture(.126);
  assert.equal(anchorStemBeats(f.candidate, f.outgoing, f.incoming.grid.durationMs), f.candidate);
  assert.equal(anchorStemBeats(f.candidate, f.outgoing, NaN), f.candidate);
  assert.equal(anchorStemBeats(f.candidate, f.outgoing, 1000), f.candidate);
});

test('large displacements and conflicting later grid retain the original beat identity', () => {
  const f = fixture(.45);
  assert.equal(anchorStemBeats(f.candidate, f.outgoing, 250000), f.candidate);
  const g = fixture(.125);
  g.outgoing.grid.beatsMs.push(96500, 97000, 97500, 98000);
  assert.equal(anchorStemBeats(g.candidate, g.outgoing, 250000), g.candidate);
});

test('sample rounding uses ties to even for signed shifts', () => {
  assert.deepEqual([-3.5, -2.5, -1.5, -.5, .5, 1.5, 2.5, 3.5].map(roundStemBeatsSample),
    [-4, -2, -2, 0, 0, 2, 2, 4]);
});

test('same revision evidence changes invalidate an in-flight corrected plan', async () => {
  const { stemBeatsTimingCurrent } = await import('../src/music/stem-beats-anchor.js');
  const f = fixture(.125);
  const corrected = anchorStemBeats(f.candidate, f.outgoing, f.incoming.grid.durationMs);
  const plan = { timing: corrected.timing, outgoing: { cue: f.candidate.outCue }, incoming: { cue: f.candidate.inCue } };
  assert.equal(stemBeatsTimingCurrent(plan, f.outgoing, f.incoming), true);
  const changed = structuredClone(f.outgoing);
  changed.cues.outgoingEvidence.entries[0]!.F = 95.8;
  assert.equal(stemBeatsTimingCurrent(plan, changed, f.incoming), false);
  assert.equal(stemBeatsTimingCurrent(plan, undefined, f.incoming), false);
});

test('split correction integrates incoming release for rising and falling tempos', () => {
  for (const bpm of [114, 126]) {
    const f = fixture(.125);
    f.incoming.cues.incoming[0]!.bpm = bpm;
    const selected = selectStemTiming(f.outgoing, f.incoming).candidate!;
    assert.equal(selected.tempo.mode, 'split');
    const fixed = anchorStemBeats(selected, f.outgoing, 250000);
    assert.notEqual(fixed, selected);
    const t = fixed.timing;
    const integrated = t.incomingRate * (t.outgoingEndFrame - t.incomingEntryFrame)
      + (t.incomingRate + 1) * .5 * (t.releaseEndFrame - t.outgoingEndFrame)
      + t.clipFrames - t.releaseEndFrame;
    assert.equal(t.incomingResumeSample, roundStemBeatsSample(integrated));
    assert.deepEqual(t.outgoingRamp, selected.timing.outgoingRamp);
    assert.equal(t.releaseEndFrame, selected.timing.releaseEndFrame);
  }
});

test('a delayed entry cannot remove an already available 32-beat head', () => {
  const f = fixture();
  f.incoming.cues.incoming[0]!.sourceSeconds = 16.0001;
  const selected = selectStemTiming(f.outgoing, f.incoming).candidate!;
  assert.ok(selected.timing.handoverFrame - selected.timing.incomingEntryFrame >= 32 * .5 * 44100);
  assert.equal(anchorStemBeats(selected, f.outgoing, 250000), selected);
});
