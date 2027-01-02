// A new track's audio is fetched once (src/music/analysis-audio.ts).
//
// Its whole-file facets, its windows, its placed tail and its tempo check all
// read one whole copy, where a file over ANALYZE_MAX_BYTES used to be asked for
// by each. The contracts pinned here:
//   - one request to the music server per new track, and the edges measured
//     before the track's own analysis, so its tail is placed on that one read;
//   - only a copy whose size matches what was declared stands in for the stream
//     URL in a whole-file measurement; a longer file than the ceiling is staged
//     to the cap, as before;
//   - a few copies on disk at once, however long the pass, and none after it;
//   - a file on the MUSIC_LIBRARY_PATH mount is read in place, or copied where
//     the analyzer has no such mount, and NEVER deleted.
//
// The analyzer and Navidrome are a local HTTP stub. Run: `npm test -- analysis-audio`.

import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { createTempDir, removeTempDir } from './test-utils/temp-dir.js';

const CAP = 4096;
const BYTES = CAP * 5;
const WIDTH = 2;

type Mode = 'undeclared' | 'huge' | 'envelope';
const modes = new Map<string, Mode>();
const downloads: string[] = [];
interface Seen { id: string; facets: string[] | null; path?: string; url?: string; complete?: boolean; size: number | null; tailWindow: unknown }
let seen: Seen[] = [];
let mostStaged = 0;
// What the sidecar can see of the controller's files.
let seesMount = true;
let failWholeFile = false;

const stateDir = createTempDir(join(tmpdir(), 'subwave-analysis-audio-'));
const staging = join(stateDir, 'analyze-tmp');
const mount = join(stateDir, 'music');
mkdirSync(mount);
const staged = () => (existsSync(staging) ? readdirSync(staging).length : 0);

function analyzeRoute(req: IncomingMessage, res: ServerResponse) {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const r = JSON.parse(body);
    res.setHeader('Content-Type', 'application/json');
    if (r.path && !seesMount && r.path.startsWith(mount)) {
      res.statusCode = 422;
      res.end(JSON.stringify({ detail: { code: 'path_unavailable', message: 'no such mount' } }));
      return;
    }
    if (r.compare_librosa_tempos || r.score_librosa_pulse) {
      if (r.url) downloads.push(new URL(r.url).searchParams.get('id')!);
      res.end(JSON.stringify({ ok: false, error: 'BPM comparison unsupported' }));
      return;
    }
    const id = r.path ? decodeURIComponent(r.path.split('/').pop()).replace(/\.\w+$/, '')
      : new URL(r.url).searchParams.get('id')!;
    // A URL request is a read of the music server by the analyzer.
    if (!r.path) downloads.push(id);
    mostStaged = Math.max(mostStaged, staged());
    seen.push({ id, facets: r.facets ?? null, path: r.path, url: r.url, complete: r.complete,
      size: r.path ? statSync(r.path).size : null, tailWindow: r.tail_window });
    setTimeout(() => {
      if (!r.facets) return res.end(JSON.stringify({ ok: true, bpm: 120, key: 'C', intro_ms: 0, confidence: 0.9 }));
      if (failWholeFile || modes.get(id) === 'envelope') { res.statusCode = 500; return res.end(JSON.stringify({ detail: 'decode failed' })); }
      res.end(JSON.stringify({
        ok: true, source: { kind: 'whole-file', duration_s: 200, complete: true },
        facets: {
          loudness: { status: 'ok', data: {
            loudness_lufs: -13.5, peak_db: 0.2, sample_peak_db: -0.3, lra_lu: 8.1, loudness_version: 2,
            loudness_curve: { whole: { startMs: 3000, stepMs: 1000, lufs: [-140, -141] } },
          } },
          edges: { status: 'ok', data: { edge_lead_ms: 0, edge_tail_ms: 5000, decoded_duration_ms: 200_000 } },
        },
      }));
    }, 5);
  });
}

