import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { beatGridSourceSchema } from '../schemas/beat-grid.js';
import { requestStemBeatsWindow, type StemBeatsWindowRequest } from './analyzer.js';
import * as stemCache from './stem-cache.js';
import { STEM_NAMES } from './stem-cache.js';
import type { planStemBeatsPair } from './stem-beats-pair.js';
import { cachedStemBeatsCues } from './whole-beat-grid.js';

type PairPlan = Extract<ReturnType<typeof planStemBeatsPair>, { outcome: 'ready' }>;
const WindowEvidence = z.object({
  side: z.enum(['head', 'tail']),
  startSample: z.number().int().nonnegative(),
  endSample: z.number().int().positive(),
  sampleRate: z.literal(44100),
  model: z.string().min(1),
  source: beatGridSourceSchema,
  sourceMs: z.number().nonnegative().optional(),
  extractionMs: z.number().nonnegative().optional(),
});
export type StemBeatsWindowEvidence = z.infer<typeof WindowEvidence> & { directory: string };
export type StemBeatsPreview = {
  directory: string;
  outgoingTrackId: string;
  incomingTrackId: string;
  outgoing: StemBeatsWindowEvidence;
  incoming: StemBeatsWindowEvidence;
};

let extracting = false;
const PREVIEW_MARKER = '.stem-beats-preview.json';
export const STEM_BEATS_PREVIEW_RETENTION_MS = 30 * 60_000;
const activeDirectories = new Set<string>();

async function ensureRealPath(pathname: string): Promise<void> {
  const parsed = path.parse(pathname);
  let current = parsed.root;
  for (const segment of pathname.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    const info = await lstat(current).catch(() => null);
    if (info?.isSymbolicLink() || (info && !info.isDirectory())) throw new Error('Stem Beats work path is not a real directory.');
    if (!info) await mkdir(current).catch(error => {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    });
  }
}

async function sweepExpired(root: string): Promise<void> {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith('.pick-')) continue;
    const directory = path.join(root, entry.name);
    if (activeDirectories.has(directory)) continue;
    let expiresAt = 0;
    try { expiresAt = Number((JSON.parse(await readFile(path.join(directory, PREVIEW_MARKER), 'utf8')) as { expiresAt?: unknown }).expiresAt); }
    catch { /* incomplete or unmarked work is stale */ }
    if (Number.isFinite(expiresAt) && expiresAt > Date.now()) continue;
    await rm(directory, { recursive: true, force: true });
  }
}

export type PairedStemWindow = Omit<StemBeatsWindowRequest, 'destination' | 'side'> & { trackId: string };

type ExtractedWindows = { outgoing: StemBeatsWindowEvidence; incoming: StemBeatsWindowEvidence };
export type StemPreparationTiming = { sourceMs: number | null; extractionMs: number | null; renderMs: number };

export function stemPreparationTiming({ outgoing, incoming }: ExtractedWindows, renderMs: number): StemPreparationTiming {
  return {
    sourceMs: outgoing.sourceMs == null || incoming.sourceMs == null ? null : outgoing.sourceMs + incoming.sourceMs,
    extractionMs: outgoing.extractionMs == null || incoming.extractionMs == null ? null : outgoing.extractionMs + incoming.extractionMs,
    renderMs: Math.round(renderMs),
  };
}

type UseWindows<T> = (windows: ExtractedWindows, evidenceCurrent: () => boolean) => Promise<T>;

/** Keep both windows available for the caller's work, then release the workspace. */
export async function withStemBeatsWindows<T>(
  plan: PairPlan,
  deadlineMs: number,
  use: UseWindows<T>,
  options: { retainOnSuccess?: boolean; stillCurrent?: () => boolean } = {},
): Promise<T> {
  const { timing, outgoing, incoming } = plan;
  return withVerifiedStemWindows({
    outgoing: {
      ...outgoing, startSample: timing.outgoingStartSample,
      endSample: timing.outgoingRamp?.sourceEndSample ?? timing.outgoingStartSample + timing.outgoingEndFrame,
      originalEdgeSamples: Math.round(.55 * timing.sampleRate),
    },
    incoming: {
      ...incoming, startSample: 0, endSample: timing.incomingResumeSample,
      originalEdgeSamples: timing.clipFrames - timing.releaseEndFrame,
    },
  }, deadlineMs, () => options.stillCurrent?.() !== false
    && cachedStemBeatsCues(outgoing.trackId)?.revision === outgoing.revision
    && cachedStemBeatsCues(incoming.trackId)?.revision === incoming.revision, use, options);
}

