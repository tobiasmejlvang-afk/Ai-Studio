"""Condition and join an MI-GAN outpaint while retaining the source RGBA bytes."""

from dataclasses import dataclass

import numpy as np
from PIL import Image


@dataclass(frozen=True)
class ExtensionPlan:
    model_source: Image.Image
    model_mask: Image.Image
    source_box: tuple[int, int, int, int] | None
    overlap: int


def prepare_extension(source, requested_mask):
    """Include a band of real context in the model's reconstruction mask."""
    mask = requested_mask.convert("L")
    protected = np.asarray(mask) == 0
    if not protected.any():
        return ExtensionPlan(source, mask, None, 0)
    rows = np.flatnonzero(protected.any(axis=1))
    columns = np.flatnonzero(protected.any(axis=0))
    left, top = int(columns[0]), int(rows[0])
    right, bottom = int(columns[-1]) + 1, int(rows[-1]) + 1
    width, height = right - left, bottom - top
    # Rectangular borders are produced by the expansion tool. Treat other
    # supplied masks as ordinary inpainting, without snapping the selection.
    if min(width, height) < 16 or np.count_nonzero(protected) != width * height:
        return ExtensionPlan(source, mask, None, 0)
    bands = left, top, source.width - right, source.height - bottom
    if not any(bands):
        return ExtensionPlan(source, mask, None, 0)
    overlap = min(24, max(4, round(max(bands) * 0.22)), min(width, height) // 6)
    model_mask = np.full((source.height, source.width), 255, dtype=np.uint8)
    model_mask[
        top + (overlap if bands[1] else 0):bottom - (overlap if bands[3] else 0),
        left + (overlap if bands[0] else 0):right - (overlap if bands[2] else 0),
    ] = 0
    return ExtensionPlan(source, Image.fromarray(model_mask), (left, top, right, bottom), overlap)


def _blur_line(values, radius):
    padding = [(radius, radius)] + [(0, 0)] * (values.ndim - 1)
    padded = np.pad(values, padding, mode="edge")
    accumulated = np.cumsum(padded, axis=0, dtype=np.float32)
    starts = np.concatenate((np.zeros_like(padded[:1]), accumulated), axis=0)
    window = 2 * radius + 1
    return (starts[window:] - starts[:-window]) / window


def _edge_fields(edge, inner, model_edge, depth):
    edge_rgb = edge[:, :3].astype(np.float32)
    mean = _blur_line(edge_rgb, 4)
    # A short, damped normal derivative is enough to continue a lighting
    # gradient without extrapolating sharp patterns over the entire margin.
    slope = _blur_line((edge_rgb - inner[:, :3]) / depth, 2).clip(-4, 4)
    bias = _blur_line(edge_rgb - model_edge[:, :3], 8).clip(-82, 82)
    texture = _blur_line(np.abs(edge_rgb - mean).mean(axis=1), 5)
    return mean, slope, bias, texture


def _profiles(original, generated, box):
    left, top, right, bottom = box
    dx, dy = min(4, right - left - 1), min(4, bottom - top - 1)
    return (
        _edge_fields(original[top:bottom, left], original[top:bottom, left + dx], generated[top:bottom, left], dx),
        _edge_fields(original[top:bottom, right - 1], original[top:bottom, right - 1 - dx], generated[top:bottom, right - 1], dx),
        _edge_fields(original[top, left:right], original[top + dy, left:right], generated[top, left:right], dy),
        _edge_fields(original[bottom - 1, left:right], original[bottom - 1 - dy, left:right], generated[bottom - 1, left:right], dy),
    )


def _smoothstep(ratio):
    bounded = np.clip(ratio, 0.0, 1.0)
    return bounded * bounded * (3.0 - 2.0 * bounded)


def _join_block(original, generated, result, selected, box, profiles, overlap, offset):
    y, x = np.where(selected)
    if not x.size:
        return
    y += offset
    left, top, right, bottom = box
    source_x = x.clip(left, right - 1)
    source_y = y.clip(top, bottom - 1)
    dx = (x - source_x).astype(np.float32)
    dy = (y - source_y).astype(np.float32)
    distances = np.stack((np.maximum(-dx, 0), np.maximum(dx, 0), np.maximum(-dy, 0), np.maximum(dy, 0)))
    axial_distance = distances.sum(axis=0)
    distance = np.hypot(dx, dy)
    edge = original[source_y, source_x].astype(np.float32)
    mean = np.zeros_like(edge[:, :3])
    slope = np.zeros_like(mean)
    bias = np.zeros_like(mean)
    texture = np.zeros_like(distance)
    for field, face_distance, tangent in zip(profiles, distances, (source_y - top, source_y - top, source_x - left, source_x - left)):
        weights = (face_distance / axial_distance)[:, None]
        face_mean, face_slope, face_bias, face_texture = field
        mean += face_mean[tangent] * weights
        slope += face_slope[tangent] * weights
        bias += face_bias[tangent] * weights
        texture += face_texture[tangent] * weights[:, 0]

    radius = max(10, overlap + 8)
    enter = _smoothstep(distance / radius)[:, None]
    bridge = edge[:, :3] + (mean - edge[:, :3]) * (enter * 0.18)
    bridge += slope * (6.0 * (1.0 - np.exp(-distance / 6.0)))[:, None]
    # Correct only a low-frequency bias measured on the hidden overlap. Keep
    # the model's texture and shape above a local, smoothly varying entrance.
    corrected = generated[y, x, :3].astype(np.float32) + bias * np.exp(-distance / (radius * 1.6))[:, None]
    delta = corrected - bridge
    # New strong structures are most visible where the neighbouring source
    # is very quiet. Compress large tonal departures there without clipping
    # individual colour channels or imposing the same threshold on foliage.
    amplitude = np.max(np.abs(delta), axis=1)
    tolerance = 14.0 + np.minimum(85.0, texture * 6.0)
    excess = np.maximum(0.0, amplitude - tolerance)
    damped = tolerance + excess / (1.0 + excess / np.maximum(tolerance, 1.0))
    gain = np.minimum(1.0, damped / np.maximum(amplitude, 1.0))[:, None]
    visible_edge = (edge[:, 3:4] / 255.0)
    blended = bridge + delta * gain * enter
    blended = corrected + (blended - corrected) * visible_edge
    result[y, x, :3] = np.rint(blended).clip(0, 255).astype(np.uint8)
    # Transparent boundaries should not acquire a hard opaque fringe on the
    # first synthesized pixel. An opaque source still yields opaque margins.
    opacity = edge[:, 3] + (generated[y, x, 3].astype(np.float32) - edge[:, 3]) * enter[:, 0]
    result[y, x, 3] = np.rint(opacity).clip(0, 255).astype(np.uint8)


def finish_extension(source, requested_mask, rendered, plan):
    """Join the rendered border and copy every protected source pixel intact."""
    mask = requested_mask.convert("L")
    source = source.convert("RGBA")
    rendered = rendered.convert("RGBA")
    if plan.source_box is None:
        return Image.composite(rendered, source, mask)
    original = np.asarray(source)
    generated = np.asarray(rendered)
    result = np.array(rendered)
    selected = np.asarray(mask) > 0
    profiles = _profiles(original, generated, plan.source_box)
    for offset in range(0, source.height, 128):
        _join_block(
            original, generated, result, selected[offset:offset + 128],
            plan.source_box, profiles, plan.overlap, offset,
        )
    return Image.composite(Image.fromarray(result), source, mask)
