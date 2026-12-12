import type { StationState } from '../../../lib/types';

const STEM_PREVIEW_LEAD_SECONDS = 20;

/** Open Auto preview early enough for the stem waveform requests to finish. */
export function shouldAutoExpandStemPreview(nowMs: number, startAt: number | undefined, durationSec: number) {
  if (startAt == null || !Number.isFinite(startAt) || !(durationSec > 0)) return false;
  const position = (nowMs - startAt) / 1000;
  return position >= -STEM_PREVIEW_LEAD_SECONDS && position < durationSec;
}

/** Keep the waveform still while the marker travels from 25% to 75% of its 60-second view. */
export function waveformSnapPosition(elapsedSeconds: number) {
  const elapsed = Math.max(0, elapsedSeconds);
  const snappedSeconds = Math.floor(elapsed / 30) * 30;
  return { snappedSeconds, playheadPercent: 25 + (elapsed - snappedSeconds) / 30 * 50 };
}

/** Sub/Beats metadata changes at incoming entry, inside the rendered clip. */
export function stemTransitionWindow(
  stem: { kind: 'stem-beats' | 'stem-blend'; durationSec: number; incomingAtSec: number; incomingAiredAt?: string; markerOffsetSec?: number },
  forecastAt: number | undefined,
  leadMs: number,
) {
  const liveEntry = Date.parse(stem.incomingAiredAt ?? '');
  const entryAt = Number.isFinite(liveEntry) ? liveEntry + Math.max(0, leadMs) : forecastAt;
  if (entryAt == null || !Number.isFinite(entryAt) || !(stem.durationSec > 0)) return null;
  const offset = stem.markerOffsetSec ?? (stem.kind === 'stem-beats' ? stem.incomingAtSec : stem.durationSec);
  const startAt = entryAt - offset * 1000;
  return { startAt, endAt: startAt + stem.durationSec * 1000 };
}

/** The forecast is live-edge time; the deck follows the listener's buffer. */
export function queuedTransition(state: StationState, currentId: string | undefined, leadMs: number) {
  const next = state.upcoming[0];
  if (!currentId || !next?.subsonic_id || next.subsonic_id === currentId) return null;
  // During listener buffering, /state can already describe a different pair.
  if (state.current?.subsonic_id && state.current.subsonic_id !== currentId) return null;
  const liveAt = Date.parse(next.airsAt ?? '');
  if (!Number.isFinite(liveAt)) return null;
  const label = state.nextTransition?.trim();
  return {
    airedAt: liveAt + Math.max(0, Number.isFinite(leadMs) ? leadMs : 0),
    label: label || 'Transition pending',
    armed: !!label,
  };
}
