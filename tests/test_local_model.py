"""Verify the bundled learned model and all three local modes with synthetic imagery."""

import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


MODEL_ROOT = Path(__file__).resolve().parents[1] / "local-model"
if (MODEL_ROOT / "runtime").is_dir():
    sys.path.insert(0, str(MODEL_ROOT / "runtime"))

import numpy as np
from PIL import Image, ImageDraw


class LocalModelTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.path = Path(self.directory.name)
        x, y = np.meshgrid(np.arange(256), np.arange(192))
        photo = np.stack((130 - y // 6, 185 - y // 4, 195 + x // 9), axis=2).astype(np.uint8)
        self.scene = Image.fromarray(photo).convert("RGBA")
        layer = ImageDraw.Draw(self.scene)
        layer.polygon(((0, 153), (65, 77), (89, 113), (119, 53), (197, 149), (255, 96), (255, 191), (0, 191)), fill="#5b7a56")
        layer.rectangle((0, 151, 255, 191), fill="#567f80")
        layer.rectangle((114, 100, 145, 127), fill="#e32044")
        self.mask = Image.new("L", self.scene.size)
        ImageDraw.Draw(self.mask).rectangle((105, 91, 156, 136), fill=255)

    def cli(self, *arguments):
        process = subprocess.run(
            [sys.executable, "-B", str(MODEL_ROOT / "infer.py"), *arguments],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            encoding="utf-8",
            timeout=180,
            check=False,
        )
        return process, [json.loads(line) for line in process.stdout.splitlines()]

    def render(self, mode, source, mask, reference=None):
        source.save(self.path / "original.png")
        mask.save(self.path / "selection.png")
        original_bytes = (self.path / "original.png").read_bytes()
        arguments = [
            "--input", str(self.path / "original.png"),
            "--mask", str(self.path / "selection.png"),
            "--output", str(self.path / "generated.png"),
            "--mode", mode,
        ]
        if reference is not None:
            reference.save(self.path / "reference.png")
            arguments += ["--reference", str(self.path / "reference.png")]
        process, events = self.cli(*arguments)
        self.assertEqual(process.returncode, 0, (process.stderr, events))
        self.assertEqual(events[-1]["stage"], "done")
        self.assertEqual(events[-1]["engine"], "MI-GAN")
        self.assertEqual(events[-1]["device"], "CPU")
        self.assertGreater(events[-1]["inferenceMs"], 0)
        result = np.asarray(Image.open(self.path / "generated.png").convert("RGBA"))
        original = np.asarray(source)
        changed_mask = np.asarray(mask) != 0
        self.assertEqual(result.shape, original.shape)
        self.assertTrue(np.array_equal(result[~changed_mask], original[~changed_mask]))
        self.assertEqual(hashlib.sha256((self.path / "original.png").read_bytes()).digest(), hashlib.sha256(original_bytes).digest())
        self.assertGreater(np.count_nonzero(np.any(result[changed_mask] != original[changed_mask], axis=1)), 40)
        print(f"{mode}: CPU-inferens {events[-1]['inferenceMs']} ms, resultat {source.width} × {source.height} px", flush=True)
        return result

    def test_probe_verifies_trained_model(self):
        process, events = self.cli("--probe")
        self.assertEqual(process.returncode, 0)
        self.assertTrue(events[-1]["ready"], events)
        self.assertEqual(events[-1]["modes"], ["remove", "extend", "replace"])
        self.assertEqual(events[-1]["replacement"], "reference")
        self.assertEqual(events[-1]["modelSha256"], "6f1f3530a1a2324b19752018ce756088b07973cda8d7d890034ace5c8a48c40b")

    def test_remove_preserves_pixels_outside_selection(self):
        result = self.render("remove", self.scene, self.mask)
        former_object = result[100:128, 114:146, :3]
        self.assertLess(float((former_object[..., 0] > 170).mean()), .05)

    def test_outpaint_transparent_margin(self):
        expanded = Image.new("RGBA", (290, 216))
        expanded.paste(self.scene, (17, 12))
        mask = Image.new("L", expanded.size, 255)
        ImageDraw.Draw(mask).rectangle((17, 12, 272, 203), fill=0)
        result = self.render("extend", expanded, mask)
        generated = result[np.asarray(mask) == 255]
        self.assertTrue(np.all(generated[:, 3] == 255))
        self.assertGreater(np.unique(generated[:, :3], axis=0).shape[0], 20)

    def test_replacement_uses_reference_and_generates_transition(self):
        ref = Image.new("RGBA", (22, 22))
        ImageDraw.Draw(ref).ellipse((1, 1, 20, 20), fill=(18, 220, 32, 255))
        result = self.render("replace", self.scene, self.mask, reference=ref)
        self.assertEqual(result[113, 130].tolist(), [18, 220, 32, 255])
        self.assertGreater(np.count_nonzero(np.any(result[92:96, 106:154] != np.asarray(self.scene)[92:96, 106:154], axis=2)), 30)


if __name__ == "__main__":
    unittest.main(verbosity=2)
