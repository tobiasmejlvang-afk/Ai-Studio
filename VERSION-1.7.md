# Bisse’s Ai Studio 1.7 · versionsgennemgang

Version 1.7 samler værktøjskassen fra den separate 1.4.2-PWA med redigeringen, projektlæseren og bøgerne fra 1.6. Sammenligningen omfatter den leverede 1.4.2-pakke, kildekoden ved tagget v1.6 og Windows-arkivet på den tilhørende GitHub-udgivelse. 1.7 leveres separat til udpakning eller egen statisk hosting.

| Område | Hvad gennemgangen viste | Valg i 1.7 |
| --- | --- | --- |
| Værktøjskasse | Filer med navnet studio-tools.js har to forskellige opgaver. 1.4.2 bruger filen til lasso og retouchering. 1.6 bruger den bl.a. til objektlag og generativ redigering. | Begge moduler indlæses med hver sit navn. En fælles værktøjskasse og Ctrl+K giver adgang til funktionerne. |
| Objektmarkering | 1.4.2 kan markere med frihånd og den trænede U²-Net-model, isolere motivet og hente et transparent udklip. 1.6 kan placere et billede som et flytbart lag. | Lassoen kan nu sende sit udklip direkte til et andet billede i samme projekt. Først ved **Gem objektlag** tilføjes laget til målbilledets historik. |
| Auto | 1.4.2 har lokal, billedstyret korrektion af skygger og genskin. 1.6 måler billeder før og efter et redigeringsforslag og kan lære af brugerens godkendte stilvalg, når hukommelsen er slået til. | Værktøjskassen kan afgrænse en korrektion med lasso. **AI-studie → Auto** giver en samlet billedvurdering. Projektet bevarer indstillinger og gemte stilvalg. |
| Portræt og pennestyring | 1.6 gemmer portrætmasker som strøg. 1.4.2 kender pennetryk og afbrudte bevægelser. | Nye portrætstrøg kan gemme tryk pr. punkt. Gamle masker med to koordinater pr. punkt kan stadig åbnes. Afbrudt input afsluttes uden en løs streg. |
| Projekter og bøger | 1.6 føjer bl.a. indlejrede objektkilder og foto- og scrapbøger til det flytbare projekt. | 1.7 bruger den nyere projektlæser. Originalbytes, masker, objektlag, historik og bogsider følger med mellem enheder via **Gem projekt**. |
| Installation og opdatering | 1.4.2 fører kontrolsummer for sine programfiler. 1.6 kan installeres fra en webundermappe, men dens cache er fælles for flere installationer på samme websted. | Den nye cache identificeres af udgavens indhold og installationssti. En ny version skal hente og verificere alle programfiler, før den bliver klar. Åbne klienter får lov at afslutte. |
| Lokal billedbehandling | Den officielle Windows-udgave af 1.6 har MI-GAN-vægte og x64-biblioteker til RAW/HEIF og inferens. | De samme Windows-komponenter følger med fuldpakken. Browserværktøjerne er samlet i en separat, mindre webpakke. Tabletadgang til værtsfunktionerne bruger privat HTTPS og login. |

## Et udklip fra start til slut

Importér to billeder til samme projekt. Åbn motivets billede og vælg **Værktøjskasse → Lasso → Auto-markér motiv**. Tegn først en løs ring om det ønskede motiv, hvis der er flere kandidater. Ret markeringen med **Tilføj** eller **Træk fra**. Vælg **Placér på et andet billede**, vælg baggrunden og tryk **Placér som objektlag**. Flyt, skalér eller drej motivet, og vælg **Gem objektlag**, når placeringen passer. **Fortryd** tager lagændringen af igen.

Det indlejrede lag har op til 1.200 pixels på længste led, ligesom andre objektlag i 1.6. **Klip ud som PNG** bevarer i stedet de synlige pixels i den aktuelle redigeringsopløsning. **Isolér motiv → Gem som nyt billede** beholder billedfladens mål og giver en gennemsigtig baggrund.

## Hvad Auto kan bedømme

**Auto-markér motiv** bruger en medfølgende model til at finde et fremtrædende motiv. En lokal reserveanalyse bruger farver og kanter. En tæt gruppe objekter eller et motiv med næsten samme farve som baggrunden kan kræve, at du retter markeringen. **Fjern skygger** og **Fjern refleksioner** beregner lokale lys- og farvekorrektioner. Ved kraftigt genskin kan **Udfyld med lokal model** rekonstruere det markerede område på værtscomputeren. Et helt skjult område udfyldes ud fra omgivelserne. Før/efter-visning og en særskilt gemmehandling giver dig kontrollen over resultatet.

## Skift fra en tidligere version

Gem først en projektfil i den gamle udgave og luk alle studievinduer på hver enhed. Det er især vigtigt ved skift fra 1.6, hvis tidligere service worker henter fra netværket, når det er tilgængeligt. Brug en ny udpakningsmappe og genbrug adressen, protokollen, porten og browserprofilen for at bevare adgangen til autosave. Ved flytning til en anden adresse eller enhed åbner du den gemte projektfil manuelt.

Behold den gamle projektfil og programmappe til tilbagerulning. 1.4.2 kunne i den praktiske prøve ikke åbne et nyere projekt med indlejrede objektlag. 1.7 kan åbne prøveprojekter fra begge forgængere. Resultater og gentagelige kommandoer findes i [teststatus](TESTSTATUS.md).
