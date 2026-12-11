# Teststatus · CMYK-eksport i 1.10.1

## Tekstkanter på forsider

Eksporten til CMYK-PDF, CMYK-TIFF og PDF/X-4 starter med et tabsfrit RGB-sidebillede og bruger den samme lokale ICC-konvertering. I version 1.10 kunne browserens rasterisering give små variationer ved tekstkanter mellem separate kørsler. Sammenligning af forsiderne fra 1.10 viste op til 54 afvigende kanalværdier i fotobogen og 26 i scrapbogen. Version 1.10.1 bruger en softwarebaseret tegneflade til eksport. Den almindelige skærmkorrektur bruger browserens standardtegning. [MDN om softwarebaseret tegning på OffscreenCanvas](https://developer.mozilla.org/en-US/docs/Web/API/OffscreenCanvas/getContext)

## Testgrundlag

Det eksisterende `.bisse`-testprojekt fra 1.6 rummer en prøvefotobog og en prøvescrapbog med syntetiske motiver. Det blev åbnet i Windows-appen. Hvert format blev startet separat fra **Bøger → Tryk og udgivelse** ved 300 ppi, med Coated FOGRA39, relativ kolorimetrisk gengivelse og bogens eget udfald. Kontrollen af de færdige filer læser de fire CMYK-kanaler direkte fra TIFF og de indlejrede billeder i begge PDF-filer. Den sammenligner også sidestørrelser, ICC-profiler og PDF/X-4-kvittering.

## Kontrol af RGB-grundlaget

I 1.10 afveg op til 50 RGB-kanalværdier i scrapbogens forside mellem de tabsfrie kildesider, som appen sendte til den lokale trykmotor. Afvigelserne kunne måles før ICC-konverteringen. I 1.10.1 var RGB-grundlaget identisk for de tre separate eksporter i begge bøger. Sidebillederne blev beregnet på ny i hver eksport.

## Resultater ved 300 ppi

| Bog | Sidebillede inklusive udfald | Afvigende CMYK-kanalværdier på forsiden på tværs af de tre eksporter | Øvrige sider |
| --- | --- | ---: | --- |
| Prøvefotobog | 2.244 × 2.953 px | 0 af 26.506.128 | Side 2 og 3 identiske |
| Prøvescrapbog | 2.433 × 2.433 px | 0 af 23.677.956 | Side 2 og 3 identiske |

Begge PDF/X-4-filer bestod PDF Oxide 0.3.78, og SHA-256 i de downloadede kvitteringer svarede til filerne. ICC-farveprøvens målinger matchede den tilsvarende TIFF-side for begge bøger. Originalfiler, billedhistorik og boglayout blev kontrolleret før og efter eksport. Alle 15 automatiske trykkontroltest bestod.

Testen sammenligner de eksporterede CMYK-pixels på samme Windows-installation. PDF- og TIFF-filerne har hver deres filstruktur og metadata. Forsidernes fysiske tryk og gengivelse med andre skrifttyper eller ICC-profiler indgik ikke i testen.
