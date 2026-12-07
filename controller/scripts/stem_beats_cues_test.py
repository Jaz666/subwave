"""Exercise the worker facet on a source-matched whole-track grid."""
import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import patch

import numpy as np

import analyze_worker as worker
from beat_this_grid import BT_SR, PREPROCESSING_VERSION, SMALL0_SHA256


class StemBeatsCueTests(unittest.TestCase):
    def test_cue_fitting_reuses_grid_and_rejects_a_different_source(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "steady.wav"
            pcm = np.zeros(64 * BT_SR, dtype="<i2")
            attack = np.arange(round(.15 * BT_SR)) / BT_SR
            pulse = (16000 * np.sin(2 * np.pi * 60 * attack)).astype("<i2")
            for at in range(0, 64000, 500):
                start = round(at * BT_SR / 1000)
                pcm[start:start + len(pulse)] = pulse
            with wave.open(str(path), "wb") as handle:
                handle.setparams((1, 2, BT_SR, len(pcm), "NONE", "not compressed"))
                handle.writeframes(pcm.tobytes())

            source = worker.source_fingerprint(str(path), True)
            grid = {
                "version": 1, "backend": "beat-this-onnx", "model": "small0",
                "modelSha256": SMALL0_SHA256, "preprocessingVersion": PREPROCESSING_VERSION,
                "source": source, "durationMs": 64000,
                "beatsMs": list(range(0, 64000, 500)),
                "downbeatsMs": list(range(0, 64000, 2000)),
            }
            request = dict(path=str(path), complete=True, whole_beat_grid_opt_in=True,
                           facets=["stem_beats_cues"], stem_beats_grid=grid)

            def analyze():
                return worker.analyze_facet_request(None, request)["facets"]["stem_beats_cues"]

            with patch.object(worker, "get_downbeat_tracker", side_effect=AssertionError("unexpected inference")):
                ready = analyze()
                self.assertEqual(ready["status"], "ok", ready)
                self.assertTrue(ready["data"]["stem_beats_cues"]["incoming"])
                self.assertTrue(ready["data"]["stem_beats_cues"]["outgoing"])
                grid["source"] = dict(source, sha256="0" * 64)
                self.assertEqual(analyze()["status"], "failed")
                grid["source"] = source
                grid["beatsMs"] = [0]
                grid["downbeatsMs"] = [0]
                self.assertEqual(analyze()["data"]["stem_beats_cues"], {"incoming": [], "outgoing": []})


if __name__ == "__main__":
    unittest.main()
