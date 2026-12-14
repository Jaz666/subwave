'use client';

import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, Play } from 'lucide-react';
import { useDynamicStyle } from '../../../hooks/useDynamicStyle';
import { adminJson, type AdminFetch } from '../../../lib/admin-query';
import { errorMessage } from '../../../lib/notify';
import { Btn } from '../ui';
import { settingsHref } from '../settings/settings-link';
import { useLibrary } from './LibraryContext';

const endpoint = '/library/beat-grids';
const queryKey = ['library', 'beat-grids'] as const;
const number = new Intl.NumberFormat();
type Status = {
  enabled: boolean;
  paused: boolean;
  retaggedCount: number;
  prepareCues: boolean;
  prepareBlend: boolean;
  pickTimeDevice: 'cpu' | 'gpu';
  counts: { total: number; whole: number; legacy: number; blendOutgoing?: number } | null;
  job: {
    kind: 'beat-grid' | 'stem-beats-selection' | 'stem-beats' | 'retagged-refresh';
    status: 'running' | 'cancelling' | 'cancelled' | 'complete' | 'failed';
    total: number;
    ready: number;
    sparse: number;
    skipped: number;
    failed: number;
    prepareCues: boolean;
    prepareBlend: boolean;
    cuesPrepared: number;
    noCues: number;
    cueSkipped: number;
    cueFailed: number;
    cueError: string | null;
    waiting: boolean;
    paused: boolean;
    device: 'cpu' | 'gpu' | null;
    fallbackReason: string | null;
    error: string | null;
  } | null;
};

function useBeatGrids(adminFetch: AdminFetch, ready = true) {
  const client = useQueryClient();
  const status = useQuery({
    queryKey, enabled: ready,
    queryFn: ({ signal }) => adminJson<Status>(adminFetch, endpoint, undefined, signal),
    refetchInterval: query => {
      const phase = query.state.data?.job?.status;
      return !query.state.data?.counts || phase === 'running' || phase === 'cancelling' ? 1500 : 15_000;
    },
  });
  const action = useMutation({
    mutationFn: ({ suffix = '', method = 'POST', body }: { suffix?: string; method?: string; body?: object }) =>
      adminJson<Status>(adminFetch, endpoint + suffix, {
        method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
      }),
    onSuccess: value => client.setQueryData(queryKey, value),
  });
  const phase = status.data?.job?.status;
  return { ...status, action, running: phase === 'running' || phase === 'cancelling' };
}

const help = 'Whole-track grids help transitions land on the beat, even when a track ends early. Legacy grids cover the beginning or end. When the mixer plays a track from the local MUSIC_LIBRARY_PATH mount, grid-based timing is skipped.';

export function BeatGridRow({ openAdvanced, busy, analysisOff }: { openAdvanced: () => void; busy: boolean; analysisOff: boolean }) {
  const { adminFetch, ready } = useLibrary();
  const { data, error, action, running } = useBeatGrids(adminFetch, ready);
  const counts = data?.counts;
  const transitionPrep = !!(data?.prepareCues || data?.prepareBlend);
  const paused = running ? data?.job?.paused : data?.paused;
  const coverage = counts?.total ? counts.whole / counts.total * 100 : 0;
  const fill = useRef<HTMLSpanElement>(null);
  useDynamicStyle(fill, { width: `${coverage}%` });
  return (
    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2 border-t border-dashed border-separator-strong pt-3">
      <span className="caption flex items-center gap-2"><Activity size={13} /> {transitionPrep ? 'Transition prep' : 'Beat grids'}</span>
      {counts && (
        <>
          <span className="lib-minibar" role="progressbar" aria-label="Whole-track beat grid coverage"
            aria-valuemin={0} aria-valuemax={100} aria-valuenow={coverage}>
            <span ref={fill} />
          </span>
          <span className="caption mono-num !tracking-[0.04em] !normal-case">
            Whole-track {number.format(counts.whole)} / {number.format(counts.total)} · Legacy {number.format(counts.legacy)}
          </span>
          {data?.prepareBlend && <span className="caption mono-num !tracking-[0.04em] !normal-case">
            Blend grid + outro {number.format(counts.blendOutgoing ?? 0)} / {number.format(counts.whole)}
          </span>}
        </>
      )}
      {data && !counts && <span className="text-[11px] text-muted">Counting coverage…</span>}
      <span className="ml-auto flex items-center gap-2">
        <Btn sm tone="accent" onClick={openAdvanced} disabled={!data?.enabled || analysisOff || busy || running}>
          <Play size={12} /> {transitionPrep ? 'Prepare transition data' : 'Prepare beat grids'}
        </Btn>
        {data?.enabled && (
          <Btn sm disabled={action.isPending || data.job?.status === 'cancelling'}
            onClick={() => action.mutate({ suffix: running ? '/backfill' : '', method: 'PATCH', body: { paused: !paused } })}>
            {paused ? 'Resume' : 'Pause'}
          </Btn>
        )}
      </span>
      <div className="basis-full text-[11px] leading-relaxed text-muted">
        <p>{help}</p>
        <p>
          {data && !data.enabled ? 'Using Legacy grids. ' : analysisOff ? 'Analyzer unavailable. ' : data?.paused ? 'Automatic preparation paused. ' : ''}
          {transitionPrep && <>This job prepares Beat This grids{data?.prepareCues ? ' and eligible Stem Beats cues' : ''}{data?.prepareBlend ? '. Stem Blend uses the grids and existing outro cues from Acoustic Analysis' : ''}. Pair checks and stem extraction happen at pick time. </>}
          {data?.enabled && (running ? 'Pause lets the current backfill track finish. ' : 'Pause stops automatic preparation. Saved grids stay in use. ')}
          <a className="font-bold text-vermilion underline underline-offset-2" href={settingsHref('library', 'beat-grids')}>
            Manage beat grids in Advanced settings →
          </a>
        </p>
      </div>
      {(error || action.error) && <p role="alert" className="basis-full text-[11px] text-vermilion">{errorMessage(action.error ?? error)}</p>}
    </div>
  );
}