export async function withVerifiedStemWindows<T>(
  plan: { outgoing: PairedStemWindow; incoming: PairedStemWindow },
  deadlineMs: number,
  stillCurrent: () => boolean,
  use: UseWindows<T>,
  options: { retainOnSuccess?: boolean } = {},
): Promise<T> {
  const evidenceCurrent = () => Date.now() < deadlineMs && stillCurrent();
  if (extracting) throw new Error('A stem window extraction is already running.');
  extracting = true;
  let directory: string | undefined;
  let retained = false;
  try {
    const rootStatus = await stemCache.stemsRootStatus({ prepare: true });
    if (!rootStatus.online) throw new Error(rootStatus.message ?? 'The stems folder is unavailable.');
    const parent = path.join(stemCache.stemsRoot(), 'stembeats', 'pick-time');
    await ensureRealPath(parent);
    await chmod(parent, 0o777).catch(() => {});
    await sweepExpired(parent);
    directory = await mkdtemp(path.join(parent, '.pick-'));
    activeDirectories.add(directory);
    await chmod(directory, 0o777);
    await writeFile(path.join(directory, '.subwave-stembeats'), '', { flag: 'wx' });
    const tail = path.join(directory, 'tail');
    const head = path.join(directory, 'head');
    for (const destination of [tail, head]) {
      await mkdir(destination);
      await chmod(destination, 0o777);
    }

    const run = async (role: PairedStemWindow, side: 'head' | 'tail', destination: string) => {
      if (!evidenceCurrent()) throw new Error('The stem extraction plan is stale or out of time.');
      const request = {
        side, destination, source: role.source, startSample: role.startSample, endSample: role.endSample,
        originalEdgeSamples: role.originalEdgeSamples,
      };
      const answer = await requestStemBeatsWindow(role.trackId, request, deadlineMs);
      const parsed = WindowEvidence.safeParse(answer?.data?.stem_beats_window);
      if (answer?.status !== 'ok' || !parsed.success) {
        throw new Error(answer?.reason ?? 'The analyzer did not complete the Stem Beats window.');
      }
      const evidence = parsed.data;
      if (evidence.side !== request.side || evidence.startSample !== request.startSample
        || evidence.endSample !== request.endSample || evidence.source.sha256 !== role.source.sha256
        || evidence.source.bytes !== role.source.bytes || evidence.source.complete !== true) {
        throw new Error('Extracted Stem Beats audio did not match its planned recording or window.');
      }
      const files = await Promise.all(STEM_NAMES.map(name => stat(path.join(request.destination, `${request.side}-${name}.flac`))));
      if (files.some(file => !file.isFile() || file.size === 0)) throw new Error('A Stem Beats stem file is incomplete.');
      await writeFile(path.join(request.destination, `${request.side}-stem-beats.json`), JSON.stringify(evidence), { flag: 'wx' });
      return { ...evidence, directory: request.destination };
    };

    const outgoing = await run(plan.outgoing, 'tail', tail);
    const incoming = await run(plan.incoming, 'head', head);
    if (outgoing.model !== incoming.model || !evidenceCurrent()) {
      throw new Error('The stem extraction plan changed or expired while processing.');
    }
    const result = await use({ outgoing, incoming }, evidenceCurrent);
    if (options.retainOnSuccess) {
      const expiresAt = Date.now() + STEM_BEATS_PREVIEW_RETENTION_MS;
      const markerWritten = await writeFile(path.join(directory, PREVIEW_MARKER), JSON.stringify({ expiresAt }), { mode: 0o666 })
        .then(() => true, () => false);
      if (!evidenceCurrent()) throw new Error('The stem extraction plan changed or expired before arming.');
      if (markerWritten) {
        const previewDirectory = directory;
        const timer = setTimeout(() => {
          void rm(previewDirectory, { recursive: true, force: true }).catch(() => {});
        }, STEM_BEATS_PREVIEW_RETENTION_MS);
        timer.unref();
        retained = true;
      }
    }
    return result;
  } finally {
    try {
      if (directory) {
        activeDirectories.delete(directory);
        if (!retained) await rm(directory, { recursive: true, force: true });
      }
    } finally {
      extracting = false;
    }
  }
}
