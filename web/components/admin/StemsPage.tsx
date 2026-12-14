'use client';

import Link from 'next/link';
import { useState } from 'react';
import { AudioLines, Disc3, Pause, Play, RefreshCw, Settings2, type LucideIcon } from 'lucide-react';
import { adminJson, useAdminQuery } from '../../lib/admin-query';
import { useAdminAuth } from '../../lib/adminAuth';
import { Button } from '../ui/button';
import { V3AlertDialog } from '../ui/alert-dialog';
import { settingsHref } from './settings/settings-link';
import { settingsKeys } from './settings/queries';
import StemBeatsCueReadyList, { type StemBeatsCandidate } from './StemBeatsCueReadyList';
import { MixingDeskStatusIcon } from './stems/MixingDeskStatusIcon';
import { BeatGridAdvanced } from './library/BeatGridControls';

type SettingsResponse = {
  values?: {
    transitions?: {
      stemsEnabled?: boolean;
      stemsStyle?: 'legacy' | 'new-style';
      newStyleStemBeats?: boolean;
      newStyleStemBlends?: boolean;
    };
    audio?: { wholeTrackBeatGrids?: boolean | null };
  };
};

type Job = {
  kind: 'beat-grid' | 'stem-beats-selection' | 'stem-beats' | 'retagged-refresh';
  status: 'running' | 'cancelling' | 'cancelled' | 'complete' | 'failed';
  total: number;
  ready: number;
  sparse: number;
  skipped: number;
  failed: number;
  prepareCues: boolean;
  cuesPrepared: number;
  noCues: number;
  cueSkipped: number;
  cueFailed: number;
  cueError: string | null;
  lastGridMs?: number | null;
  lastCueMs?: number | null;
  waiting: boolean;
  paused: boolean;
  device: 'cpu' | 'gpu' | null;
  fallbackReason: string | null;
  error: string | null;
};

type BeatGridStatus = {
  enabled: boolean;
  retaggedCount: number;
  prepareCues: boolean;
  job: Job | null;
  latestStemPreparation?: { kind?: 'stem-blend' | 'stem-beats'; sourceMs: number | null; extractionMs: number | null; renderMs: number } | null;
};

const formatMs = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

