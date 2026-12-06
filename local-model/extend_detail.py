"""Suppress unsupported broad forms and recover local detail in an MI-GAN border."""

import numpy as np
from PIL import Image, ImageFilter


def _smoothstep(value):
    weight = np.clip(value, 0.0, 1.0)
    return weight * weight * (3.0 - 2.0 * weight)


def _gaussian(rgb, radius):
    pixels = np.rint(np.clip(rgb, 0, 255)).astype(np.uint8, copy=False)
    return np.asarray(Image.fromarray(pixels).filter(ImageFilter.GaussianBlur(radius)), dtype=np.float32)


def _smooth_lines(values, radius):
    padded = np.pad(values, (radius, radius), mode="edge")
    summed = np.concatenate(([0.0], np.cumsum(padded, dtype=np.float64)))
    size = 2 * radius + 1
    return ((summed[size:] - summed[:-size]) / size).astype(np.float32)


def _mask_smooth(values, radius, expand=False):
    pixels = np.rint(np.clip(values, 0, 1) * 255).astype(np.uint8)
    grayscale = Image.fromarray(pixels)
    if expand:
        grayscale = grayscale.filter(ImageFilter.MaxFilter(7))
    return np.asarray(grayscale.filter(ImageFilter.GaussianBlur(radius)), dtype=np.float32) / 255.0


