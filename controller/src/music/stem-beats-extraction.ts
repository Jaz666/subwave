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

async function removeOlderPreviews(root: string, keep: string): Promise<void> {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith('.pick-')) continue;
    const directory = path.join(root, entry.name);
    if (directory === keep || activeDirectories.has(directory)) continue;
    const retained = await stat(path.join(directory, PREVIEW_MARKER)).then(() => true, () => false);
    if (retained) await rm(directory, { recursive: true, force: true });
  }
}

/** Keep both windows available for the caller's work, then release the workspace. */
export async function withStemBeatsWindows<T>(
  plan: PairPlan,
  deadlineMs: number,
  use: (windows: {
    outgoing: z.infer<typeof WindowEvidence> & { directory: string };
    incoming: z.infer<typeof WindowEvidence> & { directory: string };
  }) => Promise<T>,
  options: { retainOnSuccess?: boolean } = {},
): Promise<T> {
  if (extracting) throw new Error('A Stem Beats extraction is already running.');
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

    const run = async (role: PairPlan['outgoing'], request: StemBeatsWindowRequest) => {
      const remainingMs = Math.floor(deadlineMs - Date.now());
      if (remainingMs < 1 || cachedStemBeatsCues(role.trackId)?.revision !== role.revision) {
        throw new Error('The Stem Beats extraction plan is stale or out of time.');
      }
      const answer = await requestStemBeatsWindow(role.trackId, request, remainingMs);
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

    const { timing } = plan;
    const outgoing = await run(plan.outgoing, {
      side: 'tail', destination: tail, source: plan.outgoing.source,
      startSample: timing.outgoingStartSample,
      endSample: timing.outgoingRamp?.sourceEndSample ?? timing.outgoingStartSample + timing.outgoingEndFrame,
    });
    const incoming = await run(plan.incoming, {
      side: 'head', destination: head, source: plan.incoming.source,
      startSample: 0, endSample: timing.incomingResumeSample,
    });
    if (Date.now() >= deadlineMs || outgoing.model !== incoming.model
      || cachedStemBeatsCues(plan.outgoing.trackId)?.revision !== plan.outgoing.revision
      || cachedStemBeatsCues(plan.incoming.trackId)?.revision !== plan.incoming.revision) {
      throw new Error('The Stem Beats extraction plan changed or expired while processing.');
    }
    const result = await use({ outgoing, incoming });
    if (options.retainOnSuccess) {
      try {
        await removeOlderPreviews(parent, directory);
        const expiresAt = Date.now() + STEM_BEATS_PREVIEW_RETENTION_MS;
        await writeFile(path.join(directory, PREVIEW_MARKER), JSON.stringify({ expiresAt }), { mode: 0o666 });
        const timer = setTimeout(() => { void rm(directory!, { recursive: true, force: true }); }, STEM_BEATS_PREVIEW_RETENTION_MS);
        timer.unref();
        retained = true;
      } catch { /* preview retention is optional; a valid rendered transition still airs */ }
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
