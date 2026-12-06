"""Verify physical codec output through the same command Glassline uses."""

import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
HELPER = ROOT / "decode_native.py"
FIXTURES = ROOT / "tests" / "fixtures"


class NativeDecoderTest(unittest.TestCase):
    def decode(self, kind, source, folder):
        outfile = folder / "pixels.png"
        metadata = folder / "metadata.json"
        before = hashlib.sha256(source.read_bytes()).digest()
        completed = subprocess.run([sys.executable, HELPER, kind, source, outfile, metadata],
                                   capture_output=True, encoding="utf-8", check=True)
        self.assertEqual(completed.stderr, "")
        self.assertEqual(hashlib.sha256(source.read_bytes()).digest(), before)
        return Image.open(outfile), json.loads(metadata.read_text(encoding="utf-8"))

    def test_raw_mosaic_dimensions_orientation_and_content(self):
        with tempfile.TemporaryDirectory() as temp:
            image, meta = self.decode("raw", FIXTURES / "native-sensor.dng", Path(temp))
            with image:
                self.assertEqual(image.size, (280, 420))
                self.assertEqual(image.mode, "RGB")
                b = image.getpixel((50, 70))
                r = image.getpixel((220, 70))
                g = image.getpixel((220, 360))
                self.assertGreater(b[2], max(b[:2]) + 50)
                self.assertGreater(r[0], max(r[1:]) + 50)
                self.assertGreater(g[1], max(g[0], g[2]) + 50)
                self.assertIn("icc_profile", image.info)
                self.assertEqual(image.getexif().get(306), "2026:12:06 10:11:12")
            self.assertEqual(meta["decoder"], "LibRaw")
            self.assertEqual(meta["libRawFlip"], 6)
            self.assertEqual(meta["sourceOrientation"], 6)
            self.assertEqual(meta["sourceBitDepth"], 12)

    def test_heif_orientation_icc_and_alpha(self):
        with tempfile.TemporaryDirectory() as temp:
            image, meta = self.decode("heif", FIXTURES / "native-portrait.heic", Path(temp))
            with image:
                self.assertEqual(image.size, (96, 144))
                self.assertEqual(image.mode, "RGBA")
                orange = image.getpixel((48, 26))
                blue = image.getpixel((48, 105))
                self.assertGreater(orange[0], orange[2] + 100)
                self.assertGreater(blue[2], blue[0] + 100)
                self.assertEqual(image.getpixel((0, 0))[3], 0)
                self.assertGreaterEqual(orange[3], 254)
                self.assertAlmostEqual(blue[3], 176, delta=3)
                self.assertIn("icc_profile", image.info)
                self.assertEqual(image.getexif().get(306), "2026:12:06 11:22:33")
            self.assertEqual(meta["decoder"], "libheif")
            self.assertEqual(meta["colorConversion"], "ICC → sRGB")
            self.assertEqual(meta["sourceOrientation"], 6)

    def test_fake_heic_is_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            source = folder / "invalid.heic"
            source.write_bytes(b"not an HEIF image")
            completed = subprocess.run([sys.executable, HELPER, "heif", source, folder / "pixels.png", folder / "metadata.json"],
                                       capture_output=True, encoding="utf-8")
            self.assertEqual(completed.returncode, 65)
            self.assertEqual(json.loads(completed.stderr)["kind"], "invalid")
            self.assertFalse((folder / "pixels.png").exists())


if __name__ == "__main__":
    unittest.main()
