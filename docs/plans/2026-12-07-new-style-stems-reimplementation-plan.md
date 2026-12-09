# New Style Stems on whole-track Beat This grids

7 December 2026

## Goal

Recreate the previous New Stems branch as a complete opt-in feature on top of
the whole-track Beat This grid implementation. Restore its user-visible and
on-air behavior, including the Stems settings, library preparation, cue-ready
track browser, Library Tagging integration, queue reporting, and the full
Mixing Desk. Use the shared whole-track grid as the common timing evidence;
keep Legacy Stems behavior unchanged.

This is a parity and integration plan, not approval to deploy or rebuild the
station. Jaz runs container rebuilds unless explicitly authorizing otherwise.

## Starting points and working rules

- Current implementation branch: `/home/jaz666/codex/new-stems-on-2496`,
  `codex/new-stems-on-2496`, with the seven New Style feature commits rebased
  onto PR #2496 head `a9d61fd34`. Its current feature HEAD is
  `c63baa232` (`feat(stems): prioritize Stem Beats at pick time`).
- The prior implementation reference is
  `/home/jaz666/codex/stembeats-tempo-eq-20261125`, branch
  `codex/stem-blend-admission-20261126`, HEAD `bc7f21697`. That checkout has
  substantial **uncommitted work**. Treat it as read-only evidence: do not
  reset, clean, switch, or edit it. Record any needed parity findings in this
  branch.
- The prior feature history includes `58a59a803` (New Style library and prep),
  `816d2b5e4` (workflow completion), `ea1fcbd1e` (live mix and Mixing Desk
  alignment), and `bc7f21697` (unified Library Tagging prep and cancellation).
  These commits are reference points, not a patch series to cherry-pick
  blindly onto #2496.
- The whole-grid architecture is described in
  `docs/plans/2026-12-05-shared-beat-grid-implementation-plan.md` in the #2496
  checkout. Continue to use its source matching, provenance, bounded backfill,
  pick-time priority, GPU reporting, and fallback rules.
- PR #2496's `analyzer-job-slot.ts` coordinates whole-grid work and pick-time
  stem separation. Keep every Stem Beats pick-time extraction and render under
  the `pick-time-stems` claim, and every grid/cue preparation request under
  `beat-grid`; backfills must wait on a slot conflict and retry rather than
  count contention as an analysis failure.
- PR #2496 has handled the Library Tagging UI for Beat Grid scan and refresh.
  Treat those controls and their shared-grid progress flow as existing
  functionality to integrate with; do not add a second Beat Grid scan or
  refresh UI as part of New Style Stems.
- Reuse prior UI and behavior where still valid, but replace assumptions about
  V1 Sub/Beats files, head/tail-only grids, and retired prep-v2 endpoints with
  current database-backed whole-grid and New Style APIs.

## Product and data boundaries

1. **Legacy remains vanilla.** The master Stems switch and Legacy/New Style
   mode must gate New Style code so Legacy settings, routes, tagging behavior,
   queue selection, and audio output remain the upstream behavior. Missing or
   invalid settings must resolve to the existing Legacy behavior.
2. **New Style is opt-in.** New Style settings and processing are shown and
   used only when Stems are on and New Style is selected. Beat This grid
   availability is a prerequisite for grid-based New Style preparation, but
   Beat This remains a separate explicit grid feature and remains useful with
   Stems off.
3. **The whole-track grid is the timing source.** Reuse current,
   source-matched whole-track Beat This rows for cue fitting, beat/bar timing,
   and pair planning. Do not create a second competing beat-grid store. Keep
   source timestamps distinct from playback offsets and decoded bounds. The
   Legacy-to-whole-track choice is one-way after opt-in; preserve Legacy data,
   but do not offer or accept a switch back.
4. **Preparation and extraction are separate.** Grid and cue preparation can
   happen in a Library Tagging batch or gradually on a later track encounter.
   Demucs stem extraction and rendering happen only after a suitable pair is
   selected, subject to the pick-time budget.
5. **Regular Stem Blend is an independent fallback.** Attempt Stem Beats first
   for a suitable pair. If unavailable or unsuccessful, evaluate Regular Stem
   Blend independently using its own admission and validity rules. Do not
   invent a mixed renderer. If neither path can safely render, use the normal
   pair-aware transition.
