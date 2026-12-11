#!/usr/bin/env python3
"""Local ICC conversion from the studio's raster print handoff."""

import argparse
import base64
import hashlib
import io
import json
import math
import re
import shutil
import sys
import tempfile
import zipfile
from datetime import datetime, timezone
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path
from xml.etree import ElementTree
from xml.sax.saxutils import escape


VALIDATOR_VERSION = "0.3.78"
PAGE_FIELDS = ("trimWidthMm", "trimHeightMm", "bleedMm", "dpi")
OUTPUT_FORMATS = ("cmyk-pdf", "cmyk-tiff", "pdfx4", "icc-proof")
MAX_PROFILE_BYTES = 16 * 1024 * 1024
MAX_MANIFEST_BYTES = 1 * 1024 * 1024
MIN_PROOF_DPI = 36
MAX_PROOF_DPI = 300
MAX_PROOF_PIXELS = 24_000_000


class PressExportError(ValueError):
    """En trykfejl med en dansk besked til brugerfladen."""


def dependencies():
    from PIL import Image, ImageCms
    from pypdf import PdfWriter

    return Image, ImageCms, PdfWriter


def validator():
    from pdf_oxide import PdfDocument

    if version("pdf-oxide") != VALIDATOR_VERSION or not callable(getattr(PdfDocument, "validate_pdf_x", None)):
        raise PressExportError(f"PDF/X-4 kræver den testede PDF Oxide-version {VALIDATOR_VERSION}.")
    return PdfDocument


def status():
    result = {"cmyk": False, "pdfx4": False, "iccProof": False, "engine": "", "version": "", "message": ""}
    try:
        _, cms, _ = dependencies()
        cms.createProfile("sRGB")
        result.update(cmyk=True, engine="LittleCMS", version=cms.core.littlecms_version,
                      iccProof=callable(getattr(cms, "buildProofTransform", None)))
        if result["iccProof"]:
            result.update(proofMaxPixels=MAX_PROOF_PIXELS, proofMaxPpi=MAX_PROOF_DPI)
    except (ImportError, OSError, AttributeError):
        result["message"] = "Klargør det lokale trykværktøj med Pillow, LittleCMS og pypdf."
        return result
    try:
        validator()
        return {**result, "pdfx4": True, "engine": "PDF Oxide", "version": VALIDATOR_VERSION,
                "message": "Klar til lokal CMYK-eksport og PDF/X-4-kontrol."}
    except (ImportError, OSError, ValueError, PackageNotFoundError):
        result["message"] = "CMYK er klar. PDF/X-4 kræver den lokale PDF Oxide-kontrol."
        return result


def get_profile(cms, content, space, output=False):
    try:
        profile = cms.getOpenProfile(io.BytesIO(content))
    except cms.PyCMSError as error:
        raise PressExportError("ICC-profilen kunne ikke læses. Vælg en gyldig CMYK-profil fra trykkeriet.") from error
    if profile.profile.xcolor_space.strip() != space:
        raise PressExportError(f"ICC-profilens farverum skal være {space}.")
    if output and profile.profile.device_class.strip() != "prtr":
        raise PressExportError("Vælg en CMYK-profil fra trykkeriet.")
    return profile


def checked_geometry(entry):
    if not isinstance(entry, dict):
        raise PressExportError("Trykgrundlaget har en ugyldig side.")
    name = entry.get("file")
    if not isinstance(name, str) or not re.fullmatch(r"Side-\d{2,4}\.png", name):
        raise PressExportError("En side i trykgrundlaget har et ugyldigt filnavn.")
    geometry = {key: entry.get(key) for key in PAGE_FIELDS}
    for key, value in geometry.items():
        if type(value) not in (int, float) or not 0 <= value <= 65535 or (key != "bleedMm" and value == 0):
            raise PressExportError(f"{name} har ugyldigt format, udfald eller ppi.")
    return name, geometry


