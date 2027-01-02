// Where an analysis pass gets a track's audio, so each track is fetched once.
//
// A new track needs its whole file read (loudness, edges, the tempo check) and
// its windows decoded. Each of those used to ask the music server for itself,
// so a file over ANALYZE_MAX_BYTES was read up to four times. One WHOLE copy
// answers them all.
//
// The order, best first: the file on the MUSIC_LIBRARY_PATH mount, read in place
// where the analyzer sees that mount too; a copy of it in the staging dir, where
// it does not; a download. A file that is never ours to delete says so
// (`owned: false`): on the mount it is the operator's own music.

import { copyFile, mkdir, rm, stat } from 'node:fs/promises';
import { statSync } from 'node:fs';
import * as subsonic from './subsonic.js';
import * as analyzer from './analyzer.js';
import { requireDb } from './library-db/handle.js';

export interface LibraryFileRow {
  path: string | null;
  bytes: number | null;
  title: string | null;
}

// The analyzer reads beside this container, so this is findLibraryFile(), never
// getLocalPath(), whose proof is the mixer's. A file at another size is not
// the recording the library row describes: the URL route measures that one.
export function provenLibraryFile(row: LibraryFileRow | undefined, trackId: string): string | null {
  if (!row?.path || row.bytes == null || !row.title) return null;
  const path = subsonic.findLibraryFile({ id: trackId, path: row.path, size: row.bytes, title: row.title });
  if (!path) return null;
  try {
    return statSync(path).size === row.bytes ? path : null;
  } catch {
    return null;
  }
}

export interface TrackAudio {
  path: string;
  // As the analyzer's `complete`: the copy holds the file to its end.
  complete: boolean;
  // Complete, and its size agrees with what the server or the library says. Only
  // this may stand in for the stream URL in a whole-file measurement, which a
  // short read must never reach.
  whole: boolean;
  // A staging copy, removed once the track is done. Never true of a library file.
  owned: boolean;
}

function libraryFile(id: string): { path: string; bytes: number } | null {
  if (!process.env.MUSIC_LIBRARY_PATH) return null;
  const row = requireDb().prepare('SELECT file_path AS path, file_size AS bytes, title FROM tracks WHERE id = ?')
    .get(id) as LibraryFileRow | undefined;
  const path = provenLibraryFile(row, id);
  return path && row?.bytes != null ? { path, bytes: row.bytes } : null;
}

// The library's own file, when the analyzer can read it where it lies.
export function libraryAudio(id: string): TrackAudio | null {
  if (!analyzer.canReadLibraryFiles()) return null;
  const file = libraryFile(id);
  return file && { path: file.path, complete: true, whole: true, owned: false };
}

// One copy of the track's audio. `whole` asks for all of it, up to
// WHOLE_STAGE_MAX_BYTES; without it a download stops at ANALYZE_MAX_BYTES.
export async function trackAudio(id: string, { whole }: { whole: boolean }): Promise<TrackAudio> {
  const inPlace = libraryAudio(id);
  if (inPlace) return inPlace;
  const file = libraryFile(id);
  if (file && file.bytes < analyzer.WHOLE_STAGE_MAX_BYTES && analyzer.canReadStaging()) {
    const dest = analyzer.stagingPath(id);
    try {
      await mkdir(analyzer.ANALYZE_TMP_DIR, { recursive: true });
      await copyFile(file.path, dest);
      if ((await stat(dest)).size === file.bytes) return { path: dest, complete: true, whole: true, owned: true };
    } catch { /* the mount went away, or the disk is full: download instead */ }
    await rm(dest, { force: true }).catch(() => {});
  }
  return { ...(await analyzer.downloadCapped(id, { whole })), owned: true };
}

export async function releaseAudio(audio: TrackAudio): Promise<void> {
  if (audio.owned) await rm(audio.path, { force: true }).catch(() => {});
}
