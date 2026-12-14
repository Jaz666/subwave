// Verify the complete recording before reusing a grid during preparation and
// before saving new evidence. Playback verifies against the resolved audio.
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { statSync } from 'node:fs';
import { logEvent } from '../observability/events.js';
import { deflateRawSync } from 'node:zlib';
import * as settings from '../settings.js';
import { beatGridSourceSchema, wholeTrackBeatGridSchema, type BeatGridSource, type WholeTrackBeatGrid } from '../schemas/beat-grid.js';
import { requestStemBeatsCues, requestWholeBeatGrid, type BeatGridDevice } from './analyzer.js';
import { quietOnlyEnabled } from './analyze-quiet-pure.js';
import { bulkPassRunning } from './tagger-lock.js';
import {
  analyzerJobActive,
  analyzerJobWaiting,
  cancelAnalyzerJobWait,
  claimAnalyzerJob,
  prioritizeAnalyzerJob,
  releaseAnalyzerJob,
} from './analyzer-job-slot.js';
import { stemBeatsDanceGenres } from './stem-beats-eligibility.js';
import { getDb, getDbNonce, getTrackLite, markTextVectorDirtyIfSoundChanged, requireDb, planGridTempo, storeTempoPlan, tempoRows } from './library-db.js';
import { clearTransitionRefreshDue } from './library-db/tracks.js';
import { gridTempoCorrection } from './grid-tempo.js';
import { savedGridFor, savedTempoGrid, type SavedTempoRow } from './saved-beat-grid.js';
import { requestBeatGridCoverageRefresh } from './beat-grid-coverage.js';
import * as subsonic from './subsonic.js';

type Preparation =
  | { outcome: 'measured' | 'reused'; grid: WholeTrackBeatGrid; device?: 'cpu' | 'gpu'; fallbackReason?: string }
  | { outcome: 'conflict'; code: ConflictCode; reason: string }
  | { outcome: 'missing' | 'unavailable' | 'failed'; reason: string };

// Why a preparation could not run or could not be saved. Callers branch on the
// code; `reason` is the operator-facing text and may change.
//   grid-busy   another grid preparation holds the slot
//   stems-busy  a pick-time stem separation holds the analyzer
//   changed     the track row or recording moved during preparation
//   size        the measured recording's size is not the library's
export type ConflictCode = 'grid-busy' | 'stems-busy' | 'changed' | 'size';

interface TrackSnapshot {
  rowId: number;
  bytes: number | null;
  path: string | null;
  title: string | null;
  revision: string | null;
  gridJson: string | null;
  gridBlob: Buffer | null;
  encodingVersion: number | null;
  sourceBytes: number | null;
  hasCues: number;
  hasCurrentCues: number;
  transitionRefreshDue: number;
}

function snapshot(trackId: string): TrackSnapshot | undefined {
  return requireDb().prepare(`
    SELECT t.rowid AS rowId, t.file_size AS bytes, t.file_path AS path, t.title,
           g.revision, g.grid_json AS gridJson, g.grid_blob AS gridBlob,
           g.encoding_version AS encodingVersion, g.source_bytes AS sourceBytes,
           EXISTS(SELECT 1 FROM stem_beats_cues c WHERE c.track_id = t.id AND c.grid_revision = g.revision) AS hasCues,
           EXISTS(SELECT 1 FROM stem_beats_cues c WHERE c.track_id = t.id AND c.grid_revision = g.revision
             AND CASE WHEN json_valid(c.cues_json) THEN json_extract(c.cues_json, '$.cuePolicy') = 3 ELSE 0 END) AS hasCurrentCues,
           t.transition_refresh_due AS transitionRefreshDue
    FROM tracks t LEFT JOIN whole_track_beat_grids g ON g.track_id = t.id WHERE t.id = ?
  `).get(trackId) as TrackSnapshot | undefined;
}

function sameSnapshot(a: TrackSnapshot, b: TrackSnapshot | undefined): boolean {
  return !!b && a.rowId === b.rowId && a.bytes === b.bytes && a.path === b.path
    && a.title === b.title && a.revision === b.revision;
}

// Whole-track grids (preparation and on-air timing) are the operator's own
// switch, off unless audio.wholeTrackBeatGrids is set on. ANALYZE_DOWNBEATS
// opts the analyzer's head and tail window grids in to Beat This and never
// turns this on: a station that tried window grids has not asked for new
// timing on air.
export function wholeBeatGridEnabled(): boolean {
  return settings.get().audio.wholeTrackBeatGrids === true;
}

// The analyzer reads in this container, so this is findLibraryFile(), never
// getLocalPath(), whose proof is the mixer's. A file at another size is not
// the recording the library row describes: the URL route measures that one.
function localAudioPath(row: TrackSnapshot | undefined, trackId: string): string | null {
  if (!row?.path || row.bytes == null || !row.title) return null;
  const path = subsonic.findLibraryFile({ id: trackId, path: row.path, size: row.bytes, title: row.title });
  if (!path) return null;
  try {
    return statSync(path).size === row.bytes ? path : null;
  } catch {
    return null;
  }
}

