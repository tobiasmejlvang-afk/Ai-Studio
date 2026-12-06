# Teststatus for Bisse’s Ai Studio 1.4

| Arbejdsrum | Afprøvet i Microsoft Edge på Windows |
|---|---|
| Bibliotek | Import, søgning, mappe og bedømmelse, papirkurv og gendannelse |
| Redigering | Synkron eksponeringsskive, skyder og talfelt, lokale masker, før/efter ved samme geometri, fortryd og gentag |
| AI-studie | Målinger og forslag fra billeddata. Med installeret MI-GAN kørte fjernelse, udvidelse og referenceerstatning på CPU |
| Design | Tekst-, foto- og formlag, lagrækkefølge og tekst efter genindlæsning, prøveark, RGB-PDF og side-PNG ved 300 ppi |
| Batch | Referencebaseret lys og hvidbalance, afviger, pause, afbrydelse og genoptagelse efter browserreload. Tre unikke eksportfiler og uændrede originaler |
| Indstillinger | Tema, logo, gemt valg, lokalt projektlager og genåbning af en `.glassline`-fil fra 1.3 i 1.4 |

Bayer-DNG og HEVC-kodet HEIC blev dekodet via LibRaw og libheif. Begge originale filer og de afkodede kopier overlevede en genåbning. JPEG-eksport rettede EXIF-retning og udelod GPS. PNG beholdt helt og delvist gennemsigtige pixels. En lokal maske ændrede ingen pixels uden for sit område.

Touch blev afprøvet med Edge-emulering i høj- og bredformat. Fysisk tablet og S Pen er ikke testet. Den offentlige kildepakke indeholder Stål, Guld og Neon og bruger den oprindelige Nordkysten-JPEG som demobillede.