def _extend_detail(source, output, mask, taper_start, taper_end):
    """Work with columns indexed from the seam, regardless of outpaint side."""
    rows, width = output.shape[:2]
    depth = min(source.shape[1], max(24, min(64, round(width * .65))))
    if min(rows, width, depth) < 8:
        return

    before = source[:, :depth, :3].astype(np.float32)
    candidate = output[:, :, :3].astype(np.float32)
    near, far = max(3, depth // 9), max(6, depth // 2)
    source_tone = _gaussian(before, 2.2)
    level = source_tone[:, :near].mean(axis=1)
    slope = (level - source_tone[:, far:far + near].mean(axis=1)) / far
    slope = np.clip(slope, -.95, .95)

    # Measure variation in the direction being extended. A horizon can be
    # strong across rows while having stable colours along each of them.
    backward = np.arange(depth, dtype=np.float32)
    fit = level[:, None, :] - slope[:, None, :] * (backward[None, :, None] - (near - 1) / 2)
    source_variation = np.abs(source_tone - fit).max(axis=2)
    variability = _smooth_lines(np.percentile(source_variation, 80, axis=1), 4)
    tolerance = 4.5 + variability * 1.95
    confidence = 1.0 / (1.0 + (variability / 9.0) ** 2)

    # Extend supported low-frequency tones with a bounded gradient. Compare
    # both images through the same low-pass filter and the same seam context.
    distance = np.arange(1, width + 1, dtype=np.float32)
    trend = 14.0 * (1.0 - np.exp(-distance / 14.0))
    expected = level[:, None, :] + slope[:, None, :] * trend[None, :, None]
    prefix = before[:, ::-1]
    radius = min(5.5, max(2.5, width * .065))
    low = _gaussian(np.concatenate((prefix, candidate), axis=1), radius)[:, depth:]
    expected_low = _gaussian(np.concatenate((prefix, expected), axis=1), radius)[:, depth:]
    discrepancy = low - expected_low
    amplitude = np.max(np.abs(discrepancy), axis=2)
    # Also look at a smaller scale, which keeps an out-of-place colour patch
    # near a narrow horizon from averaging away into the two adjacent tones.
    center = np.median(before[:, :near], axis=1)
    # Avoid stretching a one-row donor bias for the full width of a margin.
    # A range gate preserves real horizontal boundaries such as a horizon.
    indices = np.arange(rows)
    weights = np.zeros(rows, dtype=np.float32)
    profile = np.zeros_like(center)
    profile_slope = np.zeros_like(slope)
    for offset in range(-9, 10):
        neighbor = (indices + offset).clip(0, rows - 1)
        range_delta = np.abs(center[neighbor] - center).max(axis=1) / 12.0
        weight = np.exp(-(offset / 5.2) ** 2 - range_delta ** 2)
        weights += weight
        profile += weight[:, None] * center[neighbor]
        profile_slope += weight[:, None] * slope[neighbor]
    center = profile / weights[:, None]
    slope = profile_slope / weights[:, None]
    continuation = center[:, None, :] + slope[:, None, :] * trend[None, :, None]
    fine = _gaussian(np.concatenate((prefix, candidate), axis=1), 1.45)[:, depth:]
    fine_expected = _gaussian(np.concatenate((prefix, continuation), axis=1), 1.45)[:, depth:]
    fine_amplitude = np.max(np.abs(fine - fine_expected), axis=2)
    broad_anomaly = _smoothstep((amplitude - tolerance[:, None]) / (4.0 + variability[:, None]))
    fine_anomaly = _smoothstep((fine_amplitude - tolerance[:, None] * 1.14) / (5.0 + variability[:, None]))
    coherent = _smoothstep((_mask_smooth(fine_anomaly, 3.2) - .16) / .40)
    coarse_radius = max(9.0, min(18.0, width * .23))
    coarse = _gaussian(np.concatenate((prefix, candidate), axis=1), coarse_radius)[:, depth:]
    coarse_expected = _gaussian(np.concatenate((prefix, continuation), axis=1), coarse_radius)[:, depth:]
    local_amplitude = np.max(np.abs(discrepancy - (coarse - coarse_expected)), axis=2)
    local = _smoothstep((local_amplitude - 2.3) / 7.0)
    anomaly = _mask_smooth(np.maximum(broad_anomaly, fine_anomaly * coherent) * (.20 + .80 * local), 1.45, expand=True)

    # Let the 1.2 seam join stand. Apply the correction increasingly far
    # from that join, and only where opaque donor context is available.
    opaque = source[:, :depth, 3].astype(np.float32).mean(axis=1) / 255.0
    reliable = _smoothstep((opaque - .70) / .28) * confidence
    ramp = _smoothstep((distance - 2.0) / min(16.0, max(8.0, width * .20)))
    tangent = np.ones(rows, dtype=np.float32)
    if taper_start or taper_end:
        proximity = _smoothstep((np.arange(rows, dtype=np.float32) + .5) / min(12.0, rows / 3))
        if taper_start:
            tangent *= proximity
        if taper_end:
            tangent *= proximity[::-1]
    support = (reliable * tangent)[:, None] * ramp[None, :]
    coverage = mask.astype(np.float32) / 255.0
    visible = _smoothstep((output[:, :, 3].astype(np.float32) - 128.0) / 100.0)
    weight = support * coverage * visible

    # Preserve the synthesized structure and use zero-mean detail from the
    # adjoining film grain/texture only where the extension is measurably soft.
    detail = before - _gaussian(before, 1.20)
    generated_detail = candidate - _gaussian(np.concatenate((prefix[:, -6:], candidate), axis=1), 1.20)[:, 6:]
    reference_energy = _smooth_lines(np.abs(detail).mean(axis=(1, 2)), 5)
    generated_energy = _smooth_lines(np.abs(generated_detail).mean(axis=(1, 2)), 5)
    shortage = _smoothstep((reference_energy - generated_energy - .20) / np.maximum(1.0, reference_energy))
    period = 2 * (depth - 1)
    position = np.arange(width) % period
    sample = np.minimum(position, period - position)
    # Two local residual samples soften repetitive seams in long margins.
    donor = detail[:, sample] * .75 + detail[:, (sample + depth // 2) % depth] * .25
    bounded_detail = np.clip(donor, -8.0, 8.0)
    # Pull the whole unsupported form towards the donor continuation rather
    # than subtract a blurred version of it and leave a sharpened outline.
    strength = (anomaly * weight * .99)[:, :, None]
    corrected = candidate + (continuation + bounded_detail - candidate) * strength
    corrected += bounded_detail * (weight * shortage[:, None] * (1.0 - anomaly) * .85)[:, :, None]

    output[:, :, :3] = np.rint(np.clip(corrected, 0, 255)).astype(np.uint8)


def restore_extension_detail(source, requested_mask, rendered, plan):
    """Restore rectangular added bands while leaving protected RGBA pixels intact."""
    if plan.source_box is None:
        return rendered

    left, top, right, bottom = plan.source_box
    original = np.asarray(source.convert("RGBA"))
    result = np.array(rendered.convert("RGBA"))
    selection = np.asarray(requested_mask.convert("L"))
    height, width = selection.shape
    core = original[top:bottom, left:right]
    if left:
        _extend_detail(core, result[top:bottom, :left][:, ::-1], selection[top:bottom, :left][:, ::-1], top > 0, bottom < height)
    if right < width:
        _extend_detail(core[:, ::-1], result[top:bottom, right:], selection[top:bottom, right:], top > 0, bottom < height)
    if top:
        _extend_detail(core.transpose(1, 0, 2), result[:top, left:right][::-1].transpose(1, 0, 2), selection[:top, left:right][::-1].T, left > 0, right < width)
    if bottom < height:
        _extend_detail(core[::-1].transpose(1, 0, 2), result[bottom:, left:right].transpose(1, 0, 2), selection[bottom:, left:right].T, left > 0, right < width)
    return Image.fromarray(result)
