'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { AudioLines, Disc3, Waves } from 'lucide-react';
import { useStationFeed } from '../../hooks/useStationFeed';
import { adminJson, useAdminQuery } from '../../lib/admin-query';
import { useAdminAuth } from '../../lib/adminAuth';
import { MixingDeskStatusIcon } from './stems/MixingDeskStatusIcon';

type Peaks = { durationSec: number; peaks: number[] };
type DeskEvent = { airedAt: string; durationMs?: number; text?: string };
type DeskTransition = {
  phase: 'upcoming' | 'active';
  kind: 'stem-beats' | 'stem-blend';
  outgoingId: string;
  incomingId: string;
  clipSec: number;
  leadSec: number;
  outgoingCueSec: number;
  incomingCueSec: number;
  outgoingPlayableSec: number | null;
  incomingNativeDurationSec: number;
  startedAt: string | null;
};
type DeskEvents = {
  jingle?: DeskEvent | null;
  bed?: DeskEvent | null;
  transition?: DeskTransition | null;
};
type DeskTrack = {
  title?: string;
  artist?: string;
  album?: string;
  subsonic_id?: string;
  duration?: number;
  startedAt?: string;
  airsAt?: string;
  stemSeam?: boolean;
  stemBeats?: boolean;
};
type DeskSegment = { id: string; label: string; startAt: number; duration: number; color: string; progress?: number };
type EventMarker = { kind: 'speech' | 'jingle' | 'bed' | 'transition'; at: number; duration: number; label: string; estimated?: boolean };

const HISTORY_SECONDS = 30;
const SYNC_OFFSET_KEY = 'subwave.mixing-desk.sync-offset-ms';
const SYNC_STEP_MS = 100;
const MAX_SYNC_OFFSET_MS = 10_000;

function Waveform({ peaks, progress }: { peaks: number[]; progress?: number }) {
  const height = 44;
  const bars = peaks.length > 240
    ? Array.from({ length: 240 }, (_, index) => Math.max(...peaks.slice(
      Math.floor(index * peaks.length / 240), Math.max(Math.floor(index * peaks.length / 240) + 1, Math.floor((index + 1) * peaks.length / 240)),
    )))
    : peaks;
  return <svg className="h-full w-full overflow-hidden" viewBox={`0 0 ${Math.max(1, bars.length)} ${height}`} preserveAspectRatio="none" aria-hidden="true">
    {bars.map((peak, index) => {
      const barHeight = Math.max(1, peak * (height - 4));
      return <rect key={index} x={index} y={(height - barHeight) / 2} width="0.72" height={barHeight} fill="currentColor" opacity="0.72" />;
    })}
    {progress != null && <line x1={Math.max(0, Math.min(1, progress)) * bars.length} x2={Math.max(0, Math.min(1, progress)) * bars.length}
      y1="0" y2={height} stroke="var(--ink)" strokeWidth="1.2" />}
  </svg>;
}

function TrackWave({ id, adminFetch, enabled, progress }: {
  id: string;
  adminFetch: ReturnType<typeof useAdminAuth>['adminFetch'];
  enabled: boolean;
  progress?: number;
}) {
  const result = useAdminQuery<Peaks>({
    key: ['mixing-desk', 'waveform', id], adminFetch, enabled, staleTime: 60_000,
    request: (fetcher, signal) => adminJson(fetcher, `/now-playing/waveform-peaks?id=${encodeURIComponent(id)}`, undefined, signal),
    toastOnError: false,
  });
  return <div className="h-11 w-full text-current">
    {!enabled ? <div className="flex h-full items-center px-2 text-[10px] text-muted">Waveform loads when the station feed is ready.</div>
      : result.data?.peaks?.length ? <Waveform peaks={result.data.peaks} progress={progress} />
      : result.isPending ? <div className="h-full animate-pulse border-y border-dashed border-ink/20" aria-label="Loading waveform" />
        : <div className="flex h-full items-center gap-2 border-y border-dashed border-ink/20 px-2 text-[11px] text-muted"><Waves size={14} /> Waveform unavailable</div>}
  </div>;
}

function label(track: DeskTrack | null | undefined) {
  return track?.title ? `${track.title}${track.artist ? ` — ${track.artist}` : ''}` : 'No track';
}

