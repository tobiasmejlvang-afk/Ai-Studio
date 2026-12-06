# Bisse’s Ai Studio

Et lokalt billedstudie til Windows med dansk brugerflade. Importér et foto,
redigér på Lysbordet, og gem projektet eller eksportér en kopi. Originalen
bevares separat fra dine ændringer.

Studiet åbner første gang med den syntetiske kystscene Nordkysten, som
browseren rasteriserer fra en SVG. Vælg kameralogoet Stål eller Guld i
indstillingerne.

## Start på Windows

1. Hent kildekoden, og pak den ud i en almindelig mappe.
2. Installér Node.js 20 eller nyere. Kør **Start-Bisses-Ai-Studio.cmd**.
3. Brug **Installer-billeddekodere.ps1** til RAW og HEIF. Brug
   **Installer-lokal-model.cmd** til lokal generativ redigering med MI-GAN.
   Begge installere bruger Python 3.12 på Windows. Installationen henter
   afhængigheder og model. Billedbehandlingen kan derefter køre lokalt.

Se [den fulde startvejledning](START-HER.md) og
[formatoversigten](quality/RAW-OG-HEIF.md).

## Tests

Kør `node --test tests/engine.test.cjs` for billedmotorens enhedstests.
Til browsertestene skal appen køre lokalt. Kør
`npm install --no-save --package-lock=false playwright`, og brug
`node tests/studio-browser.cjs`.
Test af RAW, HEIF og lokal generering kræver de respektive installere. Se
[modelvejledningen](local-model/README.md) for værktøjerne til den lokale model.

[Billedkredit og tredjepartslicenser](TREDJEPART.md).

[Teststatus for 1.4](quality/Teststatus-1.4.md).