6. **Do not revive retired V1 behavior.** Existing V1 data and Sub/Beats
   preview/preparation routes are not a dependency of New Style. Do not
   recreate retired V1 pages or use old cache files as current evidence.

## Current branch inventory

During this pass, the Regular Stem Blend render request was also placed under
the shared `pick-time-stems` analyzer-slot claim, so it cannot overlap a whole-
grid backfill. Queued first-grid upgrades now reserve the next analyzer turn
ahead of stem work and library grid backfills. An active request is allowed to
finish; lower-priority jobs defer until the upgrade runs. Claims release in
`finally`, and background backfills retry contention rather than counting it
as failure. Controller and web typechecks pass after these changes.

The current branch already has preliminary implementations for:

- fitting Stem Beats cue evidence from the shared grid and persisting it with
  source/revision checks (`d9bdd8c`, `d96808b`);
- later-play cue preparation, pair planning, exact source-verified extraction,
  and an experimental audition renderer (`010ac80`, `a6d41f0`, `e1af170`,
  `2c43adf`);
- pick-time Stem Beats first, then independent Regular Stem Blend fallback
  (`099788d`).

These are a starting point, not parity sign-off. Audit the behavior against
the prior branch and whole-grid contract before adding layers. In particular,
the earlier experimental audio audition is not proof of correct on-air sound.

### Initial parity audit

| Previous New Style area | Current #2496-based branch | Action |
| --- | --- | --- |
| Whole-track Beat This generation, settings and Library Tagging scan/refresh | Owned by PR #2496 | Reuse; do not duplicate the grid UI or grid job. |
| Stem Beats cue fitting and DB persistence | Present in `whole-beat-grid.ts`, with source/revision checks | Audit against previous cue behavior; retain if equivalent and use current grid identity. |
| Cue preparation selection, batch job, cancellation and unified readout | No complete New Style operator flow yet | Rebuild on the #2496 job/UI contract; add only a distinct cue-fit step where needed. |
| Settings master and Legacy/New Style mode | Persisted settings and runtime gates are present | Verify Legacy behavior remains unchanged and document New Style defaults. |
| Pick-time Stem Beats then independent Regular Stem Blend fallback | Separate New Style gates and fallback order are present in `queue.ts`; both renderer requests reserve the shared analyzer slot | Restore Regular Stem Blend admission against current whole-grid evidence; validate contention, timing and each fallback outcome. |
| Pick-time source-verified extraction and audition rendering | Present as preliminary code; audition path is experimental | Compare with prior live renderer and complete broadcast lifecycle before treating as parity. |
| Stems page and cue-ready browser | Missing | Recreate from the previous branch, using shared-grid cue/job APIs. |
| Full Mixing Desk and live stem preview | Initial live/upcoming waveform cards and armed stem labels are present; speech/jingle timeline and stem lanes remain missing | Extend with accurate transition timeline, event markers, and preview only for retained current extraction output. |
| Legacy vanilla cache, controls and rendering | Present in upstream code paths | Keep these paths intact and gate New Style separately. |

This audit is an initial code map; the detailed acceptance matrix remains part
of Phase 0 and should be updated as each area is traced end to end.

## Reimplementation sequence

### Phase 0 — Capture parity and map replacement points

Before changing runtime behavior, make a compact parity matrix from the
previous branch. Include each behavior, its former implementation, current
replacement location, and a concrete acceptance check. Cover:

- settings and Legacy/New Style separation;
- grid and cue preparation (single-track, automatic later-play, selected
  tracks, batch Run and Re-scan, pause/cancel, resumability and logs);
- admission, pick-time scheduling, extraction, render, queue transport and
  fallback;
- Stems page and cue-ready list;
- Library Tagging controls and progress;
- Mixing Desk live state, waveform timeline, transition details and stem
  preview;
- status icons, transition labels, and timing/readiness metrics.

For each old route/data field, classify it as **keep**, **adapt to whole-grid
DB**, or **retire**. In particular, trace the old `/now-playing/*` waveform and
stem-preview APIs and identify the current source for every displayed value.
Do not remove Legacy UI or data paths as part of this parity work.