function applyAutomaticTempo(trackId: string, grid: WholeTrackBeatGrid) {
  if (!wholeBeatGridEnabled()) return;
  const db = requireDb();
  db.transaction(() => {
    const row = tempoRows(db).get(trackId);
    if (!row) return;
    const plan = planGridTempo(row, 'prepare', grid);
    if (plan && storeTempoPlan(row, plan)) markTextVectorDirtyIfSoundChanged(trackId, ['measured']);
  }).immediate();
}

export async function suspectBpms() {
  const db = requireDb();
  const rows = db.prepare(`SELECT t.id, t.title, t.artist, t.bpm, t.genres, t.file_size AS bytes,
    g.revision, g.grid_json AS gridJson, g.grid_blob AS gridBlob, g.encoding_version AS encodingVersion,
    g.source_bytes AS sourceBytes, d.source_sha AS reviewed, g.tempo_source_sha, t.grid_provenance_json AS headProvenance
    FROM whole_track_beat_grids g JOIN tracks t ON g.track_id = t.id
    LEFT JOIN grid_tempo_decisions d ON d.track_id = g.track_id
    WHERE COALESCE(g.tempo_applied, 0) = 0 AND g.status = 'ready' AND t.bpm > 0`).all() as Array<
    SavedTempoRow & Pick<TrackSnapshot, 'revision'>
      & { id: string; title: string; artist: string; bpm: number; genres: string | null; reviewed: string | null }>;
  const candidates: Array<{ id: string; title: string | null; artist: string | null; bpm: number;
    revision: string; proposed: number; unlocksStemBeats: boolean; beatsMs: number[]; downbeatsMs: number[] }> = [];
  let checked = 0;
  for (const row of rows) {
    // Keep library review scans from monopolising the controller event loop.
    if (++checked % 32 === 0) await delay(0);
    const grid = savedTempoGrid(row);
    if (!grid || !row.revision || row.reviewed === grid.source.sha256) continue;
    const correction = gridTempoCorrection(grid, row.bpm);
    if (!correction || correction.automatic) continue;
    let unlocksStemBeats = false;
    if ((row.bpm < 90 || row.bpm > 180) && correction.proposed >= 90 && correction.proposed <= 180) {
      try { unlocksStemBeats = !!stemBeatsDanceGenres(JSON.parse(row.genres ?? '[]')); }
      catch { /* Invalid genres cannot establish eligibility. */ }
    }
    candidates.push({ id: row.id, title: row.title, artist: row.artist, bpm: row.bpm,
      revision: row.revision, proposed: correction.proposed, unlocksStemBeats,
      beatsMs: grid.beatsMs, downbeatsMs: grid.downbeatsMs });
  }
  return candidates.sort((a, b) => Number(b.unlocksStemBeats) - Number(a.unlocksStemBeats)
    || a.title?.localeCompare(b.title ?? '') || a.id.localeCompare(b.id)).slice(0, 12);
}

