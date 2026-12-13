/** Prepare a source-verified Stem Beats clip for a held queue pair. */
import { copyFile, lstat, mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import { config } from '../config.js';
import * as settings from '../settings.js';
import { stemBeatsEnabled } from './regular-stem-mode.js';
import * as analyzer from '../music/analyzer.js';
import * as loudness from '../music/loudness.js';
import { planStemBeatsPair } from '../music/stem-beats-pair.js';
import { stemPreparationTiming, withStemBeatsWindows, type StemBeatsPreview, type StemPreparationTiming } from '../music/stem-beats-extraction.js';
import { bulkPassRunning } from '../music/tagger-lock.js';
import { separationInFlight } from './pick-stems.js';
import { renderStandsDown } from './pick-stems-policy.js';
import { HARD_DEADLINE_SEC } from './drain-policy.js';
import { clipSeamCues } from './stem-seam.js';
import { claimAnalyzerJob, releaseAnalyzerJob } from '../music/analyzer-job-slot.js';

type ReadyPair = Extract<ReturnType<typeof planStemBeatsPair>, { outcome: 'ready' }>;
type VocalSpacing = { startSec: number; endSec: number };

async function reviewedVocalSpacing(fingerprint: string, timing: ReadyPair['timing']): Promise<VocalSpacing | undefined> {
  try {
    const filename = path.join(config.stateDir, 'stembeats-vocal-spacing.json');
    const file = await lstat(filename);
    if (!file.isFile() || file.size > 64 * 1024) return;
    const review = JSON.parse(await readFile(filename, 'utf8'))?.[fingerprint];
    const startSec: unknown = review?.startSec;
    const endSec: unknown = review?.endSec;
    if (typeof startSec === 'number' && typeof endSec === 'number'
        && startSec >= timing.incomingEntryFrame / timing.sampleRate
        && endSec - startSec >= 1 && endSec <= timing.outgoingEndFrame / timing.sampleRate) return { startSec, endSec };
  } catch { /* No review applies to this evidence. */ }
}

export type StemBeatsPlayback = Pick<ReadyPair, 'timing' | 'tempo' | 'style' | 'brightness'> & {
  gainsDb: [number, number]; vocalSpacing?: VocalSpacing; evidenceFingerprint?: string; drumRampBeats?: 8;
};

export type StemBeatsTrack = loudness.LoudnessTrack & { title?: string | null; gainDb?: number };

export async function maybeRenderStemBeats(
  outgoing: StemBeatsTrack,
  incoming: StemBeatsTrack,
  remainingSec: number | null,
  log?: (kind: 'mix' | 'warn', message: string) => void,
  opts: {
    occurrence?: string;
    pairStillAdjacent?: () => boolean;
    outTrimEndSec?: number | null;
    outCueInSec?: number | null;
    inTrimStartSec?: number | null;
  } = {},
): Promise<{ clipPath: string; leadPath: string; entryPath: string; clipSec: number; outCueSec: number; inCueSec: number; preview: StemBeatsPreview; beatsPlayback: StemBeatsPlayback; prepTiming: StemPreparationTiming } | null> {
  if (!stemBeatsEnabled()
      || !settings.getEffectivePersona()?.djMode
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
  const deadlineMs = Date.now() + budgetMs;
  const plan = planStemBeatsPair(outgoing.id, incoming.id, opts.occurrence, true,
    { incomingTrimStartSec: opts.inTrimStartSec });
  if (plan.outcome !== 'ready') {
    const reason = {
      'missing-cues': 'one or both tracks have no prepared cues',
      'stale-cues': 'the saved cues could not be refreshed under the restored policy before the deadline',
      'no-cues': 'the prepared cues do not cover this direction',
      'tempo-rejected': 'the cue tempos are incompatible',
      'window-unavailable': 'no usable phrase windows fit this pair',
      unavailable: 'the pair is unavailable',
    }[plan.outcome];
    log?.('mix', `Stem Beats fallback: ${reason} for ${pairLabel}`);
    return null;
  }

  const cues = clipSeamCues({
    blendStartSec: plan.timing.outgoingStartSample / plan.timing.sampleRate,
    inCueSec: plan.timing.incomingResumeSample / plan.timing.sampleRate,
  });
  if (cues.outCueSec <= Math.max(10, (opts.outCueInSec ?? 0) + 1)
      || cues.outCueSec > (opts.outTrimEndSec ?? Infinity) || cues.inCueSec <= 1) {
    log?.('mix', `Stem Beats fallback: the splice conflicts with an existing cue or trim for ${pairLabel}`);
    return null;
  }

  const evidenceFingerprint = createHash('sha256').update(JSON.stringify({
    outgoing: plan.outgoing, incoming: plan.incoming, timing: plan.timing,
  })).digest('hex');
  const vocalSpacing = plan.style === 'short-exchange' && plan.brightness
    ? await reviewedVocalSpacing(evidenceFingerprint, plan.timing) : undefined;
  const outGainDb = typeof outgoing.gainDb === 'number' ? outgoing.gainDb : (await loudness.resolveGainDb(outgoing) ?? 0);
  const inGainDb = await loudness.resolveGainDb(incoming) ?? 0;
  const transitions = path.join(config.stateDir, 'transitions');
  await mkdir(transitions, { recursive: true, mode: 0o777 });
  const name = `stembeats-${randomBytes(16).toString('hex')}.wav`;
  const finalPath = path.join(transitions, name);
  const stagedPath = `${finalPath}.tmp`;
  const leadPath = finalPath.replace(/\.wav$/, '-lead.wav');
  const entryPath = finalPath.replace(/\.wav$/, '-entry.wav');
  if (!claimAnalyzerJob('pick-time-stems')) {
    log?.('warn', `Stem Beats fallback: analyzer slot unavailable for ${pairLabel}`);
    return null;
  }
  const started = performance.now();
  try {
    log?.('mix', `Stem Beats: extracting and rendering ${pairLabel}`);
    const result = await withStemBeatsWindows(plan, deadlineMs, async ({ outgoing: outWindow, incoming: inWindow }, evidenceCurrent) => {
      const output = path.join(path.dirname(outWindow.directory), 'audition.wav');
      const renderStarted = performance.now();
      const answer = await analyzer.requestStemBeatsAudition({
        timing: plan.timing,
        mix_style: plan.style,
        brightness: plan.brightness,
        vocal_spacing: vocalSpacing,
        outgoing: outWindow,
        incoming: inWindow,
        out_gain_db: outGainDb,
        in_gain_db: inGainDb,
        output,
      }, deadlineMs);
      const prepTiming = stemPreparationTiming({ outgoing: outWindow, incoming: inWindow }, performance.now() - renderStarted);
      const clip = answer?.data?.stem_beats_audition as { path?: unknown; clip_sec?: unknown; drum_ramp_beats?: unknown } | undefined;
      if (answer?.status !== 'ok' || clip?.path !== output || typeof clip.clip_sec !== 'number'
          || clip.clip_sec !== plan.timing.clipFrames / plan.timing.sampleRate || clip.clip_sec <= 2) {
        throw new Error(answer?.reason ?? 'Stem Beats audition render failed.');
      }
      await copyFile(output, stagedPath);
      await copyFile(path.join(path.dirname(output), 'lead.wav'), leadPath);
      await copyFile(path.join(path.dirname(output), 'entry.wav'), entryPath);
      if ((await stat(stagedPath)).size < 44) throw new Error('Stem Beats audition clip is empty.');
      if (!evidenceCurrent()) throw new Error('The Stem Beats plan changed or expired during rendering.');
      await rename(stagedPath, finalPath);
      const drumRampBeats = plan.style === 'short-exchange' && clip.drum_ramp_beats === 8 ? 8 as const : undefined;
      return {
        clipPath: finalPath, leadPath, entryPath, clipSec: clip.clip_sec, ...cues, prepTiming,
        beatsPlayback: {
          timing: plan.timing, tempo: plan.tempo, style: plan.style, brightness: plan.brightness,
          drumRampBeats, vocalSpacing, evidenceFingerprint, gainsDb: [outGainDb, inGainDb] as [number, number],
        },
        preview: {
          directory: path.dirname(outWindow.directory),
          outgoingTrackId: outgoing.id!, incomingTrackId: incoming.id!,
          outgoing: outWindow, incoming: inWindow,
        },
      };
    }, {
      retainOnSuccess: true,
      stillCurrent: () => stemBeatsEnabled() && opts.pairStillAdjacent?.() !== false,
    });
    const rampNote = result.beatsPlayback.drumRampBeats === 8 ? '; eight-beat incoming drum ramp' : '';
    log?.('mix', `Stem Beats render ready: ${pairLabel} (cues ${plan.outgoing.cue.sourceSeconds.toFixed(3)}s → ${plan.incoming.cue.sourceSeconds.toFixed(3)}s; ${((plan.timing.outgoingEndFrame - plan.timing.handoverFrame) / plan.timing.sampleRate).toFixed(1)}s outgoing after handover; ${result.clipSec.toFixed(1)}s clip; ${((performance.now() - started) / 1000).toFixed(1)}s prep${rampNote})`);
    return result;
  } catch (error) {
    await rm(stagedPath, { force: true }).catch(() => {});
    await Promise.all([finalPath, leadPath, entryPath].map(file => rm(file, { force: true }).catch(() => {})));
    log?.('warn', `Stem Beats fallback: render failed for ${pairLabel}: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  } finally {
    releaseAnalyzerJob('pick-time-stems');
  }
}
