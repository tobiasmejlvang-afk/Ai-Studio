# RAW og HEIF i Glassline

Import bevarer originalens bytes og opretter et separat PNG-redigeringsbillede ved fuld opløsning inden for 72 megapixel og en maksimal længde på 16.000 px. RAW pakkes ud og demosaiceres i LibRaw. HEIFs primære billede dekodes i libheif, som anvender containerens rotation og spejling én gang. LibRaw anvender selv kameraretning og hvidbalance. [LibRaw-parametre](https://letmaik.github.io/rawpy/api/rawpy.Params.html) · [HEIF-metadata](https://pillow-heif.readthedocs.io/en/stable/reference/HeifImage.html)

Redigeringsbilledet er 8-bit SDR sRGB. En understøttet HEIF-farveprofil konverteres til sRGB, og typiske HEIF-billeder uden udtrykkelig profil behandles som sRGB. PNG bevarer alfa. RAW-originalens sensorværdier og HEIF-originalens farvedybde bevares i projektfilen. Analysen og redigeringen arbejder på SDR-billedet.

HEIF med PQ- eller HLG-HDR og ukendte NCLX-farveprofiler får en tydelig importfejl. Glassline åbner HEIF-containerens primære billede. Dybdekort, alternative billeder, animerede sekvenser og HDR-udvidelser behandles som øvrigt originalindhold i projektfilen.

DNG-fixturen består af et unikt syntetisk Bayer-mønster uden indlejret JPEG eller miniature. HEIF-fixturen er et syntetisk HEVC-billede med alfa og orientering. `tests/make-native-fixtures.py` genskaber begge fixtures.

## Decode-installation på Windows

Den afprøvede kombination bruger Python 3.12 x64, NumPy 2.3.5, Pillow 13.0.0, rawpy 0.28.0 med LibRaw 0.22.2 og pillow-heif 1.9.0 med libheif 1.23.7. Hvis din Python-installation mangler pakkerne, skal du køre `Installer-billeddekodere.ps1` i Glassline-mappen, mens den lokale server er lukket. Scriptet installerer de fastlåste udgaver fra PyPI i appens egen mappe. Efter installation kører dekodningen lokalt, og filer sendes til Glassline-processen på samme maskine eller til den private Glassline-vært, hvis du bruger en anden enhed på netværket.

Pakkeoplysninger og licenser leveres i de officielle distributioner. [rawpy på PyPI](https://pypi.org/project/rawpy/0.28.0/) · [pillow-heif på PyPI](https://pypi.org/project/pillow-heif/1.9.0/) · [LibRaw](https://github.com/LibRaw/LibRaw) · [libheif](https://github.com/strukturag/libheif)
