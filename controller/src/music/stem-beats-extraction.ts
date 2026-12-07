import { chmod, mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { config } from '../config.js';
import { beatGridSourceSchema } from '../schemas/beat-grid.js';
import { requestStemBeatsWindow, type StemBeatsWindowRequest } from './analyzer.js';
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

let extracting = false;

/** Keep both windows available for the caller's work, then release the workspace. */
export async function withStemBeatsWindows<T>(
  plan: PairPlan,
  deadlineMs: number,
  use: (windows: {
    outgoing: z.infer<typeof WindowEvidence> & { directory: string };
    incoming: z.infer<typeof WindowEvidence> & { directory: string };
  }) => Promise<T>,
): Promise<T> {
  if (extracting) throw new Error('A Stem Beats extraction is already running.');
  extracting = true;
  let directory: string | undefined;
  try {
    const parent = path.join(config.stateDir, 'tmp');
    await mkdir(parent, { recursive: true });
    directory = await mkdtemp(path.join(parent, 'stembeats-'));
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
    return await use({ outgoing, incoming });
  } finally {
    try {
      if (directory) await rm(directory, { recursive: true, force: true });
    } finally {
      extracting = false;
    }
  }
}
