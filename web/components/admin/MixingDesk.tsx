'use client';

import { useEffect, useMemo, useState } from 'react';
import { AudioLines, Disc3, Waves } from 'lucide-react';
import { useStationFeed } from '../../hooks/useStationFeed';
import { adminJson, useAdminQuery } from '../../lib/admin-query';
import { useAdminAuth } from '../../lib/adminAuth';
import { MixingDeskStatusIcon } from './stems/MixingDeskStatusIcon';

type Peaks = { durationSec: number; peaks: number[] };
type DeskEvent = { airedAt: string; durationMs?: number; text?: string };
type DeskEvents = {
  jingle?: DeskEvent | null;
  bed?: DeskEvent | null;
  transition?: DeskTransition | null;
};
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
type TimelineMarker = { at: number; duration: number; label: string; kind: 'speech' | 'jingle' | 'bed' | 'transition'; estimated?: boolean };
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

function Waveform({ peaks, progress, compact = false }: { peaks: number[]; progress?: number; compact?: boolean }) {
  const height = compact ? 28 : 48;
  const bars = peaks.length > 240
    ? Array.from({ length: 240 }, (_, index) => Math.max(...peaks.slice(
      Math.floor(index * peaks.length / 240), Math.max(Math.floor(index * peaks.length / 240) + 1, Math.floor((index + 1) * peaks.length / 240)),
    )))
    : peaks;
  return <svg className={`${compact ? 'h-7' : 'h-12'} w-full overflow-hidden`} viewBox={`0 0 ${Math.max(1, bars.length)} ${height}`} preserveAspectRatio="none" aria-hidden="true">
    {bars.map((peak, index) => {
      const barHeight = Math.max(1, peak * (height - 4));
      return <rect key={index} x={index} y={(height - barHeight) / 2} width="0.72" height={barHeight} fill="currentColor" opacity="0.72" />;
    })}
    {progress != null && <line x1={Math.max(0, Math.min(1, progress)) * bars.length} x2={Math.max(0, Math.min(1, progress)) * bars.length}
      y1="0" y2={height} stroke="var(--ink)" strokeWidth="1.2" />}
  </svg>;
}

function TrackWave({ track, progress, adminFetch, enabled }: {
  track: DeskTrack | null | undefined;
  progress?: number;
  adminFetch: ReturnType<typeof useAdminAuth>['adminFetch'];
  enabled: boolean;
}) {
  const id = track?.subsonic_id;
  const result = useAdminQuery<Peaks>({
    key: ['mixing-desk', 'waveform', id], adminFetch, enabled: enabled && !!id, staleTime: 60_000,
    request: (fetcher, signal) => adminJson(fetcher, `/now-playing/waveform-peaks?id=${encodeURIComponent(id!)}`, undefined, signal),
    toastOnError: false,
  });
  return <div className="min-h-12 text-[var(--accent)]">
    {!enabled ? <div className="flex h-12 items-center gap-2 border-y border-dashed border-ink/20 px-2 text-[11px] text-muted">Next waveform loads near its transition.</div>
      : result.data?.peaks?.length ? <Waveform peaks={result.data.peaks} progress={progress} />
      : result.isPending ? <div className="h-12 animate-pulse border-y border-dashed border-ink/20" aria-label="Loading waveform" />
        : <div className="flex h-12 items-center gap-2 border-y border-dashed border-ink/20 px-2 text-[11px] text-muted"><Waves size={14} /> Waveform unavailable</div>}
  </div>;
}

function label(track: DeskTrack | null | undefined) {
  return track?.title ? `${track.title}${track.artist ? ` — ${track.artist}` : ''}` : 'No track';
}

function transitionName(isStemSeam: boolean, beats: boolean) {
  if (!isStemSeam) return 'Normal transition';
  return beats ? 'Stem Beats transition' : 'Stem Blend transition';
}