function formatTime(seconds: number) {
  const value = Math.max(0, Math.floor(seconds));
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
}

function formatCueTime(seconds: number) {
  const value = Math.max(0, seconds);
  const minutes = Math.floor(value / 60);
  return `${minutes}:${(value - minutes * 60).toFixed(3).padStart(6, '0')}`;
}

function transitionName(transition: DeskTransition | null | undefined) {
  return transition?.kind === 'stem-beats' ? 'Stem Beats' : transition?.kind === 'stem-blend' ? 'Stem Blend' : 'Track change';
}

export default function MixingDesk() {
  const { nowPlaying, state, session, trackStartedAt, leadMs } = useStationFeed();
  const { adminFetch, hydrated, needsAuth } = useAdminAuth();
  const viewport = useRef<HTMLDivElement>(null);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [syncOffsetMs, setSyncOffsetMs] = useState(0);
  const [syncReady, setSyncReady] = useState(false);
  const [autoPreview, setAutoPreview] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!viewport.current) return;
    const element = viewport.current;
    const resize = () => setViewportWidth(element.clientWidth);
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    try {
      const saved = Number(window.localStorage.getItem(SYNC_OFFSET_KEY));
      if (Number.isFinite(saved)) setSyncOffsetMs(Math.max(-MAX_SYNC_OFFSET_MS, Math.min(MAX_SYNC_OFFSET_MS, saved)));
    } catch { /* the timeline remains usable for this session */ }
    setSyncReady(true);
  }, []);
  useEffect(() => {
    if (!syncReady) return;
    try { window.localStorage.setItem(SYNC_OFFSET_KEY, String(syncOffsetMs)); }
    catch { /* the control still works until this page closes */ }
  }, [syncOffsetMs, syncReady]);

  const current = nowPlaying as DeskTrack | null;
  const currentId = current?.subsonic_id;
  const liveCurrent = state.current as DeskTrack | null | undefined;
  const next = liveCurrent?.subsonic_id === currentId
    ? state.upcoming[0] as DeskTrack | undefined
    : liveCurrent?.subsonic_id ? liveCurrent : state.upcoming[0] as DeskTrack | undefined;
  const duration = Math.max(0, Number(current?.duration) || Number(liveCurrent?.duration) || 0);
  const elapsed = trackStartedAt == null ? 0 : Math.max(0, (now - trackStartedAt) / 1000);
  const nextStart = next?.startedAt && next === liveCurrent
    ? Date.parse(next.startedAt) + leadMs
    : next?.airsAt ? Date.parse(next.airsAt) + leadMs : NaN;
  const ready = hydrated && !needsAuth;
  const events = useAdminQuery<DeskEvents>({
    key: ['mixing-desk', 'events', currentId], adminFetch, enabled: ready && !!currentId,
    staleTime: 0, refetchInterval: 1_000, placeholderData: previous => previous,
    request: (fetcher, signal) => adminJson(fetcher, `/now-playing/visual-events?id=${encodeURIComponent(currentId!)}`, undefined, signal),
    toastOnError: false,
  });
  const activeTransition = events.data?.transition?.phase === 'active' && events.data.transition.incomingId === currentId
    ? events.data.transition : null;
  const nextTransition = events.data?.transition?.phase === 'upcoming' && events.data.transition.incomingId === next?.subsonic_id
    ? events.data.transition : null;
  const visibleTransition = activeTransition ?? nextTransition;
  const transitionStartAt = activeTransition ? trackStartedAt : Number.isFinite(nextStart) ? nextStart : null;
  const nativeOffsetSec = visibleTransition ? Math.max(0, visibleTransition.clipSec - visibleTransition.leadSec) : 0;
  const previewPair = useMemo(() => visibleTransition?.kind === 'stem-beats'
    ? { outgoingId: visibleTransition.outgoingId, incomingId: visibleTransition.incomingId }
    : null, [visibleTransition?.incomingId, visibleTransition?.kind, visibleTransition?.outgoingId]);
  const pairKey = previewPair ? `${previewPair.outgoingId}/${previewPair.incomingId}` : null;
  const autoWindow = autoPreview && transitionStartAt != null && visibleTransition != null
    && now + syncOffsetMs >= transitionStartAt - 5_000
    && now + syncOffsetMs <= transitionStartAt + visibleTransition.clipSec * 1000;
  const showPreview = !!previewPair && (expanded || autoWindow);
  const clockMs = now + syncOffsetMs;
  const scale = viewportWidth > 0 ? viewportWidth / 60 : 1;
  const center = viewportWidth / 2;
  const xFor = (at: number) => center + ((at - clockMs) / 1000) * scale;
  const timelineStart = clockMs - HISTORY_SECONDS * 1000;
  const timelineEnd = clockMs + HISTORY_SECONDS * 1000;

  const segments = useMemo(() => {
    const result: DeskSegment[] = [];
    const history = (state.history as DeskTrack[]).filter(track => track.subsonic_id && track.startedAt);
    history.forEach((track, index) => {
      const startAt = Date.parse(track.startedAt!) + leadMs;
      const seconds = Math.max(0, Number(track.duration) || 0);
      if (Number.isFinite(startAt) && seconds > 0 && startAt + seconds * 1000 > timelineStart && startAt < timelineEnd) {
        result.push({ id: track.subsonic_id!, label: label(track), startAt, duration: seconds,
          color: index % 2 ? 'text-[var(--accent2)]' : 'text-[var(--accent)]' });
      }
    });
    if (currentId && trackStartedAt != null && duration > 0) {
      const startAt = trackStartedAt + nativeOffsetSec * 1000;
      const seconds = Math.max(0, duration - nativeOffsetSec);
      result.push({ id: currentId, label: label(current), startAt, duration: seconds,
        color: activeTransition ? 'text-[var(--accent2)]' : 'text-[var(--accent)]',
        progress: seconds > 0 ? Math.max(0, Math.min(1, (elapsed - nativeOffsetSec) / seconds)) : undefined });
    }
    if (next?.subsonic_id && Number.isFinite(nextStart)) {
      const startAt = nextStart + (nextTransition ? nativeOffsetSec * 1000 : 0);
      const seconds = Math.max(0, Number(nextTransition?.incomingNativeDurationSec ?? next.duration) || 0);
      if (seconds > 0) result.push({ id: next.subsonic_id, label: label(next), startAt, duration: seconds,
        color: 'text-[var(--accent2)]' });
    }
    return result;
  }, [activeTransition, current, currentId, duration, elapsed, leadMs, nativeOffsetSec, next, nextStart, nextTransition, state.history, timelineEnd, timelineStart, trackStartedAt]);

  const markers = useMemo(() => {
    const result: EventMarker[] = [];
    for (const turn of session.messages) {
      if (turn.role !== 'segment' || turn.meta?.carried === true) continue;
      const airedAt = typeof turn.meta?.airedAt === 'string' ? Date.parse(turn.meta.airedAt) + leadMs : NaN;
      const durationMs = Number(turn.meta?.durationMs);
      if (Number.isFinite(airedAt) && durationMs > 0 && airedAt < timelineEnd && airedAt + durationMs > timelineStart) {
        result.push({ kind: 'speech', at: airedAt, duration: durationMs, label: turn.text || 'Speech' });
      }
    }
    if (events.data?.jingle) result.push({ kind: 'jingle', at: Date.parse(events.data.jingle.airedAt) + leadMs,
      duration: events.data.jingle.durationMs ?? 0, label: 'Jingle' });
    if (events.data?.bed) result.push({ kind: 'bed', at: Date.parse(events.data.bed.airedAt) + leadMs,
      duration: events.data.bed.durationMs ?? 0, label: 'Bed' });
    for (const track of state.history as DeskTrack[]) {
      if (!track.stemSeam || !track.startedAt) continue;
      const at = Date.parse(track.startedAt) + leadMs;
      if (Number.isFinite(at) && at >= timelineStart && at <= timelineEnd) {
        result.push({ kind: 'transition', at, duration: 0, label: track.stemBeats ? 'Stem Beats' : 'Stem Blend' });
      }
    }
    if (activeTransition && trackStartedAt != null) {
      result.push({ kind: 'transition', at: trackStartedAt, duration: 0,
        label: transitionName(activeTransition) });
    }
    if (next && Number.isFinite(nextStart)) result.push({ kind: 'transition', at: nextStart, duration: 0,
      label: transitionName(nextTransition), estimated: !nextTransition });
    return result.filter(marker => Number.isFinite(marker.at));
  }, [activeTransition, events.data, leadMs, next, nextStart, nextTransition, session.messages, state.history, timelineEnd, timelineStart, trackStartedAt]);

  const currentTransitionBeats = activeTransition?.kind === 'stem-beats' || (current?.stemBeats === true && !activeTransition);
  const nextTransitionBeats = nextTransition?.kind === 'stem-beats' || (next?.stemSeam === true && next?.stemBeats === true);
  const transitionLabel = activeTransition ? `${transitionName(activeTransition)} transition is playing`
    : nextTransition ? `${transitionName(nextTransition)} transition armed for this pair`
      : next ? 'Normal transition' : 'Waiting for the next track';
  const markerLeft = transitionStartAt == null ? null : xFor(transitionStartAt);
  const markerWidth = visibleTransition ? Math.max(2, visibleTransition.clipSec * scale) : 2;
  const cueLabel = visibleTransition
    ? `${formatCueTime(visibleTransition.outgoingCueSec)} out → ${formatCueTime(visibleTransition.incomingCueSec)} in`
    : undefined;

  return <section className="min-w-0 space-y-2" aria-label="Mixing Desk">
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[10px]" aria-label="Timeline legend">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-[var(--accent)]">Speech</span>
        <span className="text-[var(--accent2)]">Jingles</span>
        <span className="text-muted">Beds</span>
        <span className="text-muted">Transitions</span>
      </div>
      <span className="mono-num text-muted" title="Playback follows the listener stream buffer; queue timing is at the station edge.">
        Playback {formatTime(elapsed)}{duration ? ` / ${formatTime(duration)}` : ''}
      </span>
    </div>

    <div className="relative h-4 overflow-hidden border-y border-ink/20" role="img" aria-label="Speech, jingle, bed, and transition timeline">
      {[-30, -15, 0, 15, 30].map(seconds => <span key={seconds}
        className="absolute top-0 z-[1] -translate-x-1/2 bg-[var(--card-bg)] px-0.5 text-[8px] leading-3 text-muted"
        style={{ left: center + seconds * scale }}>{seconds === 0 ? 'Now' : `${seconds > 0 ? '+' : ''}${seconds}s`}</span>)}
      {markers.map((marker, index) => {
        const markerColor = marker.kind === 'speech' ? 'var(--accent)' : marker.kind === 'jingle' ? 'var(--accent2)' : marker.kind === 'bed' ? 'var(--ink-faint)' : 'var(--ink)';
        return <span key={`${marker.kind}-${marker.at}-${index}`} title={`${marker.estimated ? 'Estimated ' : ''}${marker.label}`}
          className={`absolute inset-y-0 rounded-sm ${marker.estimated ? 'border-x border-dashed' : ''}`}
          style={{ left: xFor(marker.at), width: Math.max(2, marker.duration / 1000 * scale), backgroundColor: marker.estimated ? 'transparent' : markerColor, borderColor: marker.estimated ? markerColor : undefined }} />;
      })}
      {[-30, -15, 0, 15, 30].map(seconds => <span key={seconds} className="absolute inset-y-0 w-px bg-ink/10" style={{ left: center + seconds * scale }} />)}
    </div>

    <div ref={viewport} className="relative h-[58px] overflow-hidden border-y border-ink/20" aria-label="Scrolling recent, current, and next track waveforms">
      {segments.map((segment, index) => {
        const left = xFor(segment.startAt);
        const width = Math.max(2, segment.duration * scale);
        if (left + width < 0 || left > viewportWidth) return null;
        return <div key={`${segment.id}-${index}`} className={`absolute top-[7px] h-11 overflow-hidden ${segment.color}`}
          style={{ left, width }} title={segment.label}>
          <TrackWave id={segment.id} adminFetch={adminFetch} enabled={ready} progress={segment.progress} />
        </div>;
      })}
      {markerLeft != null && markerLeft + markerWidth >= 0 && markerLeft <= viewportWidth && <div className="absolute inset-y-0 z-10" style={{ left: markerLeft }}>
        <span className="absolute inset-y-0 w-px bg-ink" title={transitionLabel} />
        <span className="absolute top-0 whitespace-nowrap bg-[var(--card-bg)] px-1 text-[9px] text-ink">{transitionLabel}</span>
      </div>}
      <div className="pointer-events-none absolute inset-y-0 z-20 w-px bg-ink" style={{ left: center }} aria-hidden="true" />
    </div>

    <div className="relative h-6 overflow-hidden border-y border-ink/20" role="img" aria-label="Stem transition timeline">
      {markerLeft != null && visibleTransition && <div className="absolute inset-y-1 flex items-center overflow-hidden rounded-sm text-[9px] font-semibold text-ink"
        style={{ left: markerLeft, width: markerWidth, backgroundColor: 'color-mix(in srgb, var(--accent2) 35%, transparent)' }}
        title={`${transitionName(visibleTransition)} · ${visibleTransition.clipSec.toFixed(1)} seconds · ${cueLabel}`}>
        <span className="truncate px-1">{transitionName(visibleTransition)}</span>
      </div>}
      <div className="pointer-events-none absolute inset-y-0 z-10 w-px bg-ink" style={{ left: center }} aria-hidden="true" />
      {!visibleTransition && <span className="absolute left-2 top-1 text-[10px] text-muted">No stem transition armed for this pair</span>}
    </div>

    <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-muted">
        <span className="truncate text-ink">On air: {label(current)}</span>
        <span className="truncate">Next: {label(next)}</span>
        {(visibleTransition || current?.stemSeam || next?.stemSeam) && <span className="inline-flex items-center gap-1.5" role="status">
          <MixingDeskStatusIcon icon={activeTransition ? (currentTransitionBeats ? Disc3 : AudioLines) : (nextTransitionBeats ? Disc3 : AudioLines)}
            state="verified" label={transitionLabel} />
          {transitionLabel}
        </span>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1" role="group" aria-label="Timeline audio sync">
          <span className="hidden sm:inline text-muted">Timeline sync</span>
          <button type="button" aria-label="Move timeline earlier by 0.10 seconds" disabled={syncOffsetMs <= -MAX_SYNC_OFFSET_MS}
            onClick={() => setSyncOffsetMs(value => Math.max(-MAX_SYNC_OFFSET_MS, value - SYNC_STEP_MS))} className="h-7 min-w-7 border border-ink/25 text-ink disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink">−</button>
          <output className="mono-num min-w-12 text-center text-muted" aria-live="polite">{syncOffsetMs >= 0 ? '+' : '−'}{Math.abs(syncOffsetMs / 1000).toFixed(2)} s</output>
          <button type="button" aria-label="Move timeline later by 0.10 seconds" disabled={syncOffsetMs >= MAX_SYNC_OFFSET_MS}
            onClick={() => setSyncOffsetMs(value => Math.min(MAX_SYNC_OFFSET_MS, value + SYNC_STEP_MS))} className="h-7 min-w-7 border border-ink/25 text-ink disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink">+</button>
          <button type="button" onClick={() => setSyncOffsetMs(0)} disabled={syncOffsetMs === 0}
            className="h-7 border border-ink/25 px-2 text-ink disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink">Reset</button>
        </div>
        <button type="button" aria-pressed={autoPreview} title="Automatically expand the Stem Beats preview during the transition"
          onClick={() => setAutoPreview(value => !value)} className={`min-h-7 px-2 font-semibold ${autoPreview ? 'text-[var(--accent)]' : 'text-muted'} focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink`}>Auto</button>
        {previewPair && <button type="button" aria-expanded={showPreview} onClick={() => {
          if (showPreview) { setExpanded(false); if (autoWindow) setAutoPreview(false); }
          else setExpanded(true);
        }} className="min-h-7 px-2 font-semibold text-[var(--accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink">{showPreview ? 'Collapse' : 'Expand'}</button>}
      </div>
    </div>
    {cueLabel && <p className="text-[10px] text-muted">{transitionName(visibleTransition)} · {cueLabel} · {visibleTransition?.clipSec.toFixed(1)}s</p>}
    {previewPair && <StemBeatsPreviewPanel pair={previewPair} adminFetch={adminFetch} open={showPreview} onError={setMessage} />}
    {message && <p role="status" className="text-xs text-muted">{message}</p>}
  </section>;
}

