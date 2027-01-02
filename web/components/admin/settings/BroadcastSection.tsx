'use client';

import type { ChangeEvent, Dispatch, SetStateAction } from 'react';
import {
  SETTINGS_AAC_BITRATES,
  SETTINGS_MP3_BITRATES,
  SETTINGS_OPUS_BITRATES,
} from '@/lib/schemas.generated';
import { fieldAria } from '../../../lib/form';
import { Input } from '../../ui/input';
import { Label } from '../../ui/label';
import {
  Select, SelectTrigger, SelectValue, SelectContent, SelectItem,
} from '../../ui/select';
import { Card, Btn, Pill, Seg } from '../ui';
import { useHosted } from '../HostedContext';
import { dangerSavePayload, type SaveBlock } from './save-payload';
import { Advanced } from './section-chrome';
import {
  SectionHeader, SaveBar, SettingsFieldError, NowBanner,
  type FormState, type LoudnessSource, type SettingsData, type SettingsFieldErrors, type TransitionEffect,
} from './shared';

// Operator copy for the shared transition vocabulary. The drift test keeps
// these labels in the schema's order and ensures every gesture has a hint.
const TRANSITION_EFFECT_FIELDS = [
  {
    id: 'sweep',
    label: 'Sweep',
    hint: 'The outgoing track sinks under a closing filter while the next one rises clean — the dramatic gear-change across a clashing pair.',
  },
  {
    id: 'washout',
    label: 'Washout',
    hint: 'A track dissolves into a tempo-synced echo tail as it ends. Also what makes an over-length track cut by the length cap sound intentional, so switching it off leaves those cuts as plain crossfades.',
  },
  {
    id: 'blend',
    label: 'Blend',
    hint: 'A spectral handover between two tempo- and key-locked tracks, so the pair reads as one continuous piece.',
  },
  {
    id: 'dissolve',
    label: 'Dissolve',
    hint: 'The outgoing track melts into a beatless reverb wash under the incoming one — the smooth way to hide a jump. The most expensive gesture in the kit: it runs on Liquidsoap\u2019s single streaming thread, so switch it off first if the mixer reports catch-up warnings on a slow host.',
  },
  {
    id: 'chop',
    label: 'Chop',
    hint: 'The outgoing track is cut on its own beat, stabs thinning as the next rises through the gaps — the percussive way to lift the energy.',
  },
  {
    id: 'loop',
    label: 'Exit loop',
    hint: 'A track\u2019s final bar repeats under whatever follows before it cuts away. Needs the track\u2019s measured tempo.',
  },
] as const satisfies readonly { id: TransitionEffect; label: string; hint: string }[];

// The three encoder vocabularies, from the mirror rather than re-typed. radio.liq
// has a literal `%mp3(bitrate=…)` branch per value, so each set is genuinely
// fixed — but "fixed" is why a hand-copied list is dangerous rather than safe:
// it drifts silently the one time a value IS added, offering the operator a
// bitrate the schema then refuses (or hiding one it would have accepted).
const MP3_BITRATES = SETTINGS_MP3_BITRATES;
const OPUS_BITRATES = SETTINGS_OPUS_BITRATES;
const AAC_BITRATES = SETTINGS_AAC_BITRATES;

interface BroadcastSectionProps {
  /** Null until the first settings read: the header, Broadcast and Mixer cards
   *  show without it. */
  data: SettingsData | null;
  form: FormState | null;
  setForm: Dispatch<SetStateAction<FormState | null>>;
  busy: boolean;
  saveBlock: SaveBlock;
  fieldErrors: SettingsFieldErrors;
  hosted: boolean;
  /** A saved setting is waiting for a mixer restart. */
  pendingRestart: boolean;
  onStart: () => void;
  /** Ask first: the panel owns both confirm dialogs, and its "not yet on air"
   *  banner opens the restart one too. */
  onStop: () => void;
  onRestart: () => void;
}

/**
 * How the station sounds on every stream: the mixer's tuning, the stream mounts
 * and the on-air switch. Each card is a direct child of `Advanced`, which counts
 * its children.
 */
