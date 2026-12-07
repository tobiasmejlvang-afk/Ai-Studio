# Lokal CMYK og PDF/X-4

Bøger kan sendes til det lokale Windows-værktøj med et RGB-trykgrundlag og den CMYK-udgangsprofil, trykkeriet leverer til det valgte papir. Farvekonverteringen kører med LittleCMS. Hent TIFF som et ZIP-arkiv med en side pr. fil eller PDF som én samlet bog. Begge formater indeholder den valgte ICC-profil.

PDF/X-4-eksport rasteriserer siderne og indlejrer CMYK-profilen som output intent. Hver fil åbnes og kontrolleres med PDF Oxide 0.3.78, før den bliver tilgængelig. Kontrollen gælder filen med den rapporterede SHA-256 og programmets faste rasterformat. Trykkeriets egne krav til farver, papir, opløsning eller produktion skal stadig aftales med trykkeriet. [PDF/X-4-standarden](https://www.iso.org/standard/55843.html), [PDF Oxides valideringsregler](https://pdf.oxide.fyi/rust/docs/compliance/pdf-x)

Trykprofilen bliver i den valgte eksport og følger med den som en del af filen. Programmet bruger den profil, du vælger til hver eksport. Fotografier og profiler behandles på den lokale Windows-maskine.

## Test fra kommandolinjen

```powershell
$env:PYTHONPATH = "$($PWD.Path)\press-runtime;$($PWD.Path)\native-packages"
python print-tools/press_export.py --status
python print-tools/press_export.py --input Trykgrundlag.zip --icc Trykkeriets-profil.icc --format pdfx4 --output Bog-tryk.pdf
python print-tools/test_press_export.py Trykkeriets-profil.icc
```

Kommandolinjen bruger Pillow med LittleCMS og pypdf. PDF/X-4 bruger den fastlagte PDF Oxide-version, så den kan gennemføre den samme kontrol ved hver eksport. De andre formatvalg er `cmyk-pdf` og `cmyk-tiff`. [ImageCms](https://pillow.readthedocs.io/en/stable/reference/ImageCms.html)
