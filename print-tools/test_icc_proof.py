#!/usr/bin/env python3
"""Reopen the ICC farveprøve and independently check ink coverage."""

import argparse
import base64
import hashlib
import io
import json
import math
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from PIL import Image, ImageCms, ImageDraw


WORKER = Path(__file__).with_name("press_export.py")
WIDTH, HEIGHT, BLEED, DPI = 70, 50, 3, 300
TAC_LIMIT = 175


def fixture(target, dpi=DPI, count=1):
    size = tuple(math.floor((axis + 2 * BLEED) * dpi / 25.4 + .5) for axis in (WIDTH, HEIGHT))
    with Image.new("RGB", size, "#f7e9d8") as image, io.BytesIO() as data:
        draw = ImageDraw.Draw(image)
        patch_width = size[0] // 4
        colors = ["#1d0b32", "#112725", "#00f5a9", "#f200b7", "#156aff", "#dbd224", "#c5e0e1", "#ffffff"]
        for index, color in enumerate(colors):
            x = index % 4 * patch_width
            y = index // 4 * size[1] // 2
            draw.rectangle((x, y, x + patch_width, y + size[1] // 2), fill=color)
        image.save(data, format="PNG", dpi=(dpi, dpi))
        png = data.getvalue()
    pages = []
    with zipfile.ZipFile(target, "x") as archive:
        for index in range(count):
            name = f"Side-{index + 1:02d}.png"
            pages.append({"file": name, "trimWidthMm": WIDTH, "trimHeightMm": HEIGHT, "bleedMm": BLEED, "dpi": dpi})
            archive.writestr(name, png)
        archive.writestr("trykgrundlag.json", json.dumps({
            "schemaVersion": 1, "process": "RGB", "title": "Bisse · syntetisk farveprøve", "pages": pages,
        }))
    return png, size


def worker(source, target, profile, format, *args):
    return subprocess.run([
        sys.executable, "-X", "utf8", str(WORKER), "--input", str(source), "--output", str(target),
        "--icc", str(profile), "--format", format, *args,
    ], capture_output=True, encoding="utf-8", check=False)


def verify(proof, source_png, size, tiff_zip, profile):
    assert proof["profile"] and proof["profileSha256"] == hashlib.sha256(profile.read_bytes()).hexdigest()
    assert [proof["width"], proof["height"]] == list(size)
    assert proof["dpi"] == DPI and proof["previewColorSpace"] == "sRGB"
    pixels = base64.b64decode(proof["pngBase64"], validate=True)
    with Image.open(io.BytesIO(pixels)) as image, Image.open(io.BytesIO(source_png)) as original:
        assert image.mode == "RGB" and image.size == size
        assert all(math.isclose(value, DPI, abs_tol=.01) for value in image.info["dpi"])
        profile_description = ImageCms.getProfileDescription(ImageCms.getOpenProfile(io.BytesIO(image.info["icc_profile"])))
        assert "srgb" in profile_description.lower()
        assert image.tobytes() != original.tobytes()
    with zipfile.ZipFile(tiff_zip) as zipped:
        name = next(item for item in zipped.namelist() if item.endswith(".tif"))
        with Image.open(io.BytesIO(zipped.read(name))) as image:
            assert image.mode == "CMYK" and image.info["icc_profile"] == profile.read_bytes()
            totals = [sum(pixel) * 100 / 255 for pixel in image.get_flattened_data()]
    stats = proof["stats"]
    assert stats["limit"] == TAC_LIMIT and stats["sampleCount"] == len(totals)
    assert math.isclose(stats["maximum"], max(totals))
    assert math.isclose(stats["mean"], sum(totals) / len(totals))
    assert stats["overLimitFraction"] == sum(value > TAC_LIMIT for value in totals) / len(totals)
    assert 0 < stats["overLimitFraction"] < 1
    return stats


def request_proof(server, source, profile, origin):
    icc = profile.read_bytes()
    req = Request(server + "/press-export", data=icc + source.read_bytes(), headers={
        "Origin": origin, "Content-Type": "application/octet-stream", "X-Bisse-Press": "1",
        "X-Bisse-Press-ICC-Length": str(len(icc)), "X-Bisse-Press-Format": "icc-proof",
        "X-Bisse-Press-Intent": "relative", "X-Bisse-Press-TAC-Limit": str(TAC_LIMIT),
    })
    with urlopen(req, timeout=135) as response:
        assert response.status == 200 and response.headers.get_content_type() == "application/json"
        return json.load(response)


def check(profile, server=None):
    with tempfile.TemporaryDirectory() as work:
        directory = Path(work)
        source = directory / "input.zip"
        png, size = fixture(source)
        proof_json, tiffs = [directory / name for name in ("prove.json", "sider.zip")]
        cli = worker(source, proof_json, profile, "icc-proof", "--tac-limit", str(TAC_LIMIT))
        assert cli.returncode == 0, cli.stderr or cli.stdout
        cmyk = worker(source, tiffs, profile, "cmyk-tiff")
        assert cmyk.returncode == 0, cmyk.stderr or cmyk.stdout
        proof = json.loads(proof_json.read_text(encoding="utf-8"))
        stats = verify(proof, png, size, tiffs, profile)

        rejected = directory / "afvist.json"
        multiple = directory / "fleresider.zip"
        fixture(multiple, count=2)
        assert worker(multiple, rejected, profile, "icc-proof").returncode != 0 and not rejected.exists()
        too_dense = directory / "høj-opløsning.zip"
        fixture(too_dense, dpi=301)
        assert worker(too_dense, rejected, profile, "icc-proof").returncode != 0 and not rejected.exists()
        oversized = directory / "stort-format.zip"
        with zipfile.ZipFile(source) as source_zip, zipfile.ZipFile(oversized, "x") as large_zip:
            manifest = json.loads(source_zip.read("trykgrundlag.json"))
            manifest["pages"][0].update(trimWidthMm=500, trimHeightMm=500)
            page = manifest["pages"][0]["file"]
            large_zip.writestr(page, source_zip.read(page))
            large_zip.writestr("trykgrundlag.json", json.dumps(manifest))
        too_large = worker(oversized, rejected, profile, "icc-proof")
        assert too_large.returncode != 0 and not rejected.exists() and "24 millioner" in too_large.stdout
        invalid_profile = directory / "ugyldig.icc"
        invalid_profile.write_bytes(b"not an ICC profile" * 12)
        assert worker(source, rejected, invalid_profile, "icc-proof").returncode != 0 and not rejected.exists()
        assert worker(source, rejected, profile, "icc-proof", "--tac-limit", "401").returncode != 0 and not rejected.exists()

        result = {"profile": proof["profile"], "pixels": size, "stats": stats,
                  "verified": ["tagged RGB proof differs from source and retains 300 ppi", "TAC matches every reopened CMYK-TIFF pixel",
                               "rejects multiple pages, excessive DPI, an oversized raster, invalid ICC and invalid ink limit"]}
        if server:
            with urlopen(server + "/press-export/status", timeout=65) as response:
                status = json.load(response)
            assert "icc-proof" in status["formats"] and status["proofMaxPixels"] == 24_000_000 and status["proofMaxPpi"] == DPI, status
            live = request_proof(server, source, profile, server)
            assert verify(live, png, size, tiffs, profile) == stats
            wrong_origin = Request(server + "/press-export", data=b"", headers={
                "Origin": "http://127.0.0.1:1", "Content-Type": "application/octet-stream", "X-Bisse-Press": "1",
            })
            try:
                urlopen(wrong_origin, timeout=30).close()
            except HTTPError as error:
                assert error.code == 403
            else:
                raise AssertionError("En anden oprindelse fik adgang til trykruten.")
            result["verified"] += ["local HTTP matches worker", "rejects wrong origin"]
        return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("profile", type=Path)
    parser.add_argument("--server")
    args = parser.parse_args()
    print(json.dumps(check(args.profile, args.server), ensure_ascii=True))
