# Teststatus · Bisse’s Ai Studio 1.7

Se [teststatus for sammenligning af CMYK-eksporter i 1.10.1](quality/1.10.1/Teststatus.md) og [teststatus for ICC-farveprøve og trykeksport i 1.10](quality/1.10/Teststatus.md). Se også den særskilte [teststatus for Grafit/Rav og dansk i 1.9](quality/1.9/Teststatus.md) og [teststatus for Tryk og udgivelse i 1.8](quality/1.8/Teststatus.md). Resultaterne herunder gælder den historiske 1.7-udgave.

Testet 7. december 2026. Udgavens program-ID er `1.7-pwa-1a03dc7e2cdbb2e2`. Windows- og webpakken indeholder samme browserkode. Testmiljøet brugte Chromium 143.0.7499.0, Node.js 24.22.3 og Python 3.12.16 på Linux x64.

## Resultater

| Prøve | Kontrolleret resultat |
| --- | --- |
| Grundtest | 33 af 33 Node-tests bestod for billedmotor, motivvalg, retouchering, pennetryk og offline-cache. 3 Python-tests for RAW/HEIF, 5 for kontaktskygge og 4 for MI-GAN bestod. |
| Windows- og webpakning | Udgivelsesmanifestet dækker 47 filer. SHA-256 kontrolleres for alle 47 og for service workeren. ZIP-indholdet blev genlæst og sammenholdt byte for byte med pakkens kildefiler. De native Windows-komponenter er fra det kontrollerede officielle 1.6-arkiv. |
| Installation og offline | Chromium godkendte PWA-installationskravene på to statiske understier, hentede ressourcer og genåbnede begge offline. En cache til et separat studie i en indlejret mappe forblev brugbar efter opdatering af forældremappen. |
| Privat tabletforbindelse | Den rigtige studioserver kørte med TLS og kodeord. Testen kontrollerede certifikattillid og værtsnavn, loggede ind fra Chromium via en simuleret privat IPv4-adresse, kontrollerede den lokale modelrute og genåbnede studiet offline. Fremmed origin, ukendt værtsnavn og uautoriserede API-handlinger blev afvist. Offentlig webudgave sendte ingen testfotos til native ruter. |
| Opdatering i brug | En bevidst forkert filkontrolsum fik installeringen af den nye cache til at fejle. Den gamle PWA kunne fortsætte. En komplet opdatering ventede på begge åbne vinduer. Næste start lykkedes med serveren slukket og samme gemte redigering. |
| Projekter fra 1.4.2 og 1.6 | Hver gammel udgave oprettede sit eget projekt. 1.7 åbnede det i en frisk profil og efter opgradering på samme adresse. Kilder, redigeringer og gengivne RGBA-pixels matchede. Et 1.4.2-udklip bevarede gennemsigtigheden og forbindelsen til kilden. Objektkilde, stilvalg og tresidet fotobog fra 1.6 fulgte med. Den faktiske 1.4.2-læser afviste en nyere projektfil med indlejrede objektlag. |
| Lasso → objektlag | Offline markering og overførsel til et andet billede blev afprøvet med annullering og nyt forsøg, justering af laget, gemning, fortryd og gentag. Projektfilen indeholdt begge originale billeder med identisk SHA-256. Et billede med eksisterende objektlag kunne også klippes ud med laget synligt. |
| Automatisk motiv og lysretouchering | Den medfølgende U2NETP-model kørte offline i browseren på et portrætfoto. Motiv og baggrund gav forskellige alfaværdier, og resultatet kunne genåbnes fra en .bisse. På et foto med en kendt kunstigt pålagt skygge faldt RGB-fejlen i prøvefeltet 68 % automatisk og 69 % med lasso. For et pålagt genskin var tallene 79 % og 81 %. De fire tal beskriver denne ene fotoprøve. |
| Rigtig lokal model | To refleksionsprøver sendte henholdsvis en lasso og en beregnet maske til MI-GAN efter godkendelse. Billedets genskin blev dæmpet, og kontrolpunktet uden for masken var uændret. En separat browserprøve for fjernelse, udvidelse og erstatning med reference fandt nul ændrede beskyttede pixels i alle tre resultater. |
| RAW og HEIF | Et Bayer-DNG uden JPEG og en HEVC-kodet HEIF med alfa blev importeret via LibRaw/libheif. Billederne kunne eksporteres til JPEG og genåbnes i en ny profil med uændrede originaler og gemte PNG-rastere uden ny dekodning på serveren. |
| Pen, touch og tastatur | Test i høj- og bredformat dækkede filvælger, før/efter, lasso, afbrudt streg og maskepensel. Simuleret pen med varierende tryk ændrede portrætpenslens bredde. Gammel maske med to koordinater pr. punkt og nye strøg genåbnede pixelidentisk. Ctrl+K kunne åbne og lukke skiftevis lasso, skygger og refleksioner. |
| Bog og batch | Den migrerede fotobog eksporterede tre PDF-sider. Scrapbogens forside, collage og noteside eksporterede som tre forskellige PNG-filer på 2.432 × 2.432 px med 300 ppi og 3 mm udfald. Batch eksporterede to billeder ved oprindelige mål i én ZIP. Det mørke foto blev målbart lysere, og kildefilernes SHA-256 var uændret. |
| Ældre lager og eksport | To schema 1-prøver bevarede original, historik og version. JPEG-eksport fjernede GPS. En genåbnet PNG bevarede alfa på 0, 128 og 255. |