const server = createServer((req, res) => {
  if (req.url?.startsWith('/health')) {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({
      ok: true, engines: ['analyze'], analyze_audio_capable: false, analyze_vocal_capable: false,
      analyze_facets_capable: true, analyze_whole_file_capable: true, analyze_loudness_curve_capable: true,
      analyze_whole_file_concurrency: 8,
    }));
    return;
  }
  if (req.url?.startsWith('/analyze')) return analyzeRoute(req, res);
  const id = new URL(req.url!, 'http://x').searchParams.get('id')!;
  downloads.push(id);
  const mode = modes.get(id);
  if (mode === 'envelope') {
    res.setHeader('Content-Type', 'application/json');
    res.end('{"subsonic-response":{"error":{"message":"gone"}}}');
    return;
  }
  res.setHeader('Content-Type', 'audio/flac');
  if (mode === 'huge') {
    res.setHeader('Content-Length', String(200 * 1024 * 1024));
    res.write(Buffer.alloc(BYTES, 1)); // the reader hangs up at the cap
    return;
  }
  if (mode === 'undeclared') {
    res.write(Buffer.alloc(CAP / 2, 1)); // chunked: no Content-Length
    res.end();
    return;
  }
  res.end(Buffer.alloc(BYTES, 1));
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
Object.assign(process.env, {
  STATE_DIR: stateDir, ANALYZE_URL: base, NAVIDROME_URL: base, NAVIDROME_USER: 'u', NAVIDROME_PASS: 'p',
  ANALYZE_MAX_BYTES: String(CAP), ANALYZE_WHOLE_FILE_CONCURRENCY: String(WIDTH), ANALYZE_WHOLE_FILE: '1',
});
for (const k of ['ANALYZE_AUDIO_EMBEDDING', 'ANALYZE_VOCAL_ACTIVITY', 'ANALYZE_CONCURRENCY', 'MUSIC_LIBRARY_PATH']) delete process.env[k];

const db = await import('../src/music/library-db.js');
const { runAnalysisPass } = await import('../src/music/analyze.js');
const analyzer = await import('../src/music/analyzer.js');
await db.open({ embeddingDim: 8, adoptStoredDim: true });

after(async () => {
  analyzer.shutdown();
  server.closeAllConnections();
  server.close();
  db.close();
  await removeTempDir(stateDir);
});
beforeEach(() => {
  downloads.length = 0;
  seen = [];
  mostStaged = 0;
  failWholeFile = false;
  delete process.env.MUSIC_LIBRARY_PATH;
  db.requireDb().exec('DELETE FROM tracks');
});

const add = (id: string, file?: string) => db.upsertTrackMeta(id, {
  title: id, artist: 'A', album: 'B', duration: 200, ...(file ? { filePath: file, fileSize: BYTES } : {}),
});
const run = () => runAnalysisPass({ vocalBackfill: false, audioBackfill: false });
const of = (id: string) => seen.filter((s) => s.id === id);

test('a new track over the cap is fetched once, and every reading comes off that whole copy', async () => {
  add('one');
  const stats = await run();
  assert.deepEqual(downloads, ['one']);
  const [whole, own] = of('one');
  assert.deepEqual(whole.facets, ['loudness', 'edges']);
  assert.equal(own.facets, null);
  assert.equal(whole.path, own.path);
  for (const r of [whole, own]) assert.deepEqual([r.complete, r.size], [true, BYTES]);
  // The edges are stored before the track's own analysis, which places the tail.
  assert.deepEqual(own.tailWindow, { end_ms: 195_000, duration_ms: 200_000 });
  assert.deepEqual([stats.analyzed, stats.wholeFile], [1, { analyzed: 1, failed: 0, scope: 1 }]);
  assert.equal(staged(), 0);
});

test('a few copies are on disk at once, however many tracks the pass has', async () => {
  const ids = Array.from({ length: 12 }, (_, i) => `n${i}`);
  ids.forEach((id) => add(id));
  await run();
  assert.deepEqual([...downloads].sort(), [...ids].sort());
  assert.ok(mostStaged > 1 && mostStaged <= WIDTH + 1, `${mostStaged} copies at once`);
  assert.equal(staged(), 0);
  for (const id of ids) assert.equal(db.getTrack(id)!.edgeTailMs, 5000);
});

test('with several analyze jobs at once each track is still fetched once', async () => {
  const { config } = await import('../src/config.js');
  const analyzerConfig = config.analyzer as { concurrency: number };
  analyzerConfig.concurrency = 3;
  try {
    const ids = Array.from({ length: 9 }, (_, i) => `c${i}`);
    ids.forEach((id) => add(id));
    await run();
    assert.deepEqual([...downloads].sort(), [...ids].sort());
    for (const id of ids) assert.deepEqual(of(id).map((r) => !!r.facets), [true, false], `${id}: edges first`);
  } finally {
    analyzerConfig.concurrency = 1;
  }
});

test('a copy of undeclared length, or a file past the ceiling, never stands in for the stream', async () => {
  add('undeclared');
  add('huge');
  modes.set('undeclared', 'undeclared').set('huge', 'huge');
  await run();
  for (const id of ['undeclared', 'huge']) {
    const [whole, own] = of(id);
    assert.ok(whole.url && !whole.path, `${id}: whole-file facets stream the URL`);
    assert.ok(own.path, id);
  }
  // Past the ceiling the copy stops at the cap, as it always did.
  assert.equal(of('huge')[1].complete, false);
  assert.ok(of('huge')[1].size! < 200 * 1024 * 1024);
});

test('failed whole-file figures never cost the track its own analysis', async () => {
  add('bad');
  failWholeFile = true;
  const stats = await run();
  assert.equal(stats.analyzed, 1);
  assert.equal(db.getTrack('bad')!.bpm, 120);
  assert.ok(stats.wholeFile!.failed >= 1);
});

test('an answer that is not audio is one failure of the track, not two', async () => {
  add('gone');
  modes.set('gone', 'envelope');
  const stats = await run();
  assert.equal(stats.failed, 1);
  // Its own analysis, and the backfill over the rest of the library after it.
  const { n } = db.requireDb().prepare('SELECT analyze_fail_count AS n FROM tracks').get() as { n: number };
  assert.equal(n, 2);
  // Nothing was asked of the analyzer for it ahead of that.
  assert.deepEqual(downloads, ['gone', 'gone']);
});

// From here on the sidecar's refusals are remembered, so the order matters.
const onMount = (id: string) => {
  const file = join(mount, `${id}.flac`);
  writeFileSync(file, Buffer.alloc(BYTES, 7));
  add(id, `${id}.flac`);
  return file;
};

test('a mounted library is read in place: nothing fetched, nothing copied, nothing deleted', async () => {
  process.env.MUSIC_LIBRARY_PATH = mount;
  const file = onMount('m1');
  await run();
  assert.deepEqual(downloads, []);
  assert.deepEqual(of('m1').map((r) => [r.path, r.complete]), [[file, true], [file, true]]);
  assert.equal(mostStaged, 0);
  assert.equal(statSync(file).size, BYTES);
});

test('a mounted file at another size is not the track, and is fetched', async () => {
  process.env.MUSIC_LIBRARY_PATH = mount;
  const file = onMount('m2');
  writeFileSync(file, 'another recording');
  await run();
  assert.deepEqual(downloads, ['m2']);
  assert.equal(readFileSync(file, 'utf8'), 'another recording');
});

test('an analyzer without the mount gets a copy, and nothing is fetched', async () => {
  process.env.MUSIC_LIBRARY_PATH = mount;
  seesMount = false;
  const files = ['x1', 'x2', 'x3', 'x4', 'x5', 'x6'].map(onMount);
  await run();
  assert.deepEqual(downloads, []);
  for (const id of ['x1', 'x2', 'x3', 'x4', 'x5', 'x6']) {
    assert.equal(of(id).length, 2, id);
    assert.ok(of(id).every((r) => r.path!.startsWith(staging) && r.size === BYTES), id);
  }
  for (const f of files) assert.equal(statSync(f).size, BYTES, 'the operator\'s file is untouched');
  assert.equal(staged(), 0);
});
