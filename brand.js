(() => {
  const brand = {
    name: "Bisse’s Ai Studio",
    version: "1.10.1",
    icon: "assets/bisse/appikon.svg",
    projectBasename: "Bisses-Ai-Studio",
    projectExtension: "bisse",
    logos: {
      steel: {label: "Stål", src: "assets/bisse/kamera-staal.png"},
      gold: {label: "Guld", src: "assets/bisse/kamera-guld.png"},
      neon: {label: "Neon", src: "assets/bisse/kamera-neon.png"},
    },
  };
  if (typeof module === "object" && module.exports) module.exports = brand;
  else window.GlassBrand = brand;
})();