**Hvad kræver en prøve på din enhed?** Installation fra selve Start-menuen og Samsungs hjemmeskærm, One UI-certifikatdialogen, Windows-startfilerne på en fysisk pc og den faktiske S Pen-driver. Pennetryk og touch er afprøvet med browserhændelser. Native dekodning og AI blev udført med de rigtige modeller og formater på Linux med Linux-biblioteker. De leverede Windows x64-biblioteker er verificeret mod Windows-udgivelsen. Et konkret ComfyUI-workflow med brugerens egne modeller indgik ikke. Proxyrutens adgangsregler er testet.

## Gentag testene

**Hurtigtest på Windows.** Dobbeltklik på **Test-Windows.cmd** efter udpakning. Den kører integritetskontrol, de 33 Node-tests og en HTTP-prøve på en midlertidig lokal port. Den kræver Node.js 20 eller nyere. Terminalækvivalenten fra programmappen er

```powershell
node tools/build-pwa.cjs --check
node --test tests/engine.test.cjs tests/studio-selection.test.cjs tests/studio-retouch.test.cjs tests/pwa-unit.test.cjs
node tests/pwa-integration.cjs .
```

**Browsertest.** Brug en separat udpakning til test. Nogle af de oprindelige tests gemmer prøvebilleder i quality-mappen. Testene opretter deres egne midlertidige browserprofiler. De kræver Playwright og en tilhørende Chromium eller en eksplicit browsersti. Har du brug for ekstra testværktøjer, kan du i din testmappe installere dem én gang med `npm install --no-save --package-lock=false playwright` og `npx playwright install chromium`. På Windows kan du vælge din egen Edge eller Chrome ved at sætte miljøvariablerne som i eksemplet. Start studioserveren og lad den køre i sit eget vindue.

```powershell
$env:CHROMIUM_PATH = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
$env:GLASSLINE_EDGE = $env:CHROMIUM_PATH
$env:GLASSLINE_BROWSER = $env:CHROMIUM_PATH
$env:GLASSLINE_URL = 'http://127.0.0.1:47612'
node tests/studio-browser.cjs
node tests/tablet-browser.cjs
node tests/portrait-pen-17-browser.cjs
node tests/studio-tools-browser.cjs
node tests/lasso-layer-browser.cjs
node tests/model-browser.cjs
node tests/retouch-photo-browser.cjs
node tests/books-batch-17-browser.cjs $env:GLASSLINE_URL
node tests/pwa-static-browser.cjs
```

**Model, sikker forbindelse og migration.** Til de tre tests af native funktioner skal Python 3.12 x64 og Visual C++ x64 være klargjort som beskrevet i installationsvejledningen. Kør MI-GAN-prøverne en ad gangen. Studioserveren behandler ét modeljob ad gangen. Til TLS-prøven skal OpenSSL være på PATH. Til migration skal du pege på dine udpakkede 1.4.2- og 1.6-programmapper, hvor index.html ligger. De to migrationsprøver bruger egne testservere på midlertidige porte.

```powershell
node tests/reflection-model-live.cjs
node tests/reflection-model-live.cjs --auto
node tests/native-local-browser.cjs
node tests/pwa-tls.cjs --browser
node tests/update-browser.cjs 'C:\Studio-Test\1.4.2' .
node tests/compatibility-17-browser.cjs 'C:\Studio-Test\1.4.2' 'C:\Studio-Test\1.6' .
```

Ved en ny, kontrolleret udgivelse opdaterer `node tools/build-pwa.cjs` service worker og integritetsmanifest ud fra browserfilerne. `--check` kontrollerer kun. SHA-256 bruges til at opdage beskadigede eller ufuldstændige overførsler. ZIP-arkiverne er usignerede. En separat kontrolsum for hver ZIP følger med leveringen. Det samlede uddrag af prøvekørslerne ligger i [testresultater](tests/RESULTATER.txt).
