import assert from 'node:assert/strict';
import { test } from 'node:test';
import { beatThisModelSha256, type WholeTrackBeatGrid } from '../src/schemas/beat-grid.js';
import { planRegularStemBlend } from '../src/broadcast/regular-stem-plan.js';

const source = { sha256: 'a'.repeat(64), bytes: 1000, complete: true as const };
const durationMs = 120_000;
const beatsMs = Array.from({ length: durationMs / 500 + 1 }, (_, index) => index * 500);
const grid: WholeTrackBeatGrid = {
  status: 'ready', version: 1, backend: 'beat-this-onnx', model: 'small0',
  modelSha256: beatThisModelSha256.small0[0], preprocessingVersion: 1,
  durationMs, beatsMs, downbeatsMs: beatsMs.filter((_, index) => index % 4 === 0), source,
};
const outgoing = {
  id: 'out', decodedDurationMs: durationMs, edgeLeadMs: 0, edgeTailMs: 0,
} as Parameters<typeof planRegularStemBlend>[0];
const incoming = { id: 'in' } as Parameters<typeof planRegularStemBlend>[1];

test('a trimmed incoming head starts at the first whole downbeat after the trim', () => {
  const plan = planRegularStemBlend(outgoing, incoming, grid, grid, undefined, 0.5);
  assert.ok(plan);
  assert.equal(plan.incoming.startSample, 2 * 44_100);
  assert.ok(plan.incoming.startSample / plan.sampleRate >= 0.5);
});

test('a trim leaving fewer than eight complete incoming bars rejects the blend', () => {
  assert.equal(planRegularStemBlend(outgoing, incoming, grid, grid, undefined, 105), null);
});

test('invalid incoming trim offsets reject the blend', () => {
  assert.equal(planRegularStemBlend(outgoing, incoming, grid, grid, undefined, -1), null);
  assert.equal(planRegularStemBlend(outgoing, incoming, grid, grid, undefined, Infinity), null);
});
