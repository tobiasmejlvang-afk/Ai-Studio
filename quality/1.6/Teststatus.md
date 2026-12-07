# Teststatus for Bisse’s Ai Studio 1.6

## Lokale funktioner

De seks billedmotortests for histogram, klipning, farvestik, gennemsigtighed, masker, skarphed og billedfingeraftryk bestod.

Auto blev afprøvet med syntetiske motiver og nye målinger af de faktisk gengivne pixels. I den overbelyste prøve gik klipningen fra 22,2 % til 0 %. I den mørke prøve steg mellemtoneværdien fra 21,6 % til 29,8 %. Ekstrem farvemætning og ændring af synlig flade blev markeret til manuel vurdering.

Hukommelsens databehandling blev testet for samtykke, billedlighed, uafhængige kilder, modstridende valg og begrænsning af de foreslåede tal.

## Browserprøver i Edge på Windows

- Import, billedmålinger, dansk kommando, redigerbar himmelmaske og historik virkede som samlet arbejdsgang.
- Original og redigeret beholdt samme beskæring og zoom ved flytning af skillelinjen. Fortryd og gentag gav de forventede billedtilstande.
- Et downloadet projekt genåbnede i en ny browserkontekst med identisk SHA-256 for originalen, samme maske, historik og version. Autosave overlevede genindlæsning.
- JPEG-eksport udelod GPS. Transparent PNG genåbnede med alfaværdierne 0, 128 og 255. Det separate godkendelsesark blev eksporteret.
- Touch-emulering dækkede maskepensel og sammenligning i portrætformat samt sammenligning i landskab. Fysiske mobilenheder indgik ikke i testen.
- Portrætretouch ændrede det markerede område i et syntetisk portræt. Tre kontrolpixels uden for området var uændrede, afledningen bevarede 360 × 480 pixels, og originalen bevarede sin SHA-256.
- Frilægning med berøringsmarkering, delt visning og prøvebaggrund blev afprøvet. En eksporteret PNG blev genåbnet og målte alfa 255 på motivet og 0 i baggrunden.
- Et transparent objektlag viste ændrede pixels i forhåndsvisning, og placering og skala kunne ændres. Først ved anvendelse kom laget i historikken. Et genåbnet projekt bevarede samme SHA-256 for original, objektets PNG og det gengivne billede.
- Auto viste en kontrol med målte mellemtoner på et mørkt, syntetisk billede. Historikken fik først ét nyt trin ved **Anvend Auto**. Den frivillige hukommelse modtog ingen prøve med standardindstillingerne.
- En fotobog på 180 × 240 mm blev oprettet med tre sider. Placering, billedtilpasning, billedtekst, duplikering, rækkefølge og sletning af sider blev afprøvet. Eksporten gav en flersidet RGB-PDF, en 300 ppi RGB-PDF med beskærings- og bleedbokse, en PNG og et ZIP-arkiv med sidernes PNG-filer.
- En scrapbog blev oprettet med roteret foto, redigerbar note og tre sider. Både korrektur-PNG, side-PNG og PDF blev åbnet til kontrol.
- Webappen kørte fra en undermappe. Edge læste manifestets scope, dekodede appikonerne på 192 og 512 pixels og genindlæste appen og demobilledet offline via service worker. Portræt kunne åbnes ved 390 px bredde uden vandret dokumentrulning.

## Udpakket Windows-pakke

- LibRaw afkodede et Bayer-DNG uden indlejret JPEG. Libheif afkodede et HEVC-kodet HEIC med alfa 0–255. Orientering blev anvendt, og JPEG-eksport bevarede de forventede billedmål.
- Begge native billeder genåbnede fra en gemt projektfil med originaler og de afkodede rasterdata bevaret. Genåbningen krævede ingen ny dekodning.
- MI-GAN-fjernelse ændrede 9.240 pixels i masken, og erstatning med en uploadet reference ændrede 9.142. I begge prøver bevarede modellen alle 67.139 beskyttede pixels. Udvidelse fra 320 × 240 til 400 × 240 bevarede alle 76.800 beskyttede pixels. Appen gemte tre separate afledninger, og kildens SHA-256 var uændret.
- En projektfil i schema 1 og et ældre autosave blev åbnet med original, version og historik bevaret.

## Format og enheder

- Lokale webværktøjer bruger JPEG, PNG og WebP. Windows-pakken leverer integrationen til LibRaw, libheif og MI-GAN.
- Portrætjustering og frilægning tager udgangspunkt i brugerens markeringer i billedet. Automatisk kontrol af et forslag bygger på billedmålinger, særskilt fra et kunstnerisk valg.
- Leveringsformater for tryk afhænger af trykkeriets krav til farverum, beskæring og filstandard.
