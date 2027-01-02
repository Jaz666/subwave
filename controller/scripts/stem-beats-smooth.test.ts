import assert from 'node:assert/strict';
import test from 'node:test';
import { selectStemTiming } from '../src/music/stem-beats-selection.js';
import { smoothStemTiming } from '../src/music/stem-beats-smooth.js';
import type { StemBeatsCue } from '../src/music/stem-beats-evidence.js';

function fixture(outBpm: number, inBpm: number): [
  Parameters<typeof selectStemTiming>[0] & { revision: string }, Parameters<typeof selectStemTiming>[1]
] {
  const cue: StemBeatsCue = {sourceSeconds:200, phraseEndSeconds:208, bpm:outBpm,
    strength:1,timingSource:'fitted-grid',timingValidated:true,reason:'ending'};
  const inc: StemBeatsCue = {...cue,sourceSeconds:55,bpm:inBpm,reason:'opening'};
  return [
    { revision:'out', grid:{durationMs:222000,beatsMs:Array.from({length:500},(_,k)=>k*60000/outBpm)},
      cues:{outgoing:[cue],incoming:[]} },
    { grid:{durationMs:300000,beatsMs:Array.from({length:600},(_,k)=>k*60000/inBpm)},
      cues:{outgoing:[],incoming:[inc]} }
  ];
}
test('native outgoing preference and split fallback use the smooth release clock', () => {
  for (const [ob,ib,mode] of [[120,116,'incoming-only'],[116,120,'incoming-only'],
    [120,128,'split'],[128,120,'split'],[120,120,'incoming-only']] as const) {
    const [o,i]=fixture(ob,ib);
    const selected=selectStemTiming(o,i).candidate!;
    assert.ok(selected);
    const fit=smoothStemTiming(selected,o,i)!;
    assert.ok(fit);
    assert.equal(fit.tempo.mode,mode);
    assert.equal(fit.timing.releaseCurve,'smoothstep-16-v1');
    assert.ok(Math.abs(fit.tempo.incomingRate-1)<=.06000001);
    assert.ok(Math.abs(fit.tempo.outgoingRate-1)<=.06000001);
    assert.ok(fit.timing.incomingResumeSample<=i.grid.durationMs*44.1);
    assert.ok(fit.timing.clipFrames<=120*fit.timing.sampleRate);
  }
});
