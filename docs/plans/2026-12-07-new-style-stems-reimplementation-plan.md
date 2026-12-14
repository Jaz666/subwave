# New Style Stems on whole-track Beat This grids

Started 7 December 2026 · Scope revised 12 December 2026

1. [Address before the upstream PR](#1-address-before-the-upstream-pr) covers the working Stems update and the evidence needed for review.
2. [Additions on top of basic functionality](#2-additions-on-top-of-basic-functionality) covers independent follow-ups. None is a prerequisite for sending the first PR.

## 1. Address before the upstream PR

**Start by comparing the PR checkout with the merged Beat This implementation
and the station fixes below.** Start with
read-only comparisons. Produce a short list of missing fixes by file and
test. Keep the existing transition recipes for the first submission.

The first PR should let an operator enable New Style, prepare tracks, hear
both kinds of transition and see what aired. A station that stays on
Legacy must keep working. A missed cue, unavailable analyzer or full cache
must leave the station playing music.

### Working copies and scope

| Local snapshot on 12 December | How to use it |
|---|---|
| [Fork PR #12](https://github.com/Jaz666/subwave/pull/12) checkout at `/home/codex-worker/.codex/worktrees/new-style-stems-pr/subwave`, local HEAD `c701beabe` | Review candidate. Check actual branch, status and base before editing. This is distinct from a submission to Perminder. |
| Test station at `/home/jaz666/Docker/subwave`, local HEAD `93096f145` plus working changes | Compare tested behaviour. Keep unrelated station work, unpublished BPM changes and experimental audio out of the upstream diff. |
| Local `origin/develop` at `3bfe754ed` | Contains merged [PR #2496](https://github.com/perminder-klair/subwave/pull/2496) at `3dda4db7f`. The local PR branch contains earlier grid work but lacks that merge commit in its ancestry. Refresh the target reference before submission. |

The 7–10 December handovers describe earlier snapshots. PR checkout commit
`cf72b798a` already includes cache persistence and cleanup. The cue browser,
preview, playlist actions, preparation jobs, both render paths, Desk and
waveform ticks also have implementations. Jaz has confirmed the first cached
window and heard good Legacy and New Style mixes. Retest the candidate after
integration. Unchecked items below require **verification or a fix**.

- [x] **A. Compare the branches.** Run `git status -sb` in each checkout.
  In the PR checkout inspect `git log --oneline --left-right origin/develop...HEAD`
  and compare the relevant files against the target and station. Inspect
  unstaged changes separately. Compare file contents because upstream merged
  the whole-grid work under different history. Keep the final diff focused
  on Stems. Avoid replaying grid commits, introducing duplicate grids or
  copying the station branch wholesale. Reconcile the base and port only
  the verified fixes when preparing the candidate.
- [ ] Record each difference as already present, required fix or follow-up.
  Check these station references first. They identify behaviour to compare,
  and individual commits can include unrelated changes.

| Compare with station | Check in the upstream candidate |
|---|---|
| `048cd480d`, `36f0b1454`, `37a288af9` | Stems settings, shared cache controls, cleanup for the inactive style, pick-time device selection, quiet-only handling and cold settings load. Check UI, settings schema and analyzer request together. |
| `7e7ed5333`, `3961c008e`, `5e2e83421`, `bf95351a5`, `901c04ee8`, `60f5aca0c` | Scan failures, closing cues before decay, opening fallback speed and nonnegative cue origins. Compare `stem_beats_cues.py`, `whole-beat-grid.ts`, cue policy version and stale-cue rejection. Some fixes are already in the PR checkout under other commits. |
| `0e051c8e5` | Final-mix clock across track → clip → next track. Check Liquidsoap, queue stamps, output timeline, Desk route and browser together before deciding which changes are needed. |
| Station working changes | Keep the optional eight-beat drum treatment, catalogue BPM writes, Suspect BPM and review log in section 2. Do not stage mixed-purpose files wholesale. |

**Selective comparison update (14 December).** The combined Mixing Desk,
two-row queue, four status glyphs, waveform trim handling and final-mix clock
are already present on the PR branch. The station-only audio fixes were
reviewed individually: accepted retag provenance, Liquidsoap seam gain/sample
timing, cached-sample preservation, and targeted retag refresh were ported
with the PR branch’s existing settings, Stems page bulk
rescan, and Library Tagging Re-scan. The branch-wide difference includes many
unrelated station commits, so those were excluded. The retag refresh still
needs candidate verification below. The station’s single post-rebuild
transition without a detected stutter is listening evidence only, not proof
that the audio fixes resolve the symptom.

### Basic behaviour to demonstrate

- [ ] **B. Settings and compatibility.** Test an old settings file, a fresh
  install, save, cold restart and switching styles. Missing or invalid mode
  selects Legacy. The master switch stops stem work. Preserve Legacy settings,
  cached audio and the existing acoustic path with whole grids off. Audition
  the sustained-drum Legacy handover and verify its actual timing on the Desk.
  Compare Sandman → Del’s Diner with the earlier output if available.
- [ ] **Separate the two choices.** The whole-track grid opt-in is one-way.
  Stems can still switch back to Legacy. Grids work with Stems off. Enabling
  grids alone must not start a bulk cue job. Explain that queued tracks
  upgrade as needed and **Prepare Transition Data** runs ahead of time.
  New Style requires pick-time work and can run with persistent caching off.
  Check both controller gates and UI visibility, including disabled, unsupported
  and missing-grid states.
- [ ] **CPU, CUDA and scheduling.** Test CPU selection on a GPU analyzer for
  both grid analysis and extraction, GPU when available and a provider failure.
  Show the device actually used. The station observed 1,238 MiB during extraction.
  Present 1.3 GiB free as guidance. Verify the quiet-only warning and pause of
  automatic pick-time work on either device. Keep `analyzer-job-slot.ts` as
  the single arbiter. Let active work finish, prioritise queued grid upgrades,
  then pick-time stems, and let background work retry between tracks. Release
  claims on every exit. Verify the `pick-time-grid`, `pick-time-stems` and
  `beat-grid` paths. Contention must not inflate failure counts.

- [ ] **C. Preparation and browsing.** Use the existing whole-grid store and
  `/library/beat-grids` job state. Match source identity, revision and current
  cue policy before reading or saving. Distinguish missing/stale data, no
  suitable cue, insufficient coverage, decode failure and retryable errors.
  Never invent a marker. Recheck the same recording via a single-track scan,
  selection, bounded library pass and pick time. Compare cue results. A first
  encounter must leave the current handoff within its deadline.
- [ ] Check both the Stems page and Library Tagging. Keep normal tagging and
  acoustic analysis independent. Use the existing grid scan/refresh controls.
  Show one active scope, progress, remaining count, current/skipped, unsuitable,
  failed and cancelled tracks, log, device and elapsed time. Test pause, resume,
  cancel, restart, source replacement and backfill contention. Retain completed
  records. Count each track once. No retired V1/Sub/Beats prep or preview
  endpoints. Delay Demucs extraction until a compatible pair is selected.
- [ ] **Design and usability review — Stems page.** Review the whole Stems
  workflow, including settings, cue-ready browsing, track selection and
  preparation/refresh jobs. Check that the purpose and status of each area are
  clear, the common tasks are easy to find, busy/empty/error states explain the
  next action, and the layout works at narrow and desktop widths with keyboard
  and screen-reader use.
- [ ] **Design and usability review — Start Tagging → Re-scan.** Review the
  retagged-track refresh option in context with the other re-scan actions.
  Check that its scope is clear and distinct from full-library analysis/tagging,
  that its pause/cancel and progress states are understandable, and that it is
  discoverable and usable at narrow and desktop widths with keyboard and
  screen-reader use.

**Initial Stems Page and Start Tagging review (14 December).** Static review
only; browser layout, touch interaction and screen-reader behavior remain to be
checked before these two review items can be closed. Impeccable’s detector
reported no findings for the page, cue list and shared grid controls. The audit
launcher did not recognize its documented `audit` command, so the checks were
performed directly against the components, shared button styles and theme
tokens. The implementation uses shared color tokens, labelled native form
controls, visible focus rings, and status icons with text alternatives.

- **P1 · Settings error looks like Legacy mode.** If `/settings` fails,
  `transitions` is undefined, `newStyle` becomes false and the page selects the
  “Legacy Stems are active” panel. The settings error message is rendered only
  inside the New Style panel, so it is hidden in this path. Show loading/error
  states before deriving or displaying a Stems mode.
- **P1 · Retag refresh has no disabled explanation.** The refresh panel is
  always shown, but its action is disabled when whole-track Beat This is off.
  In retagged mode the shared control hides the normal Legacy-grid explanation,
  leaving users with a count and disabled button. Explain the prerequisite and
  link to the setting; add a loading message while its status query is pending.
- **P2 · Start Tagging moves job controls after start.** The retag-specific
  option is clearly named inside the Re-scan disclosure, but starting it closes
  the modal. Pause/cancel controls then live on the Stems page. Say where to
  find the running job or keep accessible controls with the active job.
- **P2 · Small touch targets.** Cue-list buttons use a 36 px minimum height.
  The layout wraps well at narrow widths, but increasing common tap targets
  toward 44 px would make queue, page and selection actions easier on phones.

The code audit rates the surface **16/20 (Good)**: accessibility 3, performance
3, responsive behavior 3, theming 3, implementation integrity 4. Count
aggregation re-scans the full candidate list on frequent job-status renders;
consider one memoized pass if library sizes make it noticeable. Theme tokens
and semantic status labels are used, though custom-theme contrast still needs
visual review. No Stems screenshot fixture was found, and this candidate could
not be confirmed in a running browser during this pass. Keep both design-review
checkboxes open until desktop/mobile and keyboard checks are completed.

- [ ] Test album/artist/track search, playlist scope, both cue directions,
  No Cues, unscanned hidden by default and **Missing Head/Tail Cue** matching
  exactly one missing side. Verify the list refreshes after a scan. Check
  25-row scrolling, shared status icons, preview, multi-select, scan, queue,
  and saving the filtered result to a new or existing test playlist. Check
  keyboard use, narrow screens, empty results and errors. Separate preparation
  and extraction timings by transition type. Leave missing measurements blank.

#### Cue regression cases

| Recording or collection | Expected check |
|---|---|
| Hammer & Bennett — Language | After the genre repair and reanalysis there was an opening at 59.1 s and exits at 546.5 and 561.2 s ending at 576 s. Check eligibility and current evidence before blaming detection. A pair fallback alone cannot identify the missing side. |
| Aly & Fila — Es Vedra | Recheck the negative `phraseStartSeconds` case after the origin fix. A projected opening before zero must not lose a valid tail. |
| State of Trance | Exercise immediate beats, filtered attacks, final beats followed by up to 50 seconds of decay and instrumental outros. Keep gradual DJ-set openings unsuitable when timing is uncertain. Further expansion belongs in section 2. |
| Working My Way Back To You → Runaway | Retain the Stem Beats veto for continuous measured vocal overlap above 16 seconds. Log the reason. Silence cannot be inferred from missing evidence. |

### Audio, cache and operator acceptance

- [ ] **D. Pair planning and fallback.** Test each path alone, both enabled,
  consecutive transitions of the same type and both mixed orders. Try Stem
  Beats first, evaluate Regular Stem Blend independently, then use the normal
  pair-aware transition. Verify reasons for no grid, no cue, no fit, busy
  analyzer and insufficient time. Check trims, wind-down, silence, sparse
  beats, short files, partial decode and decoded EOF.
- [ ] **Stem Beats.** Preserve validated local cue timing, directional planning,
  key restrictions, gain staging, vocal safeguards and the existing Short
  exchange, Long Blend, Drums First, Bass Swap and brightness treatments.
  Check split tempo at 120 ↔ 134 BPM in both orders and just outside the
  limits. Current bounds are 12% symmetric gap and 6% adjustment per deck.
  Check the 8% incoming-only fallback when the outgoing ramp cannot fit.
  Keep the eight-bar outgoing ramp and sixteen-bar return separate from the
  overlap. Extract through `outgoingRamp.sourceEndSample` when present.
  `outgoingEndFrame` is on the output clock.
- [ ] **Regular Stem Blend.** Verify eight-bar source windows, independent
  acoustic and outro evidence, local edge tempo within 3% and no time
  stretch. Exercise `drums-late`, `rhythm-late` and `vocals-late` with a
  cold cache. Check a rejected Stem Beats pair can still use this route.
- [ ] **Lifecycle.** Hold `pick-time-stems` through extraction and render.
  Check exact source and bounds, current queue neighbours, remaining budget,
  grid revision and job ownership before arming. Test repeated picks, skips,
  swapped successor, cancellation, expiry, restart and analyzer failure.
  Release temporary files and claims without deleting an active preview.
  Log acquisition, extraction and rendering separately.

- [ ] **E. Cache safety.** Review the [cache specification](2026-12-10-stem-cache-implementation-plan.md).
  Verify one visible switch and budget across styles, handling existing
  differing settings, usage readout and bar. Legacy Blend needs its cache.
  New Style uses temporary windows when retention is disabled or full.
  Check that enabling retention explains this and does not start bulk
  extraction. Test disabled, cold, warm, one-side hit and restart on both
  New Style paths. A valid hit avoids separation. Check model, role, source,
  revision, sample and edge bounds, incomplete entries, shared journal and
  budget. A full budget skips the new cache write without evicting to fit it.
- [ ] **Cleanup.** Test only on a disposable root. Show the other style’s
  cleanup based on the saved active style. Verify count and bytes in the dry
  run, explicit deletion warning, Legacy acknowledgement and final confirmation.
  Reject stale plans, changed settings, changed mounts, symlinks, unexpected
  files and active writers. Check queued tracks, grid/cue data, unrelated
  styles, previews and rendered audio survive. Keep orphan cleanup independent.

- [ ] **F. Broadcast and Mixing Desk.** Compare normal, Legacy, Regular Blend
  and Stem Beats playback with queue stamps, rendered samples, mixer logs
  and the listener timeline. Preserve actual duration, cue-in/out, codec
  landing adjustment and the 300 ms clip overlaps. Follow a single final-mix
  clock into and out of the clip. Check Sonos calibration over successive
  tracks without readjusting. Compare forecast, armed and aired markers.
- [ ] Check current, previous and next track, compact beat ticks through loud
  sections and transitions, trims, speech/jingle/bed markers, status icons,
  stage timings and the eight on-demand lanes where evidence exists. Label
  estimated data. Check unavailable peaks and empty queue state. Verify
  admin-only playback, waveform and preview access against the active pair,
  source, path and expiry, including cancellation and controller restart.
  The temporary Stem Beats preview (up to 30 minutes) and persistent cache
  are separate.

**13 December Desk check.** Jaz reported an outgoing waveform disappearing
early (Placebo → Morrissey screenshot). Both working copies now draw rendered
lead and entry files from zero and offset song ticks separately. In web,
`npm test -- waveform-timeline` passed on c701beabe and cca018c4a with these
edits. A further report identified that a finished outgoing track's waveform
ends at the incoming start timestamp even though its audio continues through
the crossfade. The renderer now extends the outgoing span through the queue's
calculated overlap and subtracts that overlap from timeline layout so the
incoming start remains aligned. The station web and controller images were
rebuilt on 13 December; both services are running and the controller is
healthy. Verify visually on a live transition, including a trimmed track. Port
the renderer and overlap metadata to the PR branch alongside its `deckAudio`
and `stem-mix-peaks` support. Check the final clock too.

**Duration label check before simplifying the card.** Jaz noticed the Source
duration at 3:23 while the waveform bar represented 3:21. The `Source` label
uses WaveSurfer's decoded file duration. The bar uses `audioPlaybackSpan()`:
the decoded duration bounded by cue-out, less cue-in, plus any rendered lead or
entry clip. A two-second difference is therefore consistent with the playable
span being shortened by silence-trim or mixer cues; the label floors both
values to whole seconds. Confirm the exact track's raw decoded duration and
`deckAudio` cue-in/cue-out values together on a live example before removing
the playback/source readout. Do not infer a source-file duration error from the
rounded display alone.

**Dash consolidation (13 December; first revision).** Keep one
Mixing Desk card and adapt its controls to the visual language Perminder used
for the Dash redesign. Use **Mixing Desk** as the card name; drop “Seam Tape”.
Consolidate the On Air section into the top waveform,
using its moving playhead and track waveform in place of the separate plain
progress bar. The box below should detail the upcoming transition and house
the existing full stem-waveform preview with its moving playhead. Use the
per-join **Transition** disclosure for its details; keep an active preview
visible under On Air when its incoming track leaves the queue, until the
controller expires that transition. Remove separate Auto and
Collapse controls. Keep timeline sync once beside the main waveform and apply
its offset to the stem preview as well. Show four seam-tape queue rows with controls, then
tracks 5–8 as plain text with queue controls. While the stem preview is open,
allow tracks 3 and 4 to compact to the same plain-text treatment to limit card
height. Keep Recently played as an expandable section at the bottom. Review
the resulting visual hierarchy, transition disclosure and expanded preview
in the pre-PR UI pass. Remove the persistent left-side
“Stems” lane label and the explanatory “Waveform height follows…” note from
the expanded preview. A generated static concept mockup illustrates this
composition; the real preview must keep its live moving playhead. Label the
per-join control disclosure **Transition** instead of **Shape**, and rename
the **DJ's** choice to **DJ Chooses**. The first names the controls; the second
makes clear that choosing it returns that side of the transition to the DJ.
Consider Beat Grid, Stem Blend and Stem Beats status icons beside each of the
four seam-tape joins, with each group describing that specific pair; tracks
5–8 remain plain text. Keep their status glyphs in a fixed-width column and
large enough to scan quickly. Lay queue rows out in two consistent rows at
every viewport size: track name with queue actions, then timing and status
details. The current status covers only the on-air to
next-track pair, so review the usefulness and cost of per-join status before
adding it. Make status states legible beyond color alone and distinguish a
missing or stale Beat Grid from a present grid without a suitable seam window.
The status icons, outgoing/incoming preview lanes and armed/proposed seam
glyphs must remain distinguishable with low-contrast or similar theme colors;
pair color with text, icon shape, stroke or fill treatment rather than using
color as the only cue. Include custom-theme combinations in the pre-PR visual
review.

**Library genre retagging and cue-ready drop (13 December).** While correcting
library genres, Jaz reported the Cue-ready track count falling from a few
thousand to about 30 and asked whether retagging explained it. Reconciliation
was run during the work with
`docker compose exec controller npx tsx src/music/tag-library.ts --reconcile-only --accept-replaced`.
The bulk Deezer pass was mostly complete; the remaining Stem Beats dance-genre
corrections were being made through Discogs, rate-limited to one request per
second. The pass was still in progress, so that reconciliation was not a final
post-retag check.

The cue-ready browser filters by analyzed BPM and the configured dance-genre
gate as well as cue evidence. Genre corrections can therefore change which
tracks qualify without deleting cue records. Retagging can also rewrite audio
files after Beat Grid and Stem Beats cue analysis, leaving the analysis tied
to an earlier source. Track the genre-gate count separately from current-grid
and current-cue counts; do not infer that all missing rows have lost their cue
data or that genre filtering alone caused the whole drop.

A grid row can still say `ready`, and its cue row can still reference the same
grid revision, while that grid's `source_bytes` no longer matches the track's
current `file_size`. The controller rejects that cached grid/cue pair and
falls back to a normal transition. This happened for **Hideaway (Deep Dish
radio edit) → Anthem** from *30 Years: Three Decades of Dance*: the library
reported 8,417,065 and 8,020,726 bytes, while the saved grids were measured
from 8,421,246 and 8,027,940 bytes. The live preparation log also reported
that the current files differed from the library records by 36 and 4 bytes.
Matching cue and grid revision strings alone do not prove the recording is
current.

After retagging, reconcile replaced files and refresh whole-track Beat Grids
and eligible Stem Beats cues for the replaced tracks. The first targeted
refresh was interrupted by a controller rebuild; the remaining marked tracks
were left for pick-time rather than restarting a broad scan. A targeted
refresh is now implemented: reconciliation marks accepted replacements,
startup also marks tracks whose saved whole-track grid has a known source-size
mismatch, pick-time prioritizes marked tracks and clears the marker only after
their grid and applicable cues refresh successfully. Admin → Stems and Start
Tagging → Re-scan expose a bulk refresh with pause and cancel; unfinished work
stays marked. Verify current file, library byte count, grid source and cue
revision agree before treating a pair as Stem Beats-ready. Acceptance remains:
a retagged source with stale grid/cue evidence safely uses the normal
transition until refreshed. The Mixing Desk status must distinguish missing
or stale source evidence from a current grid with no suitable window.

**Targeted refresh implementation status (14 December).** Selective port to
the PR checkout is committed and pushed to PR #12. The implementation
includes a per-track refresh marker, conservative startup backfill for known
grid/source-size mismatches, pick-time refresh, and operator bulk refresh
controls on Stems and Start Tagging → Re-scan. Pause/cancel and refresh
completion behavior still need verification on the candidate; do not treat
the UI presence as proof the refresh completed correctly.

**Retagging root cause and acceptance semantics (14 December).** Retagging
can change genres and rewrite container bytes, so there are two independent
effects. Genre changes legitimately change the dance-genre eligibility count;
they do not delete cue rows. Byte changes invalidate whole-track Beat Grids
and their fitted Stem Beats cues, which must refresh before Stem Beats can arm.
The explicit `--accept-replaced` choice means the operator has confirmed that
the decoded audio did not change. Previously this kept the acoustic fields
but left their complete-file SHA/size provenance stale. Regular Stem Blend
then rejected an otherwise valid outgoing tail against the refreshed whole
grid, even though the retag-only rewrite was accepted. Pilots — Goldfrapp was
one observed case: the grid byte count matched the current file, but saved
outro provenance differed by 1,006 bytes and SHA; Pilots → Drinking in L.A.
therefore planned no blend.

The fix preserves the old fingerprint and records the operator attestation on
complete head/tail acoustic provenance. Blend planning and saved-grid tempo
review may reuse that acoustic evidence only when this marker is present.
Whole-track grids remain strict: current byte count and mixer source checks
still apply, and stale grids/cues are regenerated. Confirm this behavior for
tag-only changes with changed size and same size, for genuinely replaced audio
using `--confirm-replaced`, and for a successful post-refresh Stem Blend. The
operator-facing instructions must make clear that `--accept-replaced` is
appropriate only when the decoded audio is unchanged.

The selected refresh of previously cue-prepared tracks with changed source
sizes was interrupted when the controller was rebuilt. Job progress and the
selected batch are in memory only; successful per-track grid/cue writes remain
saved. Jaz chose to let remaining stale-source tracks refresh through
pick-time instead of rerunning the broad selection. Pick-time preparation
rejects a grid whose recorded source size no longer matches the library row,
remeasures it, then fits cues for currently eligible Stem Beats tracks. Check
the refreshed source evidence and cue status as those tracks reach the queue.

#### Investigate the opening dip or micro-stutter

**13 December offline check.** On c701beabe with the test callback updated,
`STEM_SEAM_MODES=controller STEM_SEAM_P_TRIMS=441 STEM_SEAM_STATIONS=0.1 STEM_SEAM_Y_FORMATS='flac mp3' ANALYZER_IMAGE=ghcr.io/perminder-klair/subwave-analyzer-cuda:latest bash scripts/stem-seam-test.sh`
passed both synthetic single-clip cases on Liquidsoap 2.4.6. Worst beat
error was 0.2 ms (limit 5 ms) and incoming placement passed the two-sample
limit. Split lead → entry and the reported live dip remain unverified.

**14 December live listening update.** After the station rebuild, one
transition played without a stutter being detected. This is an encouraging
observation, not a confirmed fix: the sample is one transition and not a Stem
transition. No further Stem transitions are expected while the library refresh
is running. Resume the bounded Stem playback check when the refresh completes;
record the pair and revision, and keep the cause unresolved until the relevant
joins are observed.

- [ ] Run a bounded playback check of the original track → lead clip, lead →
  entry and entry → incoming track separately. Three prior outgoing joins
  differed by only 0.2–0.6 dB on average over about 0.4 s. A short discontinuity
  can disappear in that average. Capture pair, airing time, rendered lead,
  stream samples, mixer timestamps, Desk view and listener offset if it recurs.
  Compare the actual audio and display separately. The Desk shows source
  detail. The delayed fades in section 2 occur inside a blend.
- [ ] Fix a reproducible playback defect before submission. If the bounded
  checks pass and the intermittent symptom cannot be reproduced, document
  the tested cases and the remaining uncertainty in the PR. Keep collecting
  examples without holding the PR open indefinitely for another occurrence.
  The [Marvo Ging → Hideaway → Killer capture](../investigations/2026-12-08-stembeats-odd-transitions.md)
  records an earlier report with no confirmed cause.

**Candidate check status (14 December, `7b357bb60`).** Scoped ESLint passed
for the changed controller and web files; the controller reports one existing
`no-explicit-any` warning in `library-db/tracks.ts`. Full controller and web
typechecks remain blocked by errors elsewhere in this PR checkout, including
missing grid-tempo exports/files and unrelated Dash modules. The audio/test
suites and browser flows have not been run on this candidate, so section G
remains open. This branch was pushed to
[Jaz666/subwave PR #12](https://github.com/Jaz666/subwave/pull/12); no station
rebuild was performed.

### When to send the first PR

- [ ] **G. Verify the candidate revision.** Follow the checkout’s repository
  instructions. In `controller/` run focused tests through `npm test --`
  with one filter at a time (`whole-beat-grid`, `pick-stems`, `stem-cache`,
  `stem-seam`). Run the Python cue and render tests in the analyzer environment.
  Check controller/web schemas, lint, typechecks and suites, browser flows
  and mixer protocol. Run heavy jobs sequentially with the shared lock.
  Test cancellation, source changes and cache cleanup in isolated fixtures.
- [ ] Record each check with revision, exact command or listening pair,
  expected result, actual result and unresolved issues. Distinguish station
  evidence from checks on the proposed revision. Summarise compatibility,
  opt-in, cache behaviour, fallback, known limitations and rollback in the PR.
  Confirm the diff excludes unrelated station features, test audio, private
  logs and section 2 implementations.
- [ ] **Ready for upstream review when A–G pass** and no known regression
  compromises playback, saved settings, data safety or the operator workflow.
  End the first PR here. Deployment is separate. Keep a record of the running
  revision, preserve station changes and obtain owner listening confirmation
  before rollout. Jaz handles station rebuilds unless explicitly requested.

For historical context see the [whole-grid parity handover](2026-12-08-new-stems-whole-grid-parity-handoff.md).
The earlier port at `/home/jaz666/codex/new-stems-on-2496` and prior audio
reference at `/home/jaz666/codex/stembeats-tempo-eq-20261125` are read-only
comparison points. Preserve uncommitted work in both.

## 2. Additions on top of basic functionality

**Separate follow-up PRs.** Start with [step 1a](#1-measure-the-music-before-choosing-a-style)
when the basic update is ready for review. Keep experiments offline until
tested. Steps 1–7 retain their original numbers. Steps 8–13 add the
six research proposals. Follow the dependencies in this table.

| Suggested order | Deliverable |
|---|---|
| 1a → 1b → 8 | Measure real pairs, propose suitable styles, then compare a small set of possible mixes. |
| 9 in parallel with the research, in its own change | Audition coordinated Regular Blend fades. Use existing verified windows. |
| 2–7 | Test each Hot Mix adaptation separately. Start with bass control and percussion alignment. |
| 10 → 11 → 12 → 13 | Trial selective EQ, vocal exchanges, drum loops and effects one at a time. |
| Independent follow-ups | Review broader cue eligibility, analyzer concurrency and catalogue BPM separately from audio treatments. |

### Dynamic Stem transitions

The first research deliverable is an offline measurement table for the four
listening examples below. Stop after step 1a and record missing evidence
before drawing conclusions. Each later step has its own test and decision.

- Work in the checkout requested for the experiment. Keep unrelated edits
  intact. Follow-up code stays separate from the first PR.
- On 12 December the station renderer had `_short_exchange_drum_ramp` and
  reported `drum_ramp_beats`. The PR checkout still used the original four
  beats. Check which baseline you have before comparing results. Jaz already
  preferred eight beats on Leftfield → Descend. Carry that result forward.
- [Hot Mix design and listening notes](https://github.com/Lefuneste83/subwave/blob/develop/docs/internals/music.md#the-seam-beat-matched-transitions)
  describe Lefuneste83’s full-track mixer. The linked implementation files
  below are references. Our experiments use isolated stems and the existing
  New Style renderer. All suggested thresholds need checking on our audio.
  Leave Legacy, the default BPM analyzer, saved grids, library BPM decisions,
  eligibility rules and track picking alone.

| Start here, relative to the repository root | Responsibility |
|---|---|
| `controller/src/music/stem-beats-pair.ts` and `stem-beats-tempo.ts` in the same folder | Choose validated cues, style, key check, stretch rates and sample positions for Stem Beats. |
| `controller/src/broadcast/regular-stem-plan.ts` | Choose eight-bar head and tail windows for Regular Stem Blend. No tempo stretch. |
| `controller/src/music/stem-beats-extraction.ts` and `pick-window-cache.ts` | Verify sources, revisions and sample bounds. The cache is optional. |
| `controller/scripts/stem_beats_audition.py` | `_render_regular` handles Regular Stem Blend. `render` warps Stem Beats audio and checks vocals before `_mix_beats`. |
| `controller/src/broadcast/` | `stem-beats.ts` and `stem-blend.ts` request renders. `queue.ts` owns pair changes and fallback. `stem-seam.ts` handles clip joins. |
| `web/components/admin/subbeats/stem-preview.ts` | `stemStages` and `stemVolumes` predict the rendered handovers for the Mixing Desk. |

#### Listening examples to reproduce

All four used Short exchange. The drum readings are outgoing / incoming
RMS dBFS after track gain over the four beats before handover, before the
mix fades. The intro length counts from incoming entry to handover.

| Pair | Heard | Intro | Drums | What to preserve or test |
|---|---|---|---|---|
| Leftfield, Song of Life (extended version) → New Young Pony Club, Descend | Abrupt with brightness | 8 bars | −32.5 / −15.9 | Very quiet tail, almost drums alone coming in. Compare the earlier drum entry. |
| Descend → New Order, Guilt Is a Useless Emotion (DJ Dan Mixshow) | Natural without brightness | 16 bars | −17.3 / −17.9 | Strong drums on both sides. Incoming vocal takes over as the outgoing vocal clears. |
| Same New Order mix → Klubbheads, Discohopping (Klubbheads Euro mix) | Natural without brightness | 16 bars | −25.3 / −13.9 | Outgoing harmony carries the incoming drums. Very little bass on either side. |
| Depeche Mode, Get the Balance Right → DJ H. feat. Stefy, Think About... (12" mix) | Natural with brightness | 16 bars | −36.2 / −22.3 | Incoming vocal already established when its drums drop out. |

The local PR checkout has the detailed measurements in
`docs/investigations/2026-12-11-short-exchange-stem-profiles.md`. A cache hit
gives source audio only. Two tempo plans fit the Leftfield windows and the
exact aired recipe was lost. Label reconstructions accordingly. Collect more
rated pairs, especially abrupt ones and Regular Blends. One abrupt example
cannot separate the effect of intro length from the effect of lane activity.

### 1. Measure the music before choosing a style

- [ ] **1a · Both paths, report only.** Write a small offline analyzer for
  existing verified head and tail windows. Start from copies or read-only
  inputs. Under the configured stems root, look for hidden directories
  named `.pick-window-v1-*`. Read `window.json` and the four `tail-*.flac`
  (outgoing) or `head-*.flac` (incoming) files. Match feature, track ID,
  recording hash, grid revision, side and sample bounds to the cue plan.
  Check stereo, sample rate and frame count as `_read` does. Do not treat
  `original-edge.flac` as a stem. If a window or plan is missing, record
  which one and use synthetic fixtures to test the measurement. Never
  silently pair files by title.
  Write results outside the station state directory. No cache writes,
  extraction jobs, catalogue updates or changes to the live render path.
  1. Use the render timeline at 44,100 Hz. For Stem Beats align the stretched
     lanes at `handoverFrame`. For Regular Blend use each side’s actual
     downbeats and map both onto the common clip clock. Report drift. Mark
     partial bars and unavailable material separately from silence.
  2. For each side and bar measure drums, bass, vocals and other after deck
     gain and before fades. Include per-beat levels around the exchange,
     kick strength and count, bass between kicks, mids, highs, overall level,
     melodic content and vocal activity. Compare the last four outgoing and
     last eight incoming beats before handover as well as the first bar after.
     See [Hot Mix’s bands and units](https://github.com/Lefuneste83/subwave/blob/develop/docs/internals/music.md#L1215-L1226).
     Keep absolute dBFS separate from relative levels. A short window cannot
     establish the reference level of a whole song.
  3. Save a readable table and machine-readable rows with pair, side, bar,
     source and output times, measurements, coverage, recipe, confidence
     and reason for any missing value. Check silence, isolated pulses,
     known gain changes and mismatched sources. Compare against the table
     above and explain discrepancies. Include the exact command to repeat
     the report and its runtime. **End the first pass here.**
     Report which lanes carry each join and which
     measurements distinguish the abrupt example.

- [ ] **1b · Both paths, offline recommendations.** Today the pair or queue
  occurrence hash chooses most styles and the Stem Beats brightness flag.
  Compare that choice with the rules below for each measured pair. Return
  the proposed style, supporting measurements and reason for abstaining.
  Apply source, cue, timing, key and vocal checks first. Keep the existing
  result on weak or contradictory evidence. Identical inputs must give
  identical recommendations across retries. Never vary an effect by quota.

| Evidence | Candidate to audition |
|---|---|
| Full outgoing arrangement and percussion-led opening | Drums First. Let the outgoing melody carry the join. |
| Quiet outgoing tail and incoming drums dominate | Short exchange with the station’s eight-beat drum ramp. |
| Two strong, harmonically compatible basslines | Bass Swap with one clearly leading bassline. Preserve the incompatible-key veto. |
| Instrumental outro and gradual incoming build | Long Blend if both windows have room. |
| Outgoing vocal over an instrumental opening | Preserve the end of the vocal phrase. Try `vocals-late` for Regular Blend when incoming vocals need delaying. |
| Instrumental tail and early incoming vocal | Let the incoming vocal establish itself while delaying competing rhythm. |
| Competing bright percussion | Compare brightness off/on alone. The current effect attenuates outgoing drums and other above 7 kHz by up to 3 dB over 16 beats. |
| Two sparse sections | Gentle overlap. Avoid an unnecessary bass cut or treble reduction. |

Use only styles the target renderer supports. Regular Blend currently offers
`drums-late`, `rhythm-late` and `vocals-late`. A new envelope needs its own
audition. The station’s eight-beat exception needs eight beats of space,
outgoing power below −26 dBFS, incoming drums at least 8 dB stronger and
over 80% of incoming lane power. Keep the four-beat bass and other exchange
fixed when testing the drum ramp. For future live selection, use the verified
audio once it is available. The initial planner runs before extraction.
Return the actual style and settings from the renderer so preview, safety
checks, logs and the Desk agree. Recheck any style-dependent veto.

### 2. Progressive bass removal and punch-in

- [ ] **Both paths, start with Long Blend and Drums First.** Compare the
  current mix with [Hot Mix’s bass control](https://github.com/Lefuneste83/subwave/blob/develop/controller/src/music/bass-pot-policy.ts).
  Keep incoming bass low while its percussion and mids enter. Ease outgoing
  bass down over up to the last eight bars, reserving 150 ms for the swap.
  Restore incoming bass over 140 ms, ending 10 ms before the target downbeat.
  Start with the existing handover. Step 4 tests moving it independently.
- [ ] First change the bass stem alone. If kick energy still competes, test
  a separate low shelf on the drum stem. Their full-mix reference uses
  70 Hz and up to 26 dB attenuation. Avoid muting the whole drum lane.
  Skip sparse bass, uncertain downbeats and insufficient space. Check for
  pumping, a hollow build, a missed first kick and clipping. Their three
  favourable blind comparisons are a reason to test this locally.

### 3. Align the percussion people hear

- [ ] **Stem Beats only.** Use the actual overlapping, stretched drum audio.
  Follow [percussion-phase.ts](https://github.com/Lefuneste83/subwave/blob/develop/controller/src/music/percussion-phase.ts).
  Measure repeating rises above 2 kHz within ±120 ms of each beat. Start
  with at least eight beats per side, a peak share of at least 0.35 and a
  peak within ±60 ms. Reject offbeat-only hats, ambiguous peaks and relative
  offsets over 30 ms. Log the proposed correction before rendering it.
- [ ] On the output clock, incoming percussion 15 ms late means advance
  **all four incoming lanes together** by 15 ms. Apply stretch conversion
  only once. Preserve sample bounds, guard audio and the exact resume cue.
  Skip if the correction would break a join. Test early, late, silent and
  drifting clicks. Listen for doubled attacks against the unchanged mix.
  Constant offset, accumulating drift and a dip at the initial clip splice
  need separate diagnoses. Leave Sonos timeline calibration alone.

### 4. Place the handover around the first and last sustained kicks

- [ ] **Start with Short exchange and Bass Swap.** Then test Regular Blend
  where reliable bars exist. Use [structure detection](https://github.com/Lefuneste83/subwave/blob/develop/controller/src/music/structure-policy.ts)
  and [phrase placement](https://github.com/Lefuneste83/subwave/blob/develop/controller/src/music/phrase-mix-policy.ts)
  as references. Find sustained kick, bass and midrange activity, allowing
  brief fills. Distinguish an isolated pickup from an established groove.
  Find the last outgoing full phrase and the first strong incoming kick.
  Try placing the incoming bass on that kick. Check for a gap or doubled
  kicks around the outgoing exit. For Leftfield → Descend keep the preferred
  eight-beat drum ramp fixed and change only bass timing. Use the three
  natural pairs as controls, leaving their drum ramps unchanged.
- [ ] Count whole phrases from the musical landmarks. Preserve the last
  outgoing groove and first incoming main section. A cached window only
  establishes local evidence. If it misses a landmark, downbeats disagree
  or the proposed placement lies outside verified audio, retain the current
  cues. Test a false start, a breakdown, a final kick with long decay and
  an instrumental outro. Do not mistake reverb for more playable bars.

### 5. Choose the overlap length from the available music

- [ ] **Both paths.** Compare 8 and 16 bars first. Try 24 and 32 only when
  both sides have uninterrupted usable material and the render fits the
  pick-time budget. At 128 BPM in 4/4 these last 15, 30, 45 and 60 seconds.
  Shorten in eight-bar steps for a radio edit, vocal conflict or limited
  coverage. Preserve the current fallback if no candidate qualifies.
- [ ] Keep overlap, individual lane fades, outgoing tempo ramp, incoming
  tempo return and total clip duration distinct. Test independent lane
  lengths after comparing overlap alone. Regular Blend currently runs at
  native speed with a 3% admission limit. Check actual beat drift throughout
  the overlap before extending it. Keep that gate unchanged. Recalculate
  sample bounds and cache identity for changed windows. Verify trim, return
  to original audio, memory and render deadline on long mixes.

### 6. Keep the outgoing tempo steady for small gaps

- [ ] **Stem Beats only.** The planner usually tries split tempo first.
  Compare it with incoming-only at gaps up to about 3% in both directions.
  Use [Hot Mix’s tempo policy](https://github.com/Lefuneste83/subwave/blob/develop/controller/src/music/hot-mix-seam.ts)
  for comparison. Hold cues, gains, style and overlap fixed. Verify the
  outgoing lead stays at native speed and the incoming track returns to
  its own tempo without a discontinuity. Listen at the initial splice as
  well as the handover. Keep the existing split option for larger gaps.
  Check equality, both sides of 3%, and 120 ↔ 134 BPM as a split control.
  Preserve the current 8% incoming-only limit, 12% symmetric split gap
  and 6% per-deck split limit during these trials.

### 7. One-bar bass-out fallback

- [ ] **Both paths, offline first.** For unreliable beat matching with usable
  audio, compare [Hot Mix’s safe exit](https://github.com/Lefuneste83/subwave/blob/develop/controller/src/music/safe-out-policy.ts)
  against the normal transition. At a reliable outgoing bar line bring in
  the incoming downbeat at full level. Cut outgoing lows over 140 ms just
  before entry, including competing kick energy. Fade the remaining outgoing
  highs over one bar. Check for a double kick, clipped pickup or abrupt vocal
  cut. Compare with a plain crossfade and an echo-out.
- [ ] Preserve the queue’s existing order of Stem Beats, independently
  eligible Regular Stem Blend, then normal transition. Trial bass-out only
  when a matched mix is unsuitable and the needed audio and timing are
  available. On missing evidence, late work, stale sources, a changed
  successor or an expired deadline, keep the normal fallback. Avoid any
  extra separation job during fallback.

### 8. Compare candidate mixes before choosing one

- [ ] **Both paths, after 1a and 1b.** Adapt the idea in
  [MixWeaver, ISMIR 2026](https://ismir2026program.ismir.net/poster_428.html).
  For each accepted pair, keep the existing recipe as the control. Hold
  the cue, tempo map and deck gains fixed. Compare a few eligible recipes
  supported by that renderer using the same measured lanes. Start with
  predicted envelopes. Avoid running Demucs or stretching again per recipe.
- [ ] Score vocal and bass competition, sudden gain changes and combined
  energy through the handover. Show each component, the winner, runner-up
  and reason for abstaining. Penalise an accidental hole in a smooth blend
  separately from an intended downbeat accent in a Short exchange. Never
  promote a candidate that fails a timing, source, key, peak or vocal check.
  Keep the baseline for uncertain results or an exhausted deadline.
- [ ] Compare predictions against actual renders, blind ratings and processing
  time on held-out pairs. Summed lane power can miss reinforcement or
  cancellation. Test that retries are deterministic and that intentional
  breakdowns survive. Use the four rated pairs as controls, then test new
  good and bad examples before considering live selection.

### 9. Coordinate outgoing and incoming fades

- [ ] **Regular Stem Blend first, independent of step 8.** In
  `_render_regular` the outgoing gain falls from the start for every lane.
  Incoming drums or rhythm wait until halfway, vocals until three quarters
  in their respective styles. At halfway the outgoing rhythm is already
  down 3 dB in `rhythm-late`. The new rhythm has yet to enter.
- [ ] Compare a variant that holds only the affected outgoing lanes until
  their replacements enter. For normalised clip position `x` and the lane’s
  existing delay `d`, set `u = clamp((x - d) / (1 - d), 0, 1)`. Try
  `cos(πu/2)` outgoing and `sin(πu/2)` incoming. Everything else stays fixed.
  Check correlated kicks, drift, peak reduction and whether either singer
  lingers too long. [Power-complementary fade research](https://www.dafx.de/paper-archive/2016/dafxpapers/16-DAFx-16_paper_07-PN.pdf)
  explains why the signals matter. Leave the joins between two copies of
  the same audio at the clip boundaries alone.
- [ ] Reproduce the 12 December offline comparison. The sample comprised
  23 cached pairs matched to play history and current source/grid evidence.
  The styles were reconstructed from the pair IDs. Compare the eighth of the
  clip immediately before entry (37.5–50% for rhythm/drums and 62.5–75% for
  vocals). These results use equal deck gains before peak adjustment. Historical broadcast gains were
  unavailable. A positive number means more level, with preference still
  to be judged.

| Style | Pairs | Median RMS change |
|---|---:|---:|
| Drums Late | 8 | +0.63 dB |
| Rhythm Late | 7 | +0.96 dB |
| Vocals Late | 8 | +0.29 dB |

- [ ] Audition Tricky, *Car Crash* → *I'll Be There (Tony De Vit 12" Mix)*
  and Bruce Springsteen, *Two Faces* → Arctic Monkeys, *Old Yellow Bricks*.
  In the local `car-crash-rhythm-AB.wav` and `two-faces-rhythm-AB.wav`
  the baseline plays first, then one second of silence. Variants start at
  16.88 s and 14.94 s respectively. Both halves share the same peak trim.
  Recreate from matched windows if needed. Repeat blind with matched
  listening levels and the normal renderer’s peak protection. Record whether
  the extra rhythm helps, masks a vocal or exposes conflicting drum patterns.
  Update `stemVolumes` if a change is adopted.

### 10. Make space only where frequencies compete

- [ ] **Both paths.** Use [dynamic unmasking](https://izotope.com/community/blog/unmasking-your-mix-with-neutron)
  as a reference. Start with one case. When a clear incoming vocal overlaps
  the outgoing `other` lane, gently reduce only the competing frequency
  range in that lane. Smooth the attack and recovery, cap the reduction
  and restore the original tone in vocal gaps.
- [ ] Test incoming kick against outgoing bass, then bright percussion against
  outgoing highs, separately. Compare unchanged, existing brightness and
  dynamic EQ renders. Listen for pumping, hollow instruments and stereo
  image changes. Check silence, separation leakage and non-overlapping bands
  produce no reduction. A strong vocal clash still needs the existing veto.

### 11. Exchange complete vocal phrases

- [ ] **Start with Stem Beats.** [Mosaikbox, ISMIR 2024](https://zenodo.org/records/14877463/files/000093.pdf#page=4)
  tested attenuation of the outgoing voice when vocal passages overlapped
  by more than two seconds. Treat this as a comparison condition. Keep
  Subwave’s confidence checks and existing continuous-overlap veto intact.
- [ ] Read `subbeats_vocals.py` and `subbeats_vocal_confidence.py`. Test
  letting the final outgoing line finish over incoming instrumentation,
  leaving a short natural gap, then admitting a complete incoming phrase.
  Require reliable phrase boundaries. Energy alone cannot identify words.
  Preserve reviewed spacing and skip uncertain, truncated or mismatched
  evidence. Listen for clipped syllables, duelling leads and backing vocals
  mistaken for a lead. Compare with a short retained hook only when timing
  and harmony support it.

### 12. Extend a short opening with a drum loop

- [ ] **Stem Beats first.** Try a radio edit with four clean bars before
  the voice. Repeat those isolated drum bars once to make an eight-bar
  approach, then let the original arrangement enter exactly once. Compare
  with an earlier drum fade and the existing shorter transition.
  [Stem looping in DJ performance](https://www.digitaldjtips.com/dj-stems-part-1-introduction-stem-loops/)
  provides the musical reference.
- [ ] Require a stable grid, clean boundary and room inside the existing
  source and playback budget. Reject fills, vocal leakage, drifting beats
  and ambiguous downbeats. Check the repeated kick for a click or doubled
  transient. Map the repeated bars to their original source samples, maintain
  the correct resume position and verify clip length, queue timing and Desk
  display. Do not create a saved cue for the extra bars.

### 13. Apply an effect to one stem at a phrase boundary

- [ ] **Both paths, last.** Compare [Serato’s stem effects](https://support.serato.com/hc/en-us/articles/5700921209615-Using-Stems)
  and [djay’s section-triggered stem controls](https://help.algoriddim.com/user-manual/djay-pro-mac/performance-tools/pre-triggering/pre-triggering-stems).
  Start with a tempo-synchronised echo on a clean final vocal word when
  there is room before the next voice. Trial melody washout, percussion
  echo, instrumental sustain and an isolated existing drum fill separately.
- [ ] Record the musical trigger and affected lane. Skip when the evidence
  is weak, another gesture occupies the exit, or the tail would cover speech,
  the next vocal or the clip boundary. Bound feedback and peak level. Check
  every tail ends cleanly, retries repeat the decision and the unprocessed
  version remains available. Never schedule these effects by rotation.

### How to evaluate and hand over each experiment

1. Keep a baseline render and one variant with a single deliberate change.
   Match gains and playback level. Record cue revisions, source windows,
   rates, handover time, stem envelopes, brightness, peak, runtime and
   listener verdict (natural, abrupt, unsure). Label estimates separately
   from measurements of the rendered audio. Compare the three positive
   controls as well as the problem pair. Include new examples before
   generalising. Keep station audio and private metadata out of Git.
2. Add synthetic renderer cases alongside `controller/scripts/stem_beats_cues_test.py`.
   Extend `controller/scripts/whole-beat-grid.test.ts` for pair planning and
   `controller/scripts/pick-stems.test.ts` for extraction and fallback. From
   `controller/`, use `npm test -- whole-beat-grid` and `npm test -- pick-stems`
   one at a time. Check the analyzer tests in its Python environment.
   Exercise cold and warm cache, caching disabled, short windows, swapped
   pairs, cancellation, source mismatch and deadline expiry.
3. Before promoting a change, confirm the perceived improvement survives
   blind listening, the controls still sound natural, and clip joins remain
   sample-accurate. Keep the existing vocal conflict checks, peak protection,
   analyzer slot and source validation. Verify playback and Desk markers
   through both clip boundaries. Record the previous behaviour to restore
   if the trial fails. Leave inconclusive treatments offline.
4. End each pass with a dated note giving the step, checkout and revision,
   changed files, test results, audition locations, unresolved questions and
   the next unchecked action. Keep listening evidence separate from rollout
   status. Do not mark an offline result as verified on air.

### Other independent follow-ups

- [ ] **Cue coverage and eligibility.** Compare the labelled openings below
  against both pick-time and bulk preparation. Expand detection only if new
  valid cues survive whole-grid phase, coverage, and independent timing
  checks. Evaluate configurable dance genres separately from cue detection.
- [ ] **Tempo and EQ trials.** After step 9, compare Regular Blend at 6%
  and 10% gaps in both orders, varying which side carries the rhythm. Test
  which Stem Beats limits sound acceptable separately from changing how
  tempo is shared. Compare eight and sixteen bars of overlap independently
  of the ramp. Keep the proposed 12-to-4 kHz sweep, residual low shelf and
  instrumental prominence swaps in offline auditions. See the local
  [25 November experiments](/home/jaz666/codex/stembeats-tempo-eq-20261125/docs/plans/2026-11-25-stems-tempo-eq-and-clash-control-plan.md).
- [ ] **Analyzer concurrency.** Measure contention, missed deadlines, memory
  and real throughput first. Leave one pick-time job and queued-grid priority
  in place while evaluating additional capacity.
- [ ] **Catalogue BPM and Suspect BPM.** Keep this in its own review. The
  station prototype includes the grid fit, reversible updates, Library tab,
  preview metronome, saved decisions and temporary decision log. Preserve
  previous choices, including Keep at 86.1 BPM for Everything but the Girl.
  Do not ship the private log. Keep the default estimator unchanged pending
  Perminder’s response to [issue #2558](https://github.com/perminder-klair/subwave/issues/2558).
  Whole grids remain opt-in. The first PR needs local timing evidence for
  the mix and does not need to rewrite the catalogue.

### Evidence for follow-up work

The notes below are dated observations and hypotheses. Recheck against the
current checkout before using them for a decision. A listening preference,
a library measurement and a successful deployment are different kinds of
evidence.

#### Short exchange controls

The early auditions used a four-beat bass and other exchange. The respective
tempo gaps and outgoing/incoming deck gains were 0.877% and 0/−3.5 dB
(Leftfield → Descend), 5.568% and −3.5/−4.8 dB (Descend → New Order),
0.273% and −4.8/0 dB (New Order → Klubbheads), and 7.788% and −2.1/0 dB
(Depeche Mode → DJ H.). Both a natural and an abrupt exchange had brightness
enabled. Keep the original reports separate from proposed treatment rules.

For Depeche Mode → DJ H. the Desk showed entry at 18.9 s, handover at
50.0 s, incoming alone at 56.5 s, tempo restored at 88.0 s and completion
at 90.0 s. For each new observation record the date, tracks, rating,
cue and handover times, gains, tempo gap, brightness and lane activity.
Preserve the exact plan locally when possible.

#### Cue and playlist observations from the station

- Eight State of Trance tracks originally had outgoing cues only.
  Use the reviewed openings as labels. **Another You** and
  **The Timelord** start immediately. In **Let The Music Guide You** the
  beat starts around 2 s, in **Heaven** around 18 s and in **450** around 1 s.
  **Embrace**, **Empire of
  Hearts**, and **Red Line Highway** have gradual DJ-set openings and should
  remain unsuitable. The saved grids fit the first 32 beats after the five
  reviewed starts within roughly 10–33ms p95. The fitted path detects entries
  at 229s, 9.44s, 32.14s, 8.26s, and 0.3s respectively, then its track-wide
  fit retains only 30%, 69%, 26%, and 25% of beats within 60ms for the latter
  four. Another You's fit survives, but its projected opening is past the 130s
  cue limit. The independent fallback only found supported evidence around
  120–130s. Removing its late-anchor guard only produces cues there.
  Early-window downbeat support is also inconsistent, so do not relax that
  gate globally. A full-band spectral-flux check does see **Another You**'s
  beat. Its opening beat flux is 1.9x the half-beat flux, with 94% of the first
  16 beats stronger on-beat, despite weak 35–160Hz energy. Gradual
  openings can also contain aligned pulses,
  while **Heaven** scores weakly at its reported entry. Test a local opening
  fit with frequency-independent audio-entry evidence against the five
  reviewed openings while keeping the three gradual starts rejected.
- Jaz reports the **30 Years: Three Decades
  of Dance** house collection went from nine tracks missing incoming cues to
  one after scanning. The remaining track has a gradual, non-beat opening.
  The December snapshot points to **Sugar Is Sweeter (Armand’s Drum
  ’n’ Bass mix)** as that one-sided gap (0 incoming, 4 outgoing). **Summer of
  Love** has neither cue and is a separate no-cues case.
- Playlist qualification audit of Navidrome's **900+ House Classics** found
  941/941 song IDs in Subwave. Under the tested 90–180 BPM plus dance-genre
  gate, 832 qualify and 109 do not. Of those, 92 fail the BPM condition (88 below 90,
  four above 180). Two of those also fail genre. Another 17 fail genre alone.
  The gate reads Subwave’s analyzed BPM.
  Three excluded tracks already have ready whole-track grids at about 130–136
  BPM despite analyzed BPM values of 68, 86.1, and 89.1, so some low BPM
  exclusions may be tempo-analysis aliases. The remaining tracks need grids
  before that can be confirmed. After the scan, 819 playlist tracks have both
  cue directions, 10 have outgoing only, 3 have incoming only, and 109 have
  neither. All 13 one-sided gaps were among the 832 qualified tracks.
  Jaz reports most of those 13 have instrumental intros or outros, consistent
  with the absent side being unsuitable.

#### Catalogue BPM research on 12 December

The following station measurements relate to the separate BPM proposal.
See `docs/investigations/2026-12-12-subwave-bpm-measurement.md` in the
station checkout. Commands below describe the station prototype only.
No catalogue update is part of preparing the Stems PR.

- **2026-12-12 · Test station, whole-grid BPM only.** Following
  [Lefuneste83’s reply](https://github.com/perminder-klair/subwave/issues/2558#issuecomment-7656155923),
  the station working copy implements the [Hot Mix tempo fit](https://github.com/Lefuneste83/subwave/blob/develop/controller/src/music/grid-fit.ts)
  and [BPM criteria](https://github.com/Lefuneste83/subwave/blob/develop/controller/src/music/grid-policy.ts).
  This supersedes the initial policy ideas recorded below. Leave the default
  analyzer unchanged pending Perminder’s response. Keep beat times, downbeats
  and Stem cue timing independent of catalogue BPM.
  - Use the BPM of the longest fitted section. Sections within 4% of that
    tempo must cover at least 60% of the recording. Reject fits above 200 BPM.
    At least 80% of the detected beats must fit, or the fitted BPM must be
    within 10% of the original BPM with at least 50% coverage. Send larger
    disagreements held only by coverage to Suspect BPM.
  - The tempo fit matched the reference on all 4,230 saved test grids.
    The known Everything but the Girl counterexample still passes at 130.53
    BPM. Its saved Keep decision takes precedence at 86.1 BPM. Check for
    more false positives before recommending bulk updates.
  - In this prototype, new or reverified grids can update the catalogue with whole grids enabled.
    From `controller/`, `npm run grid-tempo -- --dry-run` previews existing
    grids. Explicit `--apply` writes changes and releases previous reverts.
    `--revert --dry-run` previews rollback. `--revert` restores the latest
    saved head measurement for automatic changes and leaves reviews alone.
    The first baseline is the existing catalogue value where earlier builds
    did not retain the original. Conflicting complete file hashes wait for
    source verification.

- [ ] **After the BPM investigation, reassess remaining variable-tempo tracks for Suspect BPM.**
  When a sustained tempo change prevents a whole-track correction but the
  track has a steady main section, offer its settled BPM for manual review.
  Show “Variable tempo detected”, the proposed BPM, the section's start and
  end times and its share of the recording so the listener can check it.
  Exclude tracks already resolved by the new fit or a previous decision.
  In the 2026-12-12 station sample, 10 of 4,230 ready grids showed a repeatable
  change. Eight settled at least 2 BPM from the catalogue value. Six of those
  failed the whole-track stability checks. Use Arrola’s *Dreaming* on
  *Gatecrasher Classics* as a listening example (129.2 stored, 136.0 from
  2:11 to 5:14, covering 57% of the recording). Revisit the detection
  thresholds when the investigation concludes.

#### Earlier BPM hypotheses and listening evidence

The eligibility-only idea below predates the station prototype. Keep it as
historical context. The newer whole-grid policy above is the working proposal.

- **Original investigation.**
  `facet_head()` stores the raw
  `librosa.beat.beat_track()` tempo from the 40s analysis window. The
  eligibility gate checks 90–180 BPM before cue fitting. The prior #1417
  review found the opposite octave error (slow tracks doubled) and rejected
  alias heuristics that did not separate real-audio controls reliably. These
  House playlist examples are a new possible low-reading direction. Compare
  raw head estimates, whole-track grid tempo and audible beat period on a
  representative set before changing the estimator or eligibility gate. Queue-time and
  bulk upgrades already prepare missing grids regardless of BPM. A recheck
  derived from those saved beat timestamps would add negligible compute and
  could unlock cue fitting on the next queue encounter or within the bulk run.
  On 2026-12-12, 4 of the 92 BPM exclusions had source-size-matched ready
  grids. The head estimates reproduced from the local audio. Stable grid
  intervals gave Deeper Love (Ruff mix) 86.1 → 131.0, I'll Be There (Tony De
  Vit 12" Mix) 68.0 → 135.1, Beyond the Point (Trancey mix) 89.1 → 132.0,
  and Bodyrock (Native mix) 89.1 → 132.8 BPM. At least 90% of each grid's
  intervals were within 8% of its median. Kick-band onset strength at grid
  beats was at least 2.2 times the halfway position in a 40s window for each
  example. Downbeat spacing is less reliable on I'll Be There, so a tempo
  match must not count as cue or phrase evidence. A rescan of a second
  40s window near 80s gave 129.2, 89.1, 129.2 and 136.0 BPM respectively
  using librosa. Another head-style scan is insufficient.

- The first proposal used a strongly supported whole-grid tempo only for
  eligibility when the head BPM was out of range. It would have left the
  catalogue unchanged, required the same rule in pick time, bulk prep and
  the Stems list, and retried eligibility after a missing grid was measured.
  At the time, 88 other BPM-excluded tracks still lacked grid evidence.

- A review of **The Other Side of Life — Japan** exposed a different problem.
  The stored BPM was 215.3 and the grid showed 101.4. Jaz describes a slower
  opening near half the grid rate on this non-dance track. The later section
  follows the grid.
  Of the 670 saved intervals, 29 fell outside the 8% interval band,
  including 13 in the first 30 s.
  Because 95.7% remain supported and the accepted blocks are stable, the
  original confidence check presented 101.4 as a strong correction.
  Investigate tempo changes and locally concentrated half-time intervals
  before treating a whole-track average as reliable evidence. Do not train
  this example as a definite rejection without a confirmed human BPM decision.

- The sole “Keep current BPM” review, **I Don’t Want to Talk About It —
  Everything but the Girl** (86.1 → 130.5), is a false grid correction.
  Jaz confirms 86 BPM is correct, carried by guitar and
  vocal phrasing. The track has no drum beat. Its interval support (97.9%),
  downbeat support (98.3%) and block stability (0.37%) all look strong, but
  they do not establish that 130.5 is the right musical pulse. Preserve
  non-percussive pulse evidence. Do not require drum hits to validate BPM.
  Keep this confirmed negative separate from the Japan local-tempo case.

- A five-track opening/middle/ending check with 40s librosa beat-track windows
  found competing local readings rather than a separating confidence signal.
  For the Everything but the Girl track, librosa returns 86.1 BPM at the
  opening and 129.2 BPM in the middle and end, while the grid stays near 130.
  Jaz confirms 86.1 as the track BPM. Japan returns 215.3/103.4/99.4 BPM by
  section against a grid near 100. Beyond the Point returns 89.1/129.2/129.2
  against a grid near 130. Both grid corrections were accepted.
  Other accepted controls vary by section. Emerald and Lime returns 172.3/80.7/152.0
  against a grid near 80, and Ain’t Talkin’ ’bout Dub returns
  107.7/107.7/161.5 against a grid near 167. The head estimate therefore
  often describes the opening alone. Local librosa
  estimates also jump between competing pulses. Jaz's review method is to
  start previewing, seek into the more settled middle, then judge the proposed
  grid BPM there. Treat accepted/kept labels as a judgment of that settled
  section. An intro-only tempo difference is not itself a grid failure. Do not
  widen automatic corrections from these windows alone. Assess pulse choice
  and section changes against the reviewed audio, prioritizing the settled
  middle. Middle-section onset-periodicity scores did not separate the kept
  EBTG correction. Onset support at 130.5 BPM was 0.787 versus 0.757 at 86.1,
  while accepted controls ranged from a stronger grid pulse (Japan 1.08x,
  Beyond the Point 1.02x) to a weaker one (Emerald and Lime 0.97x, Ain’t
  Talkin’ ’bout Dub 0.99x). Existing head-window `librosaBeatSupport` was
  available on only 17 accepted examples (0.149–0.500, median 0.324). EBTG was
  0.310. Its stored-BPM `analysis_confidence` of 0.632 also lies inside the
  accepted range (0.501–0.649). These available measures overlap. Do not
  widen automatic correction thresholds on this sample. A new pulse-choice
  signal or more confirmed negative examples are needed.
