'use client';

import { settingsForm } from './settings/form-state';
import { atPath, samePath, sameForm, countLeafDiffs, dirtyPaths, restorePaths, ownsErrorPath, mergePatchErrors, unsavedAnywhere } from './settings/form-diff';
import type { SaveBlock } from './settings/save-payload';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { notify, errorMessage } from '../../lib/notify';
import { useAdminAuth } from '../../lib/adminAuth';
import {
  AdminResponseError,
  adminResponse,
} from '../../lib/admin-query';
import { V3AlertDialog } from '../ui/alert-dialog';
import { Btn, Pill } from './ui';
import { SkeletonForm } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/ui/error-state';
import { cn } from '../../lib/cn';
import BackupPanel from './BackupPanel';
import DbMaintenancePanel from './DbMaintenancePanel';
import { AlertTriangle, ChevronDown } from 'lucide-react';
import type { FormState, FormUpdater, SettingsData, SaveSettings } from './settings/shared';
import {
  SECTIONS, SECTION_GROUPS, RESTART_PATHS, sectionById, type SectionId,
} from './settings/registry';
import { SectionChromeProvider } from './settings/section-chrome';
import { SettingsSearch, type SettingsJump } from './settings/SettingsSearch';
import { deepLinkJump, type SettingsQuery } from './settings/settings-link';
import { TtsSection } from './settings/TtsSection';
import { DjBehaviourSection } from './settings/DjBehaviourSection';
import { LlmSection } from './settings/LlmSection';
import { SearchSection } from './settings/SearchSection';
import { LibrarySection } from './settings/LibrarySection';
import { StationSection } from './settings/StationSection';
import { ThemeSection } from './settings/ThemeSection';
import { ListenersSection } from './settings/ListenersSection';
import { MusicSourceSection } from './settings/MusicSourceSection';
import { MusicSelectionSection } from './settings/MusicSelectionSection';
import { ArchivesSection } from './settings/ArchivesSection';
import { StemsSection } from './settings/StemsSection';
import { BroadcastSection } from './settings/BroadcastSection';
import {
  useLlmSwapMutation,
  useSettingsMutation,
  useSettingsQuery,
  useStemUsageQuery,
} from './settings/queries';
import { optInToStemGrids } from './settings/stem-grid-opt-in';
import {
  cloudSaveSnapshot, cloudSaveReadReady, rebaselineSavedPatch, reconcileSavedCloud,
  adoptServerPaths, committedReadReady, LLM_SWAP_FORM_KEYS,
  type PendingCloudSave, type PendingCommittedRead,
} from './settings/form-reconciliation';

/**
 * How long a search jump waits for its target card to mount, in animation
 * frames (~1s at 60Hz). Generous on purpose: the cost of waiting is invisible
 * — the scroll simply happens on the frame the card appears — while the cost of
 * giving up early is a jump that silently does nothing.
 */
const JUMP_MAX_FRAMES = 60;

