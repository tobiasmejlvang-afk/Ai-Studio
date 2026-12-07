# Teststatus · Bisse’s Ai Studio 1.9

Testmiljøet var Microsoft Edge på Windows med separate, friske browserprofiler. Mobilvisningen brugte emuleret berøring ved 390 × 844 px. Der er ikke udført en ny fysisk test på Galaxy Tab S8 Ultra.

| Område | Observeret resultat |
| --- | --- |
| Dansk grænseflade | De syv arbejdsrum kunne åbnes på desktop og mobil. Kommandoer, indstillinger, værktøjskasse og trykdialog blev gennemgået. En engelsk Edge-profil viste stadig appens danske etiketter, datoformat og decimalkomma. |
| Bibliotek og fejlbeskeder | Søgning med dansk dato og ISO-dato fandt samme billede. Kameradata blev bevaret. Ugyldig ComfyUI-JSON og en simuleret afbrudt HEIF-forbindelse gav danske fejlbeskeder. |
| Redigering | Lysjustering, fortryd, gentag og før/efter blev afprøvet. Skift mellem Grafit/Rav og Perlemor blev gemt i browserprofilen. |
| Bøger og tryk | Et tidligere `.bisse`-projekt åbnede både fotobog og scrapbog. En mobil bruger kunne vælge side i **Tryk og udgivelse**. CMYK-TIFF og PDF/X-4 blev hentet fra den lokale Windows-server. PDF’ens SHA-256 matchede kvitteringen. Sidebokse og indlejret ICC blev kontrolleret. Kildeoriginaler og layout blev bevaret. |

De gennemførte browserprøver registrerede ingen uhåndterede JavaScript-fejl. Daværende brugerdata og tekniske formatnavne blev bevaret. De tidligere testresultater for native modeller, dekodere og trykmotor findes fortsat i [samlet teststatus](../../TESTSTATUS.md) og [trykprøverne fra 1.8](../1.8/Teststatus.md).
