# Persistent pick-time stem cache and operator cleanup

## Implementation status

**Implementation is complete in the PR worktree.** The opt-in setting, worker
cache lookup, publication and budget accounting are present for both New
Style features, along with style-scoped dry runs, confirmation and cleanup.
The shared mutation gate spans controller, tagger and analyzer processes. The
operator confirmed the first New Style window was cached. Automated checks,
warm-hit/reuse validation, and live station audition remain pending; the
implementation changes are currently uncommitted in the PR worktree.

## Checkout verified on 10 December 2026

[Jaz666/subwave PR #12](https://github.com/Jaz666/subwave/pull/12) is open at
`eac2b04a6` before the cache implementation changes. Those implementation
changes are uncommitted in the PR worktree. The station checkout is still on
`test-station/rebuilt-20261207` at `399e1cdff` with local edits and the scratch
artifact listed in the handover. Use the PR worktree for implementation.

## Existing paths

- `stem-cache.ts` owns the relocated station root, the share marker, the
  shallow directory walk and the budget. `StemDirWrites` opens and closes a
  journal entry around a named root directory. The usage snapshot reconciles
  interrupted and concurrent writes, including the separate tagger process.
  The hourly scheduler and analysis pass also run the existing Legacy
  budget sweep. Its eviction order comes from `stem-priority.ts` and play
  history, with queued tracks moved to the end.
- Legacy stores head and tail stems directly under a track-ID directory.
  `hasWindow` checks the four FLAC files and provenance. Older head windows can
  lack a stamp. Orphan cleanup walks the Legacy namespace and uses its own
  quarantine and grace period under the existing operator setting.
- Stem Beats and Regular Stem Blend both call `withVerifiedStemWindows` in
  `stem-beats-extraction.ts` under the pick-time analyzer slot. It checks
  source and sample bounds and passes private `stembeats/pick-time/.pick-*`
  directories to rendering and the Mixing Desk. The 30-minute preview marker
  and expiry sweep govern those workspaces. Regular Blend currently carries
  the grid source into the plan and needs the stored grid revision too.
- The worker verifies a complete source fingerprint on a miss and returns its
  actual Demucs model after separation. It also writes `original-edge.flac`
  when requested, so the original-edge length affects cache identity.

## Storage and accounting

Add a **Cache New Style Stems** toggle, off by default, in the New Style
stem settings. When the operator turns it on, show a short dialog:

> New Style Stems works with the cache off. Turning it on saves extracted
> stems for reuse, which can speed up future transitions and uses disk space.

Use **Enable cache** and **Keep cache off** as the dialog actions. With the
toggle off, Stem Beats and New Style Stem Blends still prepare stems at pick
time and retain eligible Mixing Desk previews for their usual lifetime.
Turning it off stops persistent cache reads and writes. Existing entries
remain available for explicit cleanup.

Use one flat root
directory per verified window, named `.pick-window-v1-<window-sha256>-<model-sha256>`, with four
FLAC files, the optional original edge and a versioned manifest. The digest
covers a canonical tuple of track ID, feature, head/tail role, complete source
fingerprint, stored grid revision, sample rate, start and end samples,
original-edge sample count. The second digest identifies the worker’s Demucs
model. Use the feature
from the caller and the grid row that supplied the plan. The extraction worker
selects the model digest and checks the manifest against its resolved model.
Version the entry format when extraction changes its audio output.

The reserved dot prefix keeps these entries out of current Legacy and orphan
track enumeration. Extend the usage walk to count recognized retained
entries by basename and journal publication and removal with `StemDirWrites`.
Bind the measured total to the mounted root for retention. A snapshot without
a recorded mount identity is remeasured before admission.
Track Legacy directory count and bytes separately for Legacy average sizing
and eviction estimates. Use the combined measured total for retention
admission, including pinned or otherwise unevictable bytes. Keep New Style
entries out of scheduled Legacy eviction candidates and calculate the Legacy
sweep against Legacy bytes. Otherwise retaining New Style windows could cause
the next hourly sweep to remove older Legacy entries to accommodate them.
Legacy backfill headroom should account for the shared total.

## Hit, miss and publish

1. Within the current pick-time deadline, recheck pair and grid evidence.
   The worker fingerprints the recording on each request, then validates
   the manifest, key and expected files on a hit and copies into the
   transition's private workspace. A hit skips separation and reports zero
   extraction time. Fall back to normal extraction if validation or copying
   fails. Verify the original edge when requested.
2. Keep rendering and preview ownership in the private workspace. Stage
   reusable copies from successful preparation only. Bound optional cache
   work so a slow or unavailable share cannot hold up the seam. While
   staging asynchronously, hold the workspace until copying has completed
   and revalidate source/grid evidence before publishing.
3. Under the cache mutation gate, use a trustworthy combined total and
   staged file bytes to check capacity before publishing each entry. Skip
   retention when full, over budget, or when accounting cannot establish
   headroom within the work budget. Publish by same-filesystem rename from
   a private stage, with the journal open and the mount identity rechecked.
   A duplicate can use the existing valid entry. Reconcile the journal on
   failure and discard incomplete stages. Cache errors keep the normal
   render result and preview lifetime.

## Cleanup and mount identity

- Add an admin dry run and explicit apply to the stem-cache settings. Offer
  rarely played tracks and a style-wide cleanup in the selected style.
  Offer stale source/grid windows for New Style. Use existing play-history
  facts with a stated cutoff, independent of the composite prefetch score.
  Compare stale windows with current verified source/revision evidence.
  When the library or grid evidence is unavailable, leave those candidates
  for a later dry run. Keep the scheduled orphan cleanup on its own setting.
- Record the candidate count and bytes, selected style and policy, and the
  resolved root and mount identity in a short-lived server-side dry run.
  Apply uses that exact candidate set and revalidates entry identities and
  eligibility. Legacy requires acknowledging irreversible deletion and
  a separate final confirmation. Return a fresh-dry-run response if the
  style, mount or candidate evidence changed. List recognized Legacy stem
  files and known sidecars within real track directories, including older
  layouts. Remove only those files and remove the directory only if empty.
  Protect current and queued Legacy render inputs. New Style cleanup sees
  only committed cache entries, with a mutation gate covering hit copies.
  Preview workspaces, Beat This data, rendered clips, quarantine and other
  feature directories stay outside the candidate set.
- Use the effective station root from `stemsRoot()`. Compose maps host
  `STEMS_DIR` to a container path via `SUBWAVE_STEMS_DIR`, so a matching path
  string alone is insufficient. Capture the canonical path, root device and
  inode and Linux mount ID for the opened root. Re-resolve and compare before
  publish and apply, and use a pinned root for the mutations so a remount
  between check and mutation cannot redirect them. Recheck during a batch
  and stop on change. Invalidate dry-run IDs on controller restart. The
  existing share marker remains the online check.
- Use a shared mutation gate across cleanup, cache publication, Legacy
  cache writers, sweep and orphan moves, including the standalone tagger.
  `bulkPassRunning`, the process-local analyzer slot and the usage journal
  are signals and accounting hooks. They do not by themselves prevent a
  writer starting after a cleanup busy check. Acquire ownership before
  checking activity and touching entries, refuse cleanup on contention, and
  retain the existing journal reconciliation for partial or interrupted
  removals. Coordinate Legacy render reads with apply as well.

## Validation and acceptance still to complete

1. Verify root identity, entry naming and shared accounting: snapshot
   migration, journal reconciliation, Legacy sizing, sweep exclusions and
   unchanged orphan enumeration.
2. Verify both New Style flows: cold misses, warm hits, one-side hits and
   distinct keys for model, source, grid revision, role, bounds and original
   edge. Exercise incomplete entries, budget exhaustion, competing writers and
   a root swap between staging and publish.
3. Verify the opt-in setting/dialog and dry-run/apply cleanup routes. Exercise
   a stale dry run, active analysis or writer, remount, unexpected files and
   symlinks; confirm active previews and feature-owned files survive.
4. Run controller and web checks through repository scripts. Use a disposable
   stems root for deletion and mount-swap checks. Audition both New Style flows
   with retention disabled, a cold cache and a warm cache. Measure hit
   preparation time and confirm the Mixing Desk remains usable after explicit
   cleanup. Whole-grid listening acceptance stays open.
