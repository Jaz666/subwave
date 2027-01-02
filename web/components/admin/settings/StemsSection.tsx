'use client';

import { useState, type Dispatch, type SetStateAction } from 'react';
import { V3AlertDialog } from '../../ui/alert-dialog';
import OrphanStemsPanel from '../OrphanStemsPanel';
import StemCacheCleanupPanel from '../StemCacheCleanupPanel';
import StemCacheUsageCard from '../StemCacheUsageCard';
import { STEM_FORM_KEYS } from './registry';
import { stemsSavePayload, type SaveBlock } from './save-payload';
import StemMixesCard from './StemMixesCard';
import { fmtGb, stemBudgetImpact, type StemUsageResponse } from './stem-budget';
import {
  SectionHeader, SaveBar,
  type FormState, type SaveSettings, type SettingsData, type SettingsFieldErrors,
} from './shared';

interface StemsSectionProps {
  /** Null until the first settings read: the cache cards show without it. */
  data: SettingsData | null;
  form: FormState | null;
  setForm: Dispatch<SetStateAction<FormState | null>>;
  busy: boolean;
  saveBlock: SaveBlock;
  fieldErrors: SettingsFieldErrors;
  /** The form as last saved. The cleanup cards and the budget warning follow it,
   *  never an unsaved edit. */
  baseline: FormState | null;
  saveSettings: SaveSettings;
  /** The stem cache's stored size. The snapshot, never a walk. */
  usage: StemUsageResponse | undefined;
  usageLoading: boolean;
  usageError: boolean;
  onTurnOnGrids: () => void;
}

/** The stem story on one page: mixes, what the cache holds, and its cleanup. */
export function StemsSection({
  data, form, setForm, busy, saveBlock, fieldErrors,
  baseline, saveSettings, usage, usageLoading, usageError, onTurnOnGrids,
}: StemsSectionProps) {
  const [confirmBudget, setConfirmBudget] = useState(false);
  const save = () => {
    if (form) saveBlock(stemsSavePayload(form));
  };
  // The budget's save path: a budget lowered under what the cache holds
  // makes the next hourly sweep delete the difference, so that save asks
  // first. An unchanged budget (even one already under the cache) and a
  // raised one save straight through.
  const budgetCut = form
    && baseline
    && Number(form.transitions.stemCacheGb) < Number(baseline.transitions.stemCacheGb)
    ? stemBudgetImpact(usage?.usage, Number(form.transitions.stemCacheGb))
    : null;
  const saveGuarded = () => {
    if (budgetCut) setConfirmBudget(true);
    else save();
  };

  return (
    <>
      <SectionHeader
        eyebrow="stems"
        title="Mix songs a part at a time."
        sub="The station splits the songs it needs as they’re picked, so there’s no large stem library to build or store."
        metrics={[
          { n: form?.transitions.stemMixes ? 'on' : 'off', l: 'stem mixes', accent: form?.transitions.stemMixes === true },
        ]}
      />

      {form && (
        <StemMixesCard
          saved={data?.values}
          form={form}
          setForm={setForm}
          usage={usage}
          busy={busy}
          onTurnOnGrids={onTurnOnGrids}
          onDismissNotice={() => { void saveSettings({ transitions: { stemMixesNotice: false } }); }}
        />
      )}

      <StemCacheUsageCard response={usage} loading={usageLoading} unavailable={usageError} />
      <StemCacheCleanupPanel style="legacy" />
      {baseline && !baseline.transitions.stemMixes && <StemCacheCleanupPanel style="new-style" />}
      {baseline?.transitions.stemMixes && <OrphanStemsPanel />}
      <SaveBar
        note="Stem settings apply to future picks and preparation."
        busy={busy}
        onSave={saveGuarded}
        saveLabel="Save stems"
        errors={fieldErrors}
        ownedKeys={STEM_FORM_KEYS}
      />

      <V3AlertDialog
        open={confirmBudget}
        onOpenChange={setConfirmBudget}
        title="Lower the stem cache budget"
        description={budgetCut
          ? `The cache holds ${fmtGb(usage?.usage?.bytes ?? 0)}. At ${form?.transitions.stemCacheGb} GB, the next hourly sweep deletes about ${fmtGb(budgetCut.deleteBytes)} of old stems: those of ~${budgetCut.deleteTracks.toLocaleString('en-GB')} tracks. They can’t be recovered.`
          : ''}
        confirmLabel="save and delete"
        danger
        onConfirm={save}
      />
    </>
  );
}
