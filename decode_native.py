"""Glassline's local RAW and HEIF decoder. Input files are never modified."""

import io
import json
import os
from pathlib import Path
import re
import sys

installed = Path(os.environ.get("GLASSLINE_NATIVE_PACKAGES", Path(__file__).with_name("native-packages")))
if installed.is_dir():
    sys.path.insert(0, str(installed))

MAX_PIXELS = 72_000_000
MAX_SIDE = 16_000
DATE_PATTERN = re.compile(r"^\d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2}$")
HEIF_BRANDS = {b"heic", b"heix", b"hevc", b"hevx", b"heim", b"heis", b"hevm", b"hevs"}


class DecodeError(Exception):
    """Input that the installed decoder cannot use."""


def version_string(value):
    return ".".join(map(str, value)) if isinstance(value, tuple) else str(value)


def probe():
    status = {}
    try:
        import rawpy
        import PIL
        status["raw"] = {"available": True, "decoder": "LibRaw", "version": version_string(rawpy.libraw_version)}
    except (ImportError, OSError) as exc:
        status["raw"] = {"available": False, "error": str(exc)}
    try:
        import pillow_heif
        import PIL
        info = pillow_heif.libheif_info()
        available = any("hevc" in value.lower() for value in info.get("decoders", {}).values())
        status["heif"] = {"available": available, "decoder": "libheif", "version": version_string(info.get("libheif", "?"))}
        if not available:
            status["heif"]["error"] = "Den lokale libheif-installation mangler en HEVC-dekoder."
    except (ImportError, OSError) as exc:
        status["heif"] = {"available": False, "error": str(exc)}
    return status


def dimensions(width, height):
    if min(width, height) <= 0 or max(width, height) > MAX_SIDE or width * height > MAX_PIXELS:
        raise DecodeError("Billedet overskrider grænsen på 72 megapixel eller en side på 16.000 px.")


def safe_orientation(exif):
    orientation = exif.get(274, 1)
    if isinstance(orientation, (list, tuple)):
        orientation = orientation[0] if orientation else 1
    return int(orientation) if orientation in range(1, 9) else 1


def camera_metadata(exif):
    orientation = safe_orientation(exif)
    try:
        original_dates = exif.get_ifd(34665)
    except (KeyError, OSError, TypeError, ValueError):
        original_dates = {}
    dates = (original_dates.get(36867), original_dates.get(36868), exif.get(36867), exif.get(306))
    date = next((value for value in dates if isinstance(value, str) and DATE_PATTERN.match(value)), None)
    result = {"sourceOrientation": orientation, "date": date, "gps": None, "hasGPS": bool(exif.get(34853))}
    if result["hasGPS"]:
        try:
            gps = exif.get_ifd(34853)
            latitude = coordinate(gps[2], gps[1])
            longitude = coordinate(gps[4], gps[3])
            if abs(latitude) <= 90 and abs(longitude) <= 180:
                result["gps"] = {"latitude": latitude, "longitude": longitude}
        except (KeyError, OSError, TypeError, ValueError, ZeroDivisionError):
            pass
    return result


def coordinate(value, direction):
    degrees, minutes, seconds = (float(part) for part in value)
    magnitude = degrees + minutes / 60 + seconds / 3600
    if isinstance(direction, bytes):
        direction = direction.decode("ascii")
    return -magnitude if direction in ("S", "W") else magnitude


def raw_metadata(path):
    from PIL import Image
    try:
        # Some TIFF-based camera files contain valid IFD metadata even when
        # Pillow doesn't recognize their CFA image layout.
        with path.open("rb") as stream:
            if stream.read(4) in (b"II*\0", b"MM\0*"):
                stream.seek(0)
                exif = Image.Exif()
                exif.load_from_fp(stream)
                return camera_metadata(exif)
        with Image.open(path) as source:
            return camera_metadata(source.getexif())
    except (OSError, ValueError, SyntaxError, EOFError):
        return camera_metadata(Image.Exif())


