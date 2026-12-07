# Bisse’s Ai Studio 1.6

Dansk billedstudio med lokal redigering og Grafit / Rav-identitet. Navn, version og kameralogoer er samlet i `brand.js`.

## Kom i gang

1. Udpak ZIP-filen og åbn **Start-Bisses-Ai-Studio.cmd** på Windows. Startprogrammet bruger Node.js 20 eller nyere og kan også finde den Node-installation, Codex leverer på denne pc.
2. Åbn [Bisse’s Ai Studio lokalt](http://127.0.0.1:47612/), hvis fanen ikke åbner selv. Lad servervinduet stå åbent, mens du arbejder. Den tilsvarende terminalkommando er `node server.cjs`. Luk servervinduet fra en ældre Glassline-version, hvis det bruger porten.
3. Vælg **Importér** eller redigér demofotoet Nordkysten. Åbn AI-studie eller **Se forslag** i inspektøren. Justér styrken, sammenlign, og vælg **Anvend** eller **Afvis**.
4. Vælg **Gem projekt** for en flytbar projektfil med endelsen `.bisse`. **Åbn projekt** læser samme fil med originaler, masker, historik, versioner og indstillinger. Vælg **Eksportér** for en færdig billedkopi eller et separat godkendelsesark.

På denne Windows-pc genbruger startprogrammet Nodes og Pythons Codex-installationer, hvis de er tilgængelige. Arkivet indeholder MI-GAN-vægte og de afprøvede Windows x64-pakker til Python 3.12. En anden pc skal have Node.js 20 eller nyere og en 64-bit Python 3.12. Sæt `GLASSLINE_PYTHON` til den Python, der skal køre komponenterne, hvis den ligger et andet sted. Ved manglende pakker kan du køre `Installer-billeddekodere.ps1` og `Installer-lokal-model.cmd`. Installerne kan hente pakker, hvis nødvendigt.

På Windows x64 bruger de lokale dekodere og modellen også Microsoft Visual C++ Redistributable x64. Startprogrammet gør de installerede runtimefiler tilgængelige for appens Python-pakker. Hvis komponenten mangler, installeres den fra Microsofts officielle downloadside. [Microsofts vejledning](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist?view=msvc-170)

Brug samme browserprofil og samme adresse som i Glassline for at fortsætte fra det lokale autosave. **Åbn projekt** tager både `.bisse` og Glasslines `.glassline`-filer. Et eventuelt autosave fra Glassline 1.0 importeres, hvis lageret er tomt.

## Udseende og eksponeringsskive

Vælg **Indstillinger → Udseende** for Grafit / Rav, Perlemor og kameralogoerne Stål, Guld og Neon. Stål er standard. På kompakte skærme vises appikonet i topbjælken. Valgene gemmes i projektet.

I **Redigering → Toner** kan du dreje eksponeringsskiven eller bruge skyderen og talfeltet. Med skiven i fokus justerer piletasterne med 0,05 EV, Page Up og Page Down med 0,5 EV, og Home og End vælger skalaens yderpunkter. De bruger alle den fælles redigeringshistorik.

## Billedfærdigheder

Åbn **AI-studie → Billedfærdigheder** og vælg en kategori. Studiet måler den aktuelle redigering lokalt, viser hvorfor en færdighed foreslår en ændring og giver adgang til styrke og før/efter. **Før færdighed** er den aktuelle redigering før forslaget. **Anvend** skriver ét trin til historikken. Søg efter en færdighed med **Ctrl+K** for at åbne dens forslag.

Lys og toner omfatter lysbalance, højlysdæmpning, skygger og tonekontrast. Farvefærdighederne omfatter neutralisering af farvestik og tilpasning af mætning. Du kan også dæmpe fin støj, fremhæve kanter, rette en mulig vandret linje og afprøve tre kreative udtryk. Vurder især kontrollerne for farvestik og vandrette linjer i forhåndsvisningen.

Brug **Mål billedet** til at opdatere tonefordeling, kanalvis klipning, kantmåling, farveintensitet og støj. Støjmålingen er et estimat ud fra jævne områder i en nedskaleret arbejdskopi. Komprimering og tekstur kan påvirke målingen.

## Auto, hukommelse og portræt

- **AI-studie → Auto** måler den aktuelle redigering, afprøver et forslag og kontrollerer det faktiske resultat. Standardvalget viser forslag og begrundelser inden **Anvend**. Indstillinger indeholder direkte anvendelse for målte forbedringer uden advarsler.
- **Intelligent hukommelse** er frivillig. Slå den til for projektet og vælg, hvilke rettelsestrin den skal lære af. Forslag bruger flere lignende billeder, når der er tilstrækkelig enighed mellem dine tidligere valg. Eksempler, vægt og anvendelse i Auto kan ændres under Indstillinger.
- **Portræt** har portrætjusteringer for et valgt område og frilægning med motiv- og baggrundsmærker. **Tilføj et objekt** placerer et billede som et flytbart lag. **Fjern objekt** åbner den lokale MI-GAN-model.
- **Bøger** opretter fotobøger og scrapbøger med sideopsætning, placering og tekst. Kontrollér det valgte sideformat og eksportvalg før print.

## Installér webappen

Åbn [appen på GitHub Pages](https://tobiasmejlvang-afk.github.io/Ai-Studio/) på en anden enhed. Brug browserens installationsmenu. På iPhone og iPad åbner du **Del → Føj til hjemmeskærm**. Offlinebrug kræver en gennemført første indlæsning. Native dekodere og den lokale MI-GAN-model bruger Windows-pakken.

## Tablet på dit netværk

Kør `node server.cjs --lan` på Windows-computeren. Åbn den viste netværksadresse på tabletten på samme private netværk. Værtscomputerens firewall skal tillade adgang til port 47612 på dit private netværk. Tablet og computer har hvert sit browserlager. Brug projektfilen til at flytte en session mellem dem. Emulerede skærmbilleder og touch-test dokumenterer visning og begivenheder i Edge. Fysisk Galaxy Tab S8 Ultra og S Pen-tryk er ikke verificeret.

## Originaler, farve og lager

- JPEG, PNG og WebP dekodes i browseren. RAW demosaiceres lokalt med LibRaw. HEIF/HEIC dekodes med libheif. Begge lokale dekodere fremstiller en separat 8-bit SDR-kopi i sRGB, mens originalens sensor- eller containerdata bevares byte for byte. Gyldige orienteringsmetadata anvendes. Kamera- og codecstøtte følger de installerede dekodere. HDR med PQ- eller HLG-overførsel er ikke understøttet. [Tekniske detaljer](quality/RAW-OG-HEIF.md)
- Projektfilen opbevarer de oprindelige filbytes adskilt fra justeringer og lokale masker. Højre side ved før/efter viser redigeringen. Venstre side bruger den importerede fil med den samme geometri.
- PNG og WebP kan bevare alfa. JPEG flades på hvid, og GPS fjernes ved eksport. Vælg til om optagedato skal bevares i JPEG. Den flytbare fil med originaler kan stadig indeholde GPS, hvis originalerne gør.
- Browseren gemmer det aktuelle projekt lokalt. Gem jævnligt en projektfil uden for browserlageret, især inden du skifter projekt eller rydder site-data. Indstillinger viser originalernes samlede størrelse. Åbne faner får en besked, hvis en anden fane har gemt. Den berørte fane kan stadig eksportere sin projektfil.
- Normal billedbehandling kører i en worker. Eksport bruger fuld, beskåret opløsning ved tomt størrelsesfelt inden for billedmotorens grænser. Vælg en mindre størrelse, hvis billedet overskrider grænsen.

## Lokale og generative værktøjer

Masker gemmes som penselstrøg, gradienter eller en automatisk skyheuristik med manuelle korrektioner. **Frilæg** giver en manuel motivmaske med kantforfining og gendannelse. Automatisk motivgenkendelse er ikke integreret. Dato, koordinater og andre målinger er lokale. Stilhukommelsen er tom, indtil du gemmer egne valgte justeringer.

Vælg **AI-studie → Åbn generativ redigering**. MI-GAN kører på CPU via ONNX Runtime. Mal en maske ved fjernelse. Vælg kant og bredde ved udvidelse. Tilføj et referencebillede ved erstatning. En frilagt PNG giver et afgrænset motiv med bevaret gennemsigtighed. Vælg **Studio 1.3** til den seneste efterbehandling eller en tidligere version i feltet **Kantovergang**. [Model og metode](local-model/README.md)

Ved referenceerstatning kan 1.3 lægge en kontaktskygge under et frilagt motiv, når et underlag kan aflæses ved motivets fod. Brug en reference med gennemsigtig baggrund, f.eks. en frilagt PNG. På en buet underkop kan du selv vælge **Underlag under motivets fod**, hvis du kan bekræfte kontakten. Brug **Kontaktskygge** til at styre styrken. Skyggen er lokal og forbliver inden for masken. Ved udvidelse dæmper 1.3 større afvigelser med støtte i de tilstødende kilderækker og lægger en begrænset mængde lokal tekstur tilbage i udviskede områder.

Studiet viser, hvad den lokale server modtager, før du vælger **Kør lokal model**. Brug **Nærvisning → Under motivet** eller **I den nye flade** i resultatdialogen for to ens udsnit. Før-visningen for udvidelse viser den tomme plads omkring originalen inden beregningen. **Gem genereret version** føjer resultatet til biblioteket med en reference til kildens original. Modellen får en arbejdskopi på op til 1.024 px langs den længste side inden en eventuel udvidelse. Modellen arbejder internt ved 512 px og kan give synlige gentagelser ved store masker.

**ComfyUI-workflow** er stadig tilgængeligt til egne modeller. Brug API-JSON med billedoutput og de viste pladsholdere `GLASSLINE_INPUT`, `GLASSLINE_PROMPT` og eventuelt `GLASSLINE_MASK`. [ComfyUI's API-ruter](https://docs.comfy.org/development/comfyui-server/comms_routes)

## Design og batch

Brug **Bøger** til fotobøger, scrapbøger og plakater med redigerbare tekst-, foto- og formlag. Prøveark er billeder til godkendelse. Bogen kan eksporteres som en flersidet RGB-PDF, en 300 ppi RGB-PDF med side- og bleedmål, en enkelt PNG-side eller et ZIP-arkiv med PNG-sider. Aftal farveprofil og filstandard med trykkeriet. PDF/X og CMYK er ikke implementeret.

Batch viser fælles valgte justeringer, pr.-billede-beregninger og afvigere før eksport. Den lokale kø gemmer færdige trin mellem pauser og afbrydelser. Download af en færdig kø samler unikke filnavne i en ZIP. Gem projektfil og færdig ZIP som separate filer, hvis du vil flytte hele arbejdet til en anden computer.

## Kilde og test

- `index.html`, `styles.css`, `studio.css`, `rooms.css`, `graphite.css` og `brand.js` definerer brugerfladen og identiteten.
- `app.js`, `project.js`, `rooms.js`, `pixels.js`, `engine.js` og `worker.js` håndterer arbejdsrum, lager, kø og billeder.
- [Teststatus for 1.6](quality/1.6/Teststatus.md) beskriver de afprøvede arbejdsgange.
- `quality/1.3/` indeholder teststatus, fotokilder og ens nærudsnit fra 1.2 og 1.3. Materialet fra de tidligere versioner ligger i `quality/1.2/` og `quality/1.1/`.
- `node --test tests/engine.test.cjs` kører pixeltestene. `node tests/native-local-browser.cjs` kontrollerer de nye funktioner i appen. Browsertestene bruger Playwright, Microsoft Edge og en kørende studioserver. Sæt `GLASSLINE_PLAYWRIGHT` til modulstien, hvis Playwright ikke er installeret som et lokalt modul.
