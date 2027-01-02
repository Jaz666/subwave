"""Bounded drum rises on the production mix clock."""
import os
import sys
import unittest
from unittest.mock import patch

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import stem_beats_audition as beats  # noqa: E402


class DrumRiseTests(unittest.TestCase):
    def setUp(self):
        self.clock = patch.object(beats, "SR", 1000)
        self.clock.start()
        self.addCleanup(self.clock.stop)
        self.timing = dict(incomingEntryFrame=2000, handoverFrame=24000,
                           outgoingEndFrame=28000, clipFrames=32000, tempoPeriodSeconds=.5)
        self.drums = np.full((2, 30000), .1, dtype=np.float32)

    def silence(self, start, end):
        self.drums[:, round(start * beats.SR) - 2000:round(end * beats.SR) - 2000] = 0

    def test_supported_passage_is_capped_at_32_beats(self):
        self.assertEqual(beats._drum_rise_start(self.drums, self.timing, 24), 8)
        self.assertEqual(beats._drum_rise_start(self.drums, self.timing, 24, "short-exchange"), 20)

    def test_actual_takeover_entry_and_ramp_bound_the_rise(self):
        self.timing["outgoingRamp"] = {"endFrame": 13000}
        self.assertEqual(beats._drum_rise_start(self.drums, self.timing, 20), 14)
        self.timing["incomingEntryFrame"] = 16500
        self.drums = self.drums[:, 14500:]
        self.assertEqual(beats._drum_rise_start(self.drums, self.timing, 20), 18)

    def test_one_missing_hit_is_tolerated_but_a_silent_bar_stops_search(self):
        self.silence(18.5, 19)
        self.silence(14, 16)
        self.assertEqual(beats._drum_rise_start(self.drums, self.timing, 20), 16)

    def test_quiet_or_missing_support_keeps_short_rise(self):
        self.drums[:] = 1e-6
        self.assertEqual(beats._drum_rise_start(self.drums, self.timing, 20), 18)
        self.drums[:] = .1
        self.silence(17, 18)
        self.assertEqual(beats._drum_rise_start(self.drums, self.timing, 20), 18)

    def test_repeated_displaced_attacks_conflict_but_missing_outgoing_does_not(self):
        def kicks(frames, shift):
            t = np.arange(frames) / beats.SR
            phase = np.mod(t - shift, .5)
            return np.tile(.5 * np.sin(2 * np.pi * 55 * phase) * np.exp(-phase * 25), (2, 1)).astype(np.float32)

        outgoing = kicks(28000, 0)
        aligned = kicks(30000, 0)
        shifted = kicks(30000, .07)
        self.assertFalse(beats._competing_drums(outgoing, aligned, self.timing, 8, 24))
        self.assertTrue(beats._competing_drums(outgoing, shifted, self.timing, 8, 24))
        self.assertFalse(beats._competing_drums(outgoing * 1e-7, shifted, self.timing, 8, 24))

    def test_unavailable_diagnostics_leave_the_short_rise(self):
        outgoing = {name: np.full((2, 28000), .04, np.float32) for name in beats.STEMS}
        incoming = {name: self.drums.copy() for name in beats.STEMS}
        with patch.object(beats, "_handover", return_value=20), \
                patch.object(beats, "_swap_for_clash", return_value=None), \
                patch.object(beats, "_competing_drums", side_effect=ImportError("unavailable")):
            placed = {}
            beats._mix_beats(outgoing, incoming, self.timing, "long-blend", 1, 1, placed)
            self.assertEqual(float(placed["in"]["drums"][17000]), 0)

    def test_repeated_conflict_keeps_the_short_rise(self):
        outgoing = {name: np.full((2, 28000), .04, np.float32) for name in beats.STEMS}
        incoming = {name: self.drums.copy() for name in beats.STEMS}
        with patch.object(beats, "_handover", return_value=20), \
                patch.object(beats, "_swap_for_clash", return_value=None), \
                patch.object(beats, "_competing_drums", return_value=True):
            for style in ("long-blend", "short-exchange", "bass-swap"):
                with self.subTest(style=style):
                    placed = {}
                    beats._mix_beats(outgoing, incoming, self.timing, style, 1, 1, placed)
                    self.assertEqual(float(placed["in"]["drums"][17000]), 0)
                    self.assertGreater(float(placed["in"]["drums"][19000]), 0)

    def test_all_styles_preserve_other_stems_and_vocal_decisions(self):
        outgoing = {name: np.full((2, 28000), .04, np.float32) for name in beats.STEMS}
        incoming = {name: np.full((2, 30000), .03, np.float32) for name in beats.STEMS}
        incoming["drums"][:] = self.drums
        self.timing["outgoingRamp"] = {"endFrame": 10000}
        for style in ("long-blend", "short-exchange", "bass-swap", "drums-first"):
            beds = []

            def swap_at_bed(*args, **_kwargs):
                beds.append(args[4].copy())
                return 12000

            with self.subTest(style=style), patch.object(beats, "_handover", return_value=20), \
                    patch.object(beats, "_swap_for_clash", side_effect=swap_at_bed):
                old_start = 4 if style == "drums-first" else 18
                with patch.object(beats, "_drum_rise_start", return_value=old_start):
                    old_placed = {}
                    old, old_swap, old_move = beats._mix_beats(outgoing, incoming, self.timing, style, 1, 1, old_placed)
                placed = {}
                new, new_swap, new_move = beats._mix_beats(outgoing, incoming, self.timing, style, 1, 1, placed)
                np.testing.assert_array_equal(beds[0], beds[1])
                self.assertEqual((old_swap, old_move), (new_swap, new_move))
                for side in ("out", "in"):
                    for name in ("bass", "vocals"):
                        np.testing.assert_array_equal(placed[side][name], old_placed[side][name])
                np.testing.assert_array_equal(placed["out"]["drums"], old_placed["out"]["drums"])
                delta = placed["in"]["drums"] - old_placed["in"]["drums"]
                np.testing.assert_allclose(new - old, np.broadcast_to(delta, new.shape), atol=1e-6)
                self.assertTrue(np.any(delta != 0))
                self.assertTrue(np.isfinite(new).all())

    def test_drums_first_keeps_supported_32_beat_rise(self):
        outgoing = {name: np.full((2, 28000), .04, np.float32) for name in beats.STEMS}
        incoming = {name: self.drums.copy() for name in beats.STEMS}
        with patch.object(beats, "_handover", return_value=24), \
                patch.object(beats, "_swap_for_clash", return_value=None):
            new, _, _ = beats._mix_beats(outgoing, incoming, self.timing, "drums-first", 1, 1)
            with patch.object(beats, "_drum_rise_start", return_value=8):
                old, _, _ = beats._mix_beats(outgoing, incoming, self.timing, "drums-first", 1, 1)
        np.testing.assert_array_equal(new, old)

    def test_peak_fit_bounds_hot_competing_kicks_for_each_style(self):
        def kicks(frames, offset):
            t = np.arange(frames) / beats.SR
            phase = np.mod(t - offset, .5)
            return (.7 * np.sin(2 * np.pi * 55 * phase) * np.exp(-phase * 24)).astype(np.float32)

        outgoing = {name: np.zeros((2, 28000), np.float32) for name in beats.STEMS}
        incoming = {name: np.zeros((2, 30000), np.float32) for name in beats.STEMS}
        outgoing["drums"][:] = kicks(28000, 0)
        incoming["drums"][:] = kicks(30000, 0)
        for style in ("long-blend", "short-exchange", "bass-swap", "drums-first"):
            with self.subTest(style=style), patch.object(beats, "_handover", return_value=20), \
                    patch.object(beats, "_swap_for_clash", return_value=None):
                mix, _, _ = beats._mix_beats(outgoing, incoming, self.timing, style, 1, 1)
                fitted = beats._fit_beats_peak(mix, self.timing)
                overlap = fitted[:, 2000:28000]
                self.assertLessEqual(float(np.max(np.abs(overlap))), 10 ** (-1.01 / 20) + 1e-6)
                self.assertTrue(np.isfinite(fitted).all())


if __name__ == "__main__":
    unittest.main()
