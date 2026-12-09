# Stem cache and Legacy Stem Blend handover — 2026-12-09

## Purpose

Resume next session with implementation planning for persistent pick-time stem
caching and operator-controlled cleanup. This handover records the recent
Stem Beats and Legacy Stem Blend work and the cache behavior agreed with the
operator.

## Current PR state

- PR #12: <https://github.com/Jaz666/subwave/pull/12>
- Branch: `codex/new-style-stems-pr-20261207`
- PR head before adding this handover: `35ac3c79c` (`docs(stems): guard cache actions against mount changes`)
- PR worktree: `/home/codex-worker/.codex/worktrees/new-style-stems-pr/subwave`
- The PR worktree was clean after the last push. Relevant recent commits include
  the waveform Mixing Desk restoration/timing fixes, the full Stem Beats style
  recipe, Legacy Blend timing/preview metadata, and the vocal-overlap gate.
- The plan has been updated with the pick-time cache requirements below. The
  caching and cleanup features themselves are not implemented yet.

## Work and listening so far

- Stem Beats style planning now uses the full recipe array, including Long
  Blend and Drums First, with the existing incompatible-bass fallback.
- Stem Beats rejects continuous measured vocal overlap above 16 seconds. The
  handover error surfaces the reason. This is a narrow gate to monitor for
  false positives, not a general vocal-activity veto.
- Legacy Stem Blend now waits for the first sustained audible incoming drum
  phrase, within the configured carried-bar limit, before dropping the
  outgoing drum loop. Actual timing, gains and loop positions are passed to
  the Mixing Desk preview.
- The operator auditioned several Legacy Stem Blend pairings and reported
  that they sounded much better. No further Legacy playback fix was requested
  before moving back to New Style.
- The operator previously reported New Style Stem Beats sounding good after
  restoring the transition recipe and correcting the Mixing Desk timeline.
  Whole-grid acceptance remains ongoing; do not treat this as complete proof
  across all tempo and fallback cases.

## Cache behavior agreed

1. Offer an option to retain successful pick-time stems for both Stem Beats
   and New Style Stem Blends. A track can have multiple distinct source
   windows; Legacy per-track head/tail files and different pick-time windows
   are not interchangeable. Reuse only when source identity, grid revision,
   window bounds, role and extraction model match.
2. When the cache budget is full, do not automatically evict existing valid
   entries to make room. The extracted stems may still serve the current mix
   and preview, then be discarded if they cannot be retained.
3. Keep the existing orphan-stem cleanup running according to the user's
   configured setting. The no-write-on-full behavior must not disable it.
4. Add explicit, user-triggered cleanup choices, with an estimate of the
   space each choice will free. Options discussed include rarely played tracks
   and stale source/grid windows. The style cleanup targets Legacy per-track
   data while Legacy mode is active, or New Style pick-time entries while New
   Style is active.
5. The Legacy cleanup path must show a dry-run count and byte total, warn that
   removal is irreversible, and require multiple confirmations. Refuse while
   cache writes or stem analysis are active; restrict deletion to recognized
   Legacy entries. Preserve Beat This grids/cues, New Style previews/cache,
   rendered transitions and other feature-owned directories.
6. The Stems root is configurable through `.env`. Resolve and record the
   configured root and mounted-filesystem identity for dry runs; recheck before
   publishing retained files and before deletion. If the path or mount changed,
   stop and require a fresh dry run instead of writing/deleting against a
   different mount.
7. Integrate retained data and explicit removals with the existing stem-cache
   journal, byte accounting and cleanup paths. Protect active render inputs
   and previews. Do not require a library-wide re-separation.

## Suggested first work in the next session

Audit `controller/src/music/stem-cache.ts`, `stem-priority.ts`,
`stem-beats-extraction.ts` and the New Style Blend extraction path in
`controller/src/broadcast/stem-blend.ts`. Map the current cache layout,
journal/accounting hooks, orphan cleanup behavior, root/mount checks, and
active-window protection. Then propose the smallest storage layout that can
hold multiple verified windows per track and supports explicit style-scoped
cleanup without changing the Legacy cache format.

Before editing, inspect the current PR and station checkout status. The station
checkout `/home/jaz666/Docker/subwave` is on
`test-station/rebuilt-20261207` at `399e1cdff` and has a separate dirty working
tree. It contains a local copy of several changes now on the PR, two plan
documents untracked relative to that branch, and a malformed scratch filename.
Do not stage the scratch artifact or reset that checkout as part of this cache
work. No station commit or deployment was made by the cache-plan updates in
this handover.

## Key documents

- [New Style Stems implementation plan](2026-12-07-new-style-stems-reimplementation-plan.md)
- [Whole-grid parity handoff](2026-12-08-new-stems-whole-grid-parity-handoff.md)
- [Stem Beats odd-transitions investigation](../investigations/2026-12-08-stembeats-odd-transitions.md)
