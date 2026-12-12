import { setImmediate as yieldTurn, setTimeout as delay } from 'node:timers/promises';
import { probeListenerCount } from '../broadcast/listeners.js';
import { logEvent } from '../observability/events.js';
import * as settings from '../settings.js';
import { quietAfterMinutes, quietGateDecision, quietOnlyEnabled, type QuietState } from './analyze-quiet-pure.js';
import { isHeld, servedFilter } from './held-rows.js';
import { getDb, getDbNonce, getTrackLite } from './library-db.js';
import { compactLegacyWholeBeatGridRows, prepareStemBeatsCues, prepareWholeBeatGrid, wholeBeatGridEnabled } from './whole-beat-grid.js';
import { stemBeatsDanceGenres } from './stem-beats-eligibility.js';

// Size is the inexpensive staleness check. Preparation and playback still
// validate the complete source fingerprint before accepting a grid.
const currentGrid = `g.track_id IS NOT NULL AND (t.file_size IS NULL OR t.file_size = g.source_bytes)`;
const libraryRows = 'FROM tracks t LEFT JOIN whole_track_beat_grids g ON g.track_id = t.id';
type Counts = { total: number; whole: number; legacy: number; blendOutgoing: number };
let counts: Counts | null = null;
let countsExpire = 0;
let countsNonce = '';
let counting: Promise<void> | null = null;

type Backfill = {
  kind: 'beat-grid' | 'stem-beats-selection' | 'stem-beats';
  status: 'running' | 'cancelling' | 'cancelled' | 'complete' | 'failed';
  total: number;
  ready: number;
  sparse: number;
  skipped: number;
  failed: number;
  prepareCues: boolean;
  prepareBlend: boolean;
  cuesPrepared: number;
  noCues: number;
  cueSkipped: number;
  cueFailed: number;
  cueError: string | null;
  waiting: boolean;
  paused: boolean;
  device: 'cpu' | 'gpu' | null;
  fallbackReason: string | null;
  error: string | null;
};
let job: Backfill | null = null;

async function readBeatGridCounts() {
  const db = getDb();
  const nonce = getDbNonce();
  if (!db) return;
  const next: Counts = { total: 0, whole: 0, legacy: 0, blendOutgoing: 0 };
  const window = db.prepare('SELECT rowid FROM tracks WHERE rowid > ? ORDER BY rowid LIMIT 64').pluck();
  const tally = db.prepare(`SELECT count(*) AS total,
      count(CASE WHEN ${currentGrid} AND g.status = 'ready' THEN 1 END) AS whole,
      count(CASE WHEN ${currentGrid} AND g.status = 'ready' AND coalesce(t.duration_sec, 0) > 0
        AND coalesce(CASE WHEN json_valid(t.outro_json) THEN json_extract(t.outro_json, '$.startMs') END, 0) > 0
        AND json_extract(CASE WHEN json_valid(t.outro_json) THEN t.outro_json ELSE '{}' END, '$.startMs') < t.duration_sec * 1000
        THEN 1 END) AS blendOutgoing,
      count(CASE WHEN json_array_length(CASE WHEN json_valid(t.bars_json) THEN t.bars_json END) > 0
        OR json_array_length(CASE WHEN json_valid(t.outro_json) THEN t.outro_json END, '$.bars') > 0 THEN 1 END) AS legacy
      ${libraryRows} WHERE t.rowid > ? AND t.rowid <= ?`);
  let from = 0;
  for (;;) {
    await yieldTurn();
    if (db !== getDb() || nonce !== getDbNonce()) return;
    const to = (window.all(from) as number[]).at(-1);
    if (to == null) break;
    const chunk = tally.get(from, to) as Counts;
    next.total += chunk.total;
    next.whole += chunk.whole;
    next.legacy += chunk.legacy;
    next.blendOutgoing += chunk.blendOutgoing;
    compactLegacyWholeBeatGridRows(from, to);
    from = to;
  }
  counts = next;
  countsExpire = Date.now() + 60_000;
  countsNonce = nonce;
}

