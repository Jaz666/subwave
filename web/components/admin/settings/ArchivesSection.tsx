'use client';

import type { ChangeEvent, Dispatch, SetStateAction } from 'react';
import { SETTINGS_MP3_BITRATES } from '@/lib/schemas.generated';
import { Input } from '../../ui/input';
import { Label } from '../../ui/label';
import {
  Select, SelectTrigger, SelectValue, SelectContent, SelectItem,
} from '../../ui/select';
import { Card, Pill, Seg } from '../ui';
import ArchivesPanel from '../ArchivesPanel';
import { archivesSavePayload, type SaveBlock } from './save-payload';
import {
  SaveBar, SettingsFieldError,
  type FormState, type SettingsData, type SettingsFieldErrors,
} from './shared';

interface ArchivesSectionProps {
  /** Null until the first settings read: the recordings list shows without it. */
  data: SettingsData | null;
  form: FormState | null;
  setForm: Dispatch<SetStateAction<FormState | null>>;
  busy: boolean;
  saveBlock: SaveBlock;
  fieldErrors: SettingsFieldErrors;
}

/** The hourly recordings, and how they are made and kept. */
export function ArchivesSection({ data, form, setForm, busy, saveBlock, fieldErrors }: ArchivesSectionProps) {
  return (
    <>
      <ArchivesPanel />
      {form && (
        <Card title="Hourly archive" sub="state/archive/%Y-%m-%d/%H-00.mp3">
          <div className="grid gap-3">
            <div className="field">
              <div className="flex items-center gap-2">
                <Label>Record the broadcast to disk</Label>
                <Pill tone="ink">restart required</Pill>
              </div>
              <div className="flex items-center gap-2">
                <Seg
                  options={[
                    { id: 'on', label: 'On' },
                    { id: 'off', label: 'Off' },
                  ]}
                  value={form.archive.enabled ? 'on' : 'off'}
                  onChange={id =>
                    setForm(f =>
                      f ? { ...f, archive: { ...f.archive, enabled: id === 'on' } } : f,
                    )
                  }
                />
              </div>
              <SettingsFieldError path="archive.enabled" errors={fieldErrors} />
              <div className="field-hint">
                The archive runs a second MP3 encoder all day, the largest constant CPU cost in the
                broadcast container. Turn it off if you don&apos;t replay the hourly tapes.
              </div>
            </div>

            <div className="field">
              <div className="flex items-center gap-2">
                <Label>Archive bitrate</Label>
                <Pill tone="ink">restart required</Pill>
              </div>
              <div className="flex items-center gap-2">
                <Select
                  value={form.archive.bitrate}
                  onValueChange={v =>
                    setForm(f => (f ? { ...f, archive: { ...f.archive, bitrate: v } } : f))
                  }
                >
                  <SelectTrigger className="w-32" disabled={!form.archive.enabled} aria-label="Archive bitrate">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SETTINGS_MP3_BITRATES.map(br => (
                      <SelectItem key={br} value={String(br)}>
                        {br} kbps
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="field-hint">
                Lower bitrate = smaller archives, less encoder CPU
                (current: {data?.values?.archive?.bitrate ?? '—'} kbps). 128 kbps is the
                original default.
              </div>
            </div>

            <div className="field">
              <Label>Keep recordings for</Label>
              <div className="flex items-center gap-2">
                <Input
                  className="mono-num w-28"
                  aria-label="Keep recordings for (days)"
                  type="number"
                  min={0}
                  max={3650}
                  step={1}
                  value={form.archive.retentionDays}
                  onChange={(e: ChangeEvent<HTMLInputElement>) =>
                    setForm(f =>
                      f
                        ? { ...f, archive: { ...f.archive, retentionDays: e.target.value } }
                        : f,
                    )
                  }
                />
                <span className="text-[12px] text-muted">days</span>
              </div>
              <div className="field-hint">
                Days of recordings to keep; 0 keeps them forever. The hourly cleanup deletes whole days
                past the window. At 128 kbps the archive grows about 1.4 GB a day. Applies live.
              </div>
            </div>
          </div>
        </Card>
      )}
      <SaveBar
        note="Turning the archive on or off, and changing its bitrate, need a mixer restart. The retention window applies live."
        busy={busy}
        onSave={() => { if (form) saveBlock(archivesSavePayload(form)); }}
        saveLabel="Save archives"
        errors={fieldErrors}
        ownedKeys={['archive']}
      />
    </>
  );
}