**Exit gate:** every previous New Style surface and behavior has an explicit
current owner and acceptance check; none depends on an obsolete V1 endpoint.

### Phase 1 — Establish mode and settings contract

- Add/persist the top-level Stems master on/off control and Legacy/New Style
  selector, with safe defaults for existing installations.
- Keep upstream Legacy options visible and operative only in Legacy mode.
  Display New Style controls only in New Style mode; avoid settings that imply
  unimplemented functionality.
- Define how New Style uses the independent Beat This opt-in. Clearly report
  when Beat This is disabled, unsupported by the analyzer, missing, stale, or
  being prepared.
- Add schema/default/type parity across controller and web, with old settings
  documents coercing to Legacy behavior.
- Gate controller reads and writes as well as UI visibility. A hidden control
  alone is not a behavior boundary.

**Exit gate:** mode-switching tests and a settings walkthrough show Legacy
behavior unchanged, New Style explicitly opt-in, and Beat This still usable
independently when Stems are off.

### Phase 2 — Rebuild the New Style preparation service on shared grids

- Use the library DB's current, source-matched Beat This grid. Fit and persist
  incoming/outgoing cue evidence against its grid revision and source
  identity; re-fit when either changes.
- Keep cue outcomes distinct: detected cue, eligible but no suitable cue,
  insufficient measured coverage, stale/missing grid, decode/source failure,
  and retryable processing failure. Never synthesize markers or call a
  fallback a detected cue.
- Preserve preparation entry points: one-track preparation, queued-track
  automatic preparation for a later encounter, selected-track preparation,
  and bounded library fill/refresh. A first encounter must not block the
  current handoff.
- Use one deduplicated worker/scheduler with pick-time priority. Library work
  yields between tracks, selected and full-library work use the same job
  status model, and cancellation stops new scheduling while retaining
  completed DB records.
- Keep batch progress, logs, counters, device actually used, and timing
  breakdowns durable and visible after controller restart where practical.
  Count only the selected scope; distinguish completed, already current,
  unsuitable/no cue, failed, and cancelled work.
- Replace old prep-v2/subbeats endpoints with APIs that operate on shared-grid
  records and the current cue schema. Preserve source/revision race checks and
  validate a result before commit.

**Exit gate:** a bounded batch, a selected scan, and a pick-time miss all
produce the same cue record for the same source/grid; cancellation and a source
replacement cannot leave falsely current cues.

### Phase 3 — Restore and verify admission and pair planning

- Port the prior New Style Regular Stem Blend and Stem Beats admission rules
  as separate policies. Maintain the previously agreed baseline gates. The
  offline BPM widening ranges in the old handover are experiments only, not
  production defaults.
- Use whole-grid timestamps and measured coverage to validate both ends of a
  candidate transition. Respect intros, silence/wind-down, decoded EOF, and
  source-relative timestamps. Require real markers for a requested span.
- Preserve directional Stem Beats planning and pair-specific tempo decisions
  from the previous implementation; document exactly how they map to the
  whole-grid beat intervals. Reject unsupported or excessive time-stretch
  plans rather than silently changing tempo.
- Keep Regular Stem Blend admission independent, including its own BPM gate,
  window rules, and role evidence. Diagnose why each candidate path failed so
  the UI/logs do not conflate “no cue,” “no grid,” “no pair fit,” and “budget
  expired.”
- Keep the normal pair-aware transition available for all failed or
  unsupported cases.

**Exit gate:** a representative matrix covers Stem Beats → Stem Beats,
Regular Blend → Regular Blend, each cross-type order, ineligible pairs, stale
grids, short/weak-beat tracks, and deadline expiry. Each outcome selects the
right path and reason without weakening Legacy behavior.

### Phase 4 — Complete pick-time extraction, render and broadcast lifecycle

- For a selected compatible pair, schedule source acquisition, exact window
  extraction, and render under an explicit bounded pick-time budget. Avoid
  blocking candidate selection or the broadcast drain while analysis runs.
- Verify source identity and sample bounds immediately before using extracted
  windows. Keep temporary files isolated and clean them on success, failure,
  cancellation, skipped tracks, and restart recovery.