def read_handoff(archive):
    entries = archive.infolist()
    files = {entry.filename: entry for entry in entries}
    if len(files) != len(entries) or any(entry.flag_bits & 1 for entry in entries):
        raise PressExportError("Trykpakken har dubletter eller krypterede filer.")
    manifest_item = files.get("trykgrundlag.json")
    if not manifest_item or manifest_item.file_size > MAX_MANIFEST_BYTES:
        raise PressExportError("Trykpakken mangler et gyldigt trykgrundlag.")
    manifest = json.loads(archive.read(manifest_item).decode("utf-8-sig"))
    if not isinstance(manifest, dict) or manifest.get("schemaVersion") != 1 or manifest.get("process") != "RGB":
        raise PressExportError("Trykgrundlaget skal være i RGB-format med skemaversion 1.")
    pages = manifest.get("pages")
    if not isinstance(pages, list) or not pages:
        raise PressExportError("Trykgrundlaget indeholder ingen sider.")
    checked = [checked_geometry(page) for page in pages]
    names = [name for name, _ in checked]
    if len(set(names)) != len(names) or not set(names).issubset(files):
        raise PressExportError("Trykgrundlaget henviser til manglende eller gentagne sider.")
    title = manifest.get("title")
    title = title.strip()[:160] if isinstance(title, str) else ""
    title = "".join(char for char in title if ord(char) >= 32 and not 0xD800 <= ord(char) <= 0xDFFF)
    return checked, title or "Trykbog"


def raster_size(geometry):
    ppi = geometry["dpi"]
    bleed = geometry["bleedMm"]
    return tuple(
        math.floor((geometry[key] + 2 * bleed) * ppi / 25.4 + .5)
        for key in ("trimWidthMm", "trimHeightMm")
    )


def read_rgb_page(image_module, cms, archive, name, geometry):
    ppi = geometry["dpi"]
    expected = raster_size(geometry)
    with archive.open(name) as stream, image_module.open(stream, formats=["PNG"]) as source:
        if source.size != expected or source.n_frames != 1:
            raise PressExportError(f"{name} har andre pixelmål eller sidetal end trykgrundlaget.")
        if source.mode not in ("RGB", "RGBA"):
            raise PressExportError(f"{name} skal leveres i RGB.")
        if (source.mode == "RGBA" or "transparency" in source.info) and source.convert("RGBA").getchannel("A").getextrema()[0] != 255:
            raise PressExportError(f"{name} skal have en fast sidebaggrund uden gennemsigtighed.")
        actual_dpi = source.info.get("dpi")
        if not actual_dpi or len(actual_dpi) != 2 or any(abs(axis - ppi) > .05 for axis in actual_dpi):
            raise PressExportError(f"{name} har andre ppi-oplysninger end trykgrundlaget.")
        embedded = source.info.get("icc_profile")
        input_profile = get_profile(cms, embedded, "RGB") if embedded else cms.createProfile("sRGB")
        return source.convert("RGB"), input_profile


def convert_to_cmyk(cms, pixels, input_profile, target, rendering_intent):
    return cms.profileToProfile(
        pixels, input_profile, target, renderingIntent=rendering_intent, outputMode="CMYK",
    )


def cmyk_page(image_module, cms, archive, name, geometry, target, rendering_intent):
    pixels, input_profile = read_rgb_page(image_module, cms, archive, name, geometry)
    with pixels:
        return convert_to_cmyk(cms, pixels, input_profile, target, rendering_intent)


def ink_coverage(image, limit):
    count = image.width * image.height
    with memoryview(image.tobytes()) as pixels:
        channels = [pixels[offset::4] for offset in range(4)]
        maximum = total = over = 0
        threshold = 255 * limit // 100
        for cyan, magenta, yellow, black in zip(*channels):
            ink = cyan + magenta + yellow + black
            if ink > maximum:
                maximum = ink
            total += ink
            over += ink > threshold
    return {"maximum": maximum * 100 / 255, "mean": total * 100 / (255 * count),
            "overLimitFraction": over / count, "limit": limit, "sampleCount": count}


