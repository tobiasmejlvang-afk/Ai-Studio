# Teststatus for tryk og udgivelse · 1.10

## Testgrundlag

Trykforløbet blev kørt i Windows-appen med et eksisterende `.bisse`-projekt fra test af version 1.6. Projektet indeholder en fotobog og en scrapbog med syntetiske motiver, tekst, beskæring og forskellige sideformater. De to bøger blev åbnet gennem appens normale projektimport. Originaler og boglayout blev kontrolleret igen efter eksport. Farveprofilen i testen var Coated FOGRA39.

## Resultater ved 300 ppi

| Bog (tre sider hver) | Færdigformat og udfald | Raster inklusive udfald | Billedpunkter målt i farveprøven |
| --- | --- | --- | ---: |
| Prøvefotobog | 180 × 240 mm, 5 mm | 2.244 × 2.953 px | 6.626.532 |
| Prøvescrapbog | 200 × 200 mm, 3 mm | 2.433 × 2.433 px | 5.919.489 |

- Begge bøger blev eksporteret som CMYK-PDF, CMYK-TIFF i en ZIP og PDF/X-4. De genåbnede filer havde de forventede billedmål, CMYK-kanaler og ICC-profil. Kontrollen bekræftede også PDF'ernes sidebokse for færdigformat og udfald.
- Begge PDF/X-4-filer bestod kontrollen med PDF Oxide 0.3.78. SHA-256 i de downloadede kvitteringer matchede de tilhørende filer. Det indlejrede output intent indeholdt den valgte ICC-profil.
- Farveprøven viste RGB og ICC-simulering side om side. På side 2 i hver bog gav uafhængig måling af den eksporterede TIFF samme maksimum, gennemsnit og andel over den valgte grænse for samlet farvedækning som appen.
- De aflæste CMYK-pixels for side 2 og 3 var ens på tværs af de tre eksporter. Ved separat beregning af forsiden var der små forskelle ved tekstkanter. I scrapbogen gjaldt det højst 26 kanalværdier ud af 23.677.956.
- Farveprøven blev desuden afprøvet i Edge ved 1.440 px vinduesbredde og i mobilvisning ved 390 px. Mobilkontrollen brugte 150 ppi og emuleret skærmstørrelse.

## Automatiske kontroller

- 15 JavaScript-test bestået, herunder effektiv ppi efter beskæring, udfald, sikkerhedsmarginer, billedplacering og måling af afklippet tekst.
- Den lokale trykmotor er testet med ægte ICC-konvertering, kontrol af CMYK-kanaler og indlejrede profiler. Testene dækker også ugyldig ICC-profil, opløsning eller jobstørrelse over grænsen og manglende PDF/X-validator.
- Edge installerede offlinecachen med alle 52 webfiler og genindlæste appen uden netforbindelse. Den installerede Windows-app leverer ICC-farveprøve og CMYK-eksport gennem den lokale trykmotor.

## Hvad prøven viser

Farveprøven simulerer den valgte ICC-profil på en sRGB-visning. Papir, lysforhold og den fysiske trykmaskine er uden for testen. PDF-siderne er rasteriserede ved den valgte opløsning. PDF/X-4-valideringskvitteringen gælder de præcise eksporterede bytes og indeholder filens SHA-256. Trykkeriets egne leveringskrav kan omfatte yderligere kontroller.