- Port the previous proven sample-clock and split-tempo handling, mix
  variation, gains, and seam/cue alignment. Keep an equal-power/other
  crossfade curve only where parity evidence supports it. The experimental
  audition renderer must be compared with the former live output before it
  becomes production rendering.
- Use the existing queue transport where suitable, adding an explicit typed
  transition kind and timeline metadata rather than overloading unrelated
  fields. Ensure the mixer receives the actual rendered duration/offset and
  the Desk describes the clip that will air.
- Commit reservation/ownership so competing pick-time and background work
  cannot duplicate extraction. On every failure, release resources and fall
  through in order: Stem Beats, independent Regular Stem Blend, normal
  pair-aware transition.
- Record extraction/render timings by transition class and failure reason;
  report whether work used CPU or GPU only when the actual provider is known.

**Exit gate:** queue state, broadcast audio, transition timeline, logs, and
Mixing Desk agree on one transition. On-air samples have been auditioned and
the owner confirms alignment and sound before station rollout.

### Phase 5 — Recreate the full Mixing Desk integration

Recreate the former Mixing Desk, not only its queue status badge. Keep the
existing page structure/style and restore the full operator workflow:

- current, previous and upcoming tracks with synchronized waveform timeline;
- playhead and clock calibration, speech/jingle/bed markers, estimated and
  actual transition boundaries, and track trim/cue information where available;
- clear Legacy/New Style and normal/Stem Beats/Regular Stem Blend status using
  the same icon meanings and color conditions as the former Desk;
- expandable per-stem waveform lanes and preview controls when the current
  extracted audio exists, plus source, preparation, and render stage labels;
- resilient loading/empty/error states so missing queue counts or unavailable
  peaks cannot throw the panel;
- explicit labels for planned vs rendered/on-air transition data.

Adapt the old visual-events, waveform-peaks and stem-preview API contracts to
current queue state, shared-grid cue records and extracted clips. Do not
reintroduce V1 cache reads merely to fill a preview lane. Keep playback
calibration and timeline math in shared helpers, with UI tests for boundary,
trim, offset, and stale-data cases when implementation begins.

**Exit gate:** compare a live normal transition, Stem Beats transition and
Regular Stem Blend transition against their broadcast logs/audio; each Desk
timeline and status matches the transition that actually aired.

### Phase 6 — Restore Stems page and Library Tagging UX

**Stems page**

- Match the main Library presentation: concise feature explanation, master/mode
  status, clear “off” state with a settings link, and no legacy clutter in New
  Style mode.
- Provide a cue-ready list with Album/Artist/Track search and cue-role filters,
  including “No Cues.” Include “show tracks not yet scanned,” off by default.
- Use the DJ Mixer icons with the same color rules as the Mixing Desk. Keep the
  cue-ready panel sized for 25 rows with internal scrolling.
- Support multi-select, scan selection, and add-to-queue actions. Show current
  job/progress/log/cancel state, readiness totals and cue outcomes. Keep
  extraction timing summaries separated by relevant Stem Beats window class
  and Regular Stem Blend, without presenting an empty or unavailable sample as
  a measured average.

**Library Tagging**

- Preserve ordinary vanilla Run/Re-scan actions and ordering; place Stem/grid
  specialist work below vanilla options.
- Reuse PR #2496's existing Beat Grid scan/refresh controls, scope/count
  selectors, progress, log and cancellation behavior. New Style cue fitting
  should consume the resulting current grid rather than offering a duplicate
  grid job.
- Add a separate cue-preparation action only if cue fitting is not already
  included in the #2496 grid scan contract. Make its relationship to grid
  preparation explicit: it must reuse a current grid or request the existing
  grid job, not launch a competing grid scan. Match existing selection limits
  and controls if a distinct cue job is required.
- Ensure one job readout represents the actual shared scheduler. Do not show
  contradictory “running” or enable a second conflicting job in the Stems
  page and Library Tagging modal.
- Explain CPU/GPU device behavior using plain language. For the CUDA analyzer,
  use a “Medium” label only when actual GPU execution is verified; use “Slow”
  for the normal CPU analyzer, and show fallback/device errors clearly.
