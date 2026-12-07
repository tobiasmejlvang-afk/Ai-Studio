# Kilder til Bisse’s Ai Studio 1.7

- Værktøjskassen og browsermodellen kommer fra den separate Bisse-Ai-Studio-1.4.2-PWA.zip, SHA-256 `12eb27e8474b3b0486addb92144e667f7eb0750bf4e54f52406ce53683348872`. Dens grundversion kommer fra [tag v1.4](https://github.com/tobiasmejlvang-afk/Ai-Studio/tree/d29f158604f85439a94a8d26c702756714a288ac).
- Redigering, projekter, objektlag, bøger og de lokale værktøjer kommer fra tag v1.6, commit `eab93109e36e0daccc0673bba0698be35c967c6f`. [Kilde](https://github.com/tobiasmejlvang-afk/Ai-Studio/tree/eab93109e36e0daccc0673bba0698be35c967c6f)
- Windows-biblioteker og MI-GAN-modellen kommer fra Bisses-Ai-Studio-1.6-Windows.zip. SHA-256 `556c7af5d5b6ca1d3dbdbe30232b87bfff298341f9a5854a779747e3c9b93c4c` matchede GitHubs udgivelsesmetadata. MI-GAN-vægtens SHA-256 er `6f1f3530a1a2324b19752018ce756088b07973cda8d7d890034ace5c8a48c40b`. [Windows-udgivelse](https://github.com/tobiasmejlvang-afk/Ai-Studio/releases/tag/v1.6)

- U²-Net af Xuebin Qin, Zichen Zhang, Chenyang Huang, Masood Dehghan, Osmar Zaiane og Martin Jagersand. Modellen er den lille trænede salient-object-model U2NETP. Se U2NET-LICENSE.txt. [Originalprojekt](https://github.com/xuebinqin/U-2-Net)
- ONNX-vægtene distribueres af rembg. SHA-256 er 309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8. rembg-identiteten er verificeret mod projektets publicerede MD5 8e83ca70e441ab06c318d82300c84806. [Modelfil](https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx)
- ONNX Runtime Web 1.23.2 fra Microsoft er inkluderet med WASM-backend. Distributionens SHA-512 blev kontrolleret mod npm-registret. Se ONNXRUNTIME-LICENSE.txt og ONNXRUNTIME-ThirdPartyNotices.txt. [Runtime](https://www.npmjs.com/package/onnxruntime-web/v/1.23.2)
- Portrættet af Grace Hopper i tests/fixtures/grace_hopper.jpg er et officielt US Navy-fotografi via Matplotlibs eksempelsamling. [Billedkredit](https://commons.wikimedia.org/wiki/File:Grace_Hopper.jpg)
