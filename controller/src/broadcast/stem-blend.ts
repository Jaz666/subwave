// Render cache-hit stem transitions and return outgoing/incoming cue points shifted by the
// seam overlap. Any miss or failure returns null for the normal pair-aware crossfade.
// docs/stem-transitions-research.md.

import path from 'node:path';
import { readdir, stat, unlink } from 'node:fs/promises';
import { config } from '../config.js';
import * as settings from '../settings.js';
import { regularStemBlendsEnabled } from './regular-stem-mode.js';
import * as analyzer from '../music/analyzer.js';
import * as db from '../music/library-db.js';
import * as library from '../music/library.js';
import * as mix from '../music/mix.js';
import * as loudness from '../music/loudness.js';
import * as stemCache from '../music/stem-cache.js';
import { cachedWholeBeatGrid } from '../music/whole-beat-grid.js';
import { bulkPassRunning } from '../music/tagger-lock.js';
import { separationInFlight } from './pick-stems.js';
import { renderStandsDown } from './pick-stems-policy.js';
import { HARD_DEADLINE_SEC } from './drain-policy.js';
import { CLIP_SEAM_CROSS_SEC, clipSeamCues, type ClipSeamCues } from './stem-seam.js';
import { claimAnalyzerJob, releaseAnalyzerJob } from '../music/analyzer-job-slot.js';

// Cross length at the two clip seams (X→clip, clip→Y); the overlap arithmetic
// lives with it in broadcast/stem-seam.ts.
export { CLIP_SEAM_CROSS_SEC };

function medianGridBpm(
  beatsMs: readonly number[], startMs: number, endMs: number, edge: 'head' | 'tail',
): number | null {
  const covered = beatsMs.filter(at => at >= startMs && at <= endMs);
  const beats = edge === 'head' ? covered.slice(0, 33) : covered.slice(-33);
  const intervals = beats.slice(1).map((at, i) => at - beats[i])
    .filter(ms => ms >= 200 && ms <= 3000).sort((a, b) => a - b);
  if (intervals.length < 4) return null;
  const middle = Math.floor(intervals.length / 2);
  const beatMs = intervals.length % 2
    ? intervals[middle]
    : (intervals[middle - 1] + intervals[middle]) / 2;
  return 60_000 / beatMs;
}

// Only identity fields and loudness inputs are read here.
export type BlendTrack = loudness.LoudnessTrack & {
  title?: string | null;
  gainDb?: number;
};

interface BlendPlan extends ClipSeamCues {
  clipPath: string;
  clipSec: number;
}

function transitionsDir(): string {
  return path.join(config.stateDir, 'transitions');
}

// bars/outro/lufs are never on the slim track objects, so they resolve from
// library.db here. The outgoing `outro` comes from library.get()'s projection,
// the one place music/tail-levels.ts applies transitions.tailFromCurve, so the
// blend reads the same tail level readings (`startMs`, `lufs`) as the queue's
// ending, exit canvas and audible-end cut. Off, that projection is the stored
// outro, so a blend reads exactly what it did.
export function blendSides(outId: string, inId: string) {
  const out = db.getTrack(outId);
  const inn = db.getTrack(inId);
  if (!out || !inn) return null;
  return { out: { ...out, outro: library.get(outId)?.outro ?? out.outro }, inn };
}