export function BeatGridLibraryJob() {
  const { adminFetch, ready } = useLibrary();
  const { data, action } = useBeatGrids(adminFetch, ready);
  return <>
    <BeatGridProgress job={data?.job} onPause={paused => action.mutate({ suffix: '/backfill', method: 'PATCH', body: { paused } })}
      onCancel={() => action.mutate({ suffix: '/cancel' })} pending={action.isPending} />
    {action.error && <p role="alert" className="text-[11px] text-vermilion">{errorMessage(action.error)}</p>}
  </>;
}

function BeatGridProgress({ job, onPause, onCancel, pending }: {
  job: Status['job'] | undefined; onPause: (paused: boolean) => void; onCancel: () => void; pending: boolean;
}) {
  if (!job) return null;
  const running = job.status === 'running' || job.status === 'cancelling';
  const finished = job.ready + job.sparse + job.skipped + job.failed;
  const transitionJob = job.prepareBlend || job.prepareCues;
  const jobLabel = job.kind === 'retagged-refresh'
    ? 'Retagged-track refresh'
    : job.kind === 'stem-beats'
    ? 'Stem Beats cue prep'
    : transitionJob ? 'New Style transition prep' : 'Beat grid run';
  const statusLabel = (() => {
    if (job.status === 'running') {
      if (job.paused) return job.waiting ? 'Paused before the next track' : 'Pausing after this track';
      if (job.waiting) return 'Waiting for quiet time or library maintenance';
      if (!job.total) return 'Finding eligible tracks';
      if (job.kind === 'retagged-refresh') return 'Refreshing retagged tracks';
      if (job.kind === 'stem-beats') return 'Preparing Stem Beats cues';
      if (job.kind === 'stem-beats-selection') return 'Preparing selected transition data';
      return transitionJob ? 'Preparing New Style transition data' : 'Preparing beat grids';
    }
    if (job.status === 'cancelling') return 'Cancelling after this track';
    if (job.status === 'complete') return `${jobLabel} complete`;
    if (job.status === 'cancelled') return `${jobLabel} cancelled`;
    return `${jobLabel} failed`;
  })();
  return (
    <div className="flex basis-full flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
      <div role="status" className="flex flex-wrap gap-x-2">
        <b>{statusLabel}</b>
        {job.kind === 'stem-beats'
          ? <span>{job.cuesPrepared + job.noCues + job.cueSkipped + job.cueFailed} / {job.total} · {job.cuesPrepared} cue-ready · {job.noCues} no cues · {job.cueSkipped} skipped · {job.cueFailed} failed</span>
          : <span>{finished} / {job.total} · {job.ready} ready · {job.sparse} no usable grid · {job.skipped} skipped · {job.failed} failed</span>}
        {job.prepareCues && <span>Stem Beats: {job.cuesPrepared} cue-ready · {job.noCues} no cues · {job.cueSkipped} not eligible · {job.cueFailed} failed</span>}
        {job.prepareBlend && <span>Stem Blend uses the shared grid and existing Acoustic Analysis outro cue; pair checks and extraction are at pick time</span>}
        {job.device && <span>Last measured on {job.device === 'gpu' ? 'CUDA' : 'CPU'}</span>}
        {job.fallbackReason && <span>CPU fallback · {job.fallbackReason}</span>}
        {job.cueError && <span>Stem Beats cue preparation paused · {job.cueError}</span>}
        {job.error && <span>{job.error}</span>}
      </div>
      {job.status === 'running' && (
        <Btn sm onClick={() => onPause(!job.paused)} disabled={pending}>
          {job.paused ? 'Resume job' : 'Pause job'}
        </Btn>
      )}
      {running && (
        <Btn sm onClick={onCancel} disabled={pending || job.status === 'cancelling'}>
          Cancel job
        </Btn>
      )}
    </div>
  );
}