export function decideSuspectBpm(id: string, revision: string, bpm: number, accept: boolean) {
  const db = requireDb();
  return db.transaction(() => {
    const row = snapshot(id);
    const info = tempoRows(db).get(id);
    if (!info || row?.revision !== revision || info.bpm !== bpm) return false;
    const grid = savedTempoGrid(info);
    if (!grid) return false;
    const correction = gridTempoCorrection(grid, bpm);
    if (!correction || correction.automatic || info.tempo_applied || info.reviewed === grid.source.sha256) return false;
    const chosen = accept ? correction.proposed : bpm;
    if (accept) {
      db.prepare('UPDATE tracks SET bpm = ? WHERE id = ?').run(chosen, id);
      markTextVectorDirtyIfSoundChanged(id, ['measured']);
    }
    db.prepare(`INSERT OR REPLACE INTO grid_tempo_review_log
      (track_id, source_sha, revision, stored_bpm, grid_bpm, accepted, evidence_json)
      VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(id, grid.source.sha256, revision, bpm, correction.proposed, Number(accept), JSON.stringify(correction.evidence));
    db.prepare(`INSERT INTO grid_tempo_decisions (track_id, source_sha, chosen_bpm) VALUES (?, ?, ?)
      ON CONFLICT(track_id) DO UPDATE SET source_sha = excluded.source_sha, chosen_bpm = excluded.chosen_bpm`)
      .run(id, grid.source.sha256, chosen);
    return true;
  }).immediate();
}

// Candidate only. The mixer compares its raw download to source before use.
export function cachedWholeBeatGrid(trackId: string | null | undefined): WholeTrackBeatGrid | null {
  return cachedWholeBeatGridEvidence(trackId)?.grid ?? null;
}

export function cachedWholeBeatGridEvidence(trackId: string | null | undefined) {
  if (!wholeBeatGridEnabled() || !trackId || !getDb()) return null;
  try {
    const row = snapshot(trackId);
    const grid = savedGridFor(row);
    return grid?.status === 'ready' ? { grid, revision: row?.revision ?? null } : null;
  } catch {
    return null;
  }
}

const sameSource = (a: BeatGridSource, b?: BeatGridSource) => !!b && a.sha256 === b.sha256 && a.bytes === b.bytes;
const sourceChanged: Extract<Preparation, { outcome: 'conflict' }> = { outcome: 'conflict', code: 'changed', reason: 'The recording or its library entry changed during preparation. Try again.' };
function analyzerConflict(): Extract<Preparation, { outcome: 'conflict' }> {
  if (analyzerJobWaiting('pick-time-grid')) {
    return { outcome: 'conflict', code: 'grid-busy', reason: 'The analyzer is reserved for a pick-time grid upgrade.' };
  }
  if (analyzerJobActive('pick-time-stems')) {
    return { outcome: 'conflict', code: 'stems-busy', reason: 'The analyzer is busy with pick-time stem separation.' };
  }
  return { outcome: 'conflict', code: 'grid-busy', reason: 'The analyzer is busy with another analysis job.' };
}

let preparing = false;
let preparingPairEvidence = false;
const backgroundRetries = new Map<string, { row: TrackSnapshot; dbNonce: string; after: number }>();

// Limit speculative work to ordinary recordings. Explicit preparation still
// accepts longer tracks. Both paths share the same preparation slot.
const MAX_BACKGROUND_TRACK_SEC = 15 * 60;
const MAX_BACKGROUND_TRACK_BYTES = 128 * 1024 * 1024;
const BACKGROUND_RETRY_MS = 30 * 60_000;
const MAX_BACKGROUND_RETRIES = 512;
type QueuedBeatGridTrack = { id?: string | null; title?: string | null; artist?: string | null; duration?: number | null } | undefined;

function firstQueuedGridUpgrade(
  tracks: readonly QueuedBeatGridTrack[],
  dbNonce: string,
): QueuedBeatGridTrack {
  return tracks.find(track => {
    if (!track?.id || !track.duration || track.duration < 0 || track.duration > MAX_BACKGROUND_TRACK_SEC) return false;
    const row = snapshot(track.id);
    if (!row || (row.bytes ?? 0) > MAX_BACKGROUND_TRACK_BYTES
      || (row.transitionRefreshDue !== 1 && savedGridFor(row))) return false;
    const retry = backgroundRetries.get(track.id);
    return !(retry && retry.dbNonce === dbNonce && sameSnapshot(retry.row, row) && Date.now() < retry.after);
  });
}

/** Reserve the next analyzer turn when a queued track needs its first grid. */
export function prioritizeQueuedWholeBeatGrid(
  tracks: readonly QueuedBeatGridTrack[],
): boolean {
  if (preparingPairEvidence) return false;
  cancelAnalyzerJobWait('pick-time-grid');
  if (!wholeBeatGridEnabled() || bulkPassRunning() || !getDb()) return false;
  const track = firstQueuedGridUpgrade(tracks, getDbNonce());
  if (!track) return false;
  prioritizeAnalyzerJob('pick-time-grid');
  return true;
}

export async function prepareQueuedWholeBeatGrid(
  tracks: readonly QueuedBeatGridTrack[],
  log?: (kind: 'mix' | 'warn', message: string) => void,
): Promise<void> {
  if (preparingPairEvidence) return;
  cancelAnalyzerJobWait('pick-time-grid');
  if (!wholeBeatGridEnabled() || !getDb()) return;
  const dbNonce = getDbNonce();
  if (preparing) {
    if (firstQueuedGridUpgrade(tracks, dbNonce)) prioritizeAnalyzerJob('pick-time-grid');
    return;
  }
  const transitions = settings.get().transitions;
  const prepareCues = transitions.stemsEnabled !== false
    && transitions.stemsStyle === 'new-style'
    && transitions.newStyleStemBeats === true;
  const gridUpgrade = firstQueuedGridUpgrade(tracks, dbNonce);
  const orderedTracks = gridUpgrade ? [gridUpgrade, ...tracks.filter(track => track !== gridUpgrade)] : tracks;
  for (const track of orderedTracks) {
    if (!track?.id || !track.duration || track.duration < 0 || track.duration > MAX_BACKGROUND_TRACK_SEC) continue;
    const row = snapshot(track.id);
    if (!row || (row.bytes ?? 0) > MAX_BACKGROUND_TRACK_BYTES) continue;
    const trackId = track.id;
    const refreshDue = row.transitionRefreshDue === 1;
    const grid = refreshDue ? null : savedGridFor(row);
    if (grid) {
      if (!prepareCues || row.hasCues
        || grid.beatsMs.length < 64 || grid.downbeatsMs.length < 8) continue;
      const info = getTrackLite(trackId);
      if (info?.bpm == null || info.bpm < 90 || info.bpm > 180 || !stemBeatsDanceGenres(info.genres)) continue;
    }
    const retry = backgroundRetries.get(trackId);
    if (retry && retry.dbNonce === dbNonce && sameSnapshot(retry.row, row) && Date.now() < retry.after) continue;
    backgroundRetries.delete(trackId);
    const startedAt = new Date().toISOString();
    const started = performance.now();
    const trackLabel = [track.title, track.artist].filter(Boolean).join(' — ') || trackId;
    const taskLabel = grid ? 'Stem Beats cues' : 'whole-track beat grid';
    log?.('mix', `${taskLabel}: preparing ${trackLabel}`);
    logEvent(grid ? 'stemBeats.backgroundStarted' : 'beatGrid.backgroundStarted', { trackId, startedAt });
    let result: Preparation | StemBeatsCuePreparation;
    try {
      result = grid
        ? await prepareStemBeatsCues(trackId)
        : await prepareWholeBeatGrid(trackId, settings.get().audio.beatGridPickTimeDevice, refreshDue, 'pick-time-grid');
    } catch {
      result = { outcome: 'failed', reason: 'Background analysis request failed.' };
    }
    logEvent(grid ? 'stemBeats.backgroundFinished' : 'beatGrid.backgroundFinished', {
      trackId, startedAt, elapsedMs: Math.round(performance.now() - started),
      outcome: result.outcome,
      gridStatus: 'grid' in result ? result.grid.status : null,
      device: 'device' in result ? result.device : null,
      fallbackReason: 'fallbackReason' in result ? result.fallbackReason : null,
      reason: 'reason' in result ? result.reason : null,
    });
    const elapsedSec = ((performance.now() - started) / 1000).toFixed(1);
    if ('cues' in result) {
      const incoming = result.cues.incoming.length;
      const outgoing = result.cues.outgoing.length;
      log?.('mix', incoming || outgoing
        ? `Stem Beats cues ready for ${trackLabel} (${incoming} incoming, ${outgoing} outgoing; ${elapsedSec}s)`
        : `Stem Beats cue scan found no cues for ${trackLabel} (${elapsedSec}s)`);
    } else if ('grid' in result && (result.outcome === 'measured' || result.outcome === 'reused')) {
      log?.('mix', `Whole-track beat grid ${result.grid.status} for ${trackLabel}${'device' in result && result.device ? ` (${result.device})` : ''} (${elapsedSec}s)`);
    } else {
      const task = grid ? 'Stem Beats cue prep' : 'Whole-track beat grid';
      log?.('warn', `${task} unavailable for ${trackLabel}: ${'reason' in result ? result.reason : 'unexpected analyzer response'} (${elapsedSec}s)`);
    }
    // Match the library batch sequence on the first pick-time encounter:
    // save the grid, then fit cues when enabled and eligible. Stem Blend has
    // no separate per-track analyzer pass; the grid is its prep.
    let cuesRefreshed = false;
    if (!grid && prepareCues && 'grid' in result
      && (result.outcome === 'measured' || result.outcome === 'reused')
      && result.grid.status === 'ready') {
      const info = getTrackLite(trackId);
      if (info?.bpm != null && info.bpm >= 90 && info.bpm <= 180 && stemBeatsDanceGenres(info.genres)) {
        const cuesStartedAt = new Date().toISOString();
        const cuesStarted = performance.now();
        log?.('mix', `Stem Beats cues: preparing ${trackLabel}`);
        logEvent('stemBeats.backgroundStarted', { trackId, startedAt: cuesStartedAt });
        let cues: StemBeatsCuePreparation;
        try {
          cues = await prepareStemBeatsCues(trackId, false, 'pick-time-grid');
        } catch {
          cues = { outcome: 'failed', reason: 'Background cue analysis request failed.' };
        }
        const cuesElapsedMs = Math.round(performance.now() - cuesStarted);
        const totalElapsedMs = Math.round(performance.now() - started);
        logEvent('stemBeats.backgroundFinished', {
          trackId, startedAt: cuesStartedAt, elapsedMs: cuesElapsedMs, totalElapsedMs,
          outcome: cues.outcome,
          incoming: 'cues' in cues ? cues.cues.incoming.length : null,
          outgoing: 'cues' in cues ? cues.cues.outgoing.length : null,
          reason: 'reason' in cues ? cues.reason : null,
        });
        const cuesElapsedSec = (cuesElapsedMs / 1000).toFixed(1);
        const totalElapsedSec = (totalElapsedMs / 1000).toFixed(1);
        if ('cues' in cues) {
          cuesRefreshed = true;
          const incoming = cues.cues.incoming.length;
          const outgoing = cues.cues.outgoing.length;
          log?.('mix', incoming || outgoing
            ? `Stem Beats cues ready for ${trackLabel} (${incoming} incoming, ${outgoing} outgoing; ${cuesElapsedSec}s cues, ${totalElapsedSec}s total prep)`
            : `Stem Beats cue scan found no cues for ${trackLabel} (${cuesElapsedSec}s cues, ${totalElapsedSec}s total prep)`);
        } else {
          log?.('warn', `Stem Beats cue prep unavailable for ${trackLabel}: ${cues.reason} (${cuesElapsedSec}s cues, ${totalElapsedSec}s total prep)`);
        }
        if (cues.outcome !== 'measured' && cues.outcome !== 'reused') {
          if (analyzerJobWaiting('pick-time-grid')) return;
          if (cues.outcome === 'conflict' && cues.code === 'stems-busy') return;
          backgroundRetries.set(trackId, { row, dbNonce, after: Date.now() + BACKGROUND_RETRY_MS });
          if (backgroundRetries.size > MAX_BACKGROUND_RETRIES) {
            const oldest = backgroundRetries.keys().next().value;
            if (oldest !== undefined) backgroundRetries.delete(oldest);
          }
        }
      }
    }
    if (refreshDue && 'grid' in result && (result.outcome === 'measured' || result.outcome === 'reused')) {
      const info = getTrackLite(trackId);
      const needsCues = prepareCues && result.grid.status === 'ready'
        && info?.bpm != null && info.bpm >= 90 && info.bpm <= 180 && stemBeatsDanceGenres(info.genres);
      if (!needsCues || cuesRefreshed) clearTransitionRefreshDue(trackId);
    }
    if (result.outcome !== 'measured' && result.outcome !== 'reused') {
      if (analyzerJobWaiting('pick-time-grid')) return;
      if (result.outcome === 'conflict' && result.code === 'stems-busy') return;
      backgroundRetries.set(trackId, { row, dbNonce, after: Date.now() + BACKGROUND_RETRY_MS });
      if (backgroundRetries.size > MAX_BACKGROUND_RETRIES) {
        const oldest = backgroundRetries.keys().next().value;
        if (oldest !== undefined) backgroundRetries.delete(oldest);
      }
    }
    return;
  }
}

/** Fill only missing evidence for the selected pair before attempting a stem render. */
export async function prepareStemPairEvidence(
  tracks: readonly QueuedBeatGridTrack[],
  deadlineMs: number,
  stillAdjacent: () => boolean,
  log?: (kind: 'mix' | 'warn', message: string) => void,
): Promise<void> {
  const automaticPrepPaused = () => {
    const audio = settings.get().audio;
    return audio.beatGridBackgroundPaused || quietOnlyEnabled(process.env.ANALYZE_QUIET_ONLY, audio);
  };
  if (preparingPairEvidence || !wholeBeatGridEnabled() || !getDb() || bulkPassRunning() || automaticPrepPaused()) return;
  const transitions = settings.get().transitions;
  if (transitions.stemsEnabled === false || transitions.stemsStyle !== 'new-style') return;
  const canContinue = () => Date.now() < deadlineMs && stillAdjacent() && !bulkPassRunning()
    && !automaticPrepPaused();
  const cueEligible = (id: string) => {
    const info = getTrackLite(id);
    return info?.bpm != null && info.bpm >= 90 && info.bpm <= 180 && stemBeatsDanceGenres(info.genres);
  };
  const fitCues = transitions.newStyleStemBeats === true
    && tracks.every(track => !!track?.id && cueEligible(track.id));
  if (!fitCues && transitions.newStyleStemBlends !== true) return;

  preparingPairEvidence = true;
  try {
    for (const track of tracks) {
      if (!canContinue()) return;
      if (!track?.id) continue;
      const id = track.id;
      const duration = track.duration || getTrackLite(id)?.durationSec;
      if (!duration || duration < 0 || duration > MAX_BACKGROUND_TRACK_SEC) continue;
      let row = snapshot(id);
      if (!row || (row.bytes ?? 0) > MAX_BACKGROUND_TRACK_BYTES) continue;
      let grid = savedGridFor(row);
      if (grid && (!fitCues || row.hasCurrentCues || grid.status !== 'ready')) continue;
      // Background prep may already own this track. Wait within the prep
      // budget, then reread the row so the pair never repeats completed work.
      while (canContinue() && (preparing || analyzerJobActive('pick-time-stems'))) {
        prioritizeAnalyzerJob('pick-time-grid');
        await delay(100);
      }
      if (!canContinue()) return;
      row = snapshot(id);
      if (!row) continue;
      grid = savedGridFor(row);
      if (!grid) {
        const started = performance.now();
        const result = await prepareWholeBeatGrid(id, settings.get().audio.beatGridPickTimeDevice, false, 'pick-time-grid', deadlineMs);
        if ('grid' in result) {
          grid = result.grid;
          log?.('mix', `Whole-track beat grid ${grid.status} for ${track.title ?? id} (${((performance.now() - started) / 1000).toFixed(1)}s, selected pair)`);
        }
      }
      if (fitCues && grid?.status === 'ready' && grid.beatsMs.length >= 64 && grid.downbeatsMs.length >= 8
          && !snapshot(id)?.hasCurrentCues && canContinue()) {
        const started = performance.now();
        const cues = await prepareStemBeatsCues(id, !!snapshot(id)?.hasCues, 'pick-time-grid', deadlineMs);
        if ('cues' in cues) {
          log?.('mix', `Stem Beats cues ready for ${track.title ?? id} (${cues.cues.incoming.length} incoming, ${cues.cues.outgoing.length} outgoing; ${((performance.now() - started) / 1000).toFixed(1)}s, selected pair)`);
        } else if (cues.outcome === 'failed' || cues.outcome === 'unavailable') {
          log?.('warn', `Stem Beats cue prep ${cues.outcome} for ${track.title ?? id}: ${cues.reason}`);
        }
      }
    }
  } catch (error) {
    log?.('warn', `Selected pair preparation stopped: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    preparingPairEvidence = false;
    cancelAnalyzerJobWait('pick-time-grid');
  }
}

export async function prepareWholeBeatGrid(
  trackId: string,
  device: BeatGridDevice = 'auto',
  refresh = false,
  job: 'beat-grid' | 'pick-time-grid' = 'beat-grid',
  deadlineMs?: number,
): Promise<Preparation> {
  if (!wholeBeatGridEnabled()) {
    return { outcome: 'unavailable', reason: 'Beat This is off.' };
  }
  if (preparing) {
    prioritizeAnalyzerJob(job);
    return { outcome: 'conflict', code: 'grid-busy', reason: 'An analysis job is already preparing a grid or cues.' };
  }
  const before = snapshot(trackId);
  if (!before) return { outcome: 'missing', reason: 'This track is not in the library.' };
  const dbNonce = getDbNonce();
  const isCurrent = () => dbNonce === getDbNonce() && sameSnapshot(before, snapshot(trackId));
  const cached = refresh ? null : savedGridFor(before);
  const path = localAudioPath(before, trackId);

  preparing = true;
  try {
    if (!claimAnalyzerJob(job)) return analyzerConflict();
    let answer;
    try {
      answer = await requestWholeBeatGrid(trackId, 'beat_grid', cached?.source, device, path ?? undefined, deadlineMs);
    } finally {
      releaseAnalyzerJob(job);
    }
    if (answer?.status === 'unavailable') {
      return { outcome: 'unavailable', reason: answer.reason ?? 'Beat This is unavailable on the analyzer.' };
    }
    if (answer?.status !== 'ok') return { outcome: 'failed', reason: 'The analyzer could not measure a whole-track beat grid.' };
    if (cached && sameSource(cached.source, beatGridSourceSchema.safeParse(answer.data?.beat_grid_source).data)) {
      if (!isCurrent()) return sourceChanged;
      applyAutomaticTempo(trackId, cached);
      return { outcome: 'reused', grid: cached };
    }

    const parsed = wholeTrackBeatGridSchema.safeParse(answer.data?.whole_beat_grid);
    if (!parsed.success) return { outcome: 'failed', reason: 'The analyzer returned an invalid whole-track beat grid.' };
    const grid = parsed.data;
    if (before.bytes != null && grid.source.bytes !== before.bytes) {
      return { outcome: 'conflict', code: 'size', reason: `The library records ${before.bytes} bytes and the current stream has ${grid.source.bytes} bytes.` };
    }

    // The worker fingerprints the exact local copy it measured and rechecks a
    // shared path after inference. Playback verifies the same digest on air.
    const db = requireDb();
    const gridBlob = deflateRawSync(Buffer.from(JSON.stringify(grid)));
    const revision = randomUUID();
    const measuredAt = new Date().toISOString();
    const savedGrid = db.transaction(() => {
      if (!isCurrent()) return false;
      db.prepare(`INSERT INTO whole_track_beat_grids
        (track_id, revision, grid_json, grid_blob, encoding_version, status, source_bytes, model, model_sha256, measured_at)
        VALUES (?, ?, '{}', ?, 1, ?, ?, ?, ?, ?)
        ON CONFLICT(track_id) DO UPDATE SET revision = excluded.revision, grid_json = '{}',
          grid_blob = excluded.grid_blob, encoding_version = excluded.encoding_version,
          status = excluded.status, source_bytes = excluded.source_bytes, model = excluded.model,
          model_sha256 = excluded.model_sha256, measured_at = excluded.measured_at`)
        .run(trackId, revision, gridBlob, grid.status, grid.source.bytes, grid.model, grid.modelSha256, measuredAt);
      db.prepare('DELETE FROM stem_beats_cues WHERE track_id = ?').run(trackId);
      applyAutomaticTempo(trackId, grid);
      return true;
    }).immediate();
    if (savedGrid) requestBeatGridCoverageRefresh();
    const measuredDevice = answer.data?.beat_grid_device;
    const fallbackReason = answer.data?.beat_grid_fallback_reason;
    return savedGrid ? {
      outcome: 'measured', grid,
      ...(measuredDevice === 'cpu' || measuredDevice === 'gpu' ? { device: measuredDevice } : {}),
      ...(typeof fallbackReason === 'string' && fallbackReason ? { fallbackReason } : {}),
    } : sourceChanged;
  } finally {
    preparing = false;
  }
}


const stemBeatsCueSchema = z.object({
  sourceSeconds: z.number().min(0).max(1200),
  bpm: z.number().min(60).max(190),
  strength: z.number().nonnegative(),
  reason: z.enum(['opening', 'ending']),
  barNumber: z.number().int().nonnegative().optional(),
  timingSource: z.enum(['fitted-grid', 'opening-grid']),
  timingValidated: z.boolean().optional(),
  phraseBars: z.union([z.literal(8), z.literal(16)]).optional(),
  phraseStartSeconds: z.number().min(0).max(1200).optional(),
  phraseEndSeconds: z.number().min(0).max(1200).optional(),
});
const stemBeatsCuesSchema = z.object({
  incoming: z.array(stemBeatsCueSchema).max(8),
  outgoing: z.array(stemBeatsCueSchema).max(8),
});
// Existing cues still belong to the same recording and grid. Keep them usable
// until an operator explicitly refreshes them under the newer fitting policy.
const storedStemBeatsCuesSchema = stemBeatsCuesSchema.extend({ cuePolicy: z.union([z.literal(2), z.literal(3)]).optional() });

export function cachedStemBeatsCues(trackId: string) {
  if (!wholeBeatGridEnabled() || !getDb()) return null;
  const row = snapshot(trackId);
  const grid = savedGridFor(row);
  if (grid?.status !== 'ready' || !row?.revision || !row.hasCues) return null;
  const saved = requireDb().prepare(
    'SELECT cues_json FROM stem_beats_cues WHERE track_id = ? AND grid_revision = ? AND json_valid(cues_json)',
  ).pluck().get(trackId, row.revision);
  if (typeof saved !== 'string') return null;
  const parsed = storedStemBeatsCuesSchema.safeParse(JSON.parse(saved));
  return parsed.success ? { grid, revision: row.revision, cues: parsed.data } : null;
}

export function listStemBeatsCandidates() {
  if (!getDb()) return [];
  const rows = requireDb().prepare(`
    SELECT t.id, t.title, t.artist, t.album, t.bpm, t.genres, t.file_size AS bytes,
           t.file_path AS path, t.rowid AS rowId, g.revision, g.grid_json AS gridJson,
           g.grid_blob AS gridBlob, g.encoding_version AS encodingVersion, g.source_bytes AS sourceBytes,
           EXISTS(SELECT 1 FROM stem_beats_cues c WHERE c.track_id = t.id AND c.grid_revision = g.revision) AS hasCues,
           c.cues_json AS cuesJson
    FROM tracks t
    LEFT JOIN whole_track_beat_grids g ON g.track_id = t.id
    LEFT JOIN stem_beats_cues c ON c.track_id = t.id AND c.grid_revision = g.revision
    WHERE t.bpm BETWEEN 90 AND 180
    ORDER BY lower(coalesce(t.artist, '')), lower(coalesce(t.album, '')), lower(coalesce(t.title, ''))
  `).all() as Array<{
    id: string; title: string | null; artist: string | null; album: string | null;
    bpm: number; genres: string | null; bytes: number | null; path: string | null;
    rowId: number; revision: string | null; gridJson: string | null; gridBlob: Buffer | null;
    encodingVersion: number | null; sourceBytes: number | null; hasCues: number; cuesJson: string | null;
  }>;
  return rows.flatMap(row => {
    let genres: unknown;
    try { genres = row.genres ? JSON.parse(row.genres) : null; } catch { return []; }
    if (!stemBeatsDanceGenres(genres)) return [];
    const grid = savedGridFor(row);
    let cues: z.infer<typeof stemBeatsCuesSchema> | null = null;
    try {
      if (grid?.status === 'ready' && row.revision && row.cuesJson) {
        const parsed = storedStemBeatsCuesSchema.safeParse(JSON.parse(row.cuesJson));
        if (parsed.success) cues = parsed.data;
      }
    } catch { /* malformed cue evidence is unscanned */ }
    return [{
      id: row.id,
      title: row.title ?? '',
      artist: row.artist ?? '',
      album: row.album ?? '',
      scanned: cues !== null,
      incomingReady: (cues?.incoming.length ?? 0) > 0,
      outgoingReady: (cues?.outgoing.length ?? 0) > 0,
    }];
  });
}

type StemBeatsCuePreparation =
  | { outcome: 'measured' | 'reused'; cues: z.infer<typeof stemBeatsCuesSchema> }
  | Extract<Preparation, { outcome: 'conflict' }>
  | { outcome: 'missing' | 'unavailable' | 'failed'; reason: string };

export async function prepareStemBeatsCues(
  trackId: string,
  refresh = false,
  job: 'beat-grid' | 'pick-time-grid' = 'beat-grid',
  deadlineMs?: number,
): Promise<StemBeatsCuePreparation> {
  if (!wholeBeatGridEnabled()) return { outcome: 'unavailable', reason: 'Beat This is off.' };
  const transitions = settings.get().transitions;
  if (transitions.stemsEnabled === false || transitions.stemsStyle !== 'new-style' || transitions.newStyleStemBeats !== true) {
    return { outcome: 'unavailable', reason: 'New Style Stem Beats is off.' };
  }
  if (preparing) {
    prioritizeAnalyzerJob(job);
    return { outcome: 'conflict', code: 'grid-busy', reason: 'An analysis job is already preparing a grid or cues.' };
  }
  const before = snapshot(trackId);
  if (!before) return { outcome: 'missing', reason: 'This track is not in the library.' };
  const grid = savedGridFor(before);
  if (!grid || !before.revision) {
    return { outcome: 'conflict', code: 'changed', reason: 'Prepare a current whole-track beat grid first.' };
  }

  const dbNonce = getDbNonce();
  const revision = before.revision;
  const isCurrent = () => wholeBeatGridEnabled() && dbNonce === getDbNonce() && sameSnapshot(before, snapshot(trackId));
  preparing = true;
  if (!claimAnalyzerJob(job)) {
    preparing = false;
    return analyzerConflict();
  }
  try {
    const saved = requireDb().prepare(
      'SELECT cues_json FROM stem_beats_cues WHERE track_id = ? AND grid_revision = ?',
    ).pluck().get(trackId, revision);
    // Check the current raw stream as a same-size replacement can precede the library scan.
    if (!refresh && typeof saved === 'string') {
      const stored = storedStemBeatsCuesSchema.safeParse(JSON.parse(saved));
      if (stored.success) {
        const verified = await requestWholeBeatGrid(trackId, 'beat_grid_source', undefined, undefined, undefined, deadlineMs);
        if (verified?.status !== 'ok') return { outcome: 'failed', reason: 'Could not verify the current recording.' };
        return isCurrent() && sameSource(grid.source, beatGridSourceSchema.safeParse(verified.data?.beat_grid_source).data)
          ? { outcome: 'reused', cues: stored.data } : sourceChanged;
      }
    }

    const answer = await requestStemBeatsCues(trackId, grid, deadlineMs)
      .catch((error: unknown) => ({
        status: 'failed' as const,
        reason: error instanceof Error ? error.message : 'Unknown request error',
      }));
    const detail = answer?.reason?.replace(/https?:\/\/[^\s"'<>]+/gi, '[stream URL]')
      .replace(/\s+/g, ' ').trim().slice(0, 240);
    if (answer?.status === 'unavailable') {
      return { outcome: 'unavailable', reason: detail || 'Stem Beats cue fitting is unavailable on the analyzer.' };
    }
    if (answer?.status !== 'ok') {
      return { outcome: 'failed', reason: detail ? `Analyzer cue request failed: ${detail}` : 'Analyzer returned no successful cue result.' };
    }
    const parsed = stemBeatsCuesSchema.safeParse(answer?.data?.stem_beats_cues);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return { outcome: 'failed', reason: `Analyzer returned invalid cue data at ${issue?.path.join('.') || 'cue result'} (${issue?.code ?? 'invalid'}).` };
    }
    const duration = grid.durationMs / 1000;
    if (parsed.data.incoming.some(cue => cue.reason !== 'opening' || cue.sourceSeconds >= duration
        || (cue.phraseStartSeconds != null && cue.phraseStartSeconds > cue.sourceSeconds))
      || parsed.data.outgoing.some(cue => cue.reason !== 'ending' || cue.sourceSeconds < duration / 2
        || cue.phraseEndSeconds == null || cue.phraseEndSeconds <= cue.sourceSeconds
        || cue.phraseEndSeconds > duration + 0.001)) {
      return { outcome: 'failed', reason: 'Analyzer cue timing falls outside the saved grid or its phrase bounds.' };
    }
    const verified = await requestWholeBeatGrid(trackId, 'beat_grid_source', undefined, undefined, undefined, deadlineMs);
    if (verified?.status !== 'ok') return { outcome: 'failed', reason: 'Could not verify the current recording.' };
    if (!sameSource(grid.source, beatGridSourceSchema.safeParse(verified.data?.beat_grid_source).data)) return sourceChanged;
    const db = requireDb();
    const savedCues = db.transaction(() => {
      if (!isCurrent()) return false;
      db.prepare(`INSERT INTO stem_beats_cues (track_id, grid_revision, cues_json) VALUES (?, ?, ?)
        ON CONFLICT(track_id) DO UPDATE SET grid_revision = excluded.grid_revision, cues_json = excluded.cues_json`)
        .run(trackId, revision, JSON.stringify({ ...parsed.data, cuePolicy: 3 }));
      return true;
    }).immediate();
    return savedCues ? { outcome: 'measured', cues: parsed.data } : sourceChanged;
  } finally {
    preparing = false;
    releaseAnalyzerJob(job);
  }
}
