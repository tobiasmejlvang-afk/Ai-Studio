# Tredjepartskomponenter

| Komponent | Anvendelse | Licens og kilde |
| --- | --- | --- |
| U²-Net / U2NETP | Automatisk motivmarkering i browseren | [Modellens licens](notices/U2NET-LICENSE.txt) · [U²-Net](https://github.com/xuebinqin/U-2-Net) |
| ONNX Runtime Web 1.23.2 | Lokal WASM-inferens for U2NETP | [MIT-licens](notices/ONNXRUNTIME-LICENSE.txt) · [Tredjepartsmeddelelser](notices/ONNXRUNTIME-ThirdPartyNotices.txt) |
| Inter | Lokalt lagret skrifttype | [OFL-licens](assets/bisse/Inter-LICENSE.txt) |
| MI-GAN | Lokal rekonstruktion på Windows | [Kode](local-model/LICENSE-MI-GAN.txt) · [Vægte](local-model/LICENSE-MI-GAN-WEIGHTS.txt) · [Projekt](https://github.com/Picsart-AI-Research/MI-GAN) |
| ONNX Runtime, Python-pakker og billeddekodere til Windows x64 | Modelkørsel med CPU, RAW via rawpy/LibRaw og HEIF via pillow-heif/libheif | Originale distributioner, licensfiler og metadata medfølger i native-packages og local-model/runtime fra [Windows-udgivelsen 1.6](https://github.com/tobiasmejlvang-afk/Ai-Studio/releases/tag/v1.6). Det tidligere projekt henviser desuden til et [kildebilag under v1.4](https://github.com/tobiasmejlvang-afk/Ai-Studio/releases/tag/v1.4). |
| pypdf 6.21.4 | PDF-objekter, sidebokse og strukturel genåbning | BSD-3-Clause. Licens i `press-runtime/pypdf-6.21.4.dist-info/licenses`. [Kilde](https://github.com/py-pdf/pypdf) · [Distribution](https://pypi.org/project/pypdf/6.21.4/) |
| PDF Oxide 0.3.78 | Lokal validering af færdig PDF/X-4 | MIT eller Apache 2.0. Licenser i `press-runtime/pdf_oxide-0.3.78.dist-info/licenses`. [Kilde](https://github.com/yfedoseev/pdf_oxide) · [Distribution](https://pypi.org/project/pdf-oxide/0.3.78/) |

Microsoft Visual C++ Redistributable x64 leveres af Microsoft. Startprogrammet kan klargøre de runtime-filer, der allerede er installeret på computeren. [Microsofts downloadside](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist)

Kilderevisioner, modelkontrolsummer og billedkreditering står i [Oprindelse](notices/OPRINDELSE.md).

De indlagte trykmoduler er hentet fra PyPI og kontrolleret mod publicerede SHA-256-værdier. pypdf-hjulet har SHA-256 `33e4fb41ca352810eb4e9838aa0d82d6888a5f8bf682f43e99cce5faa666255c`. Windows x64-hjulet til PDF Oxide har SHA-256 `3c2800d15e60ce1d2ec5de5ff9a605c167e0c9964bb9f6143862d282ef6b46d0`.

LittleCMS bruges via den medfølgende Pillow-distribution. Eksporten bruger brugerens egen CMYK-ICC-profil. Windows-pakken indeholder ikke en trykkerispecifik ICC-profil.
