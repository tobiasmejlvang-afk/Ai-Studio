# Installation og brug · Bisse’s Ai Studio 1.7

## Vælg pakke

| Pakke | Passer til | Medfølger |
| --- | --- | --- |
| **Bisse-Ai-Studio-1.7-Windows.zip** | En Windows-pc eller en Galaxy Tab S8 Ultra, som skal kunne bruge pc’ens lokale model | Hele webappen, Windows-startfiler, lokal studioserver, MI-GAN-vægte og de native Python-pakker fra Windows-udgaven af 1.6 til modelkørsel og billeddekodning |
| **Bisse-Ai-Studio-1.7-Web.zip** | En statisk HTTPS-vært, hvorfra du installerer på Windows eller tablet | Browserens editor, objektlag, lasso, offline-motivmodel, automatisk skygge- og refleksionskorrektion, manifest og service worker |

Begge pakker er selvstændige udgivelser. En eksisterende GitHub Pages-adresse kan stadig vise en tidligere version. Den valgte vært skal først have filerne fra 1.7. Dine projekter kan flyttes mellem installationer med **Gem projekt** og **Åbn projekt**.

## Windows

1. Bruger du allerede studiet, så følg først [opdatering og tilbagerulning](#opdatering-og-tilbagerulning).
2. Pak hele Windows-arkivet ud i en ny mappe, f.eks. `Bisse-Studio-1.7` i Dokumenter. Placér mappen et sted, hvor du har skriveadgang. Behold mappestrukturen efter udpakningen.
3. Installér en understøttet Node.js LTS, hvis pc’en mangler Node. Startfilen kræver version 20 eller nyere. Tjek eventuelt i PowerShell med `node --version`. [Hent Node.js](https://nodejs.org/en/download)
4. Dobbeltklik på **Start-Windows.cmd**, og lad kommandovinduet stå åbent. Åbn `http://127.0.0.1:47612/` i Edge eller Chrome, hvis browseren ikke åbner selv. Loopback-adressen kan også installeres som PWA.
5. Åbn **App · PWA** nederst til højre. Vent på **Offline-cache klar**. Vælg **Installér app**, eller brug browserens installationsikon eller installationsmenu. Åbn derefter studiet fra Start-menuen i den samme browserprofil.

**RAW, HEIF og MI-GAN på pc’en.** Installér 64-bit Python 3.12 og Microsoft Visual C++ Redistributable x64, hvis de mangler. Windows-pakken leverer de tilhørende Python-moduler og modelvægtene. En komplet udpakning kræver normalt ingen separat modelinstallation. Startfilen kobler de installerede Microsoft-runtimefiler til de medfølgende native komponenter. [Python til Windows](https://www.python.org/downloads/windows/) · [Microsoft Visual C++ Redistributable](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist)

Hvis Python ligger et særligt sted, kan du vælge fortolkeren i den PowerShell, hvor du starter studiet. Udskift eksempelstien med din egen.

```powershell
$env:GLASSLINE_PYTHON = 'C:\Python312\python.exe'
.\Start-Windows.cmd
```

Ved manglende pakker findes **Installer-billeddekodere.ps1** og **Installer-lokal-model.cmd** i Windows-arkivet. De er reparationsværktøjer og kan kræve internet. Du kan kontrollere modelstatus ved at åbne **AI-studie → Åbn generativ redigering**.

## Samsung Galaxy Tab S8 Ultra

En Galaxy kan installere webudgaven direkte fra en betroet HTTPS-vært. Vil du også køre MI-GAN eller importere RAW/HEIF via din egen Windows-pc, bruger du Windows-udgaven som vært med trinene nedenfor. På tabletten betyder `localhost` selve tabletten. Det er **pc’ens private IPv4-adresse**, der skal stå i tabletbrowseren.

1. Forbind pc og tablet til samme private Wi-Fi. Find pc’ens IPv4-adresse med `ipconfig`. Erstat `192.168.1.50` i alle eksempler med adressen på din pc. En DHCP-reservation gør adressen stabil. Har du allerede en fungerende 1.4.2-opsætning, kan du genbruge dens gyldige certifikat, nøgle, adresse og port.
2. Sørg for et HTTPS-certifikat med den valgte IP-adresse i **Subject Alternative Name**, udstedt af en certifikatudsteder, tabletten har tillid til. Hvis du bruger en privat rod-CA med mkcert, kør følgende i PowerShell på pc’en, efter at mkcert er installeret. [mkcert og installationsmuligheder](https://github.com/FiloSottile/mkcert)

   ```powershell
   $ip = '192.168.1.50'
   $tlsMappe = Join-Path $env:USERPROFILE 'Bisse-TLS'
   New-Item -ItemType Directory -Force $tlsMappe | Out-Null
   mkcert -install
   mkcert -cert-file "$tlsMappe\bisse-cert.pem" -key-file "$tlsMappe\bisse-key.pem" $ip
   mkcert -CAROOT
   ```

3. Kopiér det offentlige `rootCA.pem` fra mappen, som sidste kommando viser, direkte til din egen tablet, f.eks. via USB. Giv kopien endelsen `.crt`. Sammenhold certifikatets fingeraftryk på begge enheder, hvis det vises. Søg efter **CA-certifikat** i Samsungs Indstillinger, og installér det som en betroet CA. Menunavne kan variere med One UI. Behold de private filer `rootCA-key.pem` og `bisse-key.pem` på pc’en. Rodnøglen kan udstede andre certifikater, som tabletten vil stole på. Fjern CA-certifikatet fra enheden, når du stopper med at bruge det. [Androids certifikatindstillinger](https://support.google.com/pixelphone/answer/2844832?hl=da)
4. Stop en eventuel anden studioserver på port 47612 med **Ctrl+C**. Åbn PowerShell i den udpakkede studiemappe. Start HTTPS-værten med følgende kommando og vælg en særskilt adgangskode på mindst 20 tegn, når du bliver spurgt.

   ```powershell
   .\Start-Tablet.ps1 -LanIP '192.168.1.50' -Cert "$env:USERPROFILE\Bisse-TLS\bisse-cert.pem" -Key "$env:USERPROFILE\Bisse-TLS\bisse-key.pem"
   ```

5. Tillad om nødvendigt den indgående forbindelse i Windows Firewall på **Privat** netværksprofil. Adgangen kan begrænses til TCP-port 47612 og tablettens private IP. Der skal ikke viderestilles en port i routeren. Lad PowerShell-vinduet stå åbent.
6. Åbn `https://192.168.1.50:47612/` i Chrome på tabletten. Log ind som **bisse** med adgangskoden fra trin 4. Hvis browseren viser en certifikatfejl, ret IP, certifikatets gyldighed eller rod-CA-tilliden før installation. Åbn **App · PWA**, vent på **Offline-cache klar**, og tryk **Installér app**. Chrome kan også vise **Føj til startskærm → Installér**.
7. Åbn fra hjemmeskærmen og importér et billede. Brug fingeren eller S Pen til lasso. I portrættets maskepensel styrer pennetrykket bredden. Et afbrudt portrætstrøg kan tegnes igen. Et godt første forsøg er at tegne en løs lasso med pennen og lade **Auto-markér motiv** finde den nærmeste kant.

## Statisk webudgave

1. Pak **Bisse-Ai-Studio-1.7-Web.zip** ud. Servér filerne fra mappen med **index.html**, inklusive alle undermapper, på din egen HTTPS-vært. Du kan også bruge en undermappe som `/studio/`. Sørg for, at undermappens adresse slutter med skråstreg.
2. Værten skal levere almindelige filer med korrekt MIME-type for JavaScript, WebAssembly (`application/wasm`) og manifest (`application/manifest+json`). Bevar filnavne og bytes. Lad den reelle **sw.js** være tilgængelig i appens mappe. Undgå viderestilling af manglende statiske filer til en HTML-forside.
3. Åbn webadressen, og vent på **App · PWA → Offline-cache klar**. Installér via knappen eller browserens menu, som på Windows og Galaxy ovenfor. Åbning af selve ZIP-filen eller af `index.html` som lokal fil giver ingen service worker.
4. Et statisk websted kører browserens funktioner. Ved funktioner, som kræver studioserveren, skal du åbne Windows-udgavens loopback-adresse eller tabletadressen fra det foregående afsnit. Brug en `.bisse`-fil til at flytte projektet, hvis du skifter mellem webudgaven og pc’ens server.

## Værktøjskassen

Åbn et billede og vælg **Værktøjskasse** over arbejdsområdet. På et tastatur kan du trykke **Ctrl+K**, søge på **Lasso og udklip**, **Fjern skygger** eller **Fjern refleksioner** og trykke **Fortsæt**. **Flere værktøjer i studiet** åbner bl.a. de øvrige redigeringsrum.

| Opgave | Betjening |
| --- | --- |
| Markér motivet | Åbn **Lasso → Auto-markér motiv**. Den medfølgende U²-Net-model søger efter et tydeligt motiv. Hvis du tegnede en løs lasso først, hjælper den med at vælge objektet. Studiet kan falde tilbage til lokal farve- og kantanalyse. |
| Ret markeringen | Brug **Tilføj** eller **Træk fra**, og tegn omkring de områder, der skal med eller væk. **Fortryd streg** går et trin tilbage. **Ny lasso** skifter til at erstatte markeringen med næste streg. |
| Fjern baggrunden | Tryk **Isolér motiv**. Det ternede område viser gennemsigtighed. **Gem som nyt billede** lægger en separat PNG i projektet. |
| Fjern objektet | **Fjern det markerede** gør området gennemsigtigt. Gem kopien separat. Til at udfylde et hul med nyt indhold findes **AI-studie → Åbn generativ redigering** på Windows-værten. |
| Hent en separat udklipsfil | Tryk **Klip ud som PNG**. Filen bliver beskåret til udklippets synlige pixels og bevarer gennemsigtige kanter. |
| Placér udklippet på et andet foto | Importér begge fotos og markér objektet i kildefotoet. Åbn **Placér på et andet billede**. Vælg en modtager under **Vælg baggrundsbillede** og tryk **Placér som objektlag**. |
| Gør objektlaget færdigt | Studiet åbner målfotoet i **Portræt**. Justér **Vandret**, **Lodret**, **Bredde**, **Opacitet** og **Rotation**. **Gem objektlag** gemmer laget på målfotoet, mens **Annuller** kasserer kladden. Du kan bagefter vælge **Placér** for at flytte laget, eller bruge **Fortryd** og **Gentag**. |

Et foto kan have op til seks aktive objektlag. Et udklip, der overføres til et andet foto som lag, bliver højst 1.200 px på længste led. **Klip ud som PNG** giver en separat fil ved det aktuelle billedes udklipsmål. Gem projektet som `.bisse` for at tage både originaler, lag og historik med til næste enhed.

## Auto til skygger og refleksioner

**Fjern skygger** leder efter lokale mørke områder, som har en tilsvarende overfladefarve i nærheden. Den beregner en korrektion og viser resultatet. Kommer en mørk trøje eller andet motiv med, kan du tegne en lasso om skyggen først og derefter vælge **Fjern skygger**.

**Fjern refleksioner** leder efter lyse genskin og slør. Analysen starter, når du åbner værktøjet. Træk i **Styrke**, og sammenlign med **Vis før** og **Vis efter**. En lasso begrænser virkningen til det valgte område. Hvis du vil beholde resultatet, tryk **Gem som nyt billede**. Hvis Auto ikke finder en brugbar rettelse, viser studiet en besked.

**Udfyld med lokal model** kan bruges i Windows-udgaven eller fra den parrede tablet. Giv MI-GAN et lille område omkring den vanskelige refleksion, enten fra din lasso eller fra Auto. Gennemse den orange maske og tryk **Kør lokal model**. Den sender en arbejdskopi på højst 1.024 px på længste led og masken til din egen studioserver. Se rekonstruktionen, og vælg **Gem genereret version**, hvis du vil beholde den. Det skjulte indhold bliver estimeret ud fra omgivelserne. Ved spejlblanke eller helt udbrændte områder kan modellen derfor tegne noget andet end den oprindelige detalje.

## Offline og lokale AI-forbindelser

| Situation | Hvad du kan bruge |
| --- | --- |
| Appen viser **Offline-cache klar**, og enheden er offline | Åbn appen igen. Browserens billedmotor, lasso, Auto-markering, lyskorrektion, objektlag, bogværktøjer og gemte projekter kan bruges på enheden. Åbn mindst ét eksisterende projekt eller importér billeder fra enhedens filer. |
| Pc’en kører, og tabletten er på det samme private Wi-Fi | Via studioets godkendte HTTPS-adresse kan tabletten bruge pc’ens MI-GAN og RAW/HEIF-dekodere. De medfølgende komponenter kan køre uden internet, når værtskravene er opfyldt. |
| Du kører selv ComfyUI på Windows | Start den normale Windows-loopbackserver. ComfyUI skal køre lokalt på dens godkendte port, normalt 8188. Studiet viser modtager og workflow før godkendelse. Tablettens LAN-server lukker for ComfyUI. |

Offline-cachen rummer forudvalgte programfiler og browserens model. Projektet ligger i browserens lokale lager, knyttet til adresse og profil. Enheden kan rydde browserlageret. Gem derfor en separat `.bisse` før flytning, opdatering eller oprydning. Windows og Galaxy har hver sit projektlager. **Eksportér** laver en færdig billedfil, mens **Gem projekt** tager originaler og redigeringer med.

## Opdatering og tilbagerulning

1. **Mens den gamle udgave kører**, afslut igangværende modeljobs, gem objektlag og andre kladder, og vælg **Gem projekt**. Gem filen uden for programmappen med versionen i navnet. Tag en kopi af hvert projekt, du vil kunne genåbne i den gamle udgave.
2. Luk **alle** studiets appvinduer og browserfaner på de berørte enheder. Stop den gamle server med **Ctrl+C**. Dette er især vigtigt ved skift fra 1.6, hvor den tidligere service worker kan have en anden opdateringsstrategi. Behold den gamle programmappe.
3. Udpak hele den nye pakke i en **ny** mappe. Start dens server. Brug samme protokol, værtsnavn/IP, port og browserprofil som før. Hvis den gamle adresse var `localhost`, vil `127.0.0.1` have sit eget browserlager. På et statisk websted skal appens adresse og undermappe bevares. Gør hele den nye mappe tilgængelig samlet.
4. Åbn studiet, og brug **App · PWA → Kontrollér opdatering**, hvis panelet er tilgængeligt. Den nye service worker kontrollerer SHA-256 for alle 47 programfiler, før den gør opdateringen klar. Når panelet melder **Ny version er klar**, luk igen alle studiets vinduer og faner på enheden. Genåbn, kontrollér versionsnummer 1.7 og vent på **Offline-cache klar**. Hvis en overførsel blev afbrudt, genopret forbindelsen og prøv igen. Gem projektet, før du foretager yderligere ændringer.
5. Ved **tilbagerulning** gemmer du også det nye arbejde i en særskilt `.bisse`, lukker alle vinduer, stopper den nye server og starter den gamle mappe på samme adresse. Genåbn online og luk/genåbn om nødvendigt igen for at lade dens egen service worker overtage. Åbn din **projektkopi fra før opgraderingen**. I prøven afviste 1.4.2 et nyere projekt med indlejrede objektlag.

Du kan kontrollere et downloadet arkiv i PowerShell. Sammenhold den viste værdi for netop den fil med den angivne SHA-256 for samme udgivelse.

```powershell
Get-FileHash '.\Bisse-Ai-Studio-1.7-Windows.zip' -Algorithm SHA256
Get-FileHash '.\Bisse-Ai-Studio-1.7-Web.zip' -Algorithm SHA256
```

## Hvis noget driller

| Symptom | Tjek først |
| --- | --- |
| Appen viser en gammel version | Kontrollér servermappen og adressen, luk alle andre åbne studiovinduer, og genåbn med forbindelse til værten. |
| **Installér app** vises ikke | Åbn adressen i en almindelig Edge- eller Chrome-fane. Kontrollér HTTPS på tabletten, se status under **App · PWA**, og prøv browserens egen installationsmenu. |
| Tabletten kan ikke forbinde | Tjek pc’ens aktuelle IPv4-adresse, at **Start-Tablet.ps1** kører, og at privat Wi-Fi samt Windows Firewall tillader kontakten. Et gæstenet kan isolere enhederne fra hinanden. |
| Værktøjskassen har intet billede | Vælg et foto i biblioteket. Gem eller annullér en igangværende forhåndsvisning, hvis studiet beder om det. |
| MI-GAN eller native import er utilgængelig | Åbn via den lokale studioserver, og tjek Python 3.12 x64, Microsofts x64-runtime og en komplet Windows-udpakning. Browserens værktøjer og den medfølgende motivmodel kan bruges uafhængigt af disse komponenter. |
