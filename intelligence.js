(function (root) {
  const clamp = (value,min,max) => Math.min(max,Math.max(min,value));
  const finite = value => typeof value === "number" && Number.isFinite(value);
  const integer = (value,min,max,fallback) => finite(Number(value)) && value !== "" && value != null
    ? Math.round(clamp(Number(value),min,max)) : fallback;
  const choice = (value,options,fallback) => options.includes(value) ? value : fallback;
  const sliders = {
    exposure:.75, highlights:35, shadows:30, contrast:25, saturation:22,
    warmth:25, tint:22, noise:32, sharpness:29,
  };
  const dimensions = {light:4, spread:2.5, color:2, warmth:1.2, tint:1.2, noise:1, clipping:1.6};
  const limits = {memories:60, neighbors:10};

  function settings(value = {}) {
    const raw = value && typeof value === "object" ? value : {};
    return {
      density:choice(raw.density,["normal","compact","touch"],"normal"),
      accent:choice(raw.accent,["copper","amber","glacier"],"copper"),
      inspector:choice(raw.inspector,["right","left"],"right"),
      scale:integer(raw.scale,90,125,100),
      filmstrip:raw.filmstrip !== false,
      reducedMotion:raw.reducedMotion === true,
      quality:choice(Number(raw.quality),[768,1250,1800],1250),
      zoom:choice(Number(raw.zoom),[100,125,150],100),
      split:integer(raw.split,25,75,50),
      home:choice(raw.home,["edit","library","ai","portrait","design","batch"],"edit"),
      auto:choice(raw.auto,["preview","verified"],"preview"),
    };
  }

  function cleanContext(context) {
    const values = {};
    for (const key of Object.keys(dimensions)) {
      if (finite(context?.[key])) values[key] = clamp(context[key],0,1);
    }
    return Object.hasOwn(values,"light") && Object.hasOwn(values,"spread") ? values : null;
  }

  function context(info) {
    const q = info?.quality;
    if (!q?.tone || (q.sampling && q.sampling.visiblePixels < 24)) return null;
    return cleanContext({
      light:q.tone.p50,
      spread:q.tone.spread,
      color:q.color?.meanChroma,
      warmth:finite(info.cast?.warmth) ? .5+info.cast.warmth/200 : null,
      tint:finite(info.cast?.tint) ? .5+info.cast.tint/200 : null,
      noise:q.noise?.confidence >= .3 && finite(q.noise.sigma) ? q.noise.sigma * 12 : null,
      clipping:info.highlights,
    });
  }

  function adjustments(values) {
    const clean = {};
    for (const [key,limit] of Object.entries(sliders)) {
      if (!finite(values?.[key])) continue;
      const value = Number(clamp(values[key],-limit,limit).toFixed(2));
      if (value) clean[key] = value;
    }
    return clean;
  }

  function text(value,max) { return typeof value === "string" ? value.trim().slice(0,max) : ""; }
  function cleanSample(value) {
    if (!value || typeof value !== "object") return null;
    const id = text(value.id,90), source = text(value.source,90), profile = cleanContext(value.context);
    const delta = adjustments(value.delta);
    if (!id || !source || !profile || !Object.keys(delta).length) return null;
    return {id,source,context:profile,delta,title:text(value.title,68) || "Gemt valg",
      time:finite(value.time) ? clamp(value.time,0,9e15) : 0,weight:integer(value.weight,1,3,2)};
  }

  function memory(value = {}) {
    const raw = value && typeof value === "object" ? value : {};
    const retained = new Map();
    for (const candidate of (Array.isArray(raw.examples) ? raw.examples.slice(0,limits.memories) : [])) {
      const example = cleanSample(candidate);
      if (example && !retained.has(example.id)) retained.set(example.id,example);
    }
    return {enabled:raw.enabled === true, useInAuto:raw.useInAuto === true,
      minimum:integer(raw.minimum,2,6,2), examples:[...retained.values()]};
  }

  function learn(current, {id, source, title, before, after, info, time = Date.now()} = {}) {
    if (!current.enabled) return null;
    const values = {};
    for (const key of Object.keys(sliders)) values[key] = (Number(after?.[key]) || 0) - (Number(before?.[key]) || 0);
    const example = cleanSample({id,source,title,time,context:context(info),delta:values,weight:2});
    if (!example) return null;
    current.examples = [example,...current.examples.filter(previous=>previous.source !== example.source)].slice(0,limits.memories);
    return example;
  }

  function closeTo(a,b) {
    let distance = 0, weight = 0;
    for (const [key,importance] of Object.entries(dimensions)) {
      if (!finite(a[key]) || !finite(b[key])) continue;
      distance += importance * (a[key]-b[key]) ** 2;
      weight += importance;
    }
    return weight ? Math.sqrt(distance/weight) : 1;
  }

  function median(entries,total) {
    let weight = 0;
    for (const entry of [...entries].sort((a,b)=>a.value-b.value)) {
      weight += entry.weight;
      if (weight >= total / 2) return entry.value;
    }
    return 0;
  }

  function suggest(current, info, source, now = Date.now()) {
    const profile = context(info);
    if (!current.enabled || !profile) return null;
    const unique = new Set([source]);
    const closest = current.examples
      .map(example=>({example,distance:closeTo(profile,example.context)}))
      .filter(match=>match.distance <= .25)
      .sort((a,b)=>a.distance-b.distance)
      .filter(({example})=>{if(unique.has(example.source)) return false;unique.add(example.source);return true;})
      .slice(0,limits.neighbors);
    if (closest.length < current.minimum) return null;
    const matches = closest.map(({example,distance})=>{
      const similarity = clamp(1-distance/.31,0,1);
      const age = Math.max(0,now-example.time)/(864e5*180);
      return {id:example.id,title:example.title,similarity,delta:example.delta,weight:example.weight*similarity**2/(1+age)};
    });
    const proposed = {};
    for (const key of Object.keys(sliders)) {
      const entries = matches.filter(match=>match.delta[key]).map(match=>({value:match.delta[key],weight:match.weight}));
      if (entries.length < current.minimum) continue;
      const total = entries.reduce((sum,entry)=>sum+entry.weight,0);
      const value = median(entries,total);
      const agree = entries.filter(entry=>Math.sign(entry.value)===Math.sign(value)).reduce((sum,entry)=>sum+entry.weight,0);
      if (total && agree/total >= .72) proposed[key] = value * .8;
    }
    const delta = adjustments(proposed);
    return Object.keys(delta).length ? {delta, matches:matches.map(({id,title,similarity})=>({id,title,similarity}))} : null;
  }

  const api = {settings,memory,learn,context,suggest};
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.StudioIntelligence = api;
})(globalThis);
