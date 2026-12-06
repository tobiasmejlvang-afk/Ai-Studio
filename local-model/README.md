# MI-GAN i Glassline

MI-GAN er en trænet GAN til billedudfyldning. Glassline afvikler den med ONNX Runtime på CPU. Modellen er udgivet under MIT. Installerens eventuelle netværkskald henter model eller Python-pakker. Under redigering kører inferens på Windows-maskinen med lokale PNG-kopier. [Model og licens](https://github.com/Picsart-AI-Research/MI-GAN) · [Forfatterens ONNX-fil](https://huggingface.co/andraniksargsyan/migan/blob/406830d0fa60666da0071c342ad2fbc8f30c5c64/migan_pipeline_v2.onnx)

- **Fjernelse** regenererer det valgte område fra billedets omgivelser.
- **Udvidelse** giver MI-GAN et lokalt overlap som kontekst. Den udfyldte kant tilpasses de tilstødende farver og lysværdier. De eksisterende billedpixels bevares, og blandingen ligger i den tilføjede del.
- **Erstatning med reference** bruger MI-GAN til at generere baggrunden i det markerede område. Glassline lægger derefter den originale reference ovenpå med bløde kanter og gennemsigtighed. Blandingen sker i lineært lys og inden for det valgte område. For et helt ugennemsigtigt referencefoto tones billedets ramme ned. Referencens egen baggrund kan stadig ses i dette tilfælde.

Områder uden for brugerens maske kopieres pixel for pixel fra arbejdskopien. Modellen får et billede på op til 4.096 px pr. side og højst 12 megapixel. ONNX-modellen bruger 512 × 512 px i sit interne inferenstrin. Resultatet har de samme dimensioner som arbejdskopien i alle tre tilstande, inklusive den på forhånd udvidede flade ved udvidelse. Større, komplekse huller kan kræve en smallere maske eller flere operationer.

**Glassline 1.3** tilføjer lokal detaljekorrektion i den genererede udvidelse og mulighed for kontaktskygge ved referenceerstatning. Skyggen beregnes ud fra den lokale baggrund, motivets alfakanal og den valgte maskes form. Skyggestyrken går fra 0 til 150 %. På buede eller ensartede overflader kan brugeren bekræfte kontakten ved motivets fod.

Vælg **Glassline 1.2** eller **Glassline 1.1** i feltet **Kantovergang** for at reproducere en tidligere behandling. Kommandolinjen bruger henholdsvis `--transition natural` og `--transition previous`. I 1.3-profilen (`--transition studio`) kan kontaktskyggen styres med `--contact-shadow-strength` fra 0 til 1,5 og det valgfrie flag `--contact-shadow-surface`.

Hvis Glassline melder en manglende lokal model, kør `Installer-lokal-model.cmd`. Kommandoen bruger Python 3.12 i den lokale Codex-runtime, hvis den findes, eller en Python-installation på PATH. Hvis du har valgt en anden Python, sæt `GLASSLINE_PYTHON` til dens eksekverbare fil. Modelfilen tjekkes med SHA-256 før den bliver anvendt. [ONNX Runtime](https://onnxruntime.ai/docs/api/python/api_summary.html)
