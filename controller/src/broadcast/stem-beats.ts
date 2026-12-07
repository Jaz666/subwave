/** Prepare a source-verified Stem Beats clip for a held queue pair. */
import { copyFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { config } from '../config.js';
import * as settings from '../settings.js';
import { stemBeatsEnabled } from './regular-stem-mode.js';
import * as analyzer from '../music/analyzer.js';
import * as loudness from '../music/loudness.js';
import { planStemBeatsPair } from '../music/stem-beats-pair.js';
import { withStemBeatsWindows, type StemBeatsPreview } from '../music/stem-beats-extraction.js';
import { bulkPassRunning } from '../music/tagger-lock.js';
import { separationInFlight } from './pick-stems.js';
import { renderStandsDown } from './pick-stems-policy.js';
import { HARD_DEADLINE_SEC } from './drain-policy.js';
import { clipSeamCues } from './stem-seam.js';
import { claimAnalyzerJob, releaseAnalyzerJob } from '../music/analyzer-job-slot.js';

export type StemBeatsTrack = loudness.LoudnessTrack & { title?: string | null; gainDb?: number };

export async function maybeRenderStemBeats(
  outgoing: StemBeatsTrack,
  incoming: StemBeatsTrack,
  remainingSec: number | null,
  log?: (kind: 'mix' | 'warn', message: string) => void,
): Promise<{ clipPath: string; clipSec: number; outCueSec: number; inCueSec: number; preview: StemBeatsPreview } | null> {
  const s = settings.get();
  if (!stemBeatsEnabled()
      || s.transitions.pairDrain === false || !settings.getEffectivePersona()?.djMode
      || !outgoing.id || !incoming.id || remainingSec == null || bulkPassRunning()) return null;
  const pairLabel = `${outgoing.title || outgoing.id} → ${incoming.title || incoming.id}`;
  if (renderStandsDown({
    separating: separationInFlight(), backend: analyzer.backendLabel(),
    concurrency: config.analyzer.concurrency, sidecarConcurrency: analyzer.sidecarConcurrency(),
  })) {
    log?.('warn', `Stem Beats fallback: analyzer is busy for ${pairLabel}`);
    return null;
  }
  const budgetMs = Math.min(240_000, Math.floor((remainingSec - HARD_DEADLINE_SEC - 5) * 1000));
  if (budgetMs < 20_000) {
    log?.('warn', `Stem Beats fallback: not enough time to render ${pairLabel}`);
    return null;
  }
  const plan = planStemBeatsPair(outgoing.id, incoming.id);
  if (plan.outcome !== 'ready') {
    const reason = {
      'missing-cues': 'one or both tracks have no prepared cues',
      'no-cues': 'the prepared cues do not cover this direction',
      'tempo-rejected': 'the cue tempos are incompatible',
      'window-unavailable': 'no usable phrase windows fit this pair',
      unavailable: 'the pair is unavailable',
    }[plan.outcome];
    log?.('mix', `Stem Beats fallback: ${reason} for ${pairLabel}`);
    return null;
  }

  const outGainDb = typeof outgoing.gainDb === 'number' ? outgoing.gainDb : (await loudness.resolveGainDb(outgoing) ?? 0);
  const inGainDb = await loudness.resolveGainDb(incoming) ?? 0;
  const transitions = path.join(config.stateDir, 'transitions');
  await mkdir(transitions, { recursive: true, mode: 0o777 });
  const name = `stembeats-${randomBytes(16).toString('hex')}.wav`;
  const finalPath = path.join(transitions, name);
  const stagedPath = `${finalPath}.tmp`;
  const deadlineMs = Date.now() + budgetMs;
  if (!claimAnalyzerJob('pick-time-stems')) {
    log?.('warn', `Stem Beats fallback: analyzer slot unavailable for ${pairLabel}`);
    return null;
  }
  const started = performance.now();
  log?.('mix', `Stem Beats: extracting and rendering ${pairLabel}`);
  try {
    const result = await withStemBeatsWindows(plan, deadlineMs, async ({ outgoing: outWindow, incoming: inWindow }) => {
      const timeoutMs = Math.max(1, Math.min(120_000, deadlineMs - Date.now()));
      const output = path.join(path.dirname(outWindow.directory), 'audition.wav');
      const answer = await analyzer.requestStemBeatsAudition({
        timing: plan.timing,
        outgoing: outWindow,
        incoming: inWindow,
        out_gain_db: outGainDb,
        in_gain_db: inGainDb,
        output,
      }, timeoutMs);
      const clip = answer?.data?.stem_beats_audition as { path?: unknown; clip_sec?: unknown } | undefined;
      if (answer?.status !== 'ok' || clip?.path !== output || typeof clip.clip_sec !== 'number'
          || !Number.isFinite(clip.clip_sec) || clip.clip_sec <= 2) {
        throw new Error(answer?.reason ?? 'Stem Beats audition render failed.');
      }
      const cues = clipSeamCues({
        blendStartSec: plan.timing.outgoingStartSample / plan.timing.sampleRate,
        inCueSec: plan.timing.incomingResumeSample / plan.timing.sampleRate,
      });
      if (!(cues.outCueSec > 10 && cues.inCueSec > 1)) {
        throw new Error('Stem Beats clip seams fall outside the source tracks.');
      }
      await copyFile(output, stagedPath);
      if ((await stat(stagedPath)).size < 44) throw new Error('Stem Beats audition clip is empty.');
      await rename(stagedPath, finalPath);
      return {
        clipPath: finalPath, clipSec: clip.clip_sec, ...cues,
        preview: {
          directory: path.dirname(outWindow.directory),
          outgoingTrackId: outgoing.id!, incomingTrackId: incoming.id!,
          outgoing: outWindow, incoming: inWindow,
        },
      };
    }, { retainOnSuccess: true });
    log?.('mix', `Stem Beats render ready: ${pairLabel} (${result.clipSec.toFixed(1)}s; ${((performance.now() - started) / 1000).toFixed(1)}s prep)`);
    return result;
  } catch (error) {
    await rm(stagedPath, { force: true }).catch(() => {});
    await rm(finalPath, { force: true }).catch(() => {});
    log?.('warn', `Stem Beats fallback: render failed for ${pairLabel}: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  } finally {
    releaseAnalyzerJob('pick-time-stems');
  }
}