def read_raw(path):
    import rawpy
    from PIL import Image

    try:
        with rawpy.imread(str(path)) as source:
            size = source.sizes
            width, height = int(size.width), int(size.height)
            dimensions(width, height)
            # LibRaw applies the actual camera orientation, black levels and
            # camera white balance during full-resolution demosaicing.
            rgb = source.postprocess(use_camera_wb=True, output_color=rawpy.ColorSpace.sRGB,
                                     output_bps=8, no_auto_bright=True)
            white = int(source.white_level)
            source_bits = white.bit_length() if white > 0 else None
            flip = int(size.flip)
    except rawpy.LibRawError as exc:
        raise DecodeError("LibRaw genkendte ikke RAW-filen eller denne kameravariant.") from exc
    image = Image.fromarray(rgb)
    result = raw_metadata(path)
    if result["sourceOrientation"] == 1:
        result["sourceOrientation"] = {3: 3, 5: 8, 6: 6}.get(flip, 1)
    result.update({
        "decoder": "LibRaw", "decoderVersion": version_string(rawpy.libraw_version),
        "sourceWidth": width, "sourceHeight": height, "sourceBitDepth": source_bits,
        "libRawFlip": flip, "orientationApplied": flip in (3, 5, 6),
        "colorConversion": "LibRaw → sRGB",
    })
    return image, result


def assert_heif_brand(path):
    with path.open("rb") as stream:
        prefix = stream.read(4096)
    if len(prefix) < 16 or prefix[4:8] != b"ftyp":
        raise DecodeError("Filen indeholder ikke en genkendelig HEIF-container.")
    size = int.from_bytes(prefix[:4], "big")
    if size < 16:
        raise DecodeError("HEIF-filens formatheader er beskadiget.")
    brands = {prefix[8:12], *(prefix[at:at+4] for at in range(16, min(size, len(prefix)) - 3, 4))}
    if not brands & HEIF_BRANDS and (brands & {b"avif", b"avis"} or not brands & {b"mif1", b"msf1"}):
        raise DecodeError("Filen er ikke en understøttet HEIF/HEIC-container.")


def color_nclx(image, nclx):
    """Convert supported SDR NCLX profiles in strips to cap working memory."""
    import numpy as np
    from PIL import Image

    primary = int(nclx.get("color_primaries", 2))
    transfer = int(nclx.get("transfer_characteristics", 2))
    if transfer in (16, 18):
        raise DecodeError("HEIF med PQ- eller HLG-HDR kræver en HDR-arbejdsgang. Denne version importerer SDR.")
    if primary in (1, 2) and transfer in (2, 13):
        return image, "sRGB" if primary == 1 and transfer == 13 else "sRGB antaget"
    matrices = {
        1: ((1, 0, 0), (0, 1, 0), (0, 0, 1)),
        2: ((1, 0, 0), (0, 1, 0), (0, 0, 1)),
        9: ((1.66049, -.58764, -.07285), (-.12455, 1.1329, -.00835), (-.01815, -.10058, 1.11873)),
        12: ((1.22494, -.22494, 0), (-.04206, 1.04206, 0), (-.01964, -.07864, 1.09827)),
    }
    if primary not in matrices or transfer not in (1, 2, 4, 5, 6, 8, 13, 14, 15):
        raise DecodeError("HEIF-filens farveprofil kan ikke konverteres sikkert til sRGB.")
    ramp = np.arange(256, dtype=np.float32) / 255
    if transfer in (2, 13):
        linear = np.where(ramp <= .04045, ramp / 12.92, ((ramp+.055)/1.055)**2.4)
    elif transfer in (1, 6, 14, 15):
        linear = np.where(ramp < .081, ramp/4.5, ((ramp+.099)/1.099)**(1/.45))
    elif transfer in (4, 5):
        linear = ramp ** (2.2 if transfer == 4 else 2.8)
    else:
        linear = ramp
    matrix = np.asarray(matrices[primary], dtype=np.float32)
    alpha = image.getchannel("A") if "A" in image.getbands() else None
    result = Image.new("RGB", image.size)
    for top in range(0, image.height, 128):
        region = image.crop((0, top, image.width, min(top+128, image.height))).convert("RGB")
        values = np.clip(linear[np.asarray(region)] @ matrix.T, 0, 1)
        values = np.where(values <= .0031308, values*12.92, 1.055*values**(1/2.4)-.055)
        result.paste(Image.fromarray((values*255 + .5).astype("uint8")), (0, top))
    if alpha is not None:
        result.putalpha(alpha)
    return result, "NCLX → sRGB"


