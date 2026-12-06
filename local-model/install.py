"""Install Glassline's verified local MI-GAN model and CPU runtime."""

import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from urllib.request import urlopen

from infer import MODEL, MODEL_SHA256, ModelError, ROOT, runtime


MODEL_SOURCE = (
    "https://huggingface.co/andraniksargsyan/migan/resolve/"
    "406830d0fa60666da0071c342ad2fbc8f30c5c64/migan_pipeline_v2.onnx"
)


def has_expected_model():
    if not MODEL.is_file():
        return False
    with MODEL.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest() == MODEL_SHA256


def install_weights():
    if has_expected_model():
        return
    print("Henter de verificerede MI-GAN-modelvægte (28 MB) …", flush=True)
    with tempfile.TemporaryDirectory(prefix="migan-download-", dir=ROOT) as folder:
        target = Path(folder) / MODEL.name
        with urlopen(MODEL_SOURCE, timeout=60) as response, target.open("wb") as file:
            shutil.copyfileobj(response, file, length=1_048_576)
        with target.open("rb") as file:
            if hashlib.file_digest(file, "sha256").hexdigest() != MODEL_SHA256:
                raise ModelError("Den hentede modelfil matchede ikke det verificerede checksum.")
        os.replace(target, MODEL)


def main():
    if sys.version_info < (3, 11):
        raise ModelError("Den lokale model kræver Python 3.11 eller nyere. Brug Python 3.12 på Windows for den medfølgende runtime.")
    install_weights()
    try:
        runtime()
    except ModelError:
        print("Installerer de lokale CPU-biblioteker …", flush=True)
        subprocess.run(
            [
                sys.executable, "-m", "pip", "--disable-pip-version-check", "--no-cache-dir",
                "install", "--only-binary=:all:", "--upgrade",
                "--target", str(ROOT / "runtime"), "-r", str(ROOT / "requirements.txt"),
            ],
            check=True,
        )
    probe = subprocess.run(
        [sys.executable, "-B", str(ROOT / "infer.py"), "--probe"], check=True, capture_output=True, text=True,
    )
    status = json.loads(probe.stdout)
    if not status["ready"]:
        raise ModelError(status["detail"])
    print("MI-GAN er klar til at køre på CPU.", flush=True)


if __name__ == "__main__":
    try:
        main()
    except (ModelError, OSError, subprocess.SubprocessError) as exc:
        sys.exit(f"Installationen stoppede: {exc}")
