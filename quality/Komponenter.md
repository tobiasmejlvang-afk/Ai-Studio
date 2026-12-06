# Glassline · Komponenter og designkontrol

## Designvariabler

`styles.css` ejer farver, typografi, linjer, afrunding og fokus. `brand.js` samler arbejdsnavnet. Det samme appikon ligger i `assets/mark.svg` og bruges af browserfanen, produktmærket og identitetstavlen. Den monokrome variant har de samme baner i `assets/mark-mono.svg`. `assets/tools.svg` viser værktøjsikonerne ved 16 og 20 px, bygget fra de samme redigerbare SVG-symboler som i grænsefladen.

| Gruppe | Standard | Rolle |
|---|---|---|
| Overflader | `--bg #101216`, `--surface #181A1E`, `--raised #22252A` | Arbejdsrum, panel og hævet værktøj |
| Neutral flade | `--neutral-stage #101010` | Billedfelt i alle temaer |
| Tekst | `--text #EEEFF0`, `--muted #B6B9BF`, `--faint #969BA4` | Brødtekst, hjælpetekst og målinger |
| Aktiv | `--accent #E5A984`, `--accent-dark #2B1D17` | Aktiv værktøjstilstand og primær handling |
| Tilstand | `--error #F4A99E`, `--success #A7C7B1` | Status og fejl sammen med tekst |
| Typografi | `--serif`, `--sans`, `--mono` | Georgia, Segoe UI og Cascadia Mono med lokale alternativer |
| Fokus og geometri | `--focus`, `--radius`, `--page-gutter` | Synlig fokusramme, 5 px hjørner og fleksible margener |

## Arbejdsflade

| Komponent | Brug | Tilstande og input |
|---|---|---|
| Værktøjsknap | Knap med ikon, tekst eller tilgængeligt navn | Hover, tydeligt tastaturfokus, aktiv tilstand med `aria-pressed`, inaktiv handling med `disabled`. |
| Slider med talfelt | Finjustering af billedparametre og masker | Piletaster i slider, præcis værdi i talfelt, fokusmarkering, større greb på touch. |
| Inspektør | Histogram, forklaring, styrke og værktøj | Kanten adskiller grupper. Deltager i sidens læserækkefølge. Flytter ned under billedet i tablet-højformat. |
| Lysbord | Neutral visning af én beskæring og ét zoomniveau | Før/efter indlæses som lag med skillelinje og tydelige mærker. Ren visning skjuler arbejdsmarkeringer. |
| Filmstrimmel | Billeder og navngivne versioner | Aktiv version har kobberkant og programmatisk tilstand. Strimlen ruller vandret med touch. |
| Maske og klipning | Vis kildepixels med en aktiv billedmarkering | Maskeoverlejring og klipning kan slukkes. Penselområdet angiver egen pegeinteraktion. |
| Status og dialog | Ventetid, fejl, eksport og kommandoer | Levende statusfelt, fokuserbar dialog, undslip med Escape og fuldskærm til kommandofelt. |
| Enhedstilpasning | Mus, tastatur og større berøringsmål | Fast inspektør ved siden af billedet på brede skærme. Stak i stående format. Reduceret bevægelse følger systemet. |

## Identitetsaudit

- **Farver.** Den færdige app bruger samme farvevariabler som tavlen. Canvas ligger på neutralt #101010. Kobber på billedet vises kun ved en aktiv markering. Lyst tema har separate grænsefladefarver og deler den neutrale billedflade.
- **Kontrast.** Perlemor har 15,13:1 mod skiferpanelet. Hjælpetekst har 8,86:1, dæmpede målinger 6,24:1 og kobber 8,58:1 på samme flade. Målt fra designvariablerne.
- **Typografi.** Tavlen bruger de samme tre stakke som appen. Browseren kan vælge et lokalt alternativ, hvis første skrifttype mangler.
- **Logo.** Tavle, produkt og browserfane bruger den samme SVG-fil. Monokromvarianten afviger i stregfarve og udelader ikonets udfyldning.
- **Ordvalg.** App og skitser bruger Lysbord, Filmstrimmel, Original og Redigeret. Skitsens kort viser “Dæmp kun himlen” ved den pågældende prøveopgave. Appens forslag og styrke følger det målte billede og er derfor datadrevne.
- **Widgets og ikoner.** Panelet, knapper og ikoner bruger samme grundfarver. Små mærker, værdier og genveje bruger måletypografien. Edge-visninger følger med i `previews`.
- **Kvalitetsmetode.** Superdesign og AI Graphic Design udføres her som en lokal skitsesammenligning. Superdesigns præflight stoppede ved manglende `npx`. Canva-gennemgangen brugte lokalt layout, navne, farver, læsbarhed og redigerbarhed. Tavlen er lokal HTML/SVG; der er ikke oprettet et eksternt brandkit.