export default function MixingDesk() {
  const { nowPlaying, state, session, trackStartedAt, leadMs } = useStationFeed();
  const { adminFetch, hydrated, needsAuth } = useAdminAuth();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);

  const current = nowPlaying as DeskTrack | null;
  const currentId = current?.subsonic_id;
  const liveCurrent = state.current as DeskTrack | null | undefined;
  const next = liveCurrent?.subsonic_id === currentId
    ? state.upcoming[0] as DeskTrack | undefined
    : liveCurrent?.subsonic_id ? liveCurrent : state.upcoming[0] as DeskTrack | undefined;
  const duration = Math.max(0, Number(current?.duration) || Number(liveCurrent?.duration) || 0);
  const elapsed = trackStartedAt == null ? 0 : Math.max(0, (now - trackStartedAt) / 1000);
  const progress = duration > 0 ? Math.min(1, elapsed / duration) : undefined;
  const nextStart = next?.startedAt && next === liveCurrent
    ? Date.parse(next.startedAt) + leadMs
    : next?.airsAt ? Date.parse(next.airsAt) + leadMs : NaN;
  const untilNext = Number.isFinite(nextStart) ? Math.max(0, Math.round((nextStart - now) / 1000)) : null;
  const ready = hydrated && !needsAuth;
  const incomingIsStem = next?.stemSeam === true;
  const incomingAlreadyLive = !!next?.subsonic_id && next.subsonic_id !== currentId && next === liveCurrent;
  const outgoingItem = incomingAlreadyLive ? state.history[0] as DeskTrack | undefined : state.current as DeskTrack | undefined;
  const incomingOffsetSec = trackStartedAt != null && Number.isFinite(nextStart)
    ? Math.max(0, (nextStart - trackStartedAt) / 1000) : null;
  const events = useAdminQuery<DeskEvents>({
    key: ['mixing-desk', 'events', currentId], adminFetch, enabled: ready && !!currentId,
    staleTime: 1_000, refetchInterval: 2_000, toastOnError: false,
    request: (fetcher, signal) => adminJson(fetcher, `/now-playing/visual-events?id=${encodeURIComponent(currentId!)}`, undefined, signal),
  });
  const activeTransition = events.data?.transition?.phase === 'active' && events.data.transition.incomingId === currentId
    ? events.data.transition : null;
  const nextTransition = events.data?.transition?.phase === 'upcoming' && events.data.transition.incomingId === next?.subsonic_id
    ? events.data.transition : null;
  const transitionBeats = nextTransition?.kind === 'stem-beats' || (incomingIsStem && outgoingItem?.stemBeats === true);
  const activeTransitionBeats = activeTransition?.kind === 'stem-beats';
  const currentTransitionBeats = activeTransition ? activeTransitionBeats : current?.stemBeats === true;
  const nextTransitionName = transitionName(incomingIsStem || !!nextTransition, transitionBeats);
  const transitionLabel = activeTransition
    ? `${transitionName(true, activeTransitionBeats)} clip is playing`
    : incomingAlreadyLive
      ? `${label(next)} became audible`
      : next && state.airsAtIs === 'fade-start' ? `${nextTransitionName} fade starts` : 'Track change';
  const previewPair = useMemo(() => {
    const transition = activeTransition ?? nextTransition;
    if (transition?.kind === 'stem-beats') return { outgoingId: transition.outgoingId, incomingId: transition.incomingId };
    return incomingIsStem && transitionBeats && outgoingItem?.subsonic_id && next?.subsonic_id
      ? { outgoingId: outgoingItem.subsonic_id, incomingId: next.subsonic_id }
      : null;
  }, [activeTransition, incomingIsStem, next?.subsonic_id, nextTransition, outgoingItem?.subsonic_id, transitionBeats]);
  const activeResumeSec = activeTransition ? Math.max(0, activeTransition.clipSec - activeTransition.leadSec) : 0;
  const timelineDurationSec = activeTransition
    ? Math.max(activeTransition.clipSec, activeResumeSec + activeTransition.incomingNativeDurationSec) : duration;
  const timelineCurrentDurationSec = activeTransition ? activeTransition.incomingNativeDurationSec : duration;
  const timelineIncomingOffsetSec = activeTransition ? null : nextTransition && incomingOffsetSec != null
    ? incomingOffsetSec + Math.max(0, nextTransition.clipSec - nextTransition.leadSec)
    : incomingOffsetSec;
  const timelineIncomingDurationSec = activeTransition ? 0
    : (nextTransition?.incomingNativeDurationSec ?? Number(next?.duration)) || 0;
  const timelineClipStartSec = activeTransition ? 0
    : nextTransition ? incomingOffsetSec : null;
  const timelineTransition = activeTransition ?? nextTransition;
  const timelineClipResumeSec = timelineClipStartSec == null || !timelineTransition
    ? null : timelineClipStartSec + Math.max(0, timelineTransition.clipSec - timelineTransition.leadSec);
  const waveformProgress = activeTransition
    ? activeTransition.incomingNativeDurationSec > 0
      ? Math.max(0, Math.min(1, (elapsed - activeResumeSec) / activeTransition.incomingNativeDurationSec))
      : undefined
    : progress;
  const markers = useMemo(() => {
    if (!trackStartedAt || !timelineDurationSec) return [] as TimelineMarker[];
    const start = trackStartedAt;
    const end = start + timelineDurationSec * 1000;
    const result: TimelineMarker[] = [];
    const add = (kind: TimelineMarker['kind'], airedAt: string | undefined, lengthMs: number, text: string, estimated = false) => {
      const at = Date.parse(airedAt || '') + leadMs;
      if (!Number.isFinite(at) || at >= end || at + Math.max(0, lengthMs) <= start) return;
      result.push({ at: Math.max(start, at) - start, duration: Math.max(0, Math.min(lengthMs, end - Math.max(start, at))), label: text, kind, estimated });
    };
    for (const turn of session.messages) {
      if (turn.role !== 'segment' || turn.meta?.carried === true) continue;
      const length = Number(turn.meta?.durationMs);
      if (typeof turn.meta?.airedAt === 'string' && Number.isFinite(length) && length > 0) {
        add('speech', turn.meta.airedAt, length, turn.text || 'Speech');
      }
    }
    if (events.data?.jingle) add('jingle', events.data.jingle.airedAt, events.data.jingle.durationMs ?? 0, 'Jingle');
    if (events.data?.bed) add('bed', events.data.bed.airedAt, events.data.bed.durationMs ?? 0, 'Bed');
    if (!activeTransition && Number.isFinite(nextStart)) add('transition', new Date(nextStart - leadMs).toISOString(), 1, transitionLabel, !incomingAlreadyLive);
    return result.sort((a, b) => a.at - b.at);
  }, [activeTransition, events.data, leadMs, next, nextStart, session.messages, state.airsAtIs, timelineDurationSec, trackStartedAt, transitionLabel]);

  return <section className="grid min-w-0 gap-3" aria-label="Mixing Desk">
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="min-w-0 border border-ink/25 p-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[9px] font-bold tracking-[0.18em] text-muted uppercase">On air</p>
            <h3 className="truncate text-sm font-semibold text-ink">{label(current)}</h3>
            <p className="truncate text-[11px] text-muted">{current?.album || ' '}</p>
          </div>
          <span className="shrink-0 mono-num text-[11px] text-muted">{formatTime(elapsed)} / {duration ? formatTime(duration) : '—'}</span>
        </div>
        <div className="mt-2"><TrackWave track={current} progress={waveformProgress} adminFetch={adminFetch} enabled={ready} /></div>
        <TrackTimeline markers={markers} playheadSec={elapsed} durationSec={timelineCurrentDurationSec}
          currentOffsetSec={activeResumeSec} incomingOffsetSec={timelineIncomingOffsetSec}
          incomingDurationSec={timelineIncomingDurationSec} clipStartSec={timelineClipStartSec}
          clipResumeSec={timelineClipResumeSec}
          clipDurationSec={timelineTransition?.clipSec ?? 0} clipLabel={timelineTransition ? transitionName(true, timelineTransition.kind === 'stem-beats') : undefined}
          cueSummary={timelineTransition ? `${formatSourceTime(timelineTransition.outgoingCueSec)} out → ${formatSourceTime(timelineTransition.incomingCueSec)} in` : undefined} />
        <div className="flex items-center justify-between gap-2 text-[10px] text-muted">
          <span>Playhead follows your stream buffer</span>
          {(current?.stemSeam || activeTransition) && <StemBadge beats={currentTransitionBeats} label={transitionName(true, currentTransitionBeats)} />}
        </div>
      </div>
      <div className="min-w-0 border border-ink/25 p-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[9px] font-bold tracking-[0.18em] text-muted uppercase">Next</p>
            <h3 className="truncate text-sm font-semibold text-ink">{label(next)}</h3>
            <p className="truncate text-[11px] text-muted">{next?.album || ' '}</p>
          </div>
          <span className="shrink-0 mono-num text-[11px] text-muted">{untilNext == null ? 'Timing unknown' : `in ${formatTime(untilNext)}`}</span>
        </div>
        <div className="mt-2"><TrackWave track={next} adminFetch={adminFetch}
          enabled={ready && untilNext != null && untilNext < 120} /></div>
        <div className="flex items-center justify-between gap-2 text-[10px] text-muted">
          <span>{activeTransition ? `${transitionName(true, activeTransitionBeats)} clip playing` : next ? nextTransitionName : 'Waiting for the next track'}</span>
          {(incomingIsStem || nextTransition) && <StemBadge beats={transitionBeats} label={transitionBeats ? 'Stem Beats armed' : 'Stem Blend armed'} />}
        </div>
      </div>
    </div>
    {(incomingIsStem || nextTransition || activeTransition) && <p role="status" className="flex items-center gap-2 text-[11px] text-muted">
      <MixingDeskStatusIcon icon={activeTransition ? (activeTransitionBeats ? Disc3 : AudioLines) : (transitionBeats ? Disc3 : AudioLines)} state="verified" label={activeTransition ? transitionName(true, activeTransitionBeats) : nextTransitionName} />
      {activeTransition ? `${transitionName(true, activeTransitionBeats)} clip is playing.` : `${nextTransitionName} is armed for this pair.`}
    </p>}
    {previewPair && <StemBeatsPreviewPanel pair={previewPair} adminFetch={adminFetch} />}
  </section>;
}

