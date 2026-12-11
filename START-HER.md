# Start her · Bisse’s Ai Studio 1.10.1

**På Windows** pakker du hele `Bisse-Ai-Studio-1.10.1-Windows.zip` ud i en ny mappe. Installér en understøttet Node.js LTS (minimum 20). Dobbeltklik på **Start-Windows.cmd** og behold vinduet åbent. Åbn `http://127.0.0.1:47612/` i Edge eller Chrome. Under **App og opdateringer** venter du på **Offline-cache klar** og vælger **Installér app**.

**På Samsung Galaxy Tab S8 Ultra** kan du bruge Windows-pc’en som vært. Forbind begge enheder til samme private Wi-Fi. Brug den betroede HTTPS-adresse, adgangskoden og trinene i [installationsvejledningen](INSTALLATION.md#samsung-galaxy-tab-s8-ultra). Første installation kræver forbindelse. Til lasso, automarkering og lyskorrektion kan du derefter åbne den installerede app offline.

**Opdaterer du fra en tidligere version?** Gem en `.bisse`-kopi. Luk alle studiets faner og appvinduer, stop den gamle server, og start 1.10.1 fra den nye mappe på samme adresse og i samme browserprofil. Behold både den gamle mappe og projektkopien.

**Til tryk** åbner du en gemt foto- eller scrapbog og vælger **Bøger → Tryk og udgivelse**. ICC-farveprøve, CMYK og PDF/X-4 bruger Python 3.12 x64, den lokale Windows-server og trykkeriets CMYK-ICC-profil. De nødvendige trykmoduler ligger i Windows-pakken. [Trin og formater](quality/1.10/ICC-OG-TRYK.md)

## Prøv den nye arbejdsgang

1. Importér to fotos. Vælg det foto, du vil klippe noget ud af.
2. Åbn **Værktøjskasse → Lasso → Markér motiv automatisk**. Ret kanten med **Tilføj** eller **Træk fra**.
3. Vælg **Placér på et andet billede → Vælg baggrundsbillede → Placér som objektlag**. Tilpas placering, bredde og rotation. Tryk **Gem objektlag**, når det sidder rigtigt.
4. Prøv **Fjern skygger** eller **Fjern refleksioner** i værktøjskassen. Analysen starter automatisk. Brug **Styrke** og **Vis før**, og vælg **Gem som nyt billede** for at beholde resultatet.

**Har du webpakken?** `Bisse-Ai-Studio-1.10.1-Web.zip` er til en statisk HTTPS-vært. Gå til [opsætning af webudgaven](INSTALLATION.md#statisk-webudgave) for at installere den på Windows eller tablet. Windows-pakken indeholder desuden lokal MI-GAN og billeddekodere til RAW/HEIF.

Brug **Gem projekt** til en flytbar `.bisse` med originaler og redigeringer. Brug **Eksportér** til en færdig billedkopi.
