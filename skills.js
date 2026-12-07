(function (root) {
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const pct = value => Number(value).toLocaleString("da-DK", {style:"percent",maximumFractionDigits:1});
  const number = (value, digits = 1) => Number(value).toLocaleString("da-DK", {maximumFractionDigits:digits});
  const result = (observation, patch = {}, uncertain = false) => ({observation, patch, uncertain});

  const groups = {
    lys:"Lys og toner",
    farve:"Farve",
    detalje:"Detaljer",
    form:"Geometri",
    kreativ:"Kreative udtryk",
  };
  const catalog = [
    {id:"balance", group:"lys", icon:"edit", label:"Balancer lyset", detail:"Justerer mellemtoner og tager hensyn til højlys.",
      evaluate({tone, info, clipped}) {
        const target = .48;
        const ev = clamp(Math.log2(target / Math.max(tone.p50, .09)) * .72, -.7, tone.p99 > .92 ? .16 : .65);
        const exposure = Math.abs(ev) >= .055 ? ev : 0;
        const highlights = clipped > .004 ? -clamp(clipped * 1100, 9, 33) : 0;
        const shadows = tone.p25 < .21 && info.shadows > .08 ? clamp((.23 - tone.p25) * 112, 6, 25) : 0;
        return result(`Mellemtonen er ${pct(tone.p50)}. ${pct(clipped)} af billedpunkterne klipper i mindst én farvekanal.`, {exposure,highlights,shadows});
      }},
    {id:"highlights", group:"lys", icon:"clipping", label:"Dæmp de lyse toner", detail:"Måler, hvor tæt de lyse toner er på at klippe i farvekanalerne.",
      evaluate({tone, clipped}) {
        const observation = `De lyseste toner når ${pct(tone.p99)}. ${pct(clipped)} rammer toppen i mindst én farvekanal.`;
        if (tone.p99 < .88 && clipped < .008) return result(`${observation} Der er allerede luft i højlysene.`);
        return result(`${observation} Justeringen dæmper den lyse del af toneområdet. Klippede detaljer kan ikke genskabes.`,
          {highlights:-clamp((tone.p99 - .85) * 235 + clipped * 310, 9, 52)});
      }},
    {id:"shadows", group:"lys", icon:"overlays", label:"Åbn skyggerne", detail:"Løfter mørke toner med hensyn til målbar støj.",
      evaluate({tone, noise}) {
        if (tone.p25 >= .28) return result(`Den mørkeste fjerdedel slutter ved ${pct(tone.p25)}. Skyggerne er allerede åbne.`);
        const noisy = noise.confidence >= .3 && noise.sigma >= .018;
        return result(`Den mørkeste fjerdedel slutter ved ${pct(tone.p25)}.${noisy ? " Den målte støj begrænser løftet." : ""}`,
          {shadows:clamp((.29 - tone.p25) * 180, 8, noisy ? 19 : 38)});
      }},
    {id:"contrast", group:"lys", icon:"frame", label:"Tilpas tonekontrast", detail:"Bruger afstanden mellem lyse og mørke toner.",
      evaluate({tone}) {
        const contrast = clamp((.68 - tone.spread) * 94, -21, 33);
        return result(`De centrale 90 % af tonerne spænder over ${pct(tone.spread)}. Kontrasten tilpasses det målte spænd.`,
          Math.abs(contrast) >= 5 ? {contrast} : {});
      }},
    {id:"neutral", group:"farve", icon:"focus", label:"Neutralisér farvestik", detail:"Vurderer balancen i næsten neutrale mellemtoner.",
      evaluate({info, color}) {
        const warmth = info.cast?.warmth || 0, tint = info.cast?.tint || 0;
        if (color.neutralCoverage < .035 || color.neutralSamples < 24)
          return result("For få næsten neutrale mellemtoner til en forsvarlig farvejustering.", {}, true);
        if (Math.abs(warmth) < 4 && Math.abs(tint) < 4)
          return result("De neutrale prøver viser kun en lille kanalubalance.", {}, true);
        return result(`De næsten neutrale mellemtoner giver en temperaturmåling på ${number(warmth)} og en farvetonemåling på ${number(tint)}. Kontrollér bevidst farvet lys i forhåndsvisningen.`,
          {warmth:clamp(-warmth * .95, -35, 35),tint:clamp(-tint, -29, 29)}, true);
      }},
    {id:"color", group:"farve", icon:"design", label:"Balancer farveintensitet", detail:"Tilpasser mætning til kanalafstand og klipning.",
      evaluate({color, clipped}) {
        if (color.meanChroma == null) return result("En frisk måling af billedets farver er nødvendig.");
        if (color.meanChroma < .018) return result("Motivet har næsten ingen kanalafstand. Det kan være et sort-hvidt billede.");
        const saturation = clipped > .018 ? -clamp(clipped * 410, 8, 24) : clamp((.22 - color.meanChroma) * 155, -24, 21);
        return result(`Den gennemsnitlige kanalafstand er ${pct(color.meanChroma)}. ${pct(clipped)} rammer højt i mindst én kanal.`,
          Math.abs(saturation) >= 4 ? {saturation} : {});
      }},
    {id:"noise", group:"detalje", icon:"gradient", label:"Dæmp fin støj", detail:"Ser efter variation i jævne, uigennemsigtige områder.",
      evaluate({noise}) {
        if (noise.sigma == null || noise.confidence < .3)
          return result("Billedet har for få egnede jævne områder til en sikker støjvurdering.", {}, true);
        const levels = noise.sigma * 255;
        const amount = clamp((levels - .7) * 10, 0, 48);
        return result(`I de jævne prøver er den estimerede variation ${number(levels)} på en skala fra 0 til 255. Fin tekstur kan indgå i målingen.`,
          amount >= 5 ? {noise:amount} : {}, noise.confidence < .65);
      }},
    {id:"detail", group:"detalje", icon:"zoom", label:"Fremhæv kanterne", detail:"Justerer kantkontrast med hensyn til støj og tekstur.",
      evaluate({info, detail, noise}) {
        if ((detail.confidence || 0) < .3)
          return result("Motivet giver for få tydelige kanter til en sikker skarphedsvurdering.", {}, true);
        if (noise.confidence >= .3 && noise.sigma > .021)
          return result("Variationen i jævne områder er høj. Skarphed vil sandsynligvis fremhæve støjen.", {}, true);
        const sharpness = clamp((58 - info.sharpness) * .8, 0, 34);
        return result(`Kantmålingen er ${number(info.sharpness,0)}/100. Justeringen gør eksisterende kanter mere markante.`,
          sharpness >= 5 ? {sharpness} : {}, detail.confidence < .7);
      }},
    {id:"horizon", group:"form", icon:"crop", label:"Ret en mulig vandret linje", detail:"Måler hældningen på en gennemgående kant.",
      evaluate({info}) {
        const horizon = info.horizon;
        if ((info.quality.sampling?.coverage || 0) < .9 || !horizon || horizon.confidence < .60 || Math.abs(horizon.angle) < .7)
          return result("Der blev ikke fundet en sikker, tilstrækkeligt hældende linje i billedet.", {}, true);
        return result(`En gennemgående kant hælder ${number(horizon.angle)}°. Sammenlign, før du bruger den som vandret reference.`,
          {rotate:-clamp(horizon.angle, -12, 12)}, true);
      }},
    {id:"mono", group:"kreativ", icon:"clipping", label:"Sort-hvid med tonebalance", detail:"Gør farverne grå og tilpasser tonekontrasten.",
      evaluate({tone, state}) {
        return result(`De centrale toner spænder over ${pct(tone.spread)}. Sort-hvid-udtrykket bruger toneområdet til at afveje kontrasten.`,
          {saturation:-100-(state.saturation || 0),contrast:clamp((.75-tone.spread)*45, -8, 17)});
      }},
    {id:"soft", group:"kreativ", icon:"overlays", label:"Blødt lys", detail:"Sænker højlyskontrast og åbner den mørke del.",
      evaluate({tone}) {
        return result(`Mellemtonen er ${pct(tone.p50)}. Udtrykket giver en roligere overgang mellem skygger og højlys.`,
          {highlights:-clamp(tone.p95*26, 10, 22),shadows:clamp((1-tone.p25)*20, 7, 17),contrast:-10});
      }},
    {id:"muted", group:"kreativ", icon:"design", label:"Afdæmpede farver", detail:"Dæmper mætning proportionalt med farveintensiteten.",
      evaluate({tone, color}) {
        if (color.meanChroma == null || color.meanChroma < .018)
          return result("Der er meget lidt synlig farve i motivet.");
        return result(`Kanalafstanden ligger på ${pct(color.meanChroma)}. Mætningen dæmpes, og kontrasten lempes i brede toneområder.`,
          {saturation:-clamp(color.meanChroma*110, 12, 48),contrast:tone.spread > .65 ? -9 : -4});
      }},
  ];

  function evaluate(skill, info, state) {
    const quality = info?.quality;
    if (!quality?.tone) return result("Der er ingen synlige billedpunkter at måle på.");
    const clipped = info.highlights || 0;
    return skill.evaluate({
      tone:quality.tone, noise:quality.noise || {}, detail:quality.detail || {},
      color:quality.color || {}, clipped, info, state,
    });
  }

  function apply(state, patch, strength, sliders) {
    const changed = {};
    const fraction = clamp(strength, 0, 100) / 100;
    for (const [key, delta] of Object.entries(patch)) {
      if (!sliders[key] || !Number.isFinite(delta)) continue;
      const step = Number((delta * fraction).toFixed(2));
      if (!step) continue;
      const base = Number(state[key]) || 0;
      const value = clamp(base + step, sliders[key][1], sliders[key][2]);
      if (value !== base) changed[key] = value;
    }
    return {state:{...state,...changed}, changed};
  }

  const skills = {groups, catalog, evaluate, apply};
  if (typeof module === "object" && module.exports) module.exports = skills;
  else root.GlassSkills = skills;
})(globalThis);