export function BeatGridAdvanced({ adminFetch, ready, onDone, analysisOff, busy, chooseMode = false, fixedRefresh, fixedRetagged, showProgress = true }: {
  adminFetch: AdminFetch;
  ready?: boolean;
  onDone?: () => void;
  analysisOff?: boolean;
  busy: boolean;
  chooseMode?: boolean;
  fixedRefresh?: boolean;
  fixedRetagged?: boolean;
  showProgress?: boolean;
}) {
  const { data, error, action, running } = useBeatGrids(adminFetch, ready);
  const [selectedRefresh, setRefresh] = useState(false);
  const refresh = fixedRefresh ?? selectedRefresh;
  const [limit, setLimit] = useState(100);
  const transitionPrep = !!(data?.prepareCues || data?.prepareBlend);
  const retaggedRefresh = fixedRetagged === true;
  return (
    <div className={`flex flex-col gap-3 text-[12px] text-ink${onDone ? ' p-3 sm:p-5' : ''}`}>
      {fixedRefresh === undefined && !retaggedRefresh && <p className="text-muted">{help}</p>}
      {chooseMode && data && !data.enabled && (
        <div className="lib-batch self-start">
          <label htmlFor="beat-grid-style">Grid style</label>
          <select id="beat-grid-style" value="legacy" disabled={action.isPending}
            onChange={e => { if (e.target.value === 'whole') action.mutate({ method: 'PATCH', body: { enabled: true } }); }}>
            <option value="legacy">Legacy</option>
            <option value="whole">Whole-track (Beat This; one-way)</option>
          </select>
        </div>
      )}
      {chooseMode && data?.enabled && <p role="status">Whole-track Beat This grids are active. This opt-in cannot be reversed.</p>}
      {!retaggedRefresh && data && !data.enabled && <p>
        Legacy grids are active. Choosing Whole-track is permanent; this station cannot switch back afterward.
        {!chooseMode && <> <a className="font-bold text-vermilion underline" href={settingsHref('library', 'beat-grids')}>Open Advanced settings</a>.</>}
      </p>}
      {analysisOff && <p>
        Start or connect the analyzer, then reopen Library Tagger.{' '}
        <a className="font-bold text-vermilion underline" href="/manual/analysis">Analyzer setup help</a>
      </p>}
      {fixedRefresh === undefined && !retaggedRefresh && <fieldset className="grid gap-2">
        <legend className="mb-2 font-semibold">Preparation job</legend>
        <label className="flex items-start gap-2">
          <input className="accent-[var(--accent)]" type="radio" name="beat-grid-job" checked={!refresh} onChange={() => setRefresh(false)} />
          <span><b>{transitionPrep ? 'Prepare New Style transition data' : 'Prepare beat grids'}</b><br /><span className="text-muted">Fill missing or outdated grids{data?.prepareCues ? ' and fit eligible Stem Beats cues' : ''}{data?.prepareBlend ? '; Stem Blend uses these grids with its existing Acoustic Analysis outro cue' : ''}{transitionPrep ? '.' : ' in whole-track coverage.'}</span></span>
        </label>
        <label className="flex items-start gap-2">
          <input className="accent-[var(--accent)]" type="radio" name="beat-grid-job" checked={refresh} onChange={() => setRefresh(true)} />
          <span><b>{transitionPrep ? 'Re-scan New Style transition data' : 'Re-measure beat grids'}</b><br /><span className="text-muted">Refresh existing whole-track results{data?.prepareCues ? ' and re-fit eligible Stem Beats cues' : ''}{data?.prepareBlend ? '; Stem Blend uses these grids with its existing Acoustic Analysis outro cue' : ''}.</span></span>
        </label>
      </fieldset>}
      {!retaggedRefresh && fixedRefresh !== undefined && <p className="text-muted">
        {transitionPrep
          ? `${fixedRefresh ? 'Refresh' : 'Prepare'} New Style transition data: whole-track Beat This grids${fixedRefresh ? ' are re-measured' : ' are filled when missing'}${data?.prepareCues ? ', eligible Stem Beats cues are fitted' : ''}${data?.prepareBlend ? ', and Stem Blend uses these grids with its existing Acoustic Analysis outro cue' : ''}. Pair checks and stem extraction happen at pick time.`
          : `${fixedRefresh ? 'Refresh' : 'Prepare'} whole-track Beat This grids.`}
      </p>}
      {!retaggedRefresh && data?.prepareBlend && data.counts && <p className="text-muted">
        Stem Blend outgoing evidence: {number.format(data.counts.blendOutgoing ?? 0)} tracks have both a current grid and a saved Acoustic Analysis outro cue. Pair tempo fit is checked at pick time.
      </p>}
      {!retaggedRefresh && <div className="flex flex-wrap gap-x-4 gap-y-2">
        <div className="lib-batch">
          <label htmlFor="beat-grid-limit">Tracks to process</label>
          <select id="beat-grid-limit" value={limit} onChange={e => setLimit(Number(e.target.value))}>
            <option value={100}>Up to 100</option>
            <option value={500}>Up to 500</option>
            <option value={5000}>Up to 5,000</option>
            <option value={10000}>Up to 10,000</option>
            <option value={0}>All eligible tracks</option>
          </select>
        </div>
      </div>}
      <p className="text-muted">Library jobs use CUDA when available and fall back to CPU.</p>
      {chooseMode && data?.enabled && (
        <div>
          <div className="lib-batch w-fit">
            <label htmlFor="beat-grid-pick-device">Pick-time device</label>
            <select id="beat-grid-pick-device" value={data.pickTimeDevice} disabled={action.isPending}
              onChange={e => action.mutate({ method: 'PATCH', body: { pickTimeDevice: e.target.value } })}>
              <option value="cpu">CPU</option>
              <option value="gpu">CUDA</option>
            </select>
          </div>
          <p className="mt-1 text-muted">Used for automatic grid preparation on queued or airing tracks.</p>
        </div>
      )}
      {retaggedRefresh && data && <p className="text-muted">
        {number.format(data.retaggedCount)} retagged {data.retaggedCount === 1 ? 'track is' : 'tracks are'} waiting. This refreshes their Beat This grids and eligible Stem Beats cues.
      </p>}
      {(error || action.error) && <p role="alert" className="text-vermilion">{errorMessage(action.error ?? error)}</p>}
      {showProgress && <BeatGridProgress job={data?.job} onPause={paused => action.mutate({ suffix: '/backfill', method: 'PATCH', body: { paused } })}
        onCancel={() => action.mutate({ suffix: '/cancel' })} pending={action.isPending} />}
      <div className="flex justify-end gap-2 border-t border-dashed border-separator-strong pt-3">
        {onDone && <Btn onClick={onDone}>Close</Btn>}
        <Btn tone="accent" disabled={!data?.enabled || (retaggedRefresh && !data.retaggedCount) || analysisOff || busy || running || action.isPending}
          onClick={() => action.mutate({ suffix: '/backfill', body: {
            limit: retaggedRefresh ? 0 : limit,
            refresh: retaggedRefresh ? true : refresh,
            ...(retaggedRefresh ? { retaggedOnly: true, refreshCues: true } : {}),
          } }, { onSuccess: onDone })}>
          <Play size={12} /> {transitionPrep
            ? retaggedRefresh ? 'Refresh retagged tracks' : refresh ? 'Re-scan transition data' : 'Prepare transition data'
            : retaggedRefresh ? 'Refresh retagged tracks' : refresh ? 'Re-measure beat grids' : 'Prepare beat grids'}
        </Btn>
      </div>
    </div>
  );
}