- Show which job is active, scope and remaining work, completed/current/skipped
  counts, timing and cancellation state. “Analyze acoustics” must not
  implicitly trigger full-grid or Stem Beats preparation.

**Exit gate:** an unfamiliar operator can tell what will run, where progress is
shown, how to cancel, and what finished. Verify keyboard use, narrow viewport,
empty library, no cues, current data, running job, and analyzer failure.
The Beat Grid scan/refresh UI itself is inherited from PR #2496 and is not
reimplemented here.

### Phase 7 — Integration hardening and staged release

- Check controller/web schemas, routes, types, queue and mixer protocol as one
  end-to-end contract. Preserve the upstream Beat This grid feature for
  stations with Stems disabled.
- Use isolated fixtures and real local audio for source replacement, stale
  grid revision, sparse grids, trims, partial decode, cancellation, repeated
  picks, pick-vs-library contention, controller restart, extraction failure,
  and each transition fallback.
- Compare prior-branch audio and UI behavior wherever that branch still
  represents intended New Style behavior. Document intentional changes caused
  by whole-track grids and obtain on-air listening confirmation for render or
  timing changes.
- Run repository-required checks for implementation work, sequentially per
  repository instructions. Do not rebuild or deploy the station until asked;
  the station owner performs container rebuilds by default.
- Before any authorized station rebuild, record the source commit and preserve
  other station test changes (Extended Sleeve Notes, Sub/Flow, Sub/Shows and
  the controller stall fix). Supply exact rebuild and health-check commands.

## Completion criteria

The reimplementation is complete when:

1. Legacy mode reproduces upstream behavior and remains the default for old or
   absent settings.
2. New Style has the complete former UI and preparation workflow, with
   source-matched whole-track grid data as its timing basis.
3. Pick time tries Stem Beats first, then independently evaluates Regular
   Stem Blend, then uses the normal transition when neither stem route works.
4. Background library preparation is bounded, visible, cancellable,
   resumable, and yields to pick time.
5. The full Mixing Desk displays accurate planned and on-air transition state
   and previews current extracted stems without V1 dependencies.
6. Real pair tests confirm audio/timing behavior and the station owner confirms
   the result before deployment.

## Progress on `codex/new-stems-on-2496`

The first implementation pass is in the working tree and has not been
committed, pushed, or deployed.

- Added the Stems master switch and Legacy/New Style selector with Legacy-safe
  defaults, settings schema support, and backend mode gates. Existing Legacy
  settings remain in the Legacy view; New Style currently exposes Stem Beats.
- Reused the #2496 whole-grid backfill job for cue preparation. Current grids
  are refit and cues are stored by grid revision; queued tracks can prepare
  against existing grids. Selected-track preparation, job status, cancel, and
  cue counters use the same job API.
- Added a Stems page and cue browser with Album/Artist/Track search, role
  filters (including No Cues), opt-in unscanned tracks, multi-select scan,
  queue actions, status icons, and current job controls.
- Added Library navigation and connected the existing Beat Grid job readout
  to cue-preparation progress. No duplicate grid scan or refresh controls were
  added.
- Added an admin-only waveform-peaks endpoint limited to tracks in the current
  desk history or queue, plus live and upcoming waveform cards. The desk labels
  a stem transition only when queue state confirms it is armed. Upcoming audio
  peaks are fetched only near the transition to limit background decoding.
- Added a timeline under the live waveform with audible spoken-segment markers
  from the listener session feed, jingle/bed markers from the mixer state files,
  a listener-buffer-adjusted playhead, and a transition marker that distinguishes
  the queued fade-start forecast from an incoming track already audible to the
  buffered listener. The two track lanes share a time scale based on the queue's
  playable durations and incoming start estimate.
  The marker endpoint only serves tracks still present in desk history or queue.
- Successful Stem Beats render workspaces now live in
  `<stemsRoot>/stembeats/pick-time`, retain only the latest preview for up to
  30 minutes, and are swept on later extraction after expiry. Queue metadata
  carries the exact source/window evidence. Admin audio and waveform endpoints
  validate the active queue pair, evidence, workspace path and expiry before
  serving; a cancelled incoming row no longer authorizes its predecessor's
  preview. The expiry marker survives controller restarts, and the Desk's
  collapsed preview panel loads the eight stem lanes on demand.
