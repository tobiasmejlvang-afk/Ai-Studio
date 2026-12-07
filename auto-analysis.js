(function (root) {
  "use strict";

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const percent = value => value.toLocaleString("da-DK", {style:"percent", maximumFractionDigits:1});
  const precision = value => value.toLocaleString("da-DK", {maximumFractionDigits:1});
  // [absolute lower bound, absolute upper bound, maximum change from one Auto pass]
  const limits = {
    exposure:[-3,3,.48], highlights:[-100,100,35], shadows:[-100,100,26],
    contrast:[-100,100,14], saturation:[-100,100,18], warmth:[-100,100,15],
    tint:[-100,100,11], noise:[0,100,27], sharpness:[-100,100,14],
  };
  const learnedLimits = {exposure:.07, highlights:6, shadows:6, contrast:5, saturation:6, warmth:5, tint:4};
  const risk = (id, level, text) => ({id,level,text});
  const evidence = (id,label,text,keys = []) => ({id,label,text,keys});
  const measurement = value => Number.isFinite(value) ? value : null;

  function snapshot(info) {
    const quality = info?.quality, tone = quality?.tone;
    if (!tone || !Number.isFinite(tone.p50) || !Number.isFinite(tone.spread)) return null;
    const color = quality.color || {}, noise = quality.noise || {};
    const cast = info.cast || {};
    const castStrength = color.confidence >= .55 && Number.isFinite(cast.warmth) && Number.isFinite(cast.tint)
      ? Math.hypot(cast.warmth,cast.tint) : null;
    return {
      midtone:tone.p50, lowTone:tone.p25, highTone:tone.p99, spread:tone.spread,
      highlightClip:clamp(info.highlights ?? 0,0,1), shadowClip:clamp(tone.nearBlack ?? info.shadows ?? 0,0,1),
      nearWhite:measurement(tone.nearWhite), noise:noise.confidence >= .30 ? measurement(noise.sigma) : null,
      noiseCoverage:measurement(noise.coverage),
      chroma:measurement(color.meanChroma), castStrength, sharpness:measurement(info.sharpness),
      visible:clamp(quality.sampling?.coverage ?? 1,0,1),
      sampleWidth:quality.sampling?.width, sampleHeight:quality.sampling?.height,
    };
  }

  function finish(state, deltas) {
    const patch = {};
    for (const [key,value] of Object.entries(deltas)) {
      const bounds = limits[key];
      if (!bounds || !Number.isFinite(value)) continue;
      const [min,max,cap] = bounds;
      const base = Number.isFinite(state[key]) ? state[key] : 0;
      const shift = clamp(base + clamp(value,-cap,cap),min,max) - base;
      const amount = Number(shift.toFixed(2));
      if (Math.abs(amount) >= (key === "exposure" ? .025 : 1)) patch[key] = amount;
    }
    return patch;
  }

  function eligibleStyle(key, value, sample) {
    const clipRisk = sample.highlightClip > .008 || sample.highTone > .93;
    const denseShadows = sample.shadowClip > .06 || sample.lowTone < .16;
    if (clipRisk && value > 0 && ["exposure","highlights","contrast","saturation"].includes(key)) return false;
    if (denseShadows && value < 0 && ["exposure","shadows"].includes(key)) return false;
    if (key === "saturation" && value > 0 && sample.chroma > .38) return false;
    if (sample.noise >= .022 && key === "shadows" && value > 0) return false;
    return true;
  }

  function saturatedColors(sample) {
    return sample.chroma > .63 && sample.highlightClip > .35;
  }

  function useStyle(state, neutral, style, sample) {
    if (!style || sample.visible < .60) return {patch:finish(state,neutral),keys:[]};
    const blended = {...neutral}, technical = finish(state,neutral);
    for (const [key,max] of Object.entries(learnedLimits)) {
      const value = style[key];
      if (!Number.isFinite(value) || !eligibleStyle(key,value,sample)) continue;
      blended[key] = (neutral[key] || 0) + clamp(value * .30,-max,max);
    }
    const patch = finish(state,blended);
    const keys = Object.keys(learnedLimits).filter(key => (patch[key] || 0) !== (technical[key] || 0));
    return {patch,keys};
  }

  function plan(info, state = {}, {style = null} = {}) {
    const sample = snapshot(info), facts = [], risks = [], delta = {};
    if (!sample || sample.visible < .08) {
      return {patch:{}, meaningful:false, styleUsed:false, evidence:facts,
        summary:"Der er for få synlige billedpunkter til en automatisk rettelse.",
        risks:[risk("low-coverage","warning","Der skal være et større synligt billedområde for at vurdere en samlet rettelse.")]};
    }

    const {midtone, lowTone, highTone, spread, highlightClip, shadowClip, noise, chroma, visible} = sample;
    const flat = spread < .025;
    const partlyTransparent = visible < .50;
    const neutralSupport = info.quality.color?.confidence || 0;
    const highlightsAtRisk = highTone > .92 || highlightClip > .012;
    const dark = midtone < .36 && lowTone < .31;
    const bright = midtone > .63 && (lowTone > .40 || sample.nearWhite > .024);
    const loudColor = chroma > .40 && highlightClip > .02;
    const noisy = noise >= .019;
    if (partlyTransparent) risks.push(risk("partial-alpha","note",`Kun ${percent(visible)} af billedfladen giver synlige prøver. Auto holder lys- og farveændringer små.`));
    if (flat) risks.push(risk("flat-tone","note","Det ensartede toneområde kan være bevidst. Auto undlader en teknisk tonejustering."));

    const lightKeys = [];
    if (!flat && !partlyTransparent && !loudColor) {
      if (dark) delta.exposure = clamp(Math.log2(.43 / Math.max(.13,midtone)) * .45,.04,highlightsAtRisk ? .08 : .45);
      if (bright && shadowClip < .025) delta.exposure = clamp(Math.log2(.55 / midtone) * .43,highTone > .93 ? -.20 : -.38,-.07);
      if (delta.exposure) lightKeys.push("exposure");
      if (!bright && lowTone < .22 && (midtone < .45 || shadowClip > .045)) {
        delta.shadows = clamp((.235 - lowTone) * 112 + shadowClip * 23,5,noisy ? 12 : 23);
        lightKeys.push("shadows");
      }
    }
    facts.push(evidence("tone","Tonefordeling",`Mellemtonen ligger ved ${percent(midtone)}. De centrale 90 % af tonerne spænder over ${percent(spread)}.`,lightKeys));

    if (!flat && highTone > .90 && (highlightClip > .008 || sample.nearWhite > .012 || highTone > .97)) {
      const alreadyDimming = delta.exposure < 0;
      const strength = ((highTone - .87) * 120 + highlightClip * 81) * (alreadyDimming ? .40 : 1);
      delta.highlights = -clamp(strength,5,partlyTransparent || alreadyDimming ? 12 : 27);
    }
    if (highlightClip > .015) risks.push(risk("source-clip","note",`${percent(highlightClip)} af de synlige billedpunkter rammer toppen i mindst én farvekanal. Allerede klippede detaljer kan ikke genskabes.`));
    if (shadowClip > .08) risks.push(risk("source-black","note",`${percent(shadowClip)} af de synlige toner ligger tæt på sort. Et løft kan gøre området lysere, men kan ikke genskabe manglende detaljer.`));
    if (delta.highlights || highlightClip > .005) facts.push(evidence("clipping","Spillerum i højlys",`99-procentilen ligger ved ${percent(highTone)}, og ${percent(highlightClip)} har en kanal ved højlysgrænsen.`,delta.highlights ? ["highlights"] : []));

    if (!flat && !partlyTransparent && !highlightsAtRisk && !loudColor && shadowClip < .035 && midtone > .29 && midtone < .58 && spread > .20 && spread < .48) {
      delta.contrast = clamp((.49 - spread) * 43,3,11);
      facts.push(evidence("contrast","Spredning i mellemtoner","Det moderate tonespænd har plads til lidt mere adskillelse mellem lyse og mørke toner.",["contrast"]));
    }

    if (!flat && loudColor && visible > .65) {
      delta.saturation = -clamp((chroma - .34) * 31 + highlightClip * 24,4,13);
      facts.push(evidence("color-headroom","Farver og klipning",`Den gennemsnitlige kanalafstand er ${percent(chroma)}. Auto dæmper farveintensiteten forsigtigt, fordi der samtidig er klipning.`,["saturation"]));
      if (saturatedColors(sample)) risks.push(risk("intentional-color","warning","Meget stærke farver kan være tilsigtede. Sammenlign, før du ændrer farveintensiteten."));
    }
    if (!flat && visible > .72 && neutralSupport >= .60 && sample.castStrength >= 9 && !loudColor) {
      if (Math.abs(info.cast.warmth) >= 6) delta.warmth = clamp(-info.cast.warmth * .61,-12,12);
      if (Math.abs(info.cast.tint) >= 5) delta.tint = clamp(-info.cast.tint * .60,-9,9);
      facts.push(evidence("cast","Kanalbalance","De mindre mættede mellemtoner viser en kanalubalance. Kontrollér, om lysets farve er bevidst.",["warmth","tint"].filter(key => delta[key])));
    }

    if (noise !== null) {
      const levels = noise * 255;
      if (info.quality.noise.confidence >= .48 && noise > .010 && !flat) {
        const target = clamp((levels - 1.8) * 4.8,4,24);
        if (target > (state.noise || 0) + 2) delta.noise = target - (state.noise || 0);
      }
      facts.push(evidence("noise","Støj i jævne områder",`Variationen i de jævne prøver er ca. ${precision(levels)} af 255 niveauer. Fin tekstur og nedskalering kan påvirke målingen.`,delta.noise ? ["noise"] : []));
    }
    if (noisy) risks.push(risk("noise-limits","note","Forhåndsvisningen begrænser skyggeløftet og tilføjer ikke skarphed, fordi de jævne prøver viser variation."));
    if (visible >= .70 && !highlightsAtRisk && noise !== null && noise < .014 && info.quality.detail?.confidence >= .60 && sample.sharpness >= 16 && sample.sharpness < 50) {
      const target = clamp((51 - sample.sharpness) * .52,3,13);
      if (target > (state.sharpness || 0) + 2) {
        delta.sharpness = target - (state.sharpness || 0);
        facts.push(evidence("edges","Kantstruktur",`Kantmålingen er ${precision(sample.sharpness)} af 100, og de jævne prøver viser lav variation.`,["sharpness"]));
      }
    }

    const lighting = info.quality.regions;
    if (lighting?.range >= .25 && lighting.cells.filter(cell=>cell.coverage >= .55).length >= 5) {
      facts.push(evidence("regional","Lys i billedfelter",`Middeltonerne i billedets lyseste og mørkeste målte felt adskiller sig med ${percent(lighting.range)}.`));
    }
    const {patch,keys:learnedKeys} = useStyle(state,delta,style,sample);
    const meaningful = Object.keys(patch).length > 0;
    if (learnedKeys.length) facts.push(evidence("style","Gemt præference","Dine gemte valg har givet et lille bidrag. Billedets målinger begrænser, hvor meget der lægges til.",learnedKeys));
    for (const fact of facts) fact.keys = fact.keys.filter(key=>Object.hasOwn(patch,key));
    const summary = meaningful ? `Auto foreslår ${Object.keys(patch).length} ${Object.keys(patch).length === 1 ? "justering" : "justeringer"} ud fra den aktuelle udgave.` : "Auto fandt ingen tilstrækkeligt underbygget samlet forbedring.";
    return {patch, meaningful, summary, evidence:facts, risks, styleUsed:learnedKeys.length > 0};
  }

  function review(beforeInfo, afterInfo, proposal) {
    const before = snapshot(beforeInfo), after = snapshot(afterInfo);
    if (!before || !after) return {status:"unavailable", score:0, evidence:[], risks:[], measurements:{}, summary:"Før og efter kan ikke vurderes ud fra de tilgængelige billedpunkter."};
    const patch = proposal?.patch || {}, facts = [], risks = [];
    const measurements = Object.fromEntries(["midtone","highlightClip","shadowClip","noise","chroma","spread","visible"].map(key=>{
      const a = before[key], b = after[key];
      return [key,{before:a,after:b,delta:a === null || b === null ? null : b - a}];
    }));
    const change = key => measurements[key].delta;
    const sameSampling = before.sampleWidth === after.sampleWidth && before.sampleHeight === after.sampleHeight;
    const noiseComparable = sameSampling && change("noise") !== null && before.noiseCoverage !== null && after.noiseCoverage !== null &&
      Math.abs(before.noiseCoverage - after.noiseCoverage) < .24;
    if (!noiseComparable) measurements.noise.delta = null;
    const objective = [];
    const track = (id,label,a,b,progress,threshold,weight,format = percent) => {
      if (a === null || b === null || Math.abs(progress) < threshold) return;
      objective.push(clamp(progress / (threshold * 5),-1,1) * weight);
      facts.push(evidence(id,label,`${format(a)} før og ${format(b)} efter.`));
    };
    if (patch.exposure) {
      const towardMiddle = Math.abs(before.midtone - .46) - Math.abs(after.midtone - .46);
      track("midtone","Median i de synlige toner",before.midtone,after.midtone,towardMiddle,.010,25);
    }
    if (patch.highlights || patch.saturation < 0 || patch.exposure < 0) track("clipping","Klipning i højlys",before.highlightClip,after.highlightClip,-change("highlightClip"),.003,30);
    if (patch.highlights < 0 && before.highTone > .89) track("highlight-room","Toner omkring højlysgrænsen",before.highTone,after.highTone,before.highTone-after.highTone,.012,10);
    if (patch.shadows > 0) {
      track("shadow-floor","Toner tæt på sort",before.shadowClip,after.shadowClip,-change("shadowClip"),.004,19);
      if (before.lowTone < .25) track("shadow-tone","Mørkeste fjerdedel",before.lowTone,after.lowTone,Math.min(.25,after.lowTone) - before.lowTone,.010,12);
    }
    if (patch.noise > 0 && noiseComparable) track("noise","Estimeret variation i jævne prøver",before.noise,after.noise,-change("noise"),.0025,20,value=>`${precision(value * 255)} / 255`);
    if (patch.contrast > 0 && before.spread < .50) track("contrast","Tonespænd",before.spread,after.spread,Math.min(.54,after.spread)-before.spread,.012,12);
    if (patch.saturation < 0 && before.highlightClip > .02 && change("chroma") !== null && change("highlightClip") < -.003) {
      track("chroma","Farveintensitet",before.chroma,after.chroma,-change("chroma"),.012,8);
    }
    if ((patch.warmth || patch.tint) && before.castStrength !== null && after.castStrength !== null) {
      track("cast","Kanalubalance i mindre mættede mellemtoner",before.castStrength,after.castStrength,before.castStrength-after.castStrength,2,12,precision);
    }
    if (patch.sharpness > 0 && noiseComparable) {
      track("edges","Kantmåling",before.sharpness,after.sharpness,after.sharpness-before.sharpness,2,10,precision);
    }

    if (change("highlightClip") > .008) risks.push(risk("new-highlights","warning",`Forhåndsvisningen øger højlysklipning fra ${percent(before.highlightClip)} til ${percent(after.highlightClip)}.`));
    if (change("shadowClip") > .012) risks.push(risk("new-shadows","warning",`Andelen af toner tæt på sort stiger fra ${percent(before.shadowClip)} til ${percent(after.shadowClip)}.`));
    if (noiseComparable && change("noise") > .007) risks.push(risk("new-noise","warning","Variationen i jævne prøver stiger tydeligt i den redigerede udgave."));
    if (!sameSampling || Math.abs(change("visible")) > .015) risks.push(risk("visibility","warning","De to målinger dækker forskellig synlig billedflade. Kontrollér, om udsnit og original passer sammen."));
    if (before.spread > .25 && change("spread") < -.078) risks.push(risk("flattening","warning","Det centrale tonespænd er blevet tydeligt mindre. Kontrollér, om billedet virker for fladt."));
    if (patch.saturation < 0 && saturatedColors(before)) risks.push(risk("intentional-color","warning","Klipningen kan falde, selv om billedets stærke farver var tilsigtede. Vurder farverne visuelt før anvendelse."));
    if (patch.noise && !noiseComparable) risks.push(risk("noise-unverified","note","Støj kan ikke sammenlignes sikkert i begge udgaver."));

    const warnings = risks.filter(item=>item.level === "warning").length;
    const score = Math.round(clamp(objective.reduce((sum,value)=>sum+value,0) - warnings * 24,-100,100));
    const status = warnings || score <= -9 ? "risk" : score >= 6 ? "improved" : facts.length || risks.length ? "uncertain" : "unchanged";
    const summaries = {
      improved:"Målingen understøtter en forbedring på mindst ét af Auto-forslagets mål. Vurder også billedet visuelt.",
      unchanged:"Der er endnu ingen tydelig målbar gevinst i forhåndsvisningen.",
      uncertain:"Målingen viser små eller blandede ændringer. Sammenlign visuelt før anvendelse.",
      risk:"Målingen viser en mulig forringelse. Sammenlign og overvej en lavere styrke.",
    };
    return {status, score, summary:summaries[status], evidence:facts, risks, measurements};
  }

  const api = {plan,review};
  if (typeof module !== "undefined") module.exports = api;
  else root.StudioAuto = api;
})(globalThis);
