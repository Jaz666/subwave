"""The smooth release preserves the endpoint and changes the interior clock."""
import unittest
from stem_beats_clock import release_source, release_targets


class ReleaseClockTests(unittest.TestCase):
    def test_endpoints_and_interior(self):
        for rate in (.96, 1., 1.04):
            linear = release_source(1000, 200, 800, rate, "linear-rate")
            smooth = release_source(1000, 200, 800, rate, "smoothstep-16-v1")
            self.assertAlmostEqual(float(linear), float(smooth))
            if rate != 1:
                self.assertNotAlmostEqual(float(release_source(350, 200, 800, rate, "linear-rate")),
                                          float(release_source(350, 200, 800, rate, "smoothstep-16-v1")))

    def test_smooth_knots_are_included(self):
        targets = release_targets(44100, 44100 * 3, 44100 * 4, "smoothstep-16-v1")
        for k in range(17):
            self.assertIn(round(44100 + 88200 * k / 16), targets)


if __name__ == "__main__":
    unittest.main()