def make_icc_proof(path, pages, report, image_module, cms, archive, target, intent, limit):
    if len(pages) != 1:
        raise PressExportError("En ICC-farveprøve skal indeholde præcis én side.")
    if type(limit) is not int or not 1 <= limit <= 400:
        raise PressExportError("Vælg en samlet farvegrænse mellem 1 og 400 %.")
    name, geometry = pages[0]
    width, height = raster_size(geometry)
    if not MIN_PROOF_DPI <= geometry["dpi"] <= MAX_PROOF_DPI or not width or not height or width * height > MAX_PROOF_PIXELS:
        raise PressExportError("Farveprøven skal være på 36–300 ppi og højst 24 millioner billedpunkter. Sænk opløsningen i dialogen for denne side.")

    with tempfile.TemporaryFile(dir=path.parent) as png:
        pixels, input_profile = read_rgb_page(image_module, cms, archive, name, geometry)
        with pixels:
            with convert_to_cmyk(cms, pixels, input_profile, target, intent) as cmyk:
                stats = ink_coverage(cmyk, limit)
            display = cms.ImageCmsProfile(cms.createProfile("sRGB"))
            proof = cms.buildProofTransform(
                input_profile, display, target, "RGB", "RGB", renderingIntent=intent,
                proofRenderingIntent=cms.Intent.RELATIVE_COLORIMETRIC, flags=cms.Flags.SOFTPROOFING,
            )
            with cms.applyTransform(pixels, proof) as preview:
                preview.save(png, "PNG", icc_profile=display.tobytes(), dpi=(geometry["dpi"], geometry["dpi"]),
                             compress_level=2)
        png.seek(0)
        result = {**report, "stats": stats, "width": width, "height": height,
                  "dpi": geometry["dpi"], "previewColorSpace": "sRGB"}
        metadata = json.dumps(result, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        with path.open("xb") as file:
            file.write(metadata[:-1].encode("utf-8") + b',"pngBase64":"')
            # A multiple of three avoids base64 padding between chunks.
            for block in iter(lambda: png.read(3 * 65536), b""):
                file.write(base64.b64encode(block))
            file.write(b'"}')


def pdf_metadata(writer, title, description, profile_ref):
    from pypdf.generic import ArrayObject, DecodedStreamObject, DictionaryObject, NameObject, TextStringObject

    root = writer.root_object
    timestamp = datetime.now(timezone.utc)
    pdf_date = timestamp.strftime("D:%Y%m%d%H%M%SZ")
    xmp_date = timestamp.isoformat(timespec="seconds")
    producer = "Bisse’s Ai Studio"
    writer.add_metadata({
        "/Title": title, "/Producer": producer, "/CreationDate": pdf_date,
        "/ModDate": pdf_date, "/GTS_PDFXVersion": "PDF/X-4",
    })
    writer._info.get_object()[NameObject("/Trapped")] = NameObject("/False")
    writer.generate_file_identifiers()
    intent = DictionaryObject({
        NameObject("/Type"): NameObject("/OutputIntent"),
        NameObject("/S"): NameObject("/GTS_PDFX"),
        NameObject("/OutputConditionIdentifier"): TextStringObject(description),
        NameObject("/Info"): TextStringObject(description),
        NameObject("/DestOutputProfile"): profile_ref,
    })
    root[NameObject("/OutputIntents")] = ArrayObject([intent])
    metadata = DecodedStreamObject()
    metadata.update({NameObject("/Type"): NameObject("/Metadata"), NameObject("/Subtype"): NameObject("/XML")})
    metadata.set_data(f'''<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
    <rdf:Description rdf:about=""
      xmlns:pdfxid="http://www.npes.org/pdfx/ns/id/"
      xmlns:pdf="http://ns.adobe.com/pdf/1.3/"
      xmlns:xmp="http://ns.adobe.com/xap/1.0/"
      xmlns:dc="http://purl.org/dc/elements/1.1/">
      <pdfxid:GTS_PDFXVersion>PDF/X-4</pdfxid:GTS_PDFXVersion>
      <pdf:Producer>{escape(producer)}</pdf:Producer>
      <pdf:Trapped>False</pdf:Trapped>
      <xmp:CreateDate>{xmp_date}</xmp:CreateDate>
      <xmp:ModifyDate>{xmp_date}</xmp:ModifyDate>
      <dc:title><rdf:Alt><rdf:li xml:lang="x-default">{escape(title)}</rdf:li></rdf:Alt></dc:title>
    </rdf:Description>
  </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>'''.encode("utf-8"))
    root[NameObject("/Metadata")] = writer._add_object(metadata)


def points(mm):
    return round(mm * 72 / 25.4, 6)


def make_pdf(writer_class, target, pages, title, profile_bytes, description, get_image, pdfx):
    from pypdf.generic import ArrayObject, DecodedStreamObject, DictionaryObject, NameObject, NumberObject, RectangleObject

    writer = writer_class()
    writer.pdf_header = "%PDF-1.6"
    profile = DecodedStreamObject()
    profile.set_data(profile_bytes)
    profile.update({NameObject("/N"): NumberObject(4), NameObject("/Alternate"): NameObject("/DeviceCMYK")})
    profile_ref = writer._add_object(profile)
    if pdfx:
        pdf_metadata(writer, title, description, profile_ref)
    else:
        writer.add_metadata({"/Title": title, "/Producer": "Bisse’s Ai Studio"})
    for name, geometry in pages:
        tw, th, bleed, _ = (geometry[key] for key in PAGE_FIELDS)
        width, height = points(tw + 2 * bleed), points(th + 2 * bleed)
        page = writer.add_blank_page(width=width, height=height)
        page.bleedbox = RectangleObject((0, 0, width, height))
        page.trimbox = RectangleObject((points(bleed), points(bleed), points(tw + bleed), points(th + bleed)))
        page.cropbox = RectangleObject((0, 0, width, height))
        with get_image(name, geometry) as image:
            raster = DecodedStreamObject()
            raster.set_data(image.tobytes())
            raster = raster.flate_encode()
            raster.update({
                NameObject("/Type"): NameObject("/XObject"),
                NameObject("/Subtype"): NameObject("/Image"),
                NameObject("/Width"): NumberObject(image.width),
                NameObject("/Height"): NumberObject(image.height),
                NameObject("/BitsPerComponent"): NumberObject(8),
                NameObject("/ColorSpace"): NameObject("/DeviceCMYK") if pdfx else
                    ArrayObject([NameObject("/ICCBased"), profile_ref]),
            })
        page[NameObject("/Resources")] = DictionaryObject({
            NameObject("/XObject"): DictionaryObject({NameObject("/PageImage"): writer._add_object(raster)}),
        })
        commands = DecodedStreamObject()
        commands.set_data(f"q\n{width:.6f} 0 0 {height:.6f} 0 0 cm\n/PageImage Do\nQ".encode("ascii"))
        page[NameObject("/Contents")] = writer._add_object(commands)
    with target.open("xb") as file:
        writer.write(file)


def make_tiff_zip(target, pages, title, profile_bytes, description, get_image):
    records = []
    with zipfile.ZipFile(target, "x", compression=zipfile.ZIP_STORED) as result:
        for index, (name, geometry) in enumerate(pages, 1):
            target_name = f"Side-{index:03d}.tif"
            buffer = io.BytesIO()
            ppi = geometry["dpi"]
            with get_image(name, geometry) as image:
                image.save(buffer, "TIFF", icc_profile=profile_bytes, dpi=(ppi, ppi), compression="tiff_lzw")
            result.writestr(target_name, buffer.getvalue())
            records.append({"file": target_name, **geometry})
        result.writestr("trykgrundlag.json", json.dumps({
            "schemaVersion": 1, "process": "CMYK", "title": title, "pages": records,
            "profile": description, "profileSha256": hashlib.sha256(profile_bytes).hexdigest(),
        }, ensure_ascii=False))


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def check_raster_contract(target, pages, profile_bytes):
    from pypdf import PdfReader

    with target.open("rb") as file:
        pdf = PdfReader(file, strict=True)
        root = pdf.root_object
        xmp = ElementTree.fromstring(root["/Metadata"].get_data())
        identification = xmp.findtext(".//{http://www.npes.org/pdfx/ns/id/}GTS_PDFXVersion")
        if (pdf.pdf_header != "%PDF-1.6" or pdf.is_encrypted or len(pdf.trailer.get("/ID", [])) != 2 or
                identification != "PDF/X-4" or len(pdf.pages) != len(pages)):
            raise PressExportError("PDF'en svarer ikke til programmets rasterformat for PDF/X-4.")
        intents = root["/OutputIntents"]
        if len(intents) != 1 or intents[0]["/S"] != "/GTS_PDFX":
            raise PressExportError("PDF'en mangler en entydig trykprofil til PDF/X-4.")
        embedded = intents[0]["/DestOutputProfile"]
        if embedded["/N"] != 4 or embedded.get_data() != profile_bytes:
            raise PressExportError("PDF'ens trykprofil svarer ikke til den valgte CMYK-profil.")
        for page, (name, geometry) in zip(pdf.pages, pages):
            resources = page["/Resources"]
            xobjects = resources["/XObject"]
            image = xobjects["/PageImage"]
            if (set(resources) != {"/XObject"} or set(xobjects) != {"/PageImage"} or "/Annots" in page or
                    image["/ColorSpace"] != "/DeviceCMYK" or image.get("/SMask") or image.get("/F")):
                raise PressExportError(f"{name} svarer ikke til en selvstændig CMYK-rasterside.")
            trim_w, trim_h, bleed, _ = (geometry[key] for key in PAGE_FIELDS)
            outer = (0, 0, points(trim_w + 2 * bleed), points(trim_h + 2 * bleed))
            inner = (points(bleed), points(bleed), points(trim_w + bleed), points(trim_h + bleed))
            for key, expected in (("/MediaBox", outer), ("/CropBox", outer), ("/BleedBox", outer), ("/TrimBox", inner)):
                box = page.get(key)
                if box is None or len(box) != 4 or any(abs(float(value) - edge) > .00001 for value, edge in zip(box, expected)):
                    raise PressExportError(f"{name} har ikke det valgte færdigformat og udfald.")


def check_pdfx(target):
    # This separate PDF parser analyses the exact, completed candidate bytes.
    document = validator()(str(target))
    result = document.validate_pdf_x("4")
    issues = result.get("errors")
    if result.get("valid") is not True or result.get("level") != "4" or issues != []:
        detail = " ".join(str(item) for item in issues) if isinstance(issues, list) else ""
        if detail:
            print(f"PDF Oxide: {detail[:500]}", file=sys.stderr)
        raise PressExportError("PDF/X-4-kontrollen afviste filen.")
    return {"name": "PDF Oxide", "version": VALIDATOR_VERSION, "sha256": digest(target), "pass": True}


def publish_output(temporary, output):
    with temporary.open("rb") as source, output.open("xb") as target:
        try:
            shutil.copyfileobj(source, target)
            target.flush()
        except OSError:
            target.close()
            output.unlink()
            raise


def export(args):
    image_module, cms, writer = dependencies()
    if args.format == "pdfx4":
        validator()
    if args.icc.stat().st_size > MAX_PROFILE_BYTES:
        raise PressExportError("ICC-profilen fylder for meget.")
    profile_bytes = args.icc.read_bytes()
    output_profile = get_profile(cms, profile_bytes, "CMYK", output=True)
    description = cms.getProfileDescription(output_profile).strip() or "Valgt CMYK-profil"
    intent = {"relative": cms.Intent.RELATIVE_COLORIMETRIC, "perceptual": cms.Intent.PERCEPTUAL}[args.intent]
    if cms.isIntentSupported(output_profile, intent, cms.Direction.OUTPUT) != 1:
        raise PressExportError("Trykkeriets profil understøtter ikke den valgte gengivelsesmetode.")
    expected_extension = {"cmyk-tiff": ".zip", "icc-proof": ".json"}.get(args.format, ".pdf")
    if args.output.suffix.lower() != expected_extension or args.output.exists() or args.output.is_symlink():
        raise PressExportError(f"Vælg et nyt eksportnavn med endelsen {expected_extension}.")
    with zipfile.ZipFile(args.input) as archive, tempfile.TemporaryDirectory(dir=args.output.parent) as temp:
        pages, title = read_handoff(archive)
        candidate = Path(temp) / f"export{expected_extension}"

        def get_image(name, geometry):
            return cmyk_page(image_module, cms, archive, name, geometry, output_profile, intent)

        result = {"format": args.format, "pages": len(pages), "profile": description,
                  "profileSha256": hashlib.sha256(profile_bytes).hexdigest(), "intent": args.intent}
        if args.format == "icc-proof":
            make_icc_proof(candidate, pages, result, image_module, cms, archive, output_profile, intent, args.tac_limit)
        elif args.format == "cmyk-tiff":
            make_tiff_zip(candidate, pages, title, profile_bytes, description, get_image)
        else:
            make_pdf(writer, candidate, pages, title, profile_bytes, description, get_image, args.format == "pdfx4")
        if args.format == "pdfx4":
            check_raster_contract(candidate, pages, profile_bytes)
            result["validator"] = check_pdfx(candidate)
        result["sha256"] = result["validator"]["sha256"] if args.format == "pdfx4" else digest(candidate)
        publish_output(candidate, args.output)
        return result


def main(argv=None):
    parser = argparse.ArgumentParser(description="Lokalt ICC-tryk med en PDF/X-4-kontrol før aflevering.")
    parser.add_argument("--status", action="store_true")
    parser.add_argument("--input", type=Path)
    parser.add_argument("--icc", type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--format", choices=OUTPUT_FORMATS)
    parser.add_argument("--intent", choices=("relative", "perceptual"), default="relative")
    parser.add_argument("--tac-limit", type=int, default=300)
    args = parser.parse_args(argv)
    if args.status:
        print(json.dumps(status(), ensure_ascii=False))
        return 0
    if any(value is None for value in (args.input, args.icc, args.output, args.format)):
        parser.error("--input, --icc, --format og --output skal angives.")
    try:
        print(json.dumps(export(args), ensure_ascii=False))
    except Exception as error:
        print(f"Trykeksport stoppet. {error}", file=sys.stderr)
        message = str(error) if isinstance(error, PressExportError) else "Trykeksporten kunne ikke gennemføres. Kontrollér CMYK-profilen og trykgrundlaget."
        print(json.dumps({"message": message}, ensure_ascii=False))
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
