# Teststatus · Print & Publishing 1.8

## Eksisterende bøger

Et tidligere gemt `.bisse`-projekt med syntetiske testmotiver blev åbnet i den integrerede Windows-app i Edge. Projektet indeholdt tre sider i begge de oprindelige layouts.

| Bog | Færdigformat og udfald | Kontrol |
| --- | --- | --- |
| Prøvefotobog | 180 × 240 mm, 5 mm | CMYK-PDF og valideret PDF/X-4 åbnede som tre sider med 190 × 250 mm medieboks ved 300 ppi og den valgte ICC-profil. PDF/X-kvitteringen matchede den hentede fil. |
| Prøvescrapbog | 200 × 200 mm, 3 mm | CMYK-TIFF-arkivet åbnede med tre billeder, fire separerede farvekanaler, indlejret ICC og 300 ppi. Den validerede PDF/X-4 åbnede som tre sider med 206 × 206 mm medieboks og SHA-256 svarende til valideringskvitteringen. |

Begge bogtyper blev kontrolleret i den del af appen, der åbnes fra **Bøger**. Kontrollen målte de lave kildeopløsninger og krævede en gennemgang af fundene før eksport. Skift mellem gemte layouts, hjælpelinjer, tastaturfokus og korrektur i 390 px bredde blev afprøvet i Edge med emuleret berøring.

De to validerede bøger blev genåbnet i pypdf og Poppler med den valgte CMYK-ICC-profil og korrekt trim- og bleedboks. PDF/X-4-billederne målte 2244 × 2953 px for fotobogen og 2433 × 2433 px for scrapbogen. Projektarkivets SHA-256, redigeringshistorikken, begge layouts og originalerne var ens før og efter eksporterne.

## PDF/X-4 og fejltilstande

- En RGB-trykpakke fra browseren med fire sider blev konverteret på Windows med den installerede Coated FOGRA39-testprofil. PDF Oxide **0.3.78** genåbnede og godkendte den færdige PDF/X-4. PDFium gengav alle fire sider. Pypdf genåbnede filen og kontrollerede indlejret OutputIntent-profil, sidebokse og metadata.
- En fil med en fjernet OutputIntent blev afvist af PDF Oxide. En almindelig CMYK-PDF blev også afvist som PDF/X-4. Når validatoren manglede, gav Windows-API’et ingen PDF/X-4-fil eller valideringskvittering og beholdt de almindelige CMYK-formater.
- Den lokale API-rute afviste en anmodning uden den krævede appheader. Ved en gennemført PDF/X-4-eksport matchede kvitteringens SHA-256 de faktisk hentede bytes.

Testen dækker programmets raster-PDF og en konkret Windows-profil. Profilen og de eksporterede CMYK-testfiler med den indlejrede profil følger ikke med releasen.

[Tryk og farve](TRYK-OG-FARVE.md) · [Kommandolinjetest](../../print-tools/README.md)
