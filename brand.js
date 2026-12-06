(() => {
  const brand = {
    name: "Bisse’s Ai Studio",
    version: "1.4",
    icon: "assets/bisse/appikon.svg",
    projectBasename: "Bisses-Ai-Studio",
    projectExtension: "bisse",
    logos: {
      steel: {label: "Stål", src: "assets/bisse/kamera-staal.png"},
      gold: {label: "Guld", src: "assets/bisse/kamera-guld.png"},
    },
  };
  if (typeof module === "object" && module.exports) module.exports = brand;
  else window.GlassBrand = brand;
})();
