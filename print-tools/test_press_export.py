#!/usr/bin/env python3
"""Local synthetic verification. Supply one installed CMYK print ICC profile."""

import hashlib
import io
import json
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path
from xml.etree import ElementTree

from PIL import Image, ImageCms, ImageDraw
from pdf_oxide import PdfDocument
from pypdf import PdfReader, PdfWriter
from pypdf.generic import NameObject

from press_export import VALIDATOR_VERSION, check_pdfx, points


WORKER = Path(__file__).with_name("press_export.py")
GEOMETRY = {"trimWidthMm": 60, "trimHeightMm": 44.76, "bleedMm": .48, "dpi": 100}


def fixture(target, wrong_size=False):
    with zipfile.ZipFile(target, "x") as archive:
        pages = []
        for i in range(1, 3):
            name = f"Side-{i:03d}.png"
            pages.append({"file": name, **GEOMETRY})
            image = Image.new("RGB", (230 if wrong_size else 240, 180), "#f8f2e3")
            drawing = ImageDraw.Draw(image)
            for n, color in enumerate(("white", "black", "#bc291e", "#27a29a", "#356f85", "#cbb345")):
                x, y = (n % 3) * 80, (n // 3) * 90
                drawing.rectangle((x, y, x + 79, y + 89), fill=color)
            drawing.text((5, 5), f"PDF/X-4 TEST {i}", fill="black")
            content = io.BytesIO()
            image.save(content, "PNG", dpi=(100, 100))
            archive.writestr(name, content.getvalue())
        archive.writestr("trykgrundlag.json", json.dumps({
            "schemaVersion": 1, "process": "RGB", "title": "Farveprøve & ÆØÅ", "pages": pages,
        }))


def worker(source, target, profile, kind, expected_pass=True):
    result = subprocess.run(
        [sys.executable, "-X", "utf8", str(WORKER), "--input", str(source), "--output", str(target),
         "--icc", str(profile), "--format", kind],
        capture_output=True, encoding="utf-8", check=False,
    )
    assert (result.returncode == 0) == expected_pass, result.stderr or result.stdout
    return json.loads(result.stdout) if expected_pass else result.stderr


def check_outputs(pdf, plain, tiff_zip, profile_bytes):
    x4 = PdfReader(pdf, strict=True)
    ordinary = PdfReader(plain, strict=True)
    assert x4.pdf_header == "%PDF-1.6" and not x4.is_encrypted
    assert len(x4.pages) == len(ordinary.pages) == 2
    assert len(x4.trailer["/ID"]) == 2
    assert "/OutputIntents" not in ordinary.root_object
    assert x4.metadata.title == "Farveprøve & ÆØÅ" and x4.metadata["/Trapped"] == "/False"
    xmp = ElementTree.fromstring(x4.root_object["/Metadata"].get_data())
    assert xmp.findtext(".//{http://www.npes.org/pdfx/ns/id/}GTS_PDFXVersion") == "PDF/X-4"
    intents = x4.root_object["/OutputIntents"]
    assert len(intents) == 1 and intents[0]["/S"] == "/GTS_PDFX"
    output_profile = intents[0]["/DestOutputProfile"]
    assert output_profile["/N"] == 4 and output_profile.get_data() == profile_bytes
    with zipfile.ZipFile(tiff_zip) as zipped:
        assert zipped.testzip() is None
        data = json.loads(zipped.read("trykgrundlag.json"))
        assert data["process"] == "CMYK" and len(data["pages"]) == 2
        for page, ordinary_page, record in zip(x4.pages, ordinary.pages, data["pages"], strict=True):
            assert {key: record[key] for key in GEOMETRY} == GEOMETRY
            image = page["/Resources"]["/XObject"]["/PageImage"]
            plain_image = ordinary_page["/Resources"]["/XObject"]["/PageImage"]
            assert image["/ColorSpace"] == "/DeviceCMYK"
            assert plain_image["/ColorSpace"][0] == "/ICCBased"
            assert plain_image["/ColorSpace"][1].get_object().get_data() == profile_bytes
            assert "/Font" not in page["/Resources"] and "/Annots" not in page
            assert abs(float(page.trimbox.width) - points(60)) < .00001
            assert abs(float(page.trimbox.height) - points(44.76)) < .00001
            assert abs(float(page.bleedbox.width) - points(60.96)) < .00001
            assert abs(float(page.bleedbox.height) - points(45.72)) < .00001
            with Image.open(io.BytesIO(zipped.read(record["file"]))) as output:
                assert output.mode == "CMYK" and output.size == (240, 180)
                assert output.info["icc_profile"] == profile_bytes
                assert output.info["dpi"] == (100, 100)
                assert output.tobytes() == image.get_data() == plain_image.get_data()


def main(profile):
    profile_bytes = profile.read_bytes()
    with tempfile.TemporaryDirectory() as work:
        directory = Path(work)
        source = directory / "Bog.zip"
        fixture(source)
        original = hashlib.sha256(source.read_bytes()).hexdigest()
        pdf, ordinary, tiffs = [directory / name for name in ("bog-x4.pdf", "bog-cmyk.pdf", "bog-tiff.zip")]
        results = {
            kind: worker(source, output, profile, kind)
            for kind, output in (("pdfx4", pdf), ("cmyk-pdf", ordinary), ("cmyk-tiff", tiffs))
        }
        sha = hashlib.sha256(pdf.read_bytes()).hexdigest()
        assert results["pdfx4"]["validator"] == {"name": "PDF Oxide", "version": VALIDATOR_VERSION, "sha256": sha, "pass": True}
        assert results["pdfx4"]["sha256"] == sha
        check_outputs(pdf, ordinary, tiffs, profile_bytes)
        independent = PdfDocument(str(pdf)).validate_pdf_x("4")
        assert independent["valid"] is True and not independent["errors"]

        rejected = directory / "mangler-output-intent.pdf"
        broken = PdfWriter(clone_from=pdf)
        del broken.root_object[NameObject("/OutputIntents")]
        broken.write(rejected)
        missing = PdfDocument(str(rejected)).validate_pdf_x("4")
        assert missing["valid"] is False
        assert any("intent" in str(issue).lower() for issue in missing["errors"])
        try:
            check_pdfx(rejected)
        except ValueError:
            pass
        else:
            raise AssertionError("PDF/X-4 output gate accepted a failed file.")

        wrong_size = directory / "fejl-pixelmål.zip"
        fixture(wrong_size, wrong_size=True)
        unresolved = directory / "må-ikke-eksistere.pdf"
        assert "pixelmål" in worker(wrong_size, unresolved, profile, "pdfx4", expected_pass=False)
        assert not unresolved.exists()
        wrong_icc = directory / "rgb.icc"
        wrong_icc.write_bytes(ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes())
        assert "farverum" in worker(source, unresolved, wrong_icc, "pdfx4", expected_pass=False)
        assert not unresolved.exists()
        worker(source, pdf, profile, "pdfx4", expected_pass=False)
        assert sha == hashlib.sha256(pdf.read_bytes()).hexdigest()
        assert original == hashlib.sha256(source.read_bytes()).hexdigest()
        return {
            "worker": results["pdfx4"],
            "independent": independent,
            "negativeValidator": missing,
            "verified": ["XMP and exact CMYK output intent", "all output digests",
                         "two pages with trim and bleed", "TIFF/PDF CMYK channel equality",
                         "rejected inaccurate pixel dimensions and invalid ICC",
                         "original and existing output unchanged"],
        }


if __name__ == "__main__":
    print(json.dumps(main(Path(sys.argv[1])), ensure_ascii=False))