export function beatGridStatus() {
  if (getDb() && (countsNonce !== getDbNonce() || Date.now() >= countsExpire)) {
    counting ??= readBeatGridCounts()
      .catch(error => console.warn('[beat-grid] coverage count failed', error))
      .finally(() => { counting = null; });
  }
  const transitions = settings.get().transitions;
  const newStyle = transitions.stemsEnabled !== false && transitions.stemsStyle === 'new-style';
  return {
    enabled: wholeBeatGridEnabled(), paused: settings.get().audio.beatGridBackgroundPaused,
    pickTimeDevice: settings.get().audio.beatGridPickTimeDevice,
    prepareCues: newStyle && transitions.newStyleStemBeats === true,
    prepareBlend: newStyle && transitions.newStyleStemBlends === true,
    counts: countsNonce === getDbNonce() ? counts : null, job,
  };
}

export function pauseBeatGridBackfill(paused: boolean) {
  if (job?.status !== 'running') return false;
  job.paused = paused;
  return true;
}

export function stopBeatGridBackfill() {
  if (job?.status !== 'running') return false;
  job.status = 'cancelling';
  return true;
}

export function startBeatGridBackfill(
  limit: number,
  refresh: boolean,
  maintenanceRunning: () => boolean,
  selectedTrackIds?: readonly string[],
  refreshCues = false,
  log?: (kind: 'analyze' | 'warn', message: string) => void,
  cuesOnly = false,
) {
  if (job?.status === 'running' || job?.status === 'cancelling' || maintenanceRunning()) return false;
  const db = getDb();
  if (!db) return false;
  const nonce = getDbNonce();
  const selected = selectedTrackIds ? [...new Set(selectedTrackIds)] : null;
  const selectedScan = selected !== null;
  const prepareCues = settings.get().transitions.stemsEnabled !== false
    && settings.get().transitions.stemsStyle === 'new-style'
    && settings.get().transitions.newStyleStemBeats === true;
  const prepareBlend = settings.get().transitions.stemsEnabled !== false
    && settings.get().transitions.stemsStyle === 'new-style'
    && settings.get().transitions.newStyleStemBlends === true;
  if ((selectedScan || cuesOnly) && !prepareCues) return false;
  const cueMissing = `(${currentGrid}) AND g.status = 'ready'
    AND NOT EXISTS(SELECT 1 FROM stem_beats_cues c WHERE c.track_id = t.id AND c.grid_revision = g.revision)`;
  const gridEligible = cuesOnly ? '0' : refresh ? 'g.track_id IS NOT NULL' :
    `NOT coalesce((${currentGrid}) AND g.status IN ('ready', 'sparse'), 0)`;
  const cueEligible = prepareCues ? (cuesOnly && refreshCues
    ? `(${currentGrid}) AND g.status = 'ready'`
    : cueMissing) : '0';
  const eligible = `(${gridEligible}) OR (${cueEligible})`;
  const run: Backfill = {
    kind: cuesOnly ? 'stem-beats' : selectedScan ? 'stem-beats-selection' : 'beat-grid',
    status: 'running', total: 0, ready: 0, sparse: 0, skipped: 0, failed: 0,
    prepareCues, prepareBlend, cuesPrepared: 0, noCues: 0, cueSkipped: 0, cueFailed: 0, cueError: null,
    waiting: false, paused: false, device: null, fallbackReason: null, error: null,
  };
  job = run;
  void (async () => {
    let quiet: QuietState = { quietSince: null };
    let cueAnalyzerUnavailable = false;
    try {
      const window = db.prepare(`SELECT t.rowid, t.id, (${eligible}) AS eligible,
          (${gridEligible}) AS gridEligible, (${cueEligible}) AS cueEligible
        ${libraryRows} WHERE t.rowid > ? ORDER BY t.rowid LIMIT 64`);
      const trackNames = db.prepare('SELECT title, artist FROM tracks WHERE id = ?');
      const served = servedFilter();
      const ids: string[] = [];
      if (selected) {
        for (const chunk of Array.from({ length: Math.ceil(selected.length / 500) }, (_, i) => selected.slice(i * 500, i * 500 + 500))) {
          if (db !== getDb() || nonce !== getDbNonce()) throw new Error('The library changed.');
          if (!chunk.length) continue;
          const placeholders = chunk.map(() => '?').join(',');
          const found = db.prepare(`SELECT id FROM tracks WHERE id IN (${placeholders})`).pluck().all(...chunk) as string[];
          ids.push(...found.filter(id => !served || served(id)));
        }
      } else {
        let from = 0;
        while (run.status === 'running' && (limit === 0 || ids.length < limit)) {
          await yieldTurn();
          if (db !== getDb() || nonce !== getDbNonce()) throw new Error('The library changed.');
          const rows = window.all(from) as { rowid: number; id: string; eligible: number | null; gridEligible: number | null; cueEligible: number | null }[];
          if (!rows.length) break;
          from = rows[rows.length - 1].rowid;
          for (const row of rows) {
            if (!row.eligible || (served && !served(row.id))) continue;
            if (row.gridEligible || !row.cueEligible) {
              ids.push(row.id);
              continue;
            }
            const info = getTrackLite(row.id);
            if (info?.bpm != null && info.bpm >= 90 && info.bpm <= 180 && stemBeatsDanceGenres(info.genres)) ids.push(row.id);
          }
        }
      }
      if (!selected && limit > 0) ids.length = Math.min(ids.length, limit);
      run.total = ids.length;
      log?.('analyze', `${cuesOnly ? 'Stem Beats cue preparation' : selectedScan ? 'Selected transition prep' : 'Transition-data backfill'}: ${run.total} track(s)${prepareCues && !cuesOnly ? ' with Stem Beats cue preparation' : ''}${prepareBlend && !cuesOnly ? ' with Stem Blend grid support' : ''}`);
      for (const id of ids) {
        while (run.status === 'running') {
          if (db !== getDb() || nonce !== getDbNonce() || !wholeBeatGridEnabled()) {
            throw new Error('The library or Beat This configuration changed.');
          }
          const audio = settings.get().audio;
          const enabled = quietOnlyEnabled(process.env.ANALYZE_QUIET_ONLY, audio);
          const count = enabled ? await probeListenerCount() : null;
          const decision = quietGateDecision(quiet, { enabled, count, now: Date.now(), quietAfterMs: quietAfterMinutes(audio) * 60_000 });
          quiet = decision.state;
          run.waiting = run.paused || !decision.proceed || maintenanceRunning();
          if (run.waiting) { await delay(1500); continue; }
          if (run.status !== 'running') break;
          if (isHeld(id)) { run.skipped++; break; }
          const track = trackNames.get(id) as { title: string | null; artist: string | null } | undefined;
          const label = [track?.title, track?.artist].filter(Boolean).join(' — ') || id;
          const started = performance.now();
          if (cuesOnly) {
            if (settings.get().transitions.stemsEnabled === false
                || settings.get().transitions.stemsStyle !== 'new-style'
                || settings.get().transitions.newStyleStemBeats !== true) {
              throw new Error('New Style Stem Beats was turned off.');
            }
            const info = getTrackLite(id);
            if (info?.bpm == null || info.bpm < 90 || info.bpm > 180 || !stemBeatsDanceGenres(info.genres)) {
              run.cueSkipped++; run.skipped++;
              log?.('analyze', `Stem Beats cue prep skipped for ${label}: not eligible`);
              break;
            }
            if (cueAnalyzerUnavailable) {
              run.cueSkipped++; run.skipped++;
              break;
            }
            let cues: Awaited<ReturnType<typeof prepareStemBeatsCues>>;
            log?.('analyze', `Stem Beats cues: preparing ${label}`);
            do {
              cues = await prepareStemBeatsCues(id, refreshCues)
                .catch(() => ({ outcome: 'failed' as const, reason: 'Cue analysis request failed.' }));
              if (cues.outcome !== 'conflict' || !/busy with pick-time|already preparing a grid or cues|reserved for a pick-time grid upgrade/i.test(cues.reason)) break;
              run.waiting = true;
              await delay(1500);
            } while (run.status === 'running');
            run.waiting = false;
            if (run.status !== 'running' && cues.outcome === 'conflict') break;
            if (cues.outcome === 'measured' || cues.outcome === 'reused') {
              const incoming = cues.cues.incoming.length;
              const outgoing = cues.cues.outgoing.length;
              if (incoming || outgoing) { run.cuesPrepared++; run.ready++; }
              else { run.noCues++; run.sparse++; }
              log?.('analyze', incoming || outgoing
                ? `Stem Beats cues ready for ${label} (${incoming} incoming, ${outgoing} outgoing)`
                : `Stem Beats cue scan found no cues for ${label}`);
            } else if (cues.outcome === 'missing' || cues.outcome === 'conflict') {
              run.cueSkipped++; run.skipped++;
              log?.('analyze', `Stem Beats cue prep skipped for ${label}${'reason' in cues ? `: ${cues.reason}` : ''}`);
            } else {
              run.cueFailed++; run.failed++;
              if (cues.outcome === 'unavailable') {
                cueAnalyzerUnavailable = true;
                run.cueError = cues.reason;
              }
              log?.('warn', `Stem Beats cue prep ${cues.outcome} for ${label}${'reason' in cues ? `: ${cues.reason}` : ''}`);
            }
            logEvent('stemBeats.backfillCues', {
              trackId: id, elapsedMs: Math.round(performance.now() - started), outcome: cues.outcome,
              incoming: 'cues' in cues ? cues.cues.incoming.length : null,
              outgoing: 'cues' in cues ? cues.cues.outgoing.length : null,
              reason: 'reason' in cues ? cues.reason : null,
            });
            if (run.status === 'running') await delay(1600);
            break;
          }
          log?.('analyze', `Whole-track beat grid: preparing ${label}`);
          const result = await prepareWholeBeatGrid(id, 'gpu', selectedScan ? false : refresh).catch(() => ({ outcome: 'failed' as const, reason: 'Analysis request failed.' }));
          if (result.outcome === 'conflict' && /already preparing a grid or cues|busy with pick-time stem separation|reserved for a pick-time grid upgrade|busy with another analysis job/i.test(result.reason)) {
            run.waiting = true;
            await delay(1500);
            continue;
          }
          log?.(result.outcome === 'failed' || result.outcome === 'unavailable' ? 'warn' : 'analyze',
            result.outcome === 'measured' || result.outcome === 'reused'
              ? `Whole-track beat grid ${result.grid.status} for ${label}${'device' in result && result.device ? ` (${result.device})` : ''}`
              : `Whole-track beat grid ${result.outcome} for ${label}${'reason' in result ? `: ${result.reason}` : ''}`);
          if (result.outcome === 'unavailable') throw new Error(result.reason);
          if (result.outcome === 'measured') {
            if (result.grid.status === 'ready') run.ready++;
            else run.sparse++;
            run.device = result.device ?? null;
            run.fallbackReason = result.fallbackReason ?? null;
          } else if (result.outcome === 'reused') {
            if (selectedScan && result.grid.status === 'ready') run.ready++;
            else run.skipped++;
          } else if (result.outcome === 'missing') run.skipped++;
          else run.failed++;
          if ((result.outcome === 'measured' || result.outcome === 'reused') && result.grid.status === 'ready' && prepareCues) {
            const info = getTrackLite(id);
            if (info?.bpm == null || info.bpm < 90 || info.bpm > 180 || !stemBeatsDanceGenres(info.genres)) {
              run.cueSkipped++;
            } else if (settings.get().transitions.stemsEnabled === false
              || settings.get().transitions.stemsStyle !== 'new-style'
              || settings.get().transitions.newStyleStemBeats !== true) {
              run.cueSkipped++;
            } else if (cueAnalyzerUnavailable) {
              run.cueSkipped++;
            } else {
              const cuesStarted = performance.now();
              log?.('analyze', `Stem Beats cues: preparing ${label}`);
              let cues: Awaited<ReturnType<typeof prepareStemBeatsCues>>;
              do {
                cues = await prepareStemBeatsCues(id, selectedScan && refreshCues)
                  .catch(() => ({ outcome: 'failed' as const, reason: 'Cue analysis request failed.' }));
                if (cues.outcome !== 'conflict' || !/busy with pick-time|already preparing a grid or cues|reserved for a pick-time grid upgrade/i.test(cues.reason)) break;
                run.waiting = true;
                await delay(1500);
              } while (run.status === 'running');
              run.waiting = false;
              if (run.status !== 'running' && cues.outcome === 'conflict') {
                // The user stopped the job while it waited for the analyzer;
                // this is unfinished cue work, not a failed cue measurement.
              } else if (cues.outcome === 'measured' || cues.outcome === 'reused') {
                if (cues.cues.incoming.length || cues.cues.outgoing.length) run.cuesPrepared++;
                else run.noCues++;
              } else if (cues.outcome === 'unavailable') {
                cueAnalyzerUnavailable = true;
                run.cueError = cues.reason;
                run.cueFailed++;
              } else {
                run.cueFailed++;
              }
              if (cues.outcome === 'measured' || cues.outcome === 'reused') {
                const incoming = cues.cues.incoming.length;
                const outgoing = cues.cues.outgoing.length;
                log?.('analyze', incoming || outgoing
                  ? `Stem Beats cues ready for ${label} (${incoming} incoming, ${outgoing} outgoing)`
                  : `Stem Beats cue scan found no cues for ${label}`);
              } else if (run.status === 'running') {
                log?.('warn', `Stem Beats cue prep ${cues.outcome} for ${label}${'reason' in cues ? `: ${cues.reason}` : ''}`);
              }
              logEvent('stemBeats.backfillCues', {
                trackId: id, elapsedMs: Math.round(performance.now() - cuesStarted),
                outcome: cues.outcome,
                incoming: 'cues' in cues ? cues.cues.incoming.length : null,
                outgoing: 'cues' in cues ? cues.cues.outgoing.length : null,
                reason: 'reason' in cues ? cues.reason : null,
              });
            }
          }
          logEvent('beatGrid.backfillTrack', {
            trackId: id, elapsedMs: Math.round(performance.now() - started), outcome: result.outcome,
            device: 'device' in result ? result.device : null,
            fallbackReason: 'fallbackReason' in result ? result.fallbackReason : null,
            reason: 'reason' in result ? result.reason : null,
          });
          // Give the now-playing watcher a chance to claim the slot.
          if (run.status === 'running') await delay(1600);
          break;
        }
        if (run.status !== 'running') break;
      }
      const cancelled = run.status === 'cancelling';
      run.status = cancelled ? 'cancelled' : 'complete';
      log?.('analyze', run.kind === 'stem-beats'
        ? `Stem Beats cue job ${run.status}: ${run.cuesPrepared} cue-ready, ${run.noCues} no cues, ${run.cueSkipped} skipped, ${run.cueFailed} failed`
        : `Transition-data job ${run.status}: ${run.ready} grids ready, ${run.sparse} sparse, ${run.skipped} skipped, ${run.failed} failed${run.prepareCues ? `; Stem Beats cues ${run.cuesPrepared} ready, ${run.noCues} empty, ${run.cueSkipped} skipped, ${run.cueFailed} failed` : ''}${run.prepareBlend ? '; Stem Blend timing uses the shared whole-track grids and saved acoustic outro cues' : ''}`);
    } catch (error) {
      run.status = 'failed';
      run.error = error instanceof Error ? error.message : 'Library preparation failed.';
      log?.('warn', `${run.kind === 'stem-beats' ? 'Stem Beats cue' : 'Transition-data'} job failed: ${run.error}`);
    } finally {
      run.waiting = false;
      countsExpire = 0;
    }
  })();
  return true;
}