function TrackTimeline({ markers, playheadSec, durationSec, currentOffsetSec, incomingOffsetSec, incomingDurationSec, clipStartSec, clipResumeSec, clipDurationSec, clipLabel, cueSummary }: {
  markers: TimelineMarker[];
  playheadSec: number;
  durationSec: number;
  currentOffsetSec: number;
  incomingOffsetSec: number | null;
  incomingDurationSec: number;
  clipStartSec: number | null;
  clipResumeSec: number | null;
  clipDurationSec: number;
  clipLabel?: string;
  cueSummary?: string;
}) {
  const hasIncoming = incomingOffsetSec != null && incomingDurationSec > 0;
  const hasClip = clipStartSec != null && clipDurationSec > 0;
  const clipEndSec = hasClip ? clipStartSec + clipDurationSec : 0;
  const spanSec = Math.max(currentOffsetSec + durationSec, hasIncoming ? incomingOffsetSec + incomingDurationSec : 0,
    clipEndSec, 1);
  const currentLeft = currentOffsetSec / spanSec * 100;
  const currentWidth = durationSec / spanSec * 100;
  const incomingLeft = hasIncoming ? incomingOffsetSec / spanSec * 100 : 0;
  const incomingWidth = hasIncoming ? incomingDurationSec / spanSec * 100 : 0;
  const clipLeft = hasClip ? clipStartSec / spanSec * 100 : 0;
  const clipWidth = hasClip ? clipDurationSec / spanSec * 100 : 0;
  return <div className="mt-2" aria-label="Track timeline">
    <div className="relative h-12 border-y border-ink/20" role="img" aria-label={[...markers.map(marker => marker.label), ...(hasClip ? [`${clipLabel ?? 'Stem transition'} rendered clip`] : [])].join(', ') || 'Track and transition timeline'}>
      <div className="absolute top-1 h-3 bg-[var(--accent)]/20" style={{ left: `${currentLeft}%`, width: `${currentWidth}%` }} />
      {hasIncoming && <div className="absolute top-7 h-3 bg-[var(--accent2)]/25" style={{ left: `${incomingLeft}%`, width: `${incomingWidth}%` }} />}
      {hasClip && <div className="absolute top-5 h-1 bg-[var(--accent2)]" style={{ left: `${clipLeft}%`, width: `${clipWidth}%` }} title={`${clipLabel ?? 'Stem transition'} rendered clip`} />}
      {hasClip && clipResumeSec != null && <div className="absolute bottom-0 top-0 w-px bg-[var(--accent2)]" style={{ left: `${clipResumeSec / spanSec * 100}%` }} title="Incoming source resumes" aria-hidden="true" />}
      <div className="absolute bottom-0 top-0 w-px bg-ink" style={{ left: `${Math.max(0, Math.min(100, playheadSec / spanSec * 100))}%` }} aria-hidden="true" />
      {markers.map((marker, index) => {
        const color = marker.kind === 'speech' ? 'bg-[var(--accent)]' : marker.kind === 'jingle' ? 'bg-[var(--accent2)]' : marker.kind === 'bed' ? 'bg-ink/60' : 'bg-ink';
        const width = marker.duration > 0 ? Math.max(0.35, marker.duration / (spanSec * 1000) * 100) : 0.35;
        const height = marker.kind === 'transition' ? 'top-0 h-full' : 'top-1 h-3';
        return <span key={`${marker.kind}-${marker.at}-${index}`} className={`absolute ${height} min-w-[2px] ${color} ${marker.estimated ? 'opacity-50' : 'opacity-90'}`}
          style={{ left: `${Math.max(0, Math.min(100, marker.at / (spanSec * 1000) * 100))}%`, width: `${width}%` }} title={`${marker.estimated ? 'Estimated ' : ''}${marker.label}`} />;
      })}
    </div>
    <div className="mt-1 flex justify-between text-[9px] font-semibold tracking-wide text-muted">
      <span>ON AIR</span>{hasIncoming && <span>INCOMING</span>}
    </div>
    <div className="mt-1 flex min-h-4 flex-wrap gap-x-3 gap-y-1 text-[9px] text-muted">
      {markers.map((marker, index) => <span key={`${marker.kind}-${index}`} className={marker.kind === 'transition' ? 'font-semibold text-ink' : undefined}>
        {marker.estimated ? 'Est. ' : ''}{marker.label}
      </span>)}
      {hasClip && <span>{clipLabel} clip {formatTime(clipDurationSec)} · incoming source resumes at {formatTime(clipResumeSec!)} · cues {cueSummary}</span>}
      {!markers.length && !hasClip && <span>No spoken or imaging markers in this track window</span>}
    </div>
  </div>;
}

