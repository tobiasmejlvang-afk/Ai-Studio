"""Glassline's loopback CPU inference for the upstream MI-GAN ONNX pipeline."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import sys
import time


ROOT = Path(__file__).resolve().parent
MODEL = ROOT / "migan_pipeline_v2.onnx"
MODEL_SHA256 = "6f1f3530a1a2324b19752018ce756088b07973cda8d7d890034ace5c8a48c40b"
MODES = ("remove", "extend", "replace")
TRANSITIONS = ("studio", "natural", "previous")
MAX_PIXELS = 12_000_000
MAX_SIDE = 4096

if (ROOT / "runtime").is_dir():
    sys.path.insert(0, str(ROOT / "runtime"))


class ModelError(Exception):
    """An expected input or model setup problem."""


def emit(**payload):
    print(json.dumps(payload, ensure_ascii=True), flush=True)


def runtime():
    try:
        import numpy as np
        import onnxruntime as ort
        from PIL import Image, ImageOps
    except (ImportError, OSError) as exc:
        raise ModelError("MI-GAN kræver NumPy, Pillow og ONNX Runtime. Kør Installer-lokal-model.") from exc
    if "CPUExecutionProvider" not in ort.get_available_providers():
        raise ModelError("ONNX Runtime kan ikke starte sin CPU-backend.")
    if not MODEL.is_file():
        raise ModelError("Modelvægtene til MI-GAN mangler. Kør Installer-lokal-model.")
    with MODEL.open("rb") as file:
        if hashlib.file_digest(file, "sha256").hexdigest() != MODEL_SHA256:
            raise ModelError("Modelvægtene matcher ikke det verificerede MI-GAN-checksum.")
    return np, ort, Image, ImageOps


def open_raster(path, Image, ImageOps, *, png_only=False):
    with Image.open(path) as opened:
        if png_only and opened.format != "PNG":
            raise ModelError("Billedkopi og maske skal sendes som PNG.")
        if opened.format not in ("PNG", "JPEG", "WEBP"):
            raise ModelError("Vælg en reference som PNG, JPEG eller WebP.")
        width, height = opened.size
        if min(width, height) < 1 or max(width, height) > MAX_SIDE or width * height > MAX_PIXELS:
            raise ModelError("Billedet overskrider modellens grænse på 4096 px pr. side og 12 megapixel.")
        return ImageOps.exif_transpose(opened).convert("RGBA")


def place_reference(rgb, region, mask, reference, np, Image):
    box = mask.getbbox()
    left, top, right, bottom = box
    width, height = right - left, bottom - top
    if min(width, height) < 12:
        raise ModelError("Gør masken bredere for at anbringe et referencebillede og danne en overgang.")
    reference_box = reference.getchannel("A").getbbox()
    if not reference_box:
        raise ModelError("Referencen er helt gennemsigtig.")
    subject = reference.crop(reference_box)
    ratio = min(width * .67 / subject.width, height * .67 / subject.height)
    size = tuple(max(1, round(length * ratio)) for length in subject.size)
    subject = subject.resize(size, Image.Resampling.LANCZOS)
    x = left + (width - subject.width) // 2
    y = top + (height - subject.height) // 2
    alpha = np.asarray(subject.getchannel("A")).copy()
    frame = np.s_[y:y + subject.height, x:x + subject.width]
    alpha[~region[frame]] = 0
    protected = alpha >= 32
    if np.count_nonzero(protected) < 4:
        raise ModelError("Referencen rammer næsten ingen maskerede pixels. Tegn en mere sammenhængende maske.")
    # MI-GAN sees the reference pixels as known image context and generates around them.
    rgb[frame] = np.asarray(Image.composite(subject.convert("RGB"), Image.fromarray(rgb[frame]), Image.fromarray(alpha)))
    conditioned_hole = region.copy()
    conditioned_hole[frame] &= ~protected
    if np.count_nonzero(conditioned_hole) < 4:
        raise ModelError("Gør plads omkring referencen, så modellen kan danne en overgang.")
    return conditioned_hole


def run(options):
    emit(stage="check", progress=5)
    np, ort, Image, ImageOps = runtime()
    source = open_raster(options.input, Image, ImageOps, png_only=True)
    rgba_mask = open_raster(options.mask, Image, ImageOps, png_only=True)
    if source.size != rgba_mask.size or min(source.size) < 16:
        raise ModelError("Masken skal have billedets dimensioner. Billedet skal mindst være 16 × 16 px.")
    black = Image.new("RGB", rgba_mask.size)
    mask = Image.composite(rgba_mask.convert("RGB"), black, rgba_mask.getchannel("A")).convert("L")
    region = np.asarray(mask) > 0
    selected_count = int(np.count_nonzero(region))
    if not selected_count or selected_count > region.size - 16:
        raise ModelError("Maskér et område og lad mindst en lille del af billedet stå som kontekst.")
    rgb = np.asarray(source.convert("RGB")).copy()
    hole = region
    extension_plan = None
    placement = None
    natural = options.transition != "previous"
    studio = options.transition == "studio"
    has_matte = False
    if options.mode == "replace":
        if not options.reference:
            raise ModelError("Erstatning kræver en visuel reference.")
        reference = open_raster(options.reference, Image, ImageOps)
        has_matte = reference.getchannel("A").getextrema()[0] < 255
        if natural:
            from replace_transition import ReferencePlacementError, prepare_reference
            try:
                rgb, hole, placement = prepare_reference(rgb, region, reference, np, Image)
            except ReferencePlacementError as exc:
                raise ModelError(str(exc)) from exc
        else:
            hole = place_reference(rgb, region, mask, reference, np, Image)
    else:
        if options.reference:
            raise ModelError("En reference bruges kun ved erstatning.")
        if options.mode == "extend" and natural:
            from extend_transition import prepare_extension
            extension_plan = prepare_extension(source, mask)
            rgb = np.asarray(extension_plan.model_source.convert("RGB")).copy()
            hole = np.asarray(extension_plan.model_mask) > 0
    keep = np.where(hole, 0, 255).astype(np.uint8)
    rgb_tensor = np.ascontiguousarray(rgb.transpose(2, 0, 1)[None])
    mask_tensor = np.ascontiguousarray(keep[None, None])
    session_options = ort.SessionOptions()
    session_options.intra_op_num_threads = min(4, os.cpu_count() or 1)
    session_options.inter_op_num_threads = 1
    session_options.log_severity_level = 3
    emit(stage="load", progress=15)
    session = ort.InferenceSession(str(MODEL), sess_options=session_options, providers=["CPUExecutionProvider"])
    emit(stage="inference", progress=35)
    start = time.perf_counter()
    [rendered] = session.run(["result"], {"image": rgb_tensor, "mask": mask_tensor})
    latency = round((time.perf_counter() - start) * 1000)
    if rendered.dtype != np.uint8 or rendered.shape != rgb_tensor.shape:
        raise ModelError("MI-GAN returnerede et billede med uventede dimensioner.")
    emit(stage="composite", progress=85)
    synthesized = rendered[0].transpose(1, 2, 0)
    rgb[hole] = synthesized[hole]
    if placement is not None:
        from replace_transition import compose_reference
        if studio:
            from contact_shadow import apply_contact_shadow
            rgb = apply_contact_shadow(
                rgb, placement, np, has_matte=has_matte,
                strength=options.contact_shadow_strength, assume_surface=options.contact_shadow_surface,
            )
        rgb = compose_reference(rgb, placement, np)
    candidate = Image.fromarray(rgb).convert("RGBA")
    if extension_plan is not None:
        from extend_transition import finish_extension
        result = finish_extension(source, mask, candidate, extension_plan)
        if studio:
            from extend_detail import restore_extension_detail
            result = restore_extension_detail(source, mask, result, extension_plan)
    else:
        result = Image.composite(candidate, source, mask)
    result.save(options.output, format="PNG")
    emit(stage="done", progress=100, engine="MI-GAN", device="CPU", inferenceMs=latency)


def probe():
    status = {
        "ready": False,
        "engine": "MI-GAN",
        "device": "CPU",
        "modes": MODES,
        "replacement": "reference",
        "transitions": TRANSITIONS,
        "modelSha256": MODEL_SHA256,
        "maxPixels": MAX_PIXELS,
        "maxSide": MAX_SIDE,
    }
    try:
        _, ort, _, _ = runtime()
        status.update(ready=True, runtimeVersion=ort.__version__)
    except (ModelError, OSError) as exc:
        status["detail"] = str(exc)
    emit(**status)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--probe", action="store_true")
    parser.add_argument("--input", type=Path)
    parser.add_argument("--mask", type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--reference", type=Path)
    parser.add_argument("--mode", choices=MODES)
    parser.add_argument("--transition", choices=TRANSITIONS, default="studio")
    parser.add_argument("--contact-shadow-strength", type=float, default=1.0)
    parser.add_argument("--contact-shadow-surface", action="store_true")
    options = parser.parse_args()
    if options.probe:
        probe()
        return 0
    if not all((options.input, options.mask, options.output, options.mode)):
        parser.error("--input, --mask, --output and --mode are required")
    if not 0 <= options.contact_shadow_strength <= 1.5:
        parser.error("--contact-shadow-strength must be between 0 and 1.5")
    try:
        run(options)
        return 0
    except ModelError as exc:
        emit(stage="error", detail=str(exc))
        return 1
    except Exception as exc:
        # Give the server diagnostics without echoing paths to the user interface.
        print(f"{type(exc).__name__}: {exc}", file=sys.stderr, flush=True)
        emit(stage="error", detail="Det lokale MI-GAN-job kunne ikke gennemføres.")
        return 1


if __name__ == "__main__":
    sys.exit(main())
