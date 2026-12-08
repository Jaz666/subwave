# Stem Beats on-air investigation: Marvo Ging → Hideaway → Killer

Captured 2026-12-08 for follow-up after the operator reported that two
back-to-back Stem Beats transitions sounded very odd compared with the
previous branch. No cause has been established.

## Aired sequence

| Track | Artist | Started (UTC) | Transition into track |
|---|---|---:|---|
| Marvo Ging | The Chemical Brothers | 20:26:40.560 | Normal |
| Hideaway | De’Lacy | 20:31:04.810 | New Style Stem Beats |
| Killer | Adamski feat. Seal | 20:33:26.517 | New Style Stem Beats |

The `track.play` event used the generic label “Stem blend” for both joins.
Queue metadata identifies each join as `kind: stem-beats`,
`mode: new-style`, with `stemBeatsIn: true`.

## Pair details

### Marvo Ging → Hideaway

- Track IDs: `3euWPpqwBf9PodM3XJgWwC` → `3zIkunxXzpj8Wdeeut91Ge`
- Armed cut: 264.571 s; incoming cue: 65.708 s; clip: 95.8246 s.
- Planner: split tempo; 111.9609 → 121.9804 BPM, common 116.8633 BPM;
  symmetric gap 8.949%; deck rates 1.04379 and 0.95805.
- Style: `short-exchange`; brightness treatment enabled; gains −3.5/−3.3 dB.
- Prep: source 78 ms, extraction 15.867 s, render 77.084 s; total logged
  preparation 96.4 s. Render began 20:23:40.392 and was ready 20:25:16.753.
- Source hashes: Marvo Ging
  `4a9ae78fc7da791cff789d6e7e0f394a8ae0dc3c8126f636500a85ab714c4a4`;
  Hideaway
  `ebbfa571dd2603dc70d2e51481e8faf6b4ffb5ff07585f4ff9b7e09d320d9efe`.
- Audition/transition SHA-256:
  `20d14f39d470865ba746ff67aee3c4be694f1ec51519ac045a41beec2a4ed3d7`.

### Hideaway → Killer

- Track IDs: `3zIkunxXzpj8Wdeeut91Ge` → `2fbi1LTwSelrUYTSCCsH0A`.
- Armed cut: 111.507 s; incoming cue: 67.713 s; clip: 113.0654 s.
- Planner: split tempo; 122.0356 → 119.9762 BPM, common 121.0015 BPM;
  symmetric gap 1.7165%; deck rates 0.99153 and 1.00855.
- Style: `short-exchange`; brightness treatment enabled; gains −3.3/0 dB.
- Prep: source 83 ms, extraction 8.701 s, render 81.368 s; total logged
  preparation 90.3 s. Render began 20:27:26.698 and was ready 20:28:57.032.
- Source hashes: Hideaway
  `ebbfa571dd2603dc70d2e51481e8faf6b4ffb5ff07585f4ff9b7e09d320d9efe`;
  Killer
  `4c421a21992b35fa71aeaf3b669588a6aa9c6ef18a751d870f441725a063cbcd`.
- Audition/transition SHA-256:
  `87ef1f3a7e6ccd2c80106dfb8a31c131b0d158fdc11a2e48df875538e86866d1`.

## Preserved artifacts

The exact audition WAV and source-matched head/tail stems for both joins were
copied from the expiring pick-time workspaces. The controller's persistent
state path is:

`state/stems/stembeats/investigations/2026-12-08-marvo-ging-hideaway-killer/`

- `marvo-ging-to-hideaway/`
- `hideaway-to-killer/`

Each directory contains `audition.wav`, extracted head/tail stems, extraction
metadata, and the original-edge files. The audition WAV is byte-identical to
the corresponding rendered transition clip. The transition clip paths at
capture time were `/var/sub-wave/transitions/stembeats-9c8ee31f71771f7c8b033562b0495139.wav`
and `/var/sub-wave/transitions/stembeats-dce23e0f66671549d21d6bb0151366a8.wav`.

## Investigation questions

- Compare each preserved audition and aired join with the previous branch,
  focusing on the split-tempo plan and the short-exchange envelopes.
- Check whether the brightness treatment, gain staging, cue placement, or the
  back-to-back Stem Beats sequence explains the reported sound.
- Keep the first join's 8.949% symmetric tempo gap in view; the second join's
  gap was 1.7165%, so both were planned under materially different tempo
  conditions.
- Review the matching source windows and Mixing Desk markers before drawing a
  conclusion. These notes record evidence only; they do not diagnose the sound.

## Listening follow-up

The operator judged Marvo Ging → Hideaway “nearly there” and acceptable, but
thought it could have sounded better if Hideaway had started on Marvo's
outgoing cue. In the recorded plan, Hideaway source-zero starts about 6.94 s
after Marvo's selected 285.420 s outgoing cue; Hideaway reaches its selected
32.560 s cue at Marvo's 328.133 s phrase handover. Audition an earlier incoming
start aligned with the outgoing cue as a comparison; this is a listening
hypothesis, not a confirmed cause.