function stemPreviewUrl(pair: { outgoingId: string; incomingId: string }, role: 'outgoing' | 'incoming', stem: 'drums' | 'bass' | 'other' | 'vocals', peaks = false) {
  const query = new URLSearchParams({ outgoingId: pair.outgoingId, incomingId: pair.incomingId, role, stem });
  return `/now-playing/stem-beats-preview${peaks ? '-peaks' : ''}?${query}`;
}

function StemBeatsPreviewPanel({ pair, adminFetch, open, onError }: {
  pair: { outgoingId: string; incomingId: string };
  adminFetch: ReturnType<typeof useAdminAuth>['adminFetch'];
  open: boolean;
  onError: (message: string) => void;
}) {
  const [peaks, setPeaks] = useState<Record<string, Peaks>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [audio, setAudio] = useState<{ key: string; url: string } | null>(null);
  useEffect(() => () => { if (audio?.url) URL.revokeObjectURL(audio.url); }, [audio?.url]);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setPeaks({});
    setAudio(null);
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        for (const role of ['outgoing', 'incoming'] as const) {
          for (const stem of ['drums', 'bass', 'other', 'vocals'] as const) {
            const key = `${role}-${stem}`;
            const response = await adminFetch(stemPreviewUrl(pair, role, stem, true), { signal: controller.signal });
            if (!response.ok) throw new Error('This preview expired or is no longer queued. Wait for another Stem Beats transition.');
            const value = await response.json() as Peaks;
            if (!controller.signal.aborted) setPeaks(current => ({ ...current, [key]: value }));
          }
        }
      } catch (cause) {
        if (!controller.signal.aborted) {
          const text = cause instanceof Error ? cause.message : 'Stem waveforms are unavailable.';
          setError(text);
          onError(text);
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [adminFetch, open, pair, onError]);

  async function loadAudio(role: 'outgoing' | 'incoming', stem: 'drums' | 'bass' | 'other' | 'vocals') {
    const key = `${role}-${stem}`;
    try {
      const response = await adminFetch(stemPreviewUrl(pair, role, stem));
      if (!response.ok) throw new Error('This preview expired or is no longer queued.');
      const url = URL.createObjectURL(await response.blob());
      setAudio({ key, url });
      setError(null);
    } catch (cause) {
      const text = cause instanceof Error ? cause.message : 'Stem audio is unavailable.';
      setError(text);
      onError(text);
    }
  }

  return <div className="border-t border-ink/20 pt-2">
    <p className="text-[10px] text-muted">Stem Beats source windows · latest pair is retained for up to 30 minutes.</p>
    {loading && <p role="status" className="mt-2 text-[10px] text-muted">Loading stem waveforms…</p>}
    {error && <p role="alert" className="mt-2 text-[10px] text-muted">{error}</p>}
    <div className="mt-2 grid gap-x-5 sm:grid-cols-2">
      {(['outgoing', 'incoming'] as const).map(role => <div key={role}>
        <h4 className="mb-1 text-[9px] font-bold tracking-[0.16em] text-muted uppercase">{role}</h4>
        {(['drums', 'bass', 'other', 'vocals'] as const).map(stem => {
          const key = `${role}-${stem}`;
          const waveform = peaks[key];
          return <div key={key} className="border-t border-ink/10 py-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] capitalize text-ink">{stem}</span>
              <button type="button" onClick={() => void loadAudio(role, stem)}
                className="shrink-0 text-[9px] font-semibold text-ink underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink">
                {audio?.key === key ? 'Reload audio' : 'Load audio'}
              </button>
            </div>
            {waveform ? <div className="h-7 text-[var(--accent)]"><Waveform peaks={waveform.peaks} /></div>
              : <div className="h-7 border-y border-dashed border-ink/15" />}
            {audio?.key === key && <audio className="mt-1 h-8 w-full" controls preload="none" src={audio.url} aria-label={`Preview ${role} ${stem}`} />}
          </div>;
        })}
      </div>)}
    </div>
  </div>;
}