const STEMS = ['drums', 'bass', 'other', 'vocals'] as const;
type PreviewRole = 'outgoing' | 'incoming';
type PreviewStem = typeof STEMS[number];

function stemPreviewUrl(pair: { outgoingId: string; incomingId: string }, role: PreviewRole, stem: PreviewStem, peaks = false) {
  const query = new URLSearchParams({ outgoingId: pair.outgoingId, incomingId: pair.incomingId, role, stem });
  return `/now-playing/stem-beats-preview${peaks ? '-peaks' : ''}?${query}`;
}

function StemBeatsPreviewPanel({ pair, adminFetch }: {
  pair: { outgoingId: string; incomingId: string };
  adminFetch: ReturnType<typeof useAdminAuth>['adminFetch'];
}) {
  const [open, setOpen] = useState(false);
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
          for (const stem of STEMS) {
            const key = `${role}-${stem}`;
            if (peaks[key]) continue;
            const response = await adminFetch(stemPreviewUrl(pair, role, stem, true), { signal: controller.signal });
            if (!response.ok) throw new Error('This preview expired or is no longer queued. Wait for another Stem Beats transition.');
            const value = await response.json() as Peaks;
            if (!controller.signal.aborted) setPeaks(current => ({ ...current, [key]: value }));
          }
        }
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Stem waveforms are unavailable.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [adminFetch, open, pair]);

  async function loadAudio(role: PreviewRole, stem: PreviewStem) {
    const key = `${role}-${stem}`;
    try {
      const response = await adminFetch(stemPreviewUrl(pair, role, stem));
      if (!response.ok) throw new Error('This preview expired or is no longer queued.');
      const url = URL.createObjectURL(await response.blob());
      setAudio({ key, url });
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Stem audio is unavailable.');
    }
  }

  return <div className="border-t border-ink/20 pt-2">
    <button type="button" aria-expanded={open} onClick={() => setOpen(value => !value)}
      className="text-[10px] font-semibold tracking-[0.12em] text-ink uppercase focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink">
      {open ? 'Hide Stem Beats preview' : 'Show Stem Beats preview'}
    </button>
    {open && <>
      <p className="mt-1 text-[10px] text-muted">The latest extracted pair is kept for up to 30 minutes.</p>
      {loading && <p role="status" className="mt-2 text-[10px] text-muted">Loading stem waveforms…</p>}
      {error && <p role="alert" className="mt-2 text-[10px] text-muted">{error}</p>}
      <div className="mt-2 grid gap-x-5 sm:grid-cols-2">
        {(['outgoing', 'incoming'] as const).map(role => <div key={role}>
          <h4 className="mb-1 text-[9px] font-bold tracking-[0.16em] text-muted uppercase">{role}</h4>
          {STEMS.map(stem => {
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
              {waveform ? <div className="text-[var(--accent)]"><Waveform peaks={waveform.peaks} compact /></div>
                : <div className="h-7 border-y border-dashed border-ink/15" />}
              {audio?.key === key && <audio className="mt-1 h-8 w-full" controls preload="none" src={audio.url} aria-label={`Preview ${role} ${stem}`} />}
            </div>;
          })}
        </div>)}
      </div>
    </>}
  </div>;
}

function StemBadge({ beats, label: text }: { beats: boolean; label: string }) {
  return <span className="inline-flex items-center gap-1 font-semibold tracking-[0.08em] text-[var(--accent)] uppercase">
    {beats ? <Disc3 size={12} /> : <AudioLines size={12} />}{text}
  </span>;
}

function formatTime(seconds: number) {
  const value = Math.max(0, Math.floor(seconds));
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
}

function formatSourceTime(seconds: number) {
  const value = Math.max(0, seconds);
  const minutes = Math.floor(value / 60);
  return `${minutes}:${(value - minutes * 60).toFixed(3).padStart(6, '0')}`;
}