export default function StemsPage() {
  const { adminFetch, hydrated, needsAuth } = useAdminAuth();
  const ready = hydrated && !needsAuth;
  const settings = useAdminQuery<SettingsResponse>({
    key: settingsKeys.detail(), adminFetch, enabled: ready, refetchInterval: 10_000,
    request: (fetcher, signal) => adminJson(fetcher, '/settings', undefined, signal), toastOnError: false,
  });
  const transitions = settings.data?.values?.transitions;
  const stemsOn = transitions?.stemsEnabled !== false;
  const newStyle = transitions?.stemsStyle === 'new-style';
  const beatsOn = transitions?.newStyleStemBeats === true;
  const stemsSettingsUrl = settingsHref('stems', 'stems');
  const grids = useAdminQuery<BeatGridStatus>({
    key: ['library', 'beat-grids'], adminFetch, enabled: ready,
    refetchInterval: query => {
      const status = query.state.data?.job?.status;
      return status === 'running' || status === 'cancelling' ? 1_500 : 15_000;
    },
    request: (fetcher, signal) => adminJson(fetcher, '/library/beat-grids', undefined, signal), toastOnError: false,
  });
  const candidates = useAdminQuery<{ tracks: StemBeatsCandidate[] }>({
    key: ['library', 'stem-beats', 'candidates'], adminFetch, enabled: ready && stemsOn && newStyle && beatsOn,
    refetchInterval: 30_000,
    request: (fetcher, signal) => adminJson(fetcher, '/library/stem-beats/candidates', undefined, signal), toastOnError: false,
  });
  const activeJob = grids.data?.job;
  const latestPrep = grids.data?.latestStemPreparation;
  const jobRunning = activeJob?.status === 'running' || activeJob?.status === 'cancelling';
  const candidateRows = candidates.data?.tracks ?? [];
  const scannedRows = candidateRows.filter(item => item.scanned);
  const incomingRows = scannedRows.filter(item => item.incomingReady).length;
  const outgoingRows = scannedRows.filter(item => item.outgoingReady).length;
  const bothRows = scannedRows.filter(item => item.incomingReady && item.outgoingReady).length;
  const noCueRows = scannedRows.length - scannedRows.filter(item => item.incomingReady || item.outgoingReady).length;
  const [bulkRescanOpen, setBulkRescanOpen] = useState(false);
  const [bulkRescanBusy, setBulkRescanBusy] = useState(false);
  const [jobControlBusy, setJobControlBusy] = useState(false);
  const [jobControlAction, setJobControlAction] = useState<'pause' | 'resume' | 'cancel' | null>(null);
  const [jobControlError, setJobControlError] = useState('');

  const refreshAfterSelection = async () => {
    await Promise.all([grids.refetch(), candidates.refetch()]);
  };
  const cancelJob = async () => {
    setJobControlBusy(true);
    setJobControlAction('cancel');
    setJobControlError('');
    try {
      await adminJson(adminFetch, '/library/beat-grids/cancel', { method: 'POST' });
      await grids.refetch();
    } catch (reason) {
      setJobControlError(reason instanceof Error ? reason.message : 'The job could not be cancelled.');
    } finally {
      setJobControlBusy(false);
      setJobControlAction(null);
    }
  };
  const setJobPaused = async (paused: boolean) => {
    setJobControlBusy(true);
    setJobControlAction(paused ? 'pause' : 'resume');
    setJobControlError('');
    try {
      await adminJson(adminFetch, '/library/beat-grids/backfill', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paused }),
      });
      await grids.refetch();
    } catch (reason) {
      setJobControlError(reason instanceof Error ? reason.message : 'The job could not be updated.');
    } finally {
      setJobControlBusy(false);
      setJobControlAction(null);
    }
  };
  const startBulkRescan = async () => {
    setBulkRescanBusy(true);
    setJobControlError('');
    try {
      await adminJson(adminFetch, '/library/beat-grids/backfill', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: 0, refresh: true }),
      });
      setBulkRescanOpen(false);
      await refreshAfterSelection();
    } catch (reason) {
      setJobControlError(reason instanceof Error ? reason.message : 'The bulk rescan could not be started.');
    } finally {
      setBulkRescanBusy(false);
    }
  };

  if (!ready || settings.isPending) return null;

  return <div className="grid min-w-0 gap-5">
    <header className="max-w-3xl">
      <h1 className="font-display text-3xl font-bold text-ink">Stems</h1>
      <p className="mt-2 text-sm leading-relaxed text-muted">Blend instruments between compatible songs or bring suitable songs together on the beat. If a pairing doesn’t suit stems, the usual transition plays.</p>
    </header>

    <section className="grid gap-2 border border-ink p-4" aria-labelledby="retagged-refresh-title">
      <h2 id="retagged-refresh-title" className="font-display text-lg font-bold">Retagged-track refresh</h2>
      <p className="text-sm text-muted">Refresh transition data for tracks marked during library reconciliation. Eligible Stem Beats cues refresh with their grids.</p>
      <BeatGridAdvanced adminFetch={adminFetch} ready={ready} analysisOff={false} busy={jobRunning}
        fixedRetagged showProgress={false} />
    </section>

    {!stemsOn ? <section className="grid gap-4 border border-ink p-4 sm:grid-cols-[1fr_auto] sm:items-center" aria-labelledby="stems-off-title">
      <div>
        <h2 id="stems-off-title" className="font-display text-xl font-bold">Stems are off</h2>
        <p className="mt-1 text-sm text-muted">Turn them on to use instrument blends and beat-matched transitions.</p>
      </div>
      <Button asChild className="min-h-11"><Link href={stemsSettingsUrl}><Settings2 size={16} />Open Stems settings</Link></Button>
      <FeatureLine icon={AudioLines} title="Stem Blend" description="Carries instruments from one song into another." />
      <FeatureLine icon={Disc3} title="Stem Beats" description="Matches compatible songs on the beat." />
    </section> : !newStyle ? <section className="grid gap-3 border border-ink p-4 sm:grid-cols-[1fr_auto] sm:items-center">
      <div>
        <h2 className="font-display text-xl font-bold">Legacy Stems are active</h2>
        <p className="mt-1 text-sm text-muted">Legacy keeps the upstream stem options and behavior.</p>
      </div>
      <Button asChild variant="outline" className="min-h-11"><Link href={stemsSettingsUrl}>Open Stems settings</Link></Button>
    </section> : <div className="grid gap-4">
      <section className="grid gap-3 border border-ink p-4" aria-labelledby="stem-beats-title">
        <div className="flex min-w-0 items-start gap-3">
          <MixingDeskStatusIcon icon={Disc3} label={`Stem Beats ${beatsOn ? 'on' : 'off'}`} state={beatsOn ? 'suitable' : 'unavailable'} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h2 id="stem-beats-title" className="font-display text-xl font-bold">Stem Beats</h2>
              <span className="text-xs text-muted">{beatsOn ? 'On' : 'Off'}</span>
            </div>
            <p className="mt-1 text-sm text-muted">Lines up compatible songs on the beat. Cue preparation reuses the whole-track Beat This grid; stem extraction waits until a suitable pair is picked.</p>
          </div>
        </div>

        {latestPrep && <p className="text-xs text-muted">
          Last {latestPrep.kind === 'stem-beats' ? 'Stem Beats' : 'Stem Blend'} render
          {latestPrep.sourceMs != null && ` · Source ${formatMs(latestPrep.sourceMs)}`}
          {latestPrep.extractionMs != null && ` · Extraction ${formatMs(latestPrep.extractionMs)}`}
          {` · Render ${formatMs(latestPrep.renderMs)}`}
        </p>}

        {!beatsOn ? <p className="text-sm text-muted">Turn on Stem Beats in <Link className="underline underline-offset-4" href={stemsSettingsUrl}>Stems settings</Link> to prepare cues.</p> : <>
          {grids.isError && <p role="alert" className="text-sm text-destructive">Beat Grid job status is unavailable.</p>}
          {grids.data && !grids.data.enabled && <p className="text-sm text-muted">Enable whole-track Beat This grids in Library Tagging before preparing Stem Beats cues.</p>}
          {grids.data?.prepareCues && <p className="text-xs text-muted">Library Tagging’s Beat Grid run also fills missing Stem Beats cues for eligible tracks.</p>}
          {grids.data?.enabled && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-ink/20 pt-3">
            <p className="max-w-2xl text-xs text-muted">Changed tracks refresh their grid and eligible cues when they reach pick time. Use a bulk rescan to refresh all saved transition grids now.</p>
            <Button variant="outline" size="sm" disabled={jobRunning || bulkRescanBusy} onClick={() => setBulkRescanOpen(true)}>
              <RefreshCw size={14} /> Rescan saved tracks
            </Button>
          </div>}
          {!candidates.isError && !candidates.isPending && <p className="text-xs text-muted" aria-live="polite">
            {scannedRows.length.toLocaleString()} of {candidateRows.length.toLocaleString()} eligible tracks scanned · {incomingRows.toLocaleString()} incoming · {outgoingRows.toLocaleString()} outgoing · {bothRows.toLocaleString()} with both · {noCueRows.toLocaleString()} with no cues
          </p>}
          {activeJob && <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border border-ink/25 px-3 py-2 text-xs text-muted" role="status">
            <span className="font-semibold text-ink">{activeJob.status === 'running' ? (activeJob.paused ? 'Paused after current track' : activeJob.waiting ? 'Waiting for the analyzer' : activeJob.kind === 'retagged-refresh' ? 'Refreshing retagged tracks' : activeJob.kind === 'stem-beats' ? 'Preparing Stem Beats cues' : activeJob.kind === 'stem-beats-selection' ? 'Preparing selected tracks' : 'Preparing Beat This grids') : activeJob.status === 'cancelling' ? 'Cancelling after the current track' : activeJob.status === 'complete' ? (activeJob.kind === 'stem-beats' ? 'Stem Beats cue prep complete' : activeJob.kind === 'retagged-refresh' ? 'Retagged-track refresh complete' : 'Last grid job complete') : activeJob.status === 'cancelled' ? (activeJob.kind === 'stem-beats' ? 'Stem Beats cue prep cancelled' : activeJob.kind === 'retagged-refresh' ? 'Retagged-track refresh cancelled' : 'Last grid job cancelled') : (activeJob.kind === 'stem-beats' ? 'Stem Beats cue prep failed' : activeJob.kind === 'retagged-refresh' ? 'Retagged-track refresh failed' : 'Last grid job failed')}</span>
            {activeJob.kind === 'stem-beats'
              ? <span>{activeJob.cuesPrepared + activeJob.noCues + activeJob.cueSkipped + activeJob.cueFailed} / {activeJob.total} · {activeJob.cuesPrepared} cue-ready · {activeJob.noCues} no cues · {activeJob.cueSkipped} skipped · {activeJob.cueFailed} failed</span>
              : <span>{activeJob.ready + activeJob.sparse + activeJob.skipped + activeJob.failed} / {activeJob.total} · {activeJob.ready} ready · {activeJob.sparse} sparse · {activeJob.skipped} skipped · {activeJob.failed} failed</span>}
            {activeJob.prepareCues && activeJob.kind !== 'stem-beats' && <span>{activeJob.cuesPrepared} cue-ready · {activeJob.noCues} no cues · {activeJob.cueSkipped} not eligible · {activeJob.cueFailed} cue failures</span>}
            {activeJob.lastGridMs != null && <span>Last grid prep {formatMs(activeJob.lastGridMs)}</span>}
            {activeJob.lastCueMs != null && <span>Last cue fit {formatMs(activeJob.lastCueMs)}</span>}
            {activeJob.device && <span>Last grid on {activeJob.device === 'gpu' ? 'CUDA' : 'CPU'}</span>}
            {activeJob.cueError && <span>Stem Beats cue preparation paused: {activeJob.cueError}</span>}
            {activeJob.error && <span>{activeJob.error}</span>}
            {activeJob.status === 'running' && <Button variant="outline" size="sm" disabled={jobControlBusy} onClick={() => void setJobPaused(!activeJob.paused)}>
              {activeJob.paused ? <Play size={14} /> : <Pause size={14} />}{jobControlAction === 'pause' ? 'Pausing…' : jobControlAction === 'resume' ? 'Resuming…' : activeJob.paused ? 'Resume' : 'Pause'}
            </Button>}
            {jobRunning && <Button variant="outline" size="sm" disabled={jobControlBusy || activeJob.status === 'cancelling'} onClick={() => void cancelJob()}>
              {jobControlAction === 'cancel' || activeJob.status === 'cancelling' ? 'Cancelling…' : 'Cancel job'}
            </Button>}
          </div>}
          {jobControlError && <p role="alert" className="text-sm text-destructive">{jobControlError}</p>}
          <StemBeatsCueReadyList tracks={candidateRows} loading={candidates.isPending} error={candidates.isError}
            scanDisabled={!grids.data?.enabled || jobRunning} saveDisabled={jobRunning}
            adminFetch={adminFetch} onScanned={refreshAfterSelection} />
        </>}
        {settings.isError && <p role="alert" className="text-sm text-destructive">Stem settings are unavailable.</p>}
      </section>
    </div>}
    <V3AlertDialog
      open={bulkRescanOpen}
      onOpenChange={setBulkRescanOpen}
      title="Rescan saved transition data?"
      description="This refreshes every saved whole-track Beat This grid, then prepares Stem Beats cues for tracks that still meet the current BPM and genre rules. The scan runs in the background and may take a while. You can pause, resume or cancel it from the Stems page."
      details={<p className="mt-3 text-xs text-muted">Tracks that no longer qualify after genre corrections will keep their grid but won’t receive Stem Beats cues.</p>}
      confirmLabel={bulkRescanBusy ? 'starting…' : 'rescan saved tracks'}
      onConfirm={() => void startBulkRescan()}
    />
  </div>;
}

function FeatureLine({ icon, title, description, status, state = 'unknown' }: {
  icon: LucideIcon;
  title: string;
  description: string;
  status?: string;
  state?: 'ready' | 'unavailable' | 'suitable' | 'verified' | 'unknown';
}) {
  return <div className="flex min-w-0 items-center gap-3 border-t border-ink/30 pt-3">
    <MixingDeskStatusIcon icon={icon} label={`${title}: ${status ?? 'available'}`} state={state} />
    <div className="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-3">
      <h3 className="text-sm font-bold text-ink">{title}</h3>
      <p className="text-xs text-muted">{description}</p>
    </div>
    {status && <span className="text-xs text-muted">{status}</span>}
  </div>;
}
