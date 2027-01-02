import { createHash } from 'node:crypto';
import { hitOf } from './blocklist.js';
import { getTrack } from './library-db.js';
import { endingKeyFrom, openingKeyFrom, keyCompat, parseCamelot } from './mix.js';
import { cachedStemBeatsCues } from './whole-beat-grid.js';
import { selectStemTiming } from './stem-beats-selection.js';
import { anchorStemBeats } from './stem-beats-anchor.js';
import { smoothStemTiming } from './stem-beats-smooth.js';

export function planStemBeatsPair(
  outgoingId: string, incomingId: string, occurrence = JSON.stringify([outgoingId, incomingId]),
) {
  if (!outgoingId || !incomingId || outgoingId === incomingId) return { outcome: 'unavailable' as const };
  const outgoing = cachedStemBeatsCues(outgoingId);
  const incoming = cachedStemBeatsCues(incomingId);
  if (!outgoing || !incoming) return { outcome: 'missing-cues' as const };
  const outCues = outgoing.cues.outgoing;
  const inCues = incoming.cues.incoming;
  if (!outCues.length || !inCues.length) return { outcome: 'no-cues' as const };
  const { candidate: selected, tempoCompatible } = selectStemTiming(outgoing, incoming);
  const candidate = selected && anchorStemBeats(selected, outgoing, incoming.grid.durationMs);
  if (!candidate) return { outcome: tempoCompatible ? 'window-unavailable' as const : 'tempo-rejected' as const };

  const outTrack = getTrack(outgoingId);
  const inTrack = getTrack(incomingId);
  if (!outTrack || !inTrack || hitOf(outTrack) || hitOf(inTrack)) {
    return { outcome: 'unavailable' as const };
  }
  const outKey = endingKeyFrom(outTrack.keyRanges, outgoing.grid.durationMs, outTrack.musicalKey);
  const inKey = openingKeyFrom(inTrack.keyRanges, inTrack.musicalKey);
  // A saved queue occurrence keeps the same recipe across render retries.
  const slot = createHash('sha256').update(occurrence).digest()[0] & 7;
  const recipes = ['short-exchange', 'long-blend', 'drums-first', 'bass-swap',
    'long-blend', 'drums-first', 'short-exchange', 'bass-swap'] as const;
  const requestedStyle = recipes[slot]!;
  const incompatibleBass = requestedStyle === 'bass-swap'
    && parseCamelot(outKey) && parseCamelot(inKey) && keyCompat(outKey, inKey) === 0;
  const style = incompatibleBass ? 'short-exchange' as const : requestedStyle;
  const brightness = !incompatibleBass && (slot < 4 || slot === 7);
  const smooth = smoothStemTiming(selected!, outgoing, incoming);
  return {
    outcome: 'ready' as const, style, brightness,
    timing: smooth?.timing ?? candidate.timing, tempo: smooth?.tempo ?? candidate.tempo,
    outgoing: { trackId: outgoingId, revision: outgoing.revision, source: outgoing.grid.source, cue: candidate.outCue },
    incoming: { trackId: incomingId, revision: incoming.revision, source: incoming.grid.source, cue: candidate.inCue },
  };
}
