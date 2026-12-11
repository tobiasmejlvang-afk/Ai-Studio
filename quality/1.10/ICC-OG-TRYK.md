# Tryk og udgivelse · Bisse’s Ai Studio 1.10

## Fra en eksisterende bog til tryk

1. Åbn din `.bisse`-projektfil og vælg bogen under **Bøger**. Åbn **Tryk og udgivelse**.
2. Brug sidekorrekturen til at finde færdigformat, udfald, sikkerhedsafstand og indermargen. Trykkontrollen beregner effektiv billedopløsning efter beskæring. Den kan markere en tekst, der klippes ved eksport.
3. Vælg **ICC-farveprøve** for den aktuelle side. Brug den CMYK-ICC-profil, som trykkeriet anbefaler til papiret, og angiv trykkeriets grænse for samlet farvedækning.
4. Vælg **CMYK-PDF**, **CMYK-TIFF** eller **PDF/X-4** til aflevering. Gennemgå trykkontrollen og vælg det aftalte format, de aftalte sidemål og den aftalte opløsning. PDF/X-4-eksport kan gemme en kontrolkvittering med SHA-256 for filen.

## Profil, farveprøve og opløsning

Ved 300 ppi bliver den valgte side beregnet som ét raster med bogens udfald. Farveprøvens RGB-visning og ICC-visning bruger det samme sidegrundlag. LittleCMS konverterer sidegrundlaget til trykkeriets CMYK-profil, og den samlede farvedækning beregnes ud fra de fire kanaler. Prøven viser maksimum, gennemsnit og andelen af billedpunkter over din grænse. For meget store sider kan du vælge en lavere måleopløsning. [Pillow ImageCms](https://pillow.readthedocs.io/en/stable/reference/ImageCms.html)

Skærmvisningen bruger sRGB. En farvebedømmelse med målt skærmprofil eller fysisk prøvetryk kræver egen arbejdsgang. Opløsningen i den færdige PDF beskriver sidens raster. Trykkontrollen viser særskilt, hvor mange billedpunkter de enkelte fotos har til rådighed ved placeringen på siden.

## PDF/X-4 og lokal behandling

Den indbyggede trykmotor indlejrer ICC-profilen og de aftalte sidebokse i PDF/X-4. PDF Oxide kontrollerer den færdige raster-PDF. Studiet matcher SHA-256 fra kontrollen med de præcise bytes, du henter. Det enkelte trykkeris acceptkrav til papir, farvedækning, tekst og effektiv billedopløsning gælder derudover. [PDF Association om kravene](https://pdfa.org/technical-side-and-requirements-of-pdfx/) · [PDF Oxide om valideringen](https://pdf.oxide.fyi/r/docs/compliance/pdf-x)

ICC-farveprøve, CMYK og PDF/X-4 bruger den lokale Windows-server. Bogens sider og trykkeriets profil behandles på samme maskine. Webudgaven på GitHub Pages kan bruges til trykkontrol, almindelig korrektur og RGB-eksport.