export function BroadcastSection({
  data, form, setForm, busy, saveBlock, fieldErrors,
  hosted, pendingRestart, onStart, onStop, onRestart,
}: BroadcastSectionProps) {
  // Hosted: the box agent owns max listeners (no editable field, and no number:
  // the listener and bitrate ceilings are guards for the box's shared port,
  // not published plan limits, so no copy presents them as one). The
  // stream pickers offer only bitrates under the ceiling (the controller drops
  // anything higher on save) and FLAC is off.
  const { maxBitrate } = useHosted();
  const underCeiling = (values: readonly number[]) => (maxBitrate ? values.filter(br => br <= maxBitrate) : values);
  const ceilingHint = maxBitrate ? <> Up to {maxBitrate} kbps, the highest quality available on this station · Managed by SUB/WAVE Cloud.</> : null;
  const lengthModeAria = fieldAria('max-track-length-mode',
    fieldErrors.maxTrackLengthMode ? { message: fieldErrors.maxTrackLengthMode } : undefined);

  return (
    <>
      <SectionHeader
        eyebrow="broadcast & mixer"
        title="How the station sounds on every stream."
        sub="Crossfade, ducking, transitions, levelling and the stream mounts. The mixer reads most of these at startup, so the save bar warns when a change needs a restart."
        metrics={[
          {
            n: data?.streamOnAir == null ? '—' : data.streamOnAir ? 'on air' : 'off air',
            l: 'broadcast',
            accent: data?.streamOnAir === true,
          },
          { n: `${data?.values?.crossfadeDuration ?? '—'}s`, l: 'crossfade' },
        ]}
      />

      <Card title="Broadcast" sub={data?.streamOnAir === false ? 'currently off air' : 'currently on air'}>
        <div className="grid gap-2">
          {data?.streamOnAir === false ? (
            <Btn sm tone="accent" onClick={onStart} disabled={busy || !data}>
              Start stream
            </Btn>
          ) : (
            <Btn sm tone="danger" onClick={onStop} disabled={busy || !data || data?.streamOnAir == null}>
              Stop stream
            </Btn>
          )}
          <div className="field-hint">
            Takes the station off air by disconnecting the Icecast mount. A mixer restart brings it back on air.
          </div>
        </div>
      </Card>

      {form && (
        <Card title="Idle pause" sub="silence the programme when nobody is listening">
          <div className="field">
            <Label>Pause when the room is empty</Label>
            <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
              <Seg
                options={[
                  { id: 'on', label: 'On' },
                  { id: 'off', label: 'Off' },
                ]}
                value={form.stream.idleWhenEmpty ? 'on' : 'off'}
                onChange={id =>
                  setForm(f =>
                    f ? { ...f, stream: { ...f.stream, idleWhenEmpty: id === 'on' } } : f,
                  )
                }
              />
              <span className="text-[12px] text-muted">after</span>
              <Input
                className="mono-num w-24"
                aria-label="Pause after (minutes)"
                type="number"
                step={1}
                min={1}
                max={1440}
                value={form.stream.idleAfterMinutes}
                onChange={(e: ChangeEvent<HTMLInputElement>) =>
                  setForm(f =>
                    f
                      ? { ...f, stream: { ...f.stream, idleAfterMinutes: e.target.value } }
                      : f,
                  )
                }
              />
              <span className="text-[12px] text-muted">min</span>
            </div>
            <div className="field-hint">
              After this long with nobody listening, the programme pauses mid-track and the DJ goes
              quiet: no Navidrome pulls, no LLM or TTS work. The mounts stay up, and playback resumes
              within a few seconds of the first listener. Applies live.
            </div>
          </div>
        </Card>
      )}

      <Advanced note="crossfade, duck depth, transitions, loudness and the extra stream mounts">
      {form && (
        <Card title="Crossfade" sub="track transition overlap">
          <div className="grid gap-3">
          <div className="field">
            <div className="flex items-center gap-2">
              <Label>Crossfade duration</Label>
              <Pill tone="ink">restart required</Pill>
            </div>
            <div className="flex items-center gap-2">
              <Input
                className="mono-num w-28"
                aria-label="Crossfade duration (seconds)"
                type="number"
                step={0.5}
                max={30}
                value={form.crossfadeDuration}
                onChange={(e: ChangeEvent<HTMLInputElement>) =>
                  setForm(f => (f ? { ...f, crossfadeDuration: e.target.value } : f))
                }
              />
              <span className="text-[12px] text-muted">sec</span>
            </div>
            <SettingsFieldError path="crossfadeDuration" errors={fieldErrors} />
            <div className="field-hint">
              Seconds of overlap between tracks (current: {data?.values?.crossfadeDuration}s).
              Saving flags a pending restart. Apply it with the Mixer card below.
            </div>
          </div>
          <div className="field">
            <div className="flex items-center gap-2">
              <Label>Crossfade curve</Label>
              <Pill tone="ink">restart required</Pill>
            </div>
            <div className="flex items-center gap-2">
              <Seg
                options={[
                  { id: 'linear', label: 'Linear' },
                  { id: 'equal-power', label: 'Equal-power' },
                ]}
                value={form.transitions.equalPowerCrossfade ? 'equal-power' : 'linear'}
                onChange={id =>
                  setForm(f =>
                    f ? { ...f, transitions: { ...f.transitions, equalPowerCrossfade: id === 'equal-power' } } : f,
                  )
                }
              />
            </div>
            <SettingsFieldError path="transitions.equalPowerCrossfade" errors={fieldErrors} />
            <div className="field-hint">
              A linear crossfade dips about 3&nbsp;dB in the middle. Equal-power keeps the level steady.
              Plain song-to-song crossfades only: effects, stem blends, jingles and beds keep their own
              curves.
            </div>
          </div>
          <div className="field">
            <Label>Cut fade endings at their audible end</Label>
            <div className="flex items-center gap-2">
              <Seg
                options={[
                  { id: 'off', label: 'Off' },
                  { id: 'on', label: 'On' },
                ]}
                value={form.transitions.fadeAudibleEnd ? 'on' : 'off'}
                onChange={id =>
                  setForm(f =>
                    f ? { ...f, transitions: { ...f.transitions, fadeAudibleEnd: id === 'on' } } : f,
                  )
                }
              />
            </div>
            <SettingsFieldError path="transitions.fadeAudibleEnd" errors={fieldErrors} />
            <div className="field-hint">
              A fading song keeps playing after you can hear it, so the next track starts over a
              near-silent tail. On, the fade is cut where it stops being audible and the crossfade spans
              it up to there. From the next queued track; tracks not yet re-analysed keep today&apos;s cut.
            </div>
          </div>
          <div className="field">
            <Label>Audible end (dB under the track&apos;s loudness)</Label>
            <div className="flex items-center gap-2">
              <Input
                className="mono-num w-28"
                aria-label="Audible end (dB under the track's loudness)"
                type="number"
                step={1}
                min={15}
                max={35}
                value={form.transitions.fadeAudibleEndDb}
                onChange={(e: ChangeEvent<HTMLInputElement>) => {
                  const v = e.currentTarget.value;
                  setForm(f => (f ? { ...f, transitions: { ...f.transitions, fadeAudibleEndDb: v } } : f));
                }}
              />
              <span className="text-[12px] text-muted">dB</span>
            </div>
            <SettingsFieldError path="transitions.fadeAudibleEndDb" errors={fieldErrors} />
            <div className="field-hint">
              How far below the song&apos;s own loudness its fade counts as gone, 15 to 35 (default 20).
              Smaller cuts earlier. From the next queued track.
            </div>
          </div>
          <div className="field">
            <Label>Read endings from the loudness curve</Label>
            <div className="flex items-center gap-2">
              <Seg
                options={[
                  { id: 'off', label: 'Off' },
                  { id: 'on', label: 'On' },
                ]}
                value={form.transitions.tailFromCurve ? 'on' : 'off'}
                onChange={id =>
                  setForm(f =>
                    f ? { ...f, transitions: { ...f.transitions, tailFromCurve: id === 'on' } } : f,
                  )
                }
              />
            </div>
            <SettingsFieldError path="transitions.tailFromCurve" errors={fieldErrors} />
            <div className="field-hint">
              Reads how a song ends (fade or cold stop, where it winds down, how loud the last seconds
              are) from the whole-track loudness measurement. With the audible-end cut on, a fade followed
              by a drone or room noise is also cut where the music stops. From the next queued track;
              tracks without the measurement keep today&apos;s readings.
            </div>
          </div>
          </div>
        </Card>
      )}

      {form && (
        <Card title="Duck depth" sub="how far the music drops under the DJ">
          <div className="grid gap-3">
            <div className="field">
              <div className="flex items-center gap-2">
                <Label>DJ over silence</Label>
                <Pill tone="ink">restart required</Pill>
              </div>
              <div className="flex items-center gap-2">
                <Input
                  className="mono-num w-28"
                  aria-label="Duck depth for solo DJ speech"
                  type="number"
                  step={0.01}
                  min={0}
                  max={1}
                  value={form.ducking.voice}
                  onChange={(e: ChangeEvent<HTMLInputElement>) =>
                    setForm(f => (f ? { ...f, ducking: { ...f.ducking, voice: e.target.value } } : f))
                  }
                />
                <span className="text-[12px] text-muted">× music</span>
              </div>
              <SettingsFieldError path="ducking.voice" errors={fieldErrors} />
              <div className="field-hint">
                The heavy duck: station IDs, the hourly time, weather and request intros (now:
                {data?.values?.ducking?.voice}). It is the fraction of the music left up, so smaller is
                deeper: 0.22 is about −13 dB, 1 is no duck, 0 mutes the music. Needs a mixer restart.
              </div>
            </div>

            <div className="field">
              <div className="flex items-center gap-2">
                <Label>DJ over a track</Label>
                <Pill tone="ink">restart required</Pill>
              </div>
              <div className="flex items-center gap-2">
                <Input
                  className="mono-num w-28"
                  aria-label="Duck depth for talk-over links"
                  type="number"
                  step={0.01}
                  min={0}
                  max={1}
                  value={form.ducking.intro}
                  onChange={(e: ChangeEvent<HTMLInputElement>) =>
                    setForm(f => (f ? { ...f, ducking: { ...f.ducking, intro: e.target.value } } : f))
                  }
                />
                <span className="text-[12px] text-muted">× music</span>
              </div>
              <SettingsFieldError path="ducking.intro" errors={fieldErrors} />
              <div className="field-hint">
                The light duck for between-track links, which talk over the song (now:
                {data?.values?.ducking?.intro}). Keep it above the heavy duck; 0.30 is about −10 dB.
                Needs a mixer restart.
              </div>
            </div>
          </div>
        </Card>
      )}

      {form && (
        <Card title="DJ transition effects" sub="which gestures the DJ may reach for">
          <div className="field-hint">
            Heard only when the on-air persona is in DJ mode. Switch off the gestures you don&apos;t
            want. The station still checks every choice against the audio analysis, so on means
            allowed, not guaranteed. Applies live.
          </div>
          <div className="grid gap-3">
            {TRANSITION_EFFECT_FIELDS.map(({ id, label, hint }) => {
              const aria = fieldAria(`transition-effect-${id}`, undefined, { hasDescription: true });
              return (
                <div className="field" key={id}>
                  <Label {...aria.labelledByProps}>{label}</Label>
                  <div className="flex items-center gap-2">
                    <Seg
                      {...aria.groupProps}
                      options={[
                        { id: 'on', label: 'On' },
                        { id: 'off', label: 'Off' },
                      ]}
                      value={form.transitions.effects[id] ? 'on' : 'off'}
                      onChange={v =>
                        setForm(f =>
                          f
                            ? {
                              ...f,
                              transitions: {
                                ...f.transitions,
                                effects: { ...f.transitions.effects, [id]: v === 'on' },
                              },
                            }
                            : f,
                        )
                      }
                    />
                  </div>
                  <div {...aria.descriptionProps} className="field-hint">{hint}</div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {form && (
        <Card title="Max track length" sub={form.maxTrackLengthMode === 'exclude' ? 'exclude known over-length automatic tracks' : 'cut over-length tracks on air'}>
          <div className="field">
            <Label {...lengthModeAria.labelProps}>Maximum length behavior</Label>
            <Select value={form.maxTrackLengthMode} onValueChange={v => setForm(f => f ? { ...f, maxTrackLengthMode: v as 'cut' | 'exclude' } : f)}>
              <SelectTrigger {...lengthModeAria.controlProps}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="cut">Cut on air (legacy)</SelectItem>
                <SelectItem value="exclude">Exclude longer automatic tracks</SelectItem>
              </SelectContent>
            </Select>
            <SettingsFieldError path="maxTrackLengthMode" errors={fieldErrors} id={lengthModeAria.errorProps.id} />
          </div>
          <div className="field">
            <Label>Maximum track length</Label>
            <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
              <Input
                className="mono-num w-28"
                aria-label="Maximum track length (seconds)"
                type="number"
                step={1}
                min={0}
                max={36000}
                value={form.maxTrackSeconds}
                onChange={(e: ChangeEvent<HTMLInputElement>) =>
                  setForm(f => (f ? { ...f, maxTrackSeconds: e.target.value } : f))
                }
              />
              <span className="text-[12px] text-muted">
                sec · 0 = no limit · min {data?.values?.minTrackSeconds ?? 30}s
              </span>
            </div>
            <SettingsFieldError path="maxTrackSeconds" errors={fieldErrors} />
            <div className="field-hint">
              {form.maxTrackLengthMode === 'exclude'
                ? 'Automatic picks and fallback playlists exclude tracks with known duration above the limit. Tracks exactly at the limit are allowed. Tracks with unknown durations remain eligible and play without this cutoff. A library of only longer tracks can leave no eligible music.'
                : 'Long tracks remain eligible for automatic picks and fade out at this limit on air.'}
              {' '}Listener requests and explicit studio choices are exempt. Shows inherit this
              station behavior and can override the limit (0 means unlimited). Changes apply to
              future automatic tracks without a restart. Already handed-off playback keeps its
              previous policy. Silence trimming and show-boundary fades still apply.
            </div>
          </div>
        </Card>
      )}

      {form && (
        <Card title="Show boundaries" sub="stop a long track spilling into the next show">
          <div className="field">
            <Label>Fade out at a show change</Label>
            <div className="flex items-center gap-2">
              <Seg
                options={[
                  { id: 'on', label: 'On' },
                  { id: 'off', label: 'Off' },
                ]}
                value={form.fadeAtShowEnd ? 'on' : 'off'}
                onChange={id => setForm(f => (f ? { ...f, fadeAtShowEnd: id === 'on' } : f))}
              />
            </div>
            <SettingsFieldError path="fadeAtShowEnd" errors={fieldErrors} />
            <div className="field-hint">
              With long records (ambient, classical, prog) a show&rsquo;s last track can run into the
              next show, and the incoming host talks over it. On, a track that would run past the boundary
              fades out there. A short overrun is left alone, a track is never cut to a stub, and listener
              requests play in full. Each show can override this. Applies on the next pick.
            </div>
            {(() => {
              // The minimum play time plus overrun tolerance prevents boundary
              // cuts at this cap. Shows can override the station cap.
              const floor = data?.values?.boundaryFadeMinTrackSeconds ?? 150;
              const cap = Number(form.maxTrackSeconds);
              if (form.maxTrackLengthMode !== 'cut' || !form.fadeAtShowEnd || !Number.isFinite(cap) || cap <= 0 || cap > floor) return null;
              return (
                <div className="field-hint italic">
                  With <b>Maximum track length</b> at {cap}s, boundary fading cannot apply
                  to tracks using this cap: it requires more than {floor}s of playable
                  music. The cap limits track length, but a track starting near the end
                  of a show can still run into the next one. Shows that override this
                  cap may still use boundary fading.
                </div>
              );
            })()}
          </div>
        </Card>
      )}

      {form && (
        <Card title="Dead-air trim" sub="cut silent gaps off track edges">
          <div className="grid gap-3">
            <div className="field">
              <Label>Trim silent edges</Label>
              <div className="flex items-center gap-2">
                <Seg
                  options={[
                    { id: 'on', label: 'On' },
                    { id: 'off', label: 'Off' },
                  ]}
                  value={form.silenceTrim.enabled ? 'on' : 'off'}
                  onChange={id =>
                    setForm(f =>
                      f ? { ...f, silenceTrim: { ...f.silenceTrim, enabled: id === 'on' } } : f,
                    )
                  }
                />
              </div>
              <SettingsFieldError path="silenceTrim.enabled" errors={fieldErrors} />
              <div className="field-hint">
                Skips silence before the music starts and cuts away at the end instead of waiting it out.
                Needs the track analysed; unanalysed tracks play whole.
              </div>
            </div>

            <div className="field">
              <Label>Shortest gap worth cutting</Label>
              <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                <Input
                  className="mono-num w-28"
                  aria-label="Shortest gap worth cutting (milliseconds)"
                  type="number"
                  step={100}
                  min={250}
                  max={30000}
                  value={form.silenceTrim.minGapMs}
                  onChange={(e: ChangeEvent<HTMLInputElement>) =>
                    setForm(f =>
                      f ? { ...f, silenceTrim: { ...f.silenceTrim, minGapMs: e.target.value } } : f,
                    )
                  }
                />
                <span className="text-[12px] text-muted">ms</span>
              </div>
              <SettingsFieldError path="silenceTrim.minGapMs" errors={fieldErrors} />
              <div className="field-hint">
                Shorter gaps are left alone. Raise it if your library is full of albums that segue on
                purpose; lower it to catch smaller gaps. Applies on the next pick.
              </div>
            </div>
          </div>
        </Card>
      )}

      {form && (
        <Card title="Loudness levelling" sub="per-track volume normalisation">
          <div className="grid gap-3">
            <div className="field">
              <Label>Loudness source</Label>
              <Select
                value={form.loudness.source}
                onValueChange={v =>
                  setForm(f =>
                    f
                      ? {
                          ...f,
                          loudness: { ...f.loudness, source: v as LoudnessSource },
                        }
                      : f,
                  )
                }
              >
                <SelectTrigger className="w-64" aria-label="Loudness source">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="replaygain-then-measured">
                    ReplayGain tags, then measured
                  </SelectItem>
                  <SelectItem value="replaygain">ReplayGain tags only</SelectItem>
                  <SelectItem value="measured">Measured (acoustic analysis)</SelectItem>
                </SelectContent>
              </Select>
              <div className="field-hint">
                Where each track&rsquo;s loudness figure comes from. ReplayGain tags (via Navidrome) are a
                whole-file measurement, the most accurate when your library has them. Measured values come
                from this station&rsquo;s analysis of the track&rsquo;s opening. The default prefers the tag and falls
                back to the measurement.
              </div>
            </div>
            <div className="field">
              <Label>Target loudness</Label>
              <div className="flex items-center gap-2">
                <Input
                  className="mono-num w-28"
                  aria-label="Target loudness (LUFS)"
                  type="number"
                  step={1}
                  min={-23}
                  max={-9}
                  value={form.loudness.targetLufs}
                  onChange={(e: ChangeEvent<HTMLInputElement>) =>
                    setForm(f =>
                      f ? { ...f, loudness: { ...f.loudness, targetLufs: e.target.value } } : f,
                    )
                  }
                />
                <span className="text-[12px] text-muted">LUFS · −23 to −9</span>
              </div>
              <div className="field-hint">
                Every analysed track is pulled toward this level. −14 is the streaming standard. A quieter
                target such as −16 narrows the gap in a mixed library: loud masters come down more, and quiet
                dynamic ones need less lift.
              </div>
            </div>
            <div className="field">
              <Label>Max boost</Label>
              <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                <Input
                  className="mono-num w-28"
                  aria-label="Max boost (dB)"
                  type="number"
                  step={1}
                  min={0}
                  max={12}
                  value={form.loudness.maxBoostDb}
                  onChange={(e: ChangeEvent<HTMLInputElement>) =>
                    setForm(f =>
                      f ? { ...f, loudness: { ...f.loudness, maxBoostDb: e.target.value } } : f,
                    )
                  }
                />
                <span className="text-[12px] text-muted">dB · 0 to 12</span>
              </div>
              <div className="field-hint">
                The most a quiet track is turned up (0 = level down only). Each track&rsquo;s measured peak
                headroom also limits the boost, and a track with no known peak is not turned up. Loud tracks
                are turned down as far as needed. From the next queued track; needs acoustic analysis
                (Library → Analyze).
              </div>
            </div>
          </div>
        </Card>
      )}

      {form && (
        <Card title="Opus stream" sub="/stream.opus (Ogg-Opus)">
          <div className="grid gap-3">
            <div className="field">
              <div className="flex items-center gap-2">
                <Label>Serve the secondary Opus mount</Label>
                <Pill tone="ink">restart required</Pill>
              </div>
              <div className="flex items-center gap-2">
                <Seg
                  options={[
                    { id: 'on', label: 'On' },
                    { id: 'off', label: 'Off' },
                  ]}
                  value={form.stream.opusEnabled ? 'on' : 'off'}
                  onChange={id =>
                    setForm(f =>
                      f ? { ...f, stream: { ...f.stream, opusEnabled: id === 'on' } } : f,
                    )
                  }
                />
              </div>
              <SettingsFieldError path="stream.opusEnabled" errors={fieldErrors} />
              <div className="field-hint">
                Off by default. Only Chrome and Edge listeners use Opus (Safari, iOS and Firefox stay on
                MP3): equal or better quality at about half the bandwidth, for a second encoder and a
                44.1→48 kHz resample. Track metadata travels as chained Ogg tags.{' '}
                <code>/stream.mp3</code> serves everyone either way.
              </div>
            </div>
            <div className="field">
              <div className="flex items-center gap-2">
                <Label>Bitrate</Label>
                <Pill tone="ink">restart required</Pill>
              </div>
              <div className="flex items-center gap-2">
                <Select
                  value={form.stream.opusBitrate}
                  onValueChange={v =>
                    setForm(f => (f ? { ...f, stream: { ...f.stream, opusBitrate: v } } : f))
                  }
                >
                  <SelectTrigger className="w-32" aria-label="Opus bitrate">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {underCeiling(OPUS_BITRATES).map(br => (
                      <SelectItem key={br} value={String(br)}>
                        {br} kbps
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <SettingsFieldError path="stream.opusBitrate" errors={fieldErrors} />
              {ceilingHint && <div className="field-hint">{ceilingHint}</div>}
              <div className="field-hint">
                96 kbps is transparent for most music; 256/320 suits hi-fi listeners (now:
                {data?.values?.stream?.opusBitrate ?? '—'} kbps). Raising it costs bandwidth for every
                Chrome and Edge listener, since the web player picks this mount.
              </div>
            </div>
          </div>
        </Card>
      )}

      {form && maxBitrate && (
        <Card title="FLAC stream" sub="/stream.flac (Ogg FLAC, lossless)">
          <NowBanner label={<>FLAC stream · Managed by SUB/WAVE Cloud</>}>
            The lossless mount runs near 1 Mbps a listener, so it isn&apos;t available on
            this station (streams go up to {maxBitrate} kbps). MP3, Opus and AAC serve
            everyone.
          </NowBanner>
        </Card>
      )}
      {form && !maxBitrate && (
        <Card title="FLAC stream" sub="/stream.flac (Ogg FLAC, lossless)">
          <div className="field">
            <div className="flex items-center gap-2">
              <Label>Serve the lossless FLAC mount</Label>
              <Pill tone="ink">restart required</Pill>
            </div>
            <div className="flex items-center gap-2">
              <Seg
                options={[
                  { id: 'on', label: 'On' },
                  { id: 'off', label: 'Off' },
                ]}
                value={form.stream.flacEnabled ? 'on' : 'off'}
                onChange={id =>
                  setForm(f =>
                    f ? { ...f, stream: { ...f.stream, flacEnabled: id === 'on' } } : f,
                  )
                }
              />
            </div>
            <SettingsFieldError path="stream.flacEnabled" errors={fieldErrors} />
            {form.stream.flacEnabled && (
              <div className="field-hint">
                Point a player at{' '}
                <code>
                  {typeof window !== 'undefined' ? window.location.origin : ''}
                  /stream.flac
                </code>
              </div>
            )}
            <div className="field-hint">
              Off by default. A third encoder that carries the broadcast losslessly at about 800–900
              kbps, roughly 4× the MP3 mount. It is lossless <strong>only if your source files are</strong>{' '}
              (FLAC, ALAC, WAV). For external players (VLC, foobar2000, a network streamer); the web and
              mobile players never pick it.
            </div>
            {form.stream.flacEnabled && (
              <div className="mt-3 grid gap-1">
                <div className="flex items-center gap-2">
                  <Label>Song titles in the FLAC stream</Label>
                  <Pill tone="ink">restart required</Pill>
                </div>
                <div className="flex items-center gap-2">
                  <Seg
                    options={[
                      { id: 'on', label: 'On' },
                      { id: 'off', label: 'Off' },
                    ]}
                    value={form.stream.flacTitles ? 'on' : 'off'}
                    onChange={id =>
                      setForm(f =>
                        f ? { ...f, stream: { ...f.stream, flacTitles: id === 'on' } } : f,
                      )
                    }
                  />
                </div>
                <SettingsFieldError path="stream.flacTitles" errors={fieldErrors} />
                <div className="field-hint">
                  Turn this off if a player stops or cuts out at each new song (VLC does). The
                  stream then runs without a break, but players that read titles from it, such as
                  foobar2000, show only the station name.
                </div>
              </div>
            )}
          </div>
        </Card>
      )}

      {form && (
        <Card title="AAC stream" sub="/stream.aac (AAC-LC, ADTS)">
          <div className="grid gap-3">
            <div className="field">
              <div className="flex items-center gap-2">
                <Label>Serve the AAC mount</Label>
                <Pill tone="ink">restart required</Pill>
              </div>
              <div className="flex items-center gap-2">
                <Seg
                  options={[
                    { id: 'on', label: 'On' },
                    { id: 'off', label: 'Off' },
                  ]}
                  value={form.stream.aacEnabled ? 'on' : 'off'}
                  onChange={id =>
                    setForm(f =>
                      f ? { ...f, stream: { ...f.stream, aacEnabled: id === 'on' } } : f,
                    )
                  }
                />
              </div>
              <SettingsFieldError path="stream.aacEnabled" errors={fieldErrors} />
              {form.stream.aacEnabled && (
                <div className="field-hint">
                  Point a player at{' '}
                  <code>
                    {typeof window !== 'undefined' ? window.location.origin : ''}
                    /stream.aac
                  </code>
                </div>
              )}
              <div className="field-hint">
                Off by default. An AAC-LC encoder for players and hardware that decode AAC but not Opus.
                For external players; the web and mobile players never pick it.
              </div>
            </div>
            <div className="field">
              <div className="flex items-center gap-2">
                <Label>Bitrate</Label>
                <Pill tone="ink">restart required</Pill>
              </div>
              <div className="flex items-center gap-2">
                <Select
                  value={form.stream.aacBitrate}
                  onValueChange={v =>
                    setForm(f => (f ? { ...f, stream: { ...f.stream, aacBitrate: v } } : f))
                  }
                >
                  <SelectTrigger className="w-32" aria-label="AAC bitrate">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {underCeiling(AAC_BITRATES).map(br => (
                      <SelectItem key={br} value={String(br)}>
                        {br} kbps
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <SettingsFieldError path="stream.aacBitrate" errors={fieldErrors} />
              {ceilingHint && <div className="field-hint">{ceilingHint}</div>}
              <div className="field-hint">
                AAC-LC is transparent around 256 kbps (current:{' '}
                {data?.values?.stream?.aacBitrate ?? '—'} kbps).
              </div>
            </div>
          </div>
        </Card>
      )}

      {form && (
        <Card title="Stream MP3 bitrate" sub="/stream.mp3">
          <div className="field">
            <div className="flex items-center gap-2">
              <Label>Bitrate</Label>
              <Pill tone="ink">restart required</Pill>
            </div>
            <div className="flex items-center gap-2">
              <Select
                value={form.stream.bitrate}
                onValueChange={v =>
                  setForm(f => (f ? { ...f, stream: { ...f.stream, bitrate: v } } : f))
                }
              >
                <SelectTrigger className="w-32" aria-label="MP3 stream bitrate">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {underCeiling(MP3_BITRATES).map(br => (
                    <SelectItem key={br} value={String(br)}>
                      {br} kbps
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <SettingsFieldError path="stream.bitrate" errors={fieldErrors} />
            {ceilingHint && <div className="field-hint">{ceilingHint}</div>}
            <div className="field-hint">
              Higher bitrate = better quality, more listener bandwidth
              (current: {data?.values?.stream?.bitrate ?? '—'} kbps). 192 kbps is the
              original default.
            </div>
          </div>
        </Card>
      )}

      {form && (
        <Card title="Listener buffer" sub="all stream mounts">
          <div className="field">
            <div className="flex items-center gap-2">
              <Label>Listener buffer</Label>
              <Pill tone="ink">restart required</Pill>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                className="mono-num w-28"
                aria-label="Listener buffer (seconds)"
                type="number"
                min={0}
                max={60}
                step={1}
                value={form.stream.bufferSeconds}
                onChange={(e: ChangeEvent<HTMLInputElement>) =>
                  setForm(f =>
                    f
                      ? { ...f, stream: { ...f.stream, bufferSeconds: e.target.value } }
                      : f,
                  )
                }
              />
              <span className="text-[12px] text-muted">seconds</span>
            </div>
            <SettingsFieldError path="stream.bufferSeconds" errors={fieldErrors} />
            <div className="field-hint">
              Audio Icecast sends at once when a listener connects. Lower starts closer to live and
              shortens idle wake-up, with less cushion for network stalls; 0 turns the burst off. Applies
              on the next broadcast restart. Saved: {data?.values?.stream?.bufferSeconds ?? '—'}
              {' '}seconds.
            </div>
          </div>
        </Card>
      )}

      {form && hosted && (
        <Card title="Max listeners" sub="Icecast concurrent-connection ceiling">
          <NowBanner label={<>Max listeners · Managed by SUB/WAVE Cloud</>}>
            SUB/WAVE Cloud manages this station&apos;s listener connections.
          </NowBanner>
        </Card>
      )}
      {form && !hosted && (
        <Card title="Max listeners" sub="Icecast concurrent-connection ceiling">
          <div className="field">
            <div className="flex items-center gap-2">
              <Label>Max listeners</Label>
              <Pill tone="ink">restart required</Pill>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                className="mono-num w-28"
                aria-label="Max concurrent listeners"
                type="number"
                min={1}
                max={10000}
                step={1}
                value={form.stream.maxListeners}
                onChange={(e: ChangeEvent<HTMLInputElement>) =>
                  setForm(f =>
                    f
                      ? { ...f, stream: { ...f.stream, maxListeners: e.target.value } }
                      : f,
                  )
                }
              />
              <span className="text-[12px] text-muted">connections</span>
            </div>
            <SettingsFieldError path="stream.maxListeners" errors={fieldErrors} />
            <div className="field-hint">
              How many can listen at once, across all mounts; Icecast refuses connections past it. Each
              listener costs bandwidth at the mount&apos;s bitrate, and some countries base licence fees on
              this capacity. Applies on the next broadcast restart. Now:{' '}
              {data?.values?.stream?.maxListeners ?? '—'}.
            </div>
            <div className="field-hint">
              <strong>ICECAST_MAX_CLIENTS</strong>{' '}in the environment overrides this. The broadcast
              log names the source it used on every boot (<code>max listeners N (from …)</code>), so
              check there if a save changes nothing.
            </div>
          </div>
        </Card>
      )}

      {form && (
        <Card title="Listener country" sub="where the Stats rollup gets geography from">
          <div className="field">
            <Label>Country header</Label>
            <Input
              className="w-full"
              aria-label="Proxy header carrying the listener country"
              placeholder="x-country-code"
              value={form.stream.countryHeader}
              onChange={(e: ChangeEvent<HTMLInputElement>) =>
                setForm(f =>
                  f
                    ? { ...f, stream: { ...f.stream, countryHeader: e.target.value } }
                    : f,
                )
              }
            />
            <SettingsFieldError path="stream.countryHeader" errors={fieldErrors} />
            <div className="field-hint">
              Stats reads <code>CF-IPCountry</code> first, which only Cloudflare sets. If your own proxy
              adds a country header, name it here. Blank is fine: an unknown country is left out of the
              rollup.
            </div>
          </div>
          <div className="field">
            <Label>GeoIP database</Label>
            <Input
              className="w-full"
              aria-label="Path to an offline GeoIP database"
              placeholder="/var/sub-wave/geoip/GeoLite2-Country.mmdb"
              value={form.stream.geoipDbPath}
              onChange={(e: ChangeEvent<HTMLInputElement>) =>
                setForm(f =>
                  f
                    ? { ...f, stream: { ...f.stream, geoipDbPath: e.target.value } }
                    : f,
                )
              }
            />
            <SettingsFieldError path="stream.geoipDbPath" errors={fieldErrors} />
            <div className="field-hint">
              Used when no header names the country: the path, inside the controller container, of a
              MaxMind-format <code>.mmdb</code> country database you supply (GeoLite2, DB-IP Lite and
              IP2Location LITE all work; each has its own licence). An unreadable file is logged once and
              ignored.{' '}
              <strong>GEOIP_DB_PATH</strong>{' '}in the environment overrides this.
            </div>
          </div>
        </Card>
      )}


      </Advanced>

      <Card title="Mixer" sub="apply pending Liquidsoap-level settings">
        <div className="grid gap-2">
          <Btn sm tone="danger" onClick={onRestart} disabled={busy || !data}>
            Restart mixer
          </Btn>
          <div className="field-hint">
            Drops the broadcast for ~3–5s. Use after crossfade or jingle frequency changes.
            {pendingRestart && (
              <strong className="mt-1 block text-vermilion">
                Pending settings need a restart to apply.
              </strong>
            )}
          </div>
        </div>
      </Card>

      <SaveBar
        note="Crossfade, the encoder settings and the listener buffer only reach the stream after a mixer restart. Idle pause, loudness, dead-air trim and the track-length cap apply live."
        busy={busy}
        onSave={() => { if (form) saveBlock(dangerSavePayload(form)); }}
        saveLabel="Save broadcast & mixer"
        errors={fieldErrors}
        ownedKeys={['crossfadeDuration', 'ducking', 'maxTrackSeconds', 'maxTrackLengthMode', 'fadeAtShowEnd', 'silenceTrim', 'loudness', 'stream', 'transitions.equalPowerCrossfade', 'transitions.fadeAudibleEnd', 'transitions.fadeAudibleEndDb', 'transitions.effects']}
      />
    </>
  );
}
