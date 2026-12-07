# Opdatér Bisse’s Ai Studio fra 1.6 til 1.7

## Installeret webapp

1. Gem arbejdet. Luk alle studiets åbne faner og appvinduer.
2. Åbn appen igen med internet på [den eksisterende adresse](https://tobiasmejlvang-afk.github.io/Ai-Studio/). Den nye version bekræfter sine programfiler før skiftet.
3. Vælg **App · PWA**. Hvis der står, at en opdatering er klar, luk alle studiets faner og appvinduer igen og åbn appen. **Offline-cache klar** viser, at appen er klar til at starte uden net.

Brug samme browserprofil og samme adresse for at beholde browserens projektlager og indstillinger. Et gemt `.bisse`-projekt kan også flyttes mellem profiler og enheder.

## Lokal Windows-udgave

1. Gem en `.bisse`-kopi. Luk studiets faner og appvinduer. Stop den gamle lokale server med `Ctrl+C` i dens kommandovindue.
2. Hent [Windows-opdateringen](https://github.com/tobiasmejlvang-afk/Ai-Studio/releases/download/v1.7/Opdater-Bisse-Ai-Studio-1.7-Windows.zip). Udpak den i din eksisterende programmappe ved siden af `Start-Bisses-Ai-Studio.cmd`.
3. Dobbeltklik på `Opdater-til-1.7.cmd`.
4. Åbn `Start-Windows.cmd` og brug den samme lokale adresse og browserprofil som før.

Opdatereren bruger den Node.js-installation, studiet allerede kræver. Den henter Windows-pakken fra GitHub, kontrollerer SHA-256 og gemmer en kopi af de programfiler, den erstatter. Hvis installationen afbrydes af en filfejl, gendanner den de programfiler, den allerede har ændret. Hvis netværket blokerer hentningen, kan du hente `Bisse-Ai-Studio-1.7-Windows.zip` i browseren, lægge den i samme mappe og køre opdatereren igen.

Du kan også udpakke den fulde Windows-pakke i en ny mappe, stoppe den gamle server og starte 1.7 på samme lokale adresse. Den tidligere programmappe kan da bruges til tilbagerulning.

## Verificeret opdatering

- Edge åbnede 1.7 efter lukning af den sidste 1.6-fane. Billedets SHA-256, redigeringshistorikken, PNG-objektlaget og visningsindstillingerne var identiske. Efterfølgende genindlæsning offline bestod.
- Opdateringen i Windows blev prøvet med en kopi af 1.6-programmappen og det udgivne 1.7-arkiv.
- Windows-pakkens SHA-256 er `7125bc4fb099e5f41fce07cf336601f3d1152b13ce3770a43d62669138e94fa6`. Webpakkens SHA-256 er `264a6d0757a8b3e05579a7269742a17745696211e37c13029e0fd4dc1f8639fe`.