def color_heif(image, info):
    from PIL import ImageCms

    if info.get("nclx_profile", {}).get("transfer_characteristics") in (16, 18):
        raise DecodeError("HEIF med PQ- eller HLG-HDR kræver en HDR-arbejdsgang. Denne version importerer SDR.")
    profile = info.get("icc_profile")
    if not profile:
        return color_nclx(image, info.get("nclx_profile", {}))
    try:
        alpha = image.getchannel("A") if "A" in image.getbands() else None
        source = ImageCms.getOpenProfile(io.BytesIO(profile))
        converted = ImageCms.profileToProfile(image.convert("RGB"), source, ImageCms.createProfile("sRGB"), outputMode="RGB")
        if alpha is not None:
            converted.putalpha(alpha)
        return converted, "ICC → sRGB"
    except (ImageCms.PyCMSError, OSError, ValueError) as exc:
        raise DecodeError("HEIF-filens indlejrede ICC-profil kunne ikke konverteres til sRGB.") from exc


def read_heif(path):
    import pillow_heif
    from PIL import Image

    assert_heif_brand(path)
    pillow_heif.options.THUMBNAILS = False
    pillow_heif.options.DEPTH_IMAGES = False
    pillow_heif.options.AUX_IMAGES = False
    try:
        source = pillow_heif.open_heif(path, convert_hdr_to_8bit=True)
        width, height = source.size
        dimensions(width, height)
        info = source.info
        exif = Image.Exif()
        try:
            if info.get("exif"):
                exif.load(info["exif"])
        except (OSError, ValueError, SyntaxError):
            pass
        # libheif applies the container's irot/imir transform. HEIF EXIF
        # orientation is informational and must not rotate pixels a second time.
        image, color_conversion = color_heif(source.to_pillow(), info)
    except (OSError, ValueError, SyntaxError) as exc:
        raise DecodeError("libheif kunne ikke åbne HEIF-filen. Filen kan være beskadiget eller bruge en anden codec.") from exc
    result = camera_metadata(exif)
    result.update({
        "decoder": "libheif", "decoderVersion": version_string(pillow_heif.libheif_info().get("libheif", "?")),
        "sourceWidth": width, "sourceHeight": height, "sourceBitDepth": info.get("bit_depth"),
        "colorConversion": color_conversion, "alpha": "A" in image.getbands(), "primaryImage": True,
    })
    return image, result


def decode(mode, infile, outfile, metafile):
    from PIL import Image, ImageCms

    Image.MAX_IMAGE_PIXELS = MAX_PIXELS
    image, details = (read_raw if mode == "raw" else read_heif)(infile)
    dimensions(*image.size)
    details.update({"width": image.width, "height": image.height, "nativeFormat": mode, "workingBitDepth": 8,
                    "orientation": 1, "colorSpace": "sRGB"})
    # Keep original metadata separately. The proxy embeds only a standard
    # sRGB profile and optional safe capture date for JPEG's opt-in export.
    proxy_exif = Image.Exif()
    if details["date"]:
        proxy_exif[306] = details["date"]
    profile = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
    image.save(outfile, "PNG", compress_level=2, icc_profile=profile, exif=proxy_exif)
    metafile.write_text(json.dumps(details, ensure_ascii=False, allow_nan=False), encoding="utf-8")


def main(argv):
    if argv == ["--probe"]:
        print(json.dumps(probe(), ensure_ascii=True))
        return 0
    if len(argv) != 4 or argv[0] not in ("raw", "heif"):
        return failure("invalid", "Brug --probe, eller codec input output metadata.", 64)
    try:
        decode(argv[0], *(Path(path) for path in argv[1:]))
    except (ImportError, OSError):
        return failure("unavailable", "Den lokale billeddekoder er ikke tilgængelig. Kontrollér Python og billeddekoderne.", 69)
    except DecodeError as exc:
        return failure("invalid", str(exc), 65)
    except (ValueError, SyntaxError, MemoryError):
        return failure("invalid", "Filen kunne ikke dekodes lokalt.", 65)
    return 0


def failure(kind, message, code):
    print(json.dumps({"kind": kind, "message": message}, ensure_ascii=False), file=sys.stderr)
    return code


if __name__ == "__main__":
    for stream in (sys.stderr, sys.stdout):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    sys.exit(main(sys.argv[1:]))
