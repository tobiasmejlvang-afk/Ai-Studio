"""Fit a reference and composite it over the generated MI-GAN backing."""

from dataclasses import dataclass


class ReferencePlacementError(ValueError):
    """The selected region or supplied reference cannot be used."""


@dataclass(frozen=True)
class Placement:
    selection: tuple
    subject: tuple
    pristine: object
    feather: object
    reference: object
    alpha: object


def _smoothstep(value, np):
    value = np.clip(value, 0.0, 1.0)
    return value * value * (3.0 - 2.0 * value)


def _selection_feather(selection, radius, np, Image, ImageFilter):
    margin = max(2, round(radius * 3))
    padded = np.pad(selection, margin)
    blurred = Image.fromarray(padded.astype(np.uint8) * 255).filter(ImageFilter.GaussianBlur(radius))
    coverage = np.asarray(blurred)[margin:-margin, margin:-margin].astype(np.float32) / 255.0
    feather = _smoothstep((coverage - .25) / .70, np)
    return np.rint(feather * selection * 255.0).astype(np.uint8)


def _opaque_reference_feather(width, height, np):
    # A fully opaque photo has no subject matte. Taper its actual image frame
    # instead of leaving a sharp rectangular patch or claiming segmentation.
    radius = max(1.5, min(18.0, min(width, height) * .14))
    x = np.arange(width, dtype=np.float32) + .5
    y = np.arange(height, dtype=np.float32) + .5
    horizontal = _smoothstep(np.minimum(x, width - x) / radius, np)
    vertical = _smoothstep(np.minimum(y, height - y) / radius, np)
    return np.rint(vertical[:, None] * horizontal[None, :] * 255.0).astype(np.uint8)


def prepare_reference(rgb, region, reference, np, Image):
    """Return model RGB, its inpaint hole and the data for the final composite."""
    from PIL import ImageFilter

    y, x = np.nonzero(region)
    if not len(x):
        raise ReferencePlacementError("Mal først det område, hvor referencen skal indgå.")
    left, top, right, bottom = int(x.min()), int(y.min()), int(x.max()) + 1, int(y.max()) + 1
    width, height = right - left, bottom - top
    if min(width, height) < 12:
        raise ReferencePlacementError("Gør masken bredere, så modellen kan danne en overgang omkring referencen.")
    reference_alpha = reference.getchannel("A")
    bounds = reference_alpha.getbbox()
    if not bounds:
        raise ReferencePlacementError("Referencen er helt gennemsigtig.")
    has_matte = reference_alpha.getextrema()[0] < 255
    reference = reference.crop(bounds)
    ratio = min(width * .67 / reference.width, height * .67 / reference.height)
    size = tuple(max(1, round(length * ratio)) for length in reference.size)
    # Resize premultiplied RGBA so invisible background RGB cannot tint fine edges.
    subject = reference.convert("RGBa").resize(size, Image.Resampling.LANCZOS).convert("RGBA")
    alpha = np.asarray(subject.getchannel("A")).copy() if has_matte else _opaque_reference_feather(*size, np)
    x = left + (width - subject.width) // 2
    y = top + (height - subject.height) // 2
    subject_frame = np.s_[y:y + subject.height, x:x + subject.width]
    selection_frame = np.s_[top:bottom, left:right]
    alpha[~region[subject_frame]] = 0
    if np.count_nonzero(alpha >= 4) < 4:
        raise ReferencePlacementError("Referencen rammer næsten ingen maskerede pixels. Tegn en mere sammenhængende maske.")

    foreground = np.asarray(subject.convert("RGB"))
    pristine = rgb[selection_frame].copy()
    feather_radius = max(.65, min(3.0, min(width, height) * .045))
    feather = _selection_feather(region[selection_frame], feather_radius, np, Image, ImageFilter)
    # Generate the complete backing before placing the reference. Conditioning
    # MI-GAN on a reference core can extend the subject's color beyond its matte.
    return rgb, region, Placement(selection_frame, subject_frame, pristine, feather, foreground, alpha)


def _blend_in_place(background, foreground, alpha, np):
    opaque = alpha == 255
    background[opaque] = foreground[opaque]
    soft = (alpha > 0) & ~opaque
    if not np.any(soft):
        return
    srgb = np.arange(256, dtype=np.float32) / 255.0
    decode = np.where(srgb <= .04045, srgb / 12.92, ((srgb + .055) / 1.055) ** 2.4)
    opacity = alpha[soft, None].astype(np.float32) / 255.0
    linear = decode[background[soft]] * (1.0 - opacity) + decode[foreground[soft]] * opacity
    encoded = np.where(linear <= .0031308, linear * 12.92, 1.055 * linear ** (1.0 / 2.4) - .055)
    background[soft] = np.rint(np.clip(encoded, 0.0, 1.0) * 255.0).astype(np.uint8)


def compose_reference(generated_rgb, placement, np):
    """Restore the reference matte over generated pixels and feather inside the selection."""
    _blend_in_place(generated_rgb[placement.subject], placement.reference, placement.alpha, np)
    selected = generated_rgb[placement.selection]
    opaque = placement.feather == 255
    blended = placement.pristine.copy()
    _blend_in_place(blended, selected, placement.feather, np)
    selected[~opaque] = blended[~opaque]
    return generated_rgb
