# Short-exchange stem profiles

Captured 2026-12-11 from the source-matched New Style stem-window cache for
three tracks used in two operator-reported natural-sounding transitions. The
cache contains Descend's tail, Guilt Is a Useless Emotion (DJ Dan Mixshow)'s
head and tail, and Discohopping (Klubbheads Euro mix)'s head.

## Cue and timing match

The cached windows line up with the 16-bar cue plans:

| Transition | Outgoing cue → incoming cue | Tempo plan |
|---|---|---|
| Descend → Guilt Is a Useless Emotion (DJ Dan Mixshow) | 327.886 s → 29.111 s | 5.568% symmetric gap; outgoing +2.75%, incoming −2.67% |
| Guilt Is a Useless Emotion (DJ Dan Mixshow) → Discohopping (Klubbheads Euro mix) | 332.257 s → 28.936 s | 0.273% symmetric gap; split rates about ±0.14% |

Both were reported as `short-exchange`, with no outgoing brightness attenuation.
The first source window reaches its handover at the end of the 16-bar phrase;
the second does likewise. Cached windows were sufficient to inspect all four
lanes on both sides of each join.

## Source-lane activity

Values are RMS dBFS within the isolated Demucs lane files, before transition
gains or brightness processing. They describe source activity, not final
output level.

### Descend → Guilt

| Lane | Outgoing Descend | Incoming Guilt |
|---|---|---|
| Drums | About −14.6 dB in the four beats before handover; falls to about −62 dB in the four beats after the phrase boundary. | About −13 dB around the cue; steady, prominent beat enters. |
| Bass | About −28 dB before handover. | Rises from about −22 dB before the cue to −18 dB just after it. |
| Other | About −17.5 dB before handover; softens to about −23 dB just after. | About −19 dB before cue, then about −36 dB just after. |
| Vocals | About −21 dB before handover, then about −48 dB just after. | About −28 dB before cue and rises to about −16 dB just after. |

The source pattern supports a clean beat and bass handoff: Descend's rhythm
resolves at the boundary, Guilt's beat is already strong, and Guilt's vocal
becomes prominent as Descend's vocal clears. The outgoing harmonic lane carries
briefly while the incoming harmonic lane is quieter.

### Guilt → Discohopping

| Lane | Outgoing Guilt | Incoming Discohopping |
|---|---|---|
| Drums | About −21 dB through the phrase, then about −57 dB after the boundary. | Sparse in the first 14.5 s of its intro (about −29 dB), then builds to about −14 dB by its cue. |
| Bass | Nearly absent through the phrase (about −63 dB). | Remains very quiet around the cue (about −44 to −63 dB). |
| Other | Strong and sustained (about −18 dB), including just after handover. | Very quiet around the cue (about −49 dB). |
| Vocals | Nearly absent (about −69 dB). | Low around the cue, roughly −24 dB before and −34 dB just after. |

This join has a clear division of roles: Guilt's harmonic lane sustains while
Discohopping's drums build and take over. Bass and vocals are sparse on both
sides, leaving little low-frequency or vocal competition.

## Comparison with the abrupt exchange

On 2026-12-12 the source windows were recovered for the abrupt Leftfield →
Descend join and the later natural Depeche Mode → DJ H. join. The gain-adjusted
measurements below use the four beats before the exchange. The incoming runway
is the time between the first incoming audio in the clip and the exchange of
bass and other stems.

| Aired pair | Heard as | Brightness | Incoming runway | Drum levels out / in |
|---|---|---|---|---|
| Song of Life (extended version) → Descend | Abrupt | On | 15.6 s (8 bars) | −32.5 / −15.9 dBFS |
| Descend → Guilt Is a Useless Emotion (DJ Dan Mixshow) | Natural | Off | 29.9 s (16 bars) | −17.3 / −17.9 dBFS |
| Guilt → Discohopping (Klubbheads Euro mix) | Natural | Off | 29.0 s (16 bars) | −25.3 / −13.9 dBFS |
| Get the Balance Right → Think About... (12" mix) | Natural | On | 31.1 s (16 bars) | −36.2 / −22.3 dBFS |

The Leftfield tail is already quiet and Descend's opening is almost entirely
drums. Its incoming bass, other and vocal stems are all below −52 dBFS
around the exchange. Short Exchange holds back those drums until the final
four beats before handover, so there is very little incoming sound to establish
the new track before its beat takes over. Two tempo plans fit the saved sample
bounds for this pair. Both give essentially the same lane measurements; the
exact aired recipe was not retained.

The natural examples introduce something useful before the exchange. Descend →
Guilt has comparable drum levels and an incoming vocal that becomes prominent
as the outgoing vocal clears. Guilt → Discohopping has a sizeable drum step,
but the outgoing harmonic lane carries the arrival and short incoming vocal
phrases are audible before the exchange. DJ H.'s vocal is already established
under Depeche Mode, then its bass and other stems take over as its drums drop
out at the cue. A large drum step, a tempo gap, or brightness alone would reject
at least one natural example.

The first hypothesis to check is a quiet outgoing tail paired with a
drums-dominated incoming opening that the four-beat ramp hides until handover.
All three natural examples also have a longer runway, so one abrupt example
cannot tell us how much the runway length contributes independently.

An offline reconstruction using the audition renderer showed that both
cache-matched tempo plans rose by roughly 11 dB over the four beats leading
into the exchange. Switching brightness on or off changed neither the
full-band nor the high-band RMS at 0.01 dB resolution over the beats measured
around the handover. This comparison holds cues, timing and gains fixed.

In a source-lane model, keeping the four-beat bass and other exchange and
lengthening only the incoming drum ramp reduced the largest beat-to-beat
rise near handover from 3.9 dB to 2.2 dB with an eight-beat ramp, or to 1.2 dB
with a sixteen-beat ramp. These are level estimates from source windows and
the renderer's envelopes. Listen to the original and eight-beat versions
before deciding whether to use the earlier entry for similar pairs.

## Monitoring follow-up

Add each new short-exchange observation to the plan's comparison set. Record
the airing date, outgoing and incoming tracks, good/natural or abrupt/bad
rating, selected cues and handover, tempo gap, gains, brightness setting, and
any lane-level evidence available from cached stems. Keep these observations
separate from conclusions until several good and bad examples show a repeated
pattern.

The source cache does not retain the final aired WAV or the queue-occurrence
recipe. The event record supplies the reported style, brightness and gains
for these joins, but future comparisons should preserve the rendered clip or
full transition metadata when available.
