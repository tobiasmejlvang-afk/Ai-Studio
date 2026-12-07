# Print & Publishing i Bisse’s Ai Studio 1.8

## Brug en eksisterende bog

1. Åbn din `.bisse`-projektfil og gå til **Bøger**. Vælg den fotobog eller scrapbog, du vil sende til tryk.
2. Åbn **Print & Publishing**. Se siderne med trim, udfald, sikkerhed og indermargen. Trykkontrollen beregner effektiv PPI ud fra det synlige billedudsnit efter beskæring og størrelsen på papir.
3. Vælg en trykprofil og ret målene efter trykkeriets specifikation. Kontrollér fundene på de berørte sider. Layout, billedredigeringer og kildefiler bliver i det åbne projekt.
4. Vælg eksportformat i samme dialog. De lokale Windows-formater beder om trykkeriets CMYK-ICC-profil. Vælg det aftalte farveformål.

## Formater

- **RGB-tryk-PDF, PNG-trykpakke og korrektur** kører i browseren. Tryk-PDF’en indeholder sidemål og udfald. PNG-trykpakken indeholder de faktiske sider, mål og målinger.
- **CMYK-PDF og CMYK-TIFF** kører lokalt i Windows-pakken. TIFF-formatet giver et ZIP-arkiv med en fil pr. side. LittleCMS konverterer sidernes faktiske pixels fra sRGB til den valgte CMYK-ICC-profil og indlejrer profilen i resultatet.
- **PDF/X-4** danner en rasteriseret CMYK-PDF med indlejret OutputIntent, dokumentmetadata og sidebokse. PDF Oxide genåbner derefter den færdige fil og kører sin PDF/X-4-validering. Appen kontrollerer også dokumentets begrænsede rasterstruktur og sammenholder SHA-256 fra valideringen med den fil, der udleveres. Valideringsmotor og kontrolsum vises ved gennemført eksport.

PDF/X-4 beskriver, om den færdige fil kan bruges til standardiseret trykudveksling. Dit trykkeris grænser for effektiv PPI, udfald og farvedækning er særskilte kvalitetskrav. De valgte sidemål og ICC-profilen skal svare til det aftalte papir og tryk. Korrekturen i appen viser geometri og billede i browserens RGB-visning. Tryk-PDF’erne bruger rasteriserede sider, inklusive tekst. [PDF Association om PDF/X](https://pdfa.org/technical-side-and-requirements-of-pdfx/) · [PDF Oxide om PDF/X-validering](https://pdf.oxide.fyi/rust/docs/compliance/pdf-x) · [ICC om trykprofiler](https://www.color.org/getting-started/)

## Lokal installation og kilder

Windows-pakken medfølger Python-moduler til tryk. Den bruger Python 3.12 x64 og Microsoft-runtime, som den lokale udgave allerede bruger. Start med `Start-Windows.cmd` og brug lokaladressen. Ingen bogsider eller ICC-filer sendes til GitHub eller en valideringstjeneste. Vælg trykkeriets ICC-fil ved eksport. Browserprofilen gemmer layoutets målinger og indstillinger.

Ved start fra selve GitHub-kildearkivet kan trykmodulerne installeres i appens Python-miljø med `python -m pip install -r requirements-press.txt`. I den installerbare Windows-pakke ligger de vedhæftede Python-moduler i `press-runtime`. Kilde- og licensoplysninger ligger i `TREDJEPART.md`.