- The full Mixing Desk restoration is still incomplete. Speech/jingle/bed
  markers, a current-track timeline and per-stem preview lanes are now present.
  The timeline now reads the armed pair's exact clip duration, seam lead and
  outgoing/incoming cue offsets from an admin-only queue projection; it shows
  the rendered clip and when the incoming source resumes. Legacy Stem Blend
  preview lanes are not restored.
- Controller and web TypeScript checks passed. No runtime tests or station
  rebuilds have been run.
- Rebased the New Style feature commits onto `a9d61fd34`. Conflict resolution
  preserves PR #2496's compact indexed grid columns, `final0` analyzer support,
  and orphan-row cleanup migration. Candidate reads now include the compact
  grid blob/version/source fields required by that schema.
- Added `pick-time-stems` slot ownership around the complete Stem Beats
  extraction/render sequence. Cue preparation retries while the analyzer slot
  is owned by pick time, so contention does not become a false cue failure.
- Corrected cue-preparation conflict reporting so library scans distinguish a
  waiting pick-time grid upgrade, active pick-time stem separation, and other
  analyzer work. The library retry policy already recognizes these reasons,
  so slot contention remains a wait instead of incrementing failures.
- Regular Stem Blend now reads renderer alignment markers from current
  whole-track grids, keeps its 3% tempo gate using local beat intervals near
  both transition edges, and logs a specific reason when an enabled attempt
  falls back. The existing natural outro cue, source-matched stem cache, shared
  analyzer slot, and render deadline remain required.
- Library Tagging and the Stems page both poll `/library/beat-grids`, including
  the same backfill and selected-track job status/actions. Fixed the run
  counter so a cue failure does not count a track twice after its grid succeeds;
  a cue wait interrupted by cancellation is left unfinished rather than marked
  failed.
- Enforced the requested one-way whole-track grid opt-in in the shared settings
  update boundary and hid the Legacy choice after activation. Direct Beat Grid
  setting attempts to turn it off now return a conflict response.

## Immediate next actions

1. Confirm preview ownership through queue cancellation and controller
   restart; review the rendered timeline on an available browser. Static
   authorization checks are in place; station restart/cancellation and browser
   review still need runtime confirmation.
2. Verify Regular Stem Blend admission and fallback behavior with representative
   whole grids and cached windows, including contention and deadline expiry.
   The New Style setting is exposed; current-grid blends have rendered and
   aired, with one recent pair confirmed sounding good.
3. Finish Library Tagging integration and verify that selection scans, full
   Beat Grid runs, pause/cancel, and cue progress all report the same shared
   job state.

## Deferred follow-up

- Explore allowing users to add genres to the Stem Beats admission list.
- Revisit how many pick-time analyzer jobs may run concurrently. Keep the
  current single-job slot and pick-time grid priority until station evidence
  supports changing the limit; evaluate analyzer capacity and transition
  deadlines before proposing a different policy.
- Add an operator option to retain successful pick-time stem extractions for
  both Stem Beats and New Style Stem Blends as reusable cache entries instead
  of keeping them only in the short-lived preview workspace. A track may need
  separate cached windows for each feature; do not treat its Legacy per-track
  head/tail stems or a different pick-time window as interchangeable. Reuse an
  entry only when source identity, grid revision, window bounds, role and
  extraction model match. Preserve source verification and keep partial, stale
  or failed extractions out of the reusable cache.
- Define what the retention option does when the configured stem-cache budget
  is full. Do not automatically evict existing stems to make room: use the
  extracted windows for the current transition and preview, then discard them
  if they cannot be retained. Present explicit, user-triggered cleanup choices
  with estimated space to free, such as removing stems for rarely played
  tracks or stale source/grid windows. Keep the existing orphan-stem cleanup
  running according to its user setting; this no-write-on-full rule does not
  disable that cleanup. Add a style-data cleanup action that targets Legacy
  per-track stems when Legacy is active, or New Style pick-time entries when
  New Style is active. Route removals through the existing stem-cache journal,
  accounting and cleanup paths, and protect active render inputs and previews.
  Do not require a library-wide re-separation to enable this option.