export default function SettingsPanel({ hosted = false }: { hosted?: boolean }) {
  // Hosted (SUB/WAVE Cloud): the LLM provider page is the agent's, so it goes;
  // the voice page stays for what the operator still owns (see TtsSection).
  const sections = useMemo(
    () => SECTIONS.filter(s => s.id !== 'llm' || !hosted),
    [hosted],
  );
  const { adminFetch, needsAuth, hydrated } = useAdminAuth();
  const settingsQuery = useSettingsQuery<SettingsData>({
    adminFetch,
    enabled: hydrated && !needsAuth,
    refetchInterval: 3_000,
  });
  const data = settingsQuery.data ?? null;
  const err = settingsQuery.error ? errorMessage(settingsQuery.error) : null;
  // The stem cache's stored size, for the budget field's "cache used"
  // line and the lowered-budget warning. The snapshot, never a walk.
  const stemUsageQuery = useStemUsageQuery({ adminFetch, enabled: hydrated && !needsAuth });
  const [commandBusy, setBusy] = useState(false);
  const [form, setForm] = useState<FormState | null>(null);
  const formBaselineRef = useRef<FormState | null>(null);
  const appliedRevisionRef = useRef(0);
  const pendingFormRevisionRef = useRef<{ revision: number; form: FormState } | null>(null);
  const [pendingCloudSave, setPendingCloudSave] = useState<PendingCloudSave | null>(null);
  // A committed LLM swap whose llm/embedding keys still have to be adopted from
  // a read that reflects it (see the hydration effect).
  const [pendingSwapRead, setPendingSwapRead] = useState<PendingCommittedRead | null>(null);
  const [pendingRestart, setPendingRestart] = useState(false);
  const [confirmRestart, setConfirmRestart] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [activeSection, setActiveSection] = useState<SectionId>('station');
  // Below lg: the section list is a menu that folds into one row. Left open it
  // is taller than the screen, and picking a section changes nothing in sight.
  const [navOpen, setNavOpen] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  // Portal target for the one sticky save bar. Null while nothing is unsaved,
  // which is what makes every section's SaveBar render nothing when clean.
  const [saveSlot, setSaveSlot] = useState<HTMLElement | null>(null);
  // Dirtiness reported by a section whose state does not ride FormState.
  const [localDirty, setLocalDirty] = useState<Record<string, boolean>>({});
  // Advanced disclosure, per section — remembered while the panel is open so
  // flipping away to check another section and back does not re-collapse it.
  const [advOpen, setAdvOpen] = useState<Record<string, boolean>>({});
  const router = useRouter();

  const reportDirty = useCallback((id: string, dirty: boolean) => {
    setLocalDirty(prev => (!!prev[id] === dirty ? prev : { ...prev, [id]: dirty }));
  }, []);

  const refresh = async () => { await settingsQuery.refetch(); };

  const saveMutation = useSettingsMutation<SettingsData>({ adminFetch });
  const swapMutation = useLlmSwapMutation<SettingsData>({ adminFetch });
  const busy = commandBusy || saveMutation.isPending || swapMutation.isPending;

  // Jingles / SFX / Beds now live on /admin/imaging; their old ?section
  // deep-links are forwarded so existing bookmarks survive. Read through
  // useSearchParams, not a one-shot window.location, so client-side navigations
  // land too — NavidromeBanner links here from /admin/settings itself, where
  // only the query changes.
  const searchParams = useSearchParams();
  useEffect(() => {
    const requested = searchParams.get('section');
    if (requested === 'jingles' || requested === 'sfx' || requested === 'beds') {
      router.replace(`/admin/imaging?tab=${requested}`);
      return;
    }
    // Retired tab ids, so an old bookmark or doc link still lands somewhere.
    // `brain` was DJ Brain's own tab; it is a source on LLM provider now. A
    // hosted station has no LLM page, so the link falls through to Station.
    const RENAMED: Record<string, SectionId> = { danger: 'broadcast', likes: 'listeners', scrobble: 'listeners', orphans: 'stems', brain: 'llm' };
    const s = requested && RENAMED[requested] ? RENAMED[requested] : requested;
    if (s && sections.some(x => x.id === s)) setActiveSection(s as SectionId);
  }, [router, searchParams, sections]);

  useEffect(() => {
    if (!data?.values) return;
    const nextForm = settingsForm(data.values);
    const revision = settingsQuery.dataUpdatedAt;
    if (revision && appliedRevisionRef.current !== revision) {
      pendingFormRevisionRef.current = { revision, form: nextForm };
    }
    const pending = pendingFormRevisionRef.current;
    if (!pending) return;
    let displayed = form;
    if (displayed && formBaselineRef.current && pendingCloudSave
      && cloudSaveReadReady(pendingCloudSave, revision)) {
      const reconciled = reconcileSavedCloud(
        formBaselineRef.current, displayed, pendingCloudSave.snapshot, nextForm.tts.cloud,
      );
      displayed = reconciled.form;
      formBaselineRef.current = reconciled.baseline;
      setPendingCloudSave(null);
    }
    // The swap wrote llm/embedding on the server. Adopt them now even when
    // another section's unsaved edit is holding this revision back: left
    // stale, the LLM page would show the pre-swap legs and the next save of
    // either section would post them straight back over the swap.
    if (displayed && formBaselineRef.current && pendingSwapRead
      && committedReadReady(pendingSwapRead, revision)) {
      const adopted = adoptServerPaths(formBaselineRef.current, displayed, nextForm, LLM_SWAP_FORM_KEYS);
      displayed = adopted.form;
      formBaselineRef.current = adopted.baseline;
      setPendingSwapRead(null);
    }
    const baseline = formBaselineRef.current;
    const clean = !displayed || !baseline || sameForm(displayed, baseline);
    if (!clean) {
      if (displayed !== form) setForm(displayed);
      return;
    }
    // Compare against the rendered form: reconciliation may have restored
    // omitted fields only in `displayed`, even when the GET was unchanged.
    if (!form || !sameForm(form, pending.form)) setForm(pending.form);
    formBaselineRef.current = pending.form;
    appliedRevisionRef.current = pending.revision;
    pendingFormRevisionRef.current = null;
  }, [data, form, settingsQuery.dataUpdatedAt, pendingCloudSave, pendingSwapRead]);

  const saveSettings: SaveSettings = async (patch) => {
    const submitted = form;
    const cloudSnapshot = submitted ? cloudSaveSnapshot(submitted, patch) : null;
    try {
      const j = await saveMutation.mutateAsync(patch);
      // The refetch may resolve while this local form is still dirty against
      // its old baseline. Mark only submitted fields clean: an edit in another
      // settings section must continue to hold the queued revision back.
      if (submitted) {
        const baseline = formBaselineRef.current;
        formBaselineRef.current = baseline
          ? rebaselineSavedPatch(baseline, submitted, patch)
          : submitted;
      }
      if (cloudSnapshot) {
        // Wake hydration even if the authoritative GET rendered before this
        // continuation. After a failed GET, wait for a later successful poll.
        setPendingCloudSave({
          snapshot: cloudSnapshot, refreshedAt: j.refreshedAt, refreshAfter: Date.now(),
        });
      }
      setFieldErrors((prev) => mergePatchErrors(prev, patch, undefined));
      if (j.requiresRestart) setPendingRestart(true);
      if (j.refreshError) notify.err(`saved, but refresh failed: ${j.refreshError}`);
      else notify.ok(j.requiresRestart ? 'saved, restart the mixer to apply' : 'saved');
      return true;
    } catch (e) {
      const body = e instanceof AdminResponseError
        ? e.body as { fieldErrors?: Record<string, string> }
        : undefined;
      setFieldErrors((prev) => mergePatchErrors(prev, patch, body?.fieldErrors));
      notify.err(errorMessage(e));
      return false;
    }
  };

  /**
   * "Swap with primary". The controller builds and saves the swap, so there is
   * no submitted patch to re-baseline: the swapped keys are adopted from the
   * authoritative read instead (pendingSwapRead, applied in the hydration
   * effect, or by a later poll if that read failed).
   */
  const swapLlmLegs = async (): Promise<boolean> => {
    try {
      const j = await swapMutation.mutateAsync();
      setPendingSwapRead({ refreshedAt: j.refreshedAt, refreshAfter: Date.now() });
      if (j.requiresRestart) setPendingRestart(true);
      if (j.refreshError) notify.err(`swapped, but refresh failed: ${j.refreshError}`);
      else notify.ok('swapped: the backup is now the primary');
      if (j.keyNotPinned) {
        notify.err('swapped, but the Library tagger could not keep the primary’s API key (too long to store): if embeddings stop working, set an embedding key in Library tagger');
      }
      return true;
    } catch (e) {
      notify.err(`swap failed: ${errorMessage(e)}`);
      return false;
    }
  };

  const restartMixer = async () => {
    setBusy(true);
    try {
      const r = await adminResponse(adminFetch, '/restart-mixer', { method: 'POST' });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) throw new Error(j.error || `failed (${r.status})`);
      setPendingRestart(false);
      notify.ok('mixer restarting, give it a few seconds');
    } catch (e) {
      notify.err(errorMessage(e));
    } finally { setBusy(false); }
  };

  const stopStream = async () => {
    setBusy(true);
    try {
      const r = await adminResponse(adminFetch, '/stream-stop', { method: 'POST' });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) throw new Error(j.error || `failed (${r.status})`);
      notify.ok('stream stopped, station is off air');
      await refresh();
    } catch (e) {
      notify.err(errorMessage(e));
    } finally { setBusy(false); }
  };

  const startStream = async () => {
    setBusy(true);
    try {
      const r = await adminResponse(adminFetch, '/stream-start', { method: 'POST' });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) throw new Error(j.error || `failed (${r.status})`);
      notify.ok('stream started, station is on air');
      await refresh();
    } catch (e) {
      notify.err(errorMessage(e));
    } finally { setBusy(false); }
  };

  /**
   * Post a whole-block patch — unless a number box in it was left blank, in
   * which case name the box and save nothing. See `save-payload.ts`.
   *
   * Archives, Stems and Broadcast & mixer each have one save for the whole
   * section. Posting the whole block is safe rather than noisy:
   * `settings.update()` change-gates every field in these blocks against the
   * CURRENT value before deciding it changed, so an untouched field posted
   * alongside an edited one neither writes nor flags a restart. What it is NOT
   * safe against is a blank number box, which is why all three go through here.
   */
  const saveBlock: SaveBlock = ({ patch, fieldErrors }) => {
    const blanks = Object.keys(fieldErrors);
    if (blanks.length > 0) {
      setFieldErrors(prev => mergePatchErrors(prev, patch, fieldErrors));
      notify.err(blanks.length === 1
        ? 'a number field is empty — fill it in before saving'
        : `${blanks.length} number fields are empty — fill them in before saving`);
      return;
    }
    saveSettings(patch);
  };

  const turnOnGrids = async () => {
    setBusy(true);
    try {
      await optInToStemGrids(adminFetch);
      await refresh();
      notify.ok('Whole-track beat grids are on');
    } catch (e) {
      notify.err(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const activeSpec = sectionById(activeSection);
  const baseline = formBaselineRef.current;
  const changedPaths = dirtyPaths(form, baseline, activeSpec?.formKeys ?? []);
  const changedCount = changedPaths.reduce(
    (n, path) => n + countLeafDiffs(atPath(form, path), atPath(baseline, path)),
    0,
  );
  // A section can be dirty in either currency: form paths the panel diffs, or a
  // section-local edit it cannot see (Navidrome creds, which live in
  // setup-config.json rather than settings.json).
  const hasLocalDirty = Object.values(localDirty).some(Boolean);
  const sectionDirty = changedCount > 0 || hasLocalDirty;
  // Warn BEFORE the save, from the mirrored path list. The controller stays the
  // authority afterwards — its `requiresRestart` is what raises the persistent
  // banner above.
  const restartWarn = RESTART_PATHS.some(path =>
    (activeSpec?.formKeys ?? []).some(key => path === key || path.startsWith(`${key}.`))
    && !samePath(form, baseline, path));

  const dirtyLabel = changedCount > 0
    ? `${changedCount} unsaved change${changedCount === 1 ? '' : 's'} in ${activeSpec?.label.toLowerCase() ?? 'this section'}`
    : `unsaved changes in ${activeSpec?.label.toLowerCase() ?? 'this section'}`;

  /** Roll this section's fields back to the last saved baseline, nothing else. */
  const discardSection = () => {
    if (!form || !baseline || !activeSpec) return;
    setForm(restorePaths(form, baseline, activeSpec.formKeys));
    // The errors belonged to values that no longer exist — same ownership rule
    // the save path uses, so an unrelated section's message survives.
    setFieldErrors(prev => {
      const out: Record<string, string> = {};
      for (const [path, message] of Object.entries(prev)) {
        if (!ownsErrorPath(activeSpec.formKeys, path)) out[path] = message;
      }
      return out;
    });
  };

  /** Search result → switch section, open Advanced if needed, scroll and flash. */
  const jumpTo = useCallback(({ section, anchor, advanced }: SettingsJump) => {
    if (!sections.some(s => s.id === section)) return;
    setActiveSection(section);
    if (advanced) setAdvOpen(prev => ({ ...prev, [section]: true }));
    // The section swap and the disclosure both have to commit before the target
    // card exists to scroll to. A fixed delay is a bet against render time that
    // a 1200-control section can lose, and a lost jump looks exactly like a
    // broken search result — no scroll, no flash, no error. So watch for the
    // card across frames instead, and give up only after JUMP_MAX_FRAMES.
    let frames = 0;
    const settle = () => {
      const el = document.querySelector(`[data-card="${anchor}"]`);
      if (!(el instanceof HTMLElement)) {
        if (frames++ < JUMP_MAX_FRAMES) window.requestAnimationFrame(settle);
        return;
      }
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.setAttribute('data-flash', '');
      window.setTimeout(() => el.removeAttribute('data-flash'), 2600);
    };
    window.requestAnimationFrame(settle);
  }, [sections]);

  // `?section=…&card=…` deep-links to one card (settings-link.ts), opening the
  // section's Advanced disclosure when the card sits behind it: once the cards
  // exist, then drops `card` from the address so the next click on the link is
  // a new URL and nothing later can jump again (deepLinkJump has why).
  // history.replaceState, not router.replace: Next syncs useSearchParams from
  // it without a server round trip on this force-dynamic page.
  const jumpedForRef = useRef<SettingsQuery | null>(null);
  const cardsReady = !!data && !!form;
  useEffect(() => {
    const step = deepLinkJump(searchParams, cardsReady, id => sections.some(s => s.id === id), jumpedForRef.current);
    if (!step) return;
    jumpedForRef.current = searchParams;
    jumpTo(step.jump);
    window.history.replaceState(null, '', `${window.location.pathname}${step.search}${window.location.hash}`);
  }, [searchParams, sections, jumpTo, cardsReady]);

  const chrome = useMemo(() => ({
    saveSlot,
    reportDirty,
    advOpen: !!advOpen[activeSection],
    setAdvOpen: (open: boolean) =>
      setAdvOpen(prev => ({ ...prev, [activeSection]: open })),
  }), [saveSlot, reportDirty, advOpen, activeSection]);

  const ActiveIcon = activeSpec?.icon;
  const anyDirty = hasLocalDirty || sections.some(s => dirtyPaths(form, baseline, s.formKeys).length > 0);

  return (
    <div className="grid min-w-0 grid-cols-1 items-start gap-6 lg:grid-cols-[240px_minmax(0,1fr)]">
      <aside className="grid min-w-0 gap-3.5 lg:sticky lg:top-6">
        <button
          type="button"
          aria-expanded={navOpen}
          aria-controls="settings-sections"
          onClick={() => setNavOpen(o => !o)}
          className="flex cursor-pointer items-center gap-2.5 border border-ink bg-ink px-3 py-2.5 text-left font-[inherit] text-bg lg:hidden"
        >
          {ActiveIcon && <ActiveIcon className="size-4 shrink-0 opacity-80" strokeWidth={2} aria-hidden />}
          <span className="grid min-w-0 flex-1 gap-1">
            <span className="text-[11px] font-bold tracking-[0.2em] uppercase">{activeSpec?.label}</span>
            <span className="text-[9px] tracking-[0.18em] uppercase opacity-70">
              {navOpen ? 'pick a section' : 'change section'}
            </span>
          </span>
          {anyDirty && (
            <span className="size-1.5 shrink-0 bg-vermilion" title="unsaved changes" aria-label="unsaved changes" />
          )}
          <ChevronDown
            className={cn('size-4 shrink-0 transition-transform', navOpen && 'rotate-180')}
            strokeWidth={2}
            aria-hidden
          />
        </button>
        <div id="settings-sections" className={cn('grid gap-3.5', !navOpen && 'max-lg:hidden')}>
        {SECTION_GROUPS.map(group => (
          <div key={group} className="grid grid-cols-2 gap-1 lg:grid-cols-1">
            <span className="caption col-span-full pb-1">{group}</span>
            {sections.filter(s => s.group === group).map(s => {
              const isActive = activeSection === s.id;
              const Icon = s.icon;
              // A section not on screen can only be dirty in form paths — its
              // own component is unmounted, so a section-local edit (music)
              // shows a dot on the active section alone. That is accurate
              // rather than approximate: leaving those sections discards them.
              const dirty = dirtyPaths(form, baseline, s.formKeys).length > 0
                || (isActive && hasLocalDirty);
              return (
                <button
                  key={s.id}
                  onClick={() => { setActiveSection(s.id); setNavOpen(false); }}
                  aria-current={isActive ? 'page' : undefined}
                  className={cn(
                    'flex cursor-pointer items-center gap-2.5 border border-ink px-3 py-2.5 text-left font-[inherit] transition-colors',
                    isActive ? 'bg-ink text-bg' : 'bg-[var(--ink-soft)] text-ink hover:bg-ink/10',
                  )}
                >
                  <Icon className="size-4 shrink-0 opacity-80" strokeWidth={2} aria-hidden />
                  <span className="grid min-w-0 flex-1 gap-1">
                    <span className="text-[11px] font-bold tracking-[0.12em] uppercase lg:tracking-[0.2em]">
                      {s.label}
                    </span>
                    <span className="hidden text-[9px] tracking-[0.18em] uppercase opacity-70 lg:block">
                      {s.hint}
                    </span>
                  </span>
                  {dirty && (
                    <span
                      className="size-1.5 shrink-0 bg-vermilion"
                      title="unsaved changes"
                      aria-label="unsaved changes"
                    />
                  )}
                </button>
              );
            })}
          </div>
        ))}
        </div>
      </aside>

      <div className="grid min-w-0 grid-cols-1 gap-4">
        <SettingsSearch onJump={jumpTo} sections={sections} />
        {err && <ErrorState error={err} onRetry={refresh} />}
        {pendingRestart && (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-x-3 gap-y-2 border border-vermilion bg-vermilion/10 px-4 py-3 text-[12px] text-ink"
          >
            <AlertTriangle className="size-4 shrink-0 text-vermilion" strokeWidth={2} aria-hidden />
            <span className="min-w-0 flex-1">
              <strong className="tracking-[0.08em] uppercase">Saved — not yet on air.</strong>{' '}
              The live stream is still running the previous mixer settings (bitrate, format,
              crossfade, jingle frequency, live mic). Restart the mixer to apply what you saved.
            </span>
            <Btn
              sm
              tone="danger"
              className="ml-auto"
              onClick={() => setConfirmRestart(true)}
              disabled={busy || !data}
            >
              Restart mixer to apply
            </Btn>
          </div>
        )}
        {!data && !err && <SkeletonForm fields={5} />}

        {sectionDirty && (
          <div className="sticky top-[calc(env(safe-area-inset-top)_+_57px)] z-30 grid gap-2.5 border border-vermilion bg-bg p-3 shadow-drawer sm:top-[3.25rem]">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <span className="size-2 shrink-0 bg-vermilion" aria-hidden />
              <span className="text-[11px] font-bold tracking-[0.2em] uppercase">
                {dirtyLabel}
              </span>
              {restartWarn && (
                <Pill tone="accent" dot>needs a mixer restart</Pill>
              )}
              {changedCount > 0 && (
                <Btn sm className="ml-auto" onClick={discardSection} disabled={busy}>
                  Discard
                </Btn>
              )}
            </div>
            <div ref={setSaveSlot} className="grid gap-2.5" />
          </div>
        )}

        <SectionChromeProvider value={chrome}>
        {data && form && (() => {
          const updateForm: FormUpdater = (updater) =>
            setForm(prev => (prev ? updater(prev) : prev));
          return (
          <>
            {activeSection === 'selection' && (
              <MusicSelectionSection
                data={data} form={form} setForm={updateForm} busy={busy}
                saveSettings={saveSettings} fieldErrors={fieldErrors}
              />
            )}
            {activeSection === 'tts' && data.tts && (
              <TtsSection
                data={data} form={form} setForm={updateForm} busy={busy}
                saveSettings={saveSettings} fieldErrors={fieldErrors} adminFetch={adminFetch} refresh={refresh}
                hosted={hosted}
              />
            )}
            {activeSection === 'behaviour' && (
              <DjBehaviourSection
                data={data} form={form} setForm={updateForm} busy={busy}
                saveSettings={saveSettings} fieldErrors={fieldErrors}
              />
            )}
            {!hosted && activeSection === 'llm' && data.llm && (
              <LlmSection
                data={data} form={form} setForm={updateForm} busy={busy}
                saveSettings={saveSettings} fieldErrors={fieldErrors} adminFetch={adminFetch} refresh={refresh}
                unsavedChanges={unsavedAnywhere(form, baseline, hasLocalDirty)} swapLegs={swapLlmLegs}
              />
            )}
            {activeSection === 'search' && (
              <SearchSection
                data={data} form={form} setForm={updateForm} busy={busy}
                saveSettings={saveSettings} fieldErrors={fieldErrors} adminFetch={adminFetch}
              />
            )}
            {activeSection === 'library' && (
              <LibrarySection
                data={data} form={form} setForm={updateForm} busy={busy}
                saveSettings={saveSettings} fieldErrors={fieldErrors} adminFetch={adminFetch} refresh={refresh}
              />
            )}
            {activeSection === 'station' && (
              <StationSection
                data={data} form={form} setForm={updateForm} busy={busy}
                saveSettings={saveSettings} fieldErrors={fieldErrors}
              />
            )}
            {activeSection === 'music' && (
              <MusicSourceSection adminFetch={adminFetch} enabled={hydrated && !needsAuth} />
            )}
            {activeSection === 'theme' && (
              <ThemeSection
                data={data} busy={busy} saveSettings={saveSettings}
                adminFetch={adminFetch}
              />
            )}
            {activeSection === 'listeners' && (
              <ListenersSection
                data={data} form={form} setForm={updateForm} busy={busy}
                saveSettings={saveSettings} fieldErrors={fieldErrors} adminFetch={adminFetch} refresh={refresh}
              />
            )}
          </>
          );
        })()}
        {activeSection === 'archives' && (
          <ArchivesSection
            data={data} form={form} setForm={setForm} busy={busy}
            saveBlock={saveBlock} fieldErrors={fieldErrors}
          />
        )}
        {activeSection === 'backup' && (
          <>
            <BackupPanel />
            <DbMaintenancePanel />
          </>
        )}
        {activeSection === 'stems' && (
          <StemsSection
            data={data} form={form} setForm={setForm} busy={busy}
            saveBlock={saveBlock} fieldErrors={fieldErrors}
            baseline={baseline} saveSettings={saveSettings}
            usage={stemUsageQuery.data} usageLoading={stemUsageQuery.isLoading} usageError={stemUsageQuery.isError}
            onTurnOnGrids={() => { void turnOnGrids(); }}
          />
        )}
        {activeSection === 'broadcast' && (
          <BroadcastSection
            data={data} form={form} setForm={setForm} busy={busy}
            saveBlock={saveBlock} fieldErrors={fieldErrors} hosted={hosted}
            pendingRestart={pendingRestart} onStart={startStream}
            onStop={() => setConfirmStop(true)} onRestart={() => setConfirmRestart(true)}
          />
        )}
        </SectionChromeProvider>
      </div>

      <V3AlertDialog
        open={confirmRestart}
        onOpenChange={setConfirmRestart}
        title="Restart mixer"
        description="Restart the mixer to apply pending settings? The broadcast will drop for roughly 3–5 seconds."
        confirmLabel="restart mixer"
        danger
        slideToConfirm
        onConfirm={restartMixer}
      />
      <V3AlertDialog
        open={confirmStop}
        onOpenChange={setConfirmStop}
        title="Stop stream"
        description="Take the station off air? The Icecast mount disconnects. Every current listener is dropped and new listeners get nothing until you start the stream again."
        confirmLabel="stop stream"
        danger
        slideToConfirm
        onConfirm={stopStream}
      />
    </div>
  );
}
