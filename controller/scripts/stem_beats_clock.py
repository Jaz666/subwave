"""Integrated, versioned incoming release clock. Frames may be fractional."""
import numpy as np

SMOOTH = "smoothstep-16-v1"


def release_source(target, start, end, rate, curve=None):
    if curve not in (None, "linear-rate", SMOOTH):
        raise ValueError("Unknown incoming release clock")
    target = np.asarray(target, dtype=np.float64)
    ramp = np.clip(target - start, 0, max(0, end - start))
    source = rate * np.minimum(target, start) + rate * ramp + np.maximum(0, target - end)
    if end <= start:
        return source
    if curve == SMOOTH:
        u = np.clip(ramp / (end - start), 0, 1) * 16
        k = np.minimum(u.astype(np.int64), 15)
        f = u - k
        knots = np.arange(17, dtype=np.float64) / 16
        values = knots * knots * (3 - 2 * knots)
        sums = np.concatenate(([0.], np.cumsum((values[:-1] + values[1:]) / 2)))
        area = (sums[k] + values[k] * f + (values[k + 1] - values[k]) * f * f / 2) / 16
        source += (1 - rate) * (end - start) * area
    elif curve in (None, "linear-rate"):
        source += (1 - rate) * ramp * ramp / (2 * (end - start))
    else:
        raise ValueError("Unknown incoming release clock")
    return source


def release_targets(start, end, last, curve=None):
    points = {start, end, last, *range(start, end, round(.05 * 44100))}
    if curve == SMOOTH:
        points.update(round(start + (end - start) * k / 16) for k in range(1, 16))
    return sorted(points)