- For the Legacy branch of the style-data cleanup action, first show a dry-run
  count and byte total, then require an explicit irreversible-action warning
  and multiple confirmations. Refuse removal while cache writes or stem
  analysis are active, verify the configured cache root is online, and restrict
  deletion to recognized Legacy per-track cache entries inside that root. The
  Stems mount can be changed through `.env`: record the resolved root and mount
  identity for the dry run, then re-resolve and verify it before confirmation
  and deletion. Abort and require a fresh dry run if the configured path or
  mounted filesystem changed. Apply the same root-identity check before
  publishing retained pick-time entries, so a mount change cannot redirect
  cache writes or cleanup to an unintended directory. Preserve Beat This
  grids/cues, New Style pick-time previews or cache entries, rendered
  transitions and feature-owned directories such as `stembeats` and
  `stemblends`.

### Remaining work carried over from the 25 November tempo/EQ plan

The earlier [tempo, EQ and clash-control plan](/home/jaz666/codex/stembeats-tempo-eq-20261125/docs/plans/2026-11-25-stems-tempo-eq-and-clash-control-plan.md)
was written against head/tail grids. Its completed offline audition notes remain
useful, but the following acceptance work still applies to this whole-track-grid
implementation:

- **Set the Stem Beats tempo policy.** The current live planner accepts up to a
  12% symmetric pair gap with no more than 6% adjustment on either deck. The
  earlier plan proposed 12% for offline trials and left the production ceiling
  open. Listen to newly admitted pairs near the upper limit in both track
  orders, then confirm or lower the live limit. Keep the 8% incoming-only path
  and split-tempo path separately described in policy and diagnostics.
- **Reconfirm Stem Beats timing and treatments on whole-track grids.** The live
  baseline is an eight-bar outgoing ramp and sixteen-bar incoming return. Test
  the 120/134 BPM pair in both directions with whole-grid evidence and compare
  the aired join with the previous output. Compare eight- and sixteen-bar
  overlaps separately from ramp duration. Re-audition brightness, bass swap,
  and their combination across vocal and instrumental pairs. The stronger
  12-to-4 kHz low-pass variant and gentle residual low-frequency shelving are
  still optional experiments, not implemented treatments.
- **Keep Regular Stem Blend at its current 3% gate pending offline trials.**
  Compare 6% and 10% gaps in both pair orders after auditioning coordinated
  rhythm handoffs: incoming rhythm takes over early, or outgoing rhythm carries
  until just before incoming rhythm. The current `drums-late`, `rhythm-late`,
  and `vocals-late` envelopes do not implement those two-sided handoffs. Select
  a wider live gate only after the mixes are heard and approved.
- **Review pair-local vocal and instrument treatments.** Vocal phrase spacing,
  instrumental prominence exchange, and high-frequency/midrange treatment for
  Regular Stem Blend are not implemented on this branch. Following the
  source-matched Working My Way Back To You → Runaway airing, Stem Beats now
  rejects continuous measured vocal-stem overlap above 16 seconds even when
  the words are unverified. Monitor this narrow gate for false positives;
  broader vocal and masking experiments remain observational.
- **Finish end-to-end acceptance.** Verify a Legacy Blend with Whole Track Beat
  Grids disabled, then cover source changes, swapped successors, insufficient
  source coverage, deadline expiry, cancellation/cleanup, and the
  Stem Beats → independent Stem Blend → normal-transition fallback on the
  rebuilt station. Review the clip, aired join, treatment details, and Mixing
  Desk markers together. Unit and synthetic timing coverage does not replace
  these whole-grid playback checks.

### On-air investigation capture — 2026-12-08

Recorded the back-to-back New Style Stem Beats run `Marvo Ging → Hideaway →
Killer` after the operator reported that both transitions sounded very odd
compared with the previous branch. Pair timing, planner and treatment metadata,
source hashes, and preserved audition/stem artifacts are documented in the
[investigation record](../investigations/2026-12-08-stembeats-odd-transitions.md).
The captured evidence does not yet identify a cause.

Keep this plan and all work local until the user asks for a PR update or
station deployment.