export async function maybeRenderBlend(
  outTrack: BlendTrack,
  inTrack: BlendTrack,
  remainingSec: number | null,
  opts: {
    outCapped?: boolean;
    outTrimEndSec?: number | null;
    inHeadTrimmed?: boolean;
    log?: (message: string) => void;
  } = {},
): Promise<BlendPlan | null> {
  const miss = (reason: string): null => {
    opts.log?.(`Regular Stem Blend fallback: ${reason}`);
    return null;
  };
  const s = settings.get();
  if (!regularStemBlendsEnabled()) return null;
  if (s?.transitions?.pairDrain === false) return miss('pair drain is disabled');
  if (!settings.getEffectivePersona()?.djMode) return miss('DJ mode is disabled');
  if (!outTrack?.id || !inTrack?.id) return miss('track identity is missing');
  if (opts.outCapped) return miss('the outgoing track is capped or cut at a show boundary');
  // Dead-air trim veto (music/silence-trim.ts). The incoming head is
  // unconditional: the clip is rendered from the successor's head window starting
  // at zero, so a trimmed leading blank would be baked into the seam.
  if (opts.inHeadTrimmed) return miss('the incoming head has a silence trim');
  // A bulk pass holds the single-flight analyzer worker for minutes; a render would
  // only time out behind it. The pidfile is that pass's own lock.
  if (bulkPassRunning()) return miss('a library analysis pass is running');

  const sides = blendSides(outTrack.id, inTrack.id);
  if (!sides) return miss('library analysis is missing');
  const { out, inn } = sides;
  const outGrid = cachedWholeBeatGrid(outTrack.id);
  const inGrid = cachedWholeBeatGrid(inTrack.id);
  if (!outGrid || !inGrid) return miss('current whole-track beat grids are missing');
  if (!out.outro || !out.durationSec) return miss('the outgoing natural outro cue is missing');
  if (inGrid.downbeatsMs.length < 7) return miss('the incoming grid has fewer than seven measured bar markers');
  // Stem Blend retains its natural outro cue. Whole-track Beat This downbeats
  // supply the alignment markers; old window grids may be stale or too short.
  if (!Number.isFinite(out.outro.startMs) || out.outro.startMs <= 0) return miss('the outgoing outro cue is invalid');
  // A blend starts before the wind-down and must finish before a silence trim.
  if (opts.outTrimEndSec != null && opts.outTrimEndSec <= out.outro.startMs / 1000) return miss('the outgoing silence trim cuts the blend region');
  // Preserve the regular blend's 3% tempo gate, comparing the actual grid
  // near each transition edge and folding clean half/double time.
  const outBpm = medianGridBpm(outGrid.beatsMs, 0, out.outro.startMs, 'tail');
  const inBpm = medianGridBpm(inGrid.beatsMs, 0, inGrid.durationMs, 'head');
  if (outBpm == null || inBpm == null) return miss('shared-grid tempo is unavailable near a transition edge');
  const tempo = mix.tempoMatch(outBpm, inBpm);
  if (!tempo || tempo.share > mix.TEMPO_LOCKED_SHARE) {
    return miss(`shared-grid tempo exceeds the 3% gate (${outBpm.toFixed(1)} vs ${inBpm.toFixed(1)} BPM)`);
  }
  // Cache-hit-only: both windows must already be separated.
  const [haveTail, haveHead] = await Promise.all([
    stemCache.hasWindow(outTrack.id, 'tail'),
    stemCache.hasWindow(inTrack.id, 'head'),
  ]);
  if (!haveTail || !haveHead) return miss('source-matched separated tail or head stems are missing');
  // A pick-time separation (broadcast/pick-stems.ts) holds a worker for a
  // minute or more. Only a cache hit gets this far, so this costs exactly the
  // seams that would have blended; with one worker the render would lose the
  // blend anyway, after holding the sender for its whole budget, and a spare
  // pool member serves it at once (pick-stems-policy.ts renderStandsDown).
  if (renderStandsDown({
    separating: separationInFlight(),
    backend: analyzer.backendLabel(),
    concurrency: config.analyzer.concurrency,
    sidecarConcurrency: analyzer.sidecarConcurrency(),
  })) return miss('another pick-time separation is using the analyzer');

  // The render must lose the race to the drain's hard fallback, so it gets the
  // window to the hard deadline minus a write/stamp margin, capped by the render
  // budget. An unknown clock vetoes outright: the sender is blocked while it runs.
  if (remainingSec == null) return miss('the handoff clock is unknown');
  const windowMs = Math.floor((remainingSec - HARD_DEADLINE_SEC - 5) * 1000);
  if (windowMs < 3000) return miss('the render deadline is too close');
  const timeoutMs = Math.min(config.analyzer.renderTimeoutMs, windowMs);

  // Level match (#1240). The clip carries no liq_amplify of its own, so the render
  // bakes in the same dB the station would apply to each side — resolved through
  // music/loudness.ts, never re-derived from the analyzer's LUFS (which ignores
  // ReplayGain tags and both caps). Resolving the incoming side here also caches
  // its ReplayGain answer onto the track object for its own drain.
  const outGainDb = typeof outTrack.gainDb === 'number'
    ? outTrack.gainDb
    : await loudness.resolveGainDb(outTrack);
  const inGainDb = await loudness.resolveGainDb(inTrack);

  // Whole-grid backfills and pick-time stem jobs share one analyzer slot.
  // Reserve it for the request so background work cannot overlap this render.
  if (!claimAnalyzerJob('pick-time-stems')) return miss('the analyzer is reserved for a pick-time grid upgrade or another job');
  let result: Awaited<ReturnType<typeof analyzer.renderTransition>>;
  try {
    result = await analyzer.renderTransition({
      out: {
        stems_dir: stemCache.dirFor(outTrack.id),
        // Advisory only: the worker aligns the tail window from the stems' own
        // tail-meta.json, and treats stems without that sidecar as a cache miss.
        duration_s: out.durationSec,
        outro: {
          start_ms: out.outro.startMs,
          bars: outGrid.downbeatsMs,
          lufs: out.outro.lufs ?? null,
        },
        // gain_db is what the worker uses; lufs stays on the wire so an older
        // analyzer image still renders.
        gain_db: outGainDb,
        lufs: out.loudnessLufs ?? null,
      },
      in: {
        stems_dir: stemCache.dirFor(inTrack.id),
        bars: inGrid.downbeatsMs,
        gain_db: inGainDb,
        lufs: inn.loudnessLufs ?? null,
      },
      out_dir: transitionsDir(),
      clip_name: `${path.basename(String(outTrack.id))}-${path.basename(String(inTrack.id))}.wav`,
      target_lufs: s?.loudness?.targetLufs ?? -14,
    }, { timeoutMs });
  } finally {
    releaseAnalyzerJob('pick-time-stems');
  }
  if (!result) return miss('the analyzer could not find a usable window in the cached stems');

  // The worker's points are where the clip starts and ends; the stamped cues
  // sit one seam overlap outside them so each crossfade mixes the same instant
  // of the music on both sides (broadcast/stem-seam.ts).
  const cues = clipSeamCues(result);
  // Cue points must sit inside their tracks and leave real audio either side.
  if (!(result.blendStartSec > 10 && cues.outCueSec < out.durationSec)) return miss('the rendered outgoing cue falls outside the track');
  if (!(result.inCueSec > 1 && result.clipSec > 2)) return miss('the rendered incoming cue or clip is too short');
  // cue_outs arbitrate as earliest-wins, so a trimmed end before the extended
  // cue would cut X before the seam overlap (or the clip's source region) plays.
  if (opts.outTrimEndSec != null && opts.outTrimEndSec < cues.outCueSec) return miss('the rendered outgoing cue falls after the silence trim');
  return {
    clipPath: result.path,
    ...cues,
    clipSec: result.clipSec,
  };
}

// Age sweep for orphaned clips. Age alone is not proof: a clip can out-age the
// window behind a long track, so `keep` (queue.pendingClipPaths()) is skipped
// regardless of age.
export async function cleanupOldClips(
  keep: Set<string> = new Set(),
  maxAgeMs = 60 * 60 * 1000,
): Promise<number> {
  let removed = 0;
  try {
    const dir = transitionsDir();
    const now = Date.now();
    for (const f of await readdir(dir)) {
      if (keep.has(f)) continue; // queued for a seam that hasn't aired yet
      try {
        const p = path.join(dir, f);
        const st = await stat(p);
        if (st.isFile() && now - st.mtimeMs > maxAgeMs) {
          await unlink(p);
          removed += 1;
        }
      } catch { /* file vanished mid-sweep */ }
    }
  } catch { /* no transitions dir yet */ }
  return removed;
}
