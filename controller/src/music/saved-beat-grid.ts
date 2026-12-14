import { inflateRawSync } from 'node:zlib';
import { parseBeatGridProvenance, wholeTrackBeatGridSchema, type WholeTrackBeatGrid } from '../schemas/beat-grid.js';

export interface SavedGridRow {
  gridJson: string | null;
  gridBlob: Buffer | null;
  encodingVersion: number | null;
  bytes: number | null;
  sourceBytes: number | null;
}

function parseSavedGrid(gridJson: string | null, gridBlob: Buffer | null, encodingVersion: number | null): WholeTrackBeatGrid | null {
  try {
    const json = gridBlob && encodingVersion === 1
      ? inflateRawSync(gridBlob).toString('utf8')
      : gridJson;
    if (!json) return null;
    const parsed = wholeTrackBeatGridSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function savedGridFor(
  row: SavedGridRow | undefined,
): WholeTrackBeatGrid | null {
  const grid = row && parseSavedGrid(row.gridJson, row.gridBlob, row.encodingVersion);
  return grid && (row?.bytes == null || row.bytes === grid.source.bytes)
    && (row?.sourceBytes == null || row.sourceBytes === grid.source.bytes) ? grid : null;
}

export interface SavedTempoRow extends SavedGridRow {
  headProvenance: string | null;
  tempo_source_sha: string | null;
}

// An old head and a grid can describe different files of identical size.
// Wait for preparation to verify the current source before bulk use or review.
export function savedTempoGrid(row: SavedTempoRow) {
  const grid = savedGridFor(row);
  if (!grid || !row.headProvenance || row.tempo_source_sha === grid.source.sha256) return grid;
  try {
    const source = parseBeatGridProvenance(JSON.parse(row.headProvenance))?.source;
    return source?.complete && source.sha256 !== grid.source.sha256
      && source.acceptedAudioUnchanged !== true ? null : grid;
  } catch {
    return null;
  }
}
