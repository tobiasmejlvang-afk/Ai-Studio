"""Reproduce synthetic uncompressed CFA DNG and HEVC HEIF fixtures."""

import os
from pathlib import Path
import struct
import sys

root = Path(__file__).resolve().parents[1]
site = Path(os.environ.get("GLASSLINE_NATIVE_PACKAGES", root / "native-packages"))
if site.is_dir():
    sys.path.insert(0, str(site))
from PIL import Image, ImageCms, ImageDraw
import pillow_heif

output = Path(__file__).with_name("fixtures")
output.mkdir(exist_ok=True)


def dng(path):
    width, height = 420, 280
    fields = {}

    def field(tag, kind, value):
        primitive = {1:"B", 2:"B", 3:"H", 4:"I", 5:"I", 10:"i"}[kind]
        if isinstance(value, str):
            value = value.encode("ascii") + b"\0"
        count = len(value) // 2 if kind in (5, 10) else len(value)
        fields[tag] = (kind, count, struct.pack("<" + primitive*len(value), *value))

    field(254, 4, (0,))
    field(256, 4, (width,))
    field(257, 4, (height,))
    field(258, 3, (16,))
    field(259, 3, (1,))
    field(262, 3, (32803,))
    field(271, 2, "Glassline")
    field(272, 2, "Synthetic Bayer")
    field(273, 4, (0,))
    field(274, 3, (6,))
    field(277, 3, (1,))
    field(278, 4, (height,))
    field(279, 4, (width * height * 2,))
    field(284, 3, (1,))
    field(306, 2, "2026:12:06 10:11:12")
    field(33421, 3, (2, 2))
    field(33422, 1, (0, 1, 1, 2))
    field(50706, 1, (1, 4, 0, 0))
    field(50707, 1, (1, 1, 0, 0))
    field(50708, 2, "Glassline Synthetic Bayer")
    field(50710, 1, (0, 1, 2))
    field(50711, 3, (1,))
    field(50713, 3, (1, 1))
    field(50714, 3, (64,))
    field(50717, 4, (4095,))
    field(50718, 5, (1, 1, 1, 1))
    field(50719, 4, (0, 0))
    field(50720, 4, (width, height))
    xyz_to_rgb = (3240454, -1537138, -498531, -969266, 1876011, 41556, 55643, -204026, 1057225)
    field(50721, 10, tuple(part for term in xyz_to_rgb for part in (term, 1000000)))
    field(50728, 5, (1, 1, 1, 1, 1, 1))
    field(50778, 3, (21,))
    field(50829, 4, (0, 0, height, width))
    entries = bytearray()
    extra = bytearray()
    strip_at = 0
    start = 8 + 2 + len(fields)*12 + 4
    for tag, (kind, count, data) in sorted(fields.items()):
        entries.extend(struct.pack("<HHI", tag, kind, count))
        if tag == 273:
            strip_at = len(entries)
        if len(data) <= 4:
            entries.extend(data.ljust(4, b"\0"))
        else:
            entries.extend(struct.pack("<I", start+len(extra)))
            extra.extend(data)
            if len(extra) % 2:
                extra.append(0)
    struct.pack_into("<I", entries, strip_at, start+len(extra))
    samples = bytearray()
    colors = [(3650, 300, 180), (260, 3330, 260), (140, 370, 3400), (2820, 2450, 490)]
    for y in range(height):
        for x in range(width):
            index = (x >= width // 2) + 2*(y >= height // 2)
            channel = ((0,1),(1,2))[y % 2][x % 2]
            gradient = (x + y) // 5
            value = colors[index][channel] + gradient
            samples.extend(struct.pack("<H", value))
    path.write_bytes(b"II*\0\x08\0\0\0" + struct.pack("<H", len(fields)) + entries + b"\0"*4 + extra + samples)


def heif(path):
    # Save a horizontal 144×96 image with orientation 6. pillow-heif's
    # encoder writes a container orientation that must be applied once.
    image = Image.new("RGBA", (144, 96), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    draw.rectangle((3, 5, 58, 90), fill=(240, 132, 32, 255))
    draw.rectangle((70, 5, 133, 90), fill=(30, 62, 234, 176))
    exif = Image.Exif()
    exif[274] = 6
    exif[306] = "2026:12:06 11:22:33"
    srgb = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
    pillow_heif.from_pillow(image).save(path, quality=91, exif=exif.tobytes(), icc_profile=srgb)


dng(output / "native-sensor.dng")
heif(output / "native-portrait.heic")
