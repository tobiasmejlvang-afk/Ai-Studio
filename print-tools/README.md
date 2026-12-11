# Lokal ICC-farveprøve, CMYK og PDF/X-4

Bøger kan sendes til det lokale Windows-værktøj med et RGB-trykgrundlag og den CMYK-udgangsprofil, trykkeriet leverer til det valgte papir. Farvekonverteringen kører med LittleCMS. Hent TIFF som et ZIP-arkiv med en side pr. fil eller PDF som én samlet bog. Begge formater indeholder den valgte ICC-profil.

PDF/X-4-eksport rasteriserer siderne og indlejrer CMYK-profilen som output intent. Hver fil åbnes og kontrolleres med PDF Oxide 0.3.78, før den bliver tilgængelig. Kontrollen gælder filen med den rapporterede SHA-256 og programmets faste rasterformat. Trykkeriets egne krav til farver, papir, opløsning eller produktion skal stadig aftales med trykkeriet. [PDF/X-4-standarden](https://www.iso.org/standard/55843.html), [PDF Oxides valideringsregler](https://pdf.oxide.fyi/rust/docs/compliance/pdf-x)

Trykprofilen bliver i den valgte eksport og følger med den som en del af filen. Programmet bruger den profil, du vælger til hver eksport. Fotografier og profiler behandles på den lokale Windows-maskine.

ICC-farveprøven bruger LittleCMS til at simulere én side med trykkeriets profil. Prøven er et tabsfrit, sRGB-mærket billede med samme pixelmål og opløsning som trykgrundlaget. Samlet farvedækning beregnes for hver pixel ved at summere de fire CMYK-kanaler. Rapporten viser højeste værdi, gennemsnit og andelen over den valgte grænse. Farveprøven understøtter 36–300 ppi og op til 24 millioner billedpunkter. Appen beder om en lavere opløsning, hvis de valgte mål overskrider grænsen. En fysisk prøve og en kalibreret skærm kan give en mere præcis vurdering af det endelige tryk. [ImageCms](https://pillow.readthedocs.io/en/stable/reference/ImageCms.html)

## Test fra kommandolinjen

```powershell
$env:PYTHONPATH = "$($PWD.Path)\press-runtime;$($PWD.Path)\native-packages"
python print-tools/press_export.py --status
python print-tools/press_export.py --input Trykgrundlag.zip --icc Trykkeriets-profil.icc --format pdfx4 --output Bog-tryk.pdf
python print-tools/press_export.py --input Enkeltside.zip --icc Trykkeriets-profil.icc --format icc-proof --tac-limit 300 --output Farveprove.json
python print-tools/test_press_export.py Trykkeriets-profil.icc
python print-tools/test_icc_proof.py Trykkeriets-profil.icc
```

Kommandolinjen bruger Pillow med LittleCMS og pypdf. PDF/X-4 bruger den fastlagte PDF Oxide-version, så den kan gennemføre den samme kontrol ved hver eksport. De andre formatvalg er `cmyk-pdf` og `cmyk-tiff`.
