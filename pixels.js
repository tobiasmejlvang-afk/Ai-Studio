(function (root) {
  'use strict';

  const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
  const mix = (a, b, weight) => a + (b - a) * weight;
  const luminance = (r, g, b) => (.2126 * r + .7152 * g + .0722 * b) / 255;
  const smooth = value => {
    const x = clamp(value);
    return x * x * (3 - 2 * x);
  };

  function defaults() {
    return {
      exposure: 0, contrast: 0, highlights: 0, shadows: 0, saturation: 0,
      warmth: 0, tint: 0, noise: 0, sharpness: 0, curve: [0, 0, 0],
      crop: { x: 0, y: 0, w: 1, h: 1 }, rotate: 0, perspective: 0, masks: [],
    };
  }

  function skyGrid(data, width, height) {
    const gridWidth = Math.min(144, width);
    const gridHeight = Math.min(116, height);
    const score = new Float32Array(gridWidth * gridHeight);
    const connected = new Uint8Array(score.length);
    const queue = new Int32Array(score.length);
    const light = new Uint8Array(score.length);
    let tail = 0;
    for (let y = 0; y < gridHeight; y++) {
      for (let x = 0; x < gridWidth; x++) {
        const i = y * gridWidth + x;
        const p = (Math.floor((y + .5) * height / gridHeight) * width + Math.floor((x + .5) * width / gridWidth)) * 4;
        const r = data[p], g = data[p + 1], b = data[p + 2];
        const luma = luminance(r, g, b);
        const blue = smooth((b - r + 2) / 27) * smooth((g - r + 5) / 13) * smooth((luma - .19) / .27);
        const neutral = smooth((luma - .66) / .24) * smooth((.18 - (Math.max(r, g, b) - Math.min(r, g, b)) / 255) / .15);
        score[i] = Math.max(blue, neutral * .83) * smooth((.82 - y / gridHeight) / .35) * (data[p + 3] / 255);
        light[i] = +(Math.max(r, g, b) >= 249 || luma > .89);
        if (y === 0 && score[i] > .25) {
          connected[i] = 1;
          queue[tail++] = i;
        }
      }
    }
    let bright = 0, strength = 0;
    function visit(index) {
      if (!connected[index] && score[index] > .24) {
        connected[index] = 1;
        queue[tail++] = index;
      }
    }
    for (let head = 0; head < tail; head++) {
      const i = queue[head];
      bright += light[i];
      strength += score[i];
      const x = i % gridWidth;
      if (x > 0) visit(i - 1);
      if (x < gridWidth - 1) visit(i + 1);
      if (i >= gridWidth) visit(i - gridWidth);
      if (i < score.length - gridWidth) visit(i + gridWidth);
    }
    for (let i = 0; i < score.length; i++) score[i] *= connected[i];
    return {
      width: gridWidth, height: gridHeight, score,
      coverage: tail / score.length,
      highlights: tail ? bright / tail : 0,
      confidence: tail ? clamp(strength / tail * .84, 0, .84) : 0,
    };
  }

  function readSky(grid, x, y, refine, feather) {
    const gx = clamp(x * grid.width - .5, 0, grid.width - 1);
    const gy = clamp(y * grid.height - .5, 0, grid.height - 1);
    const ix = Math.floor(gx), iy = Math.floor(gy);
    const ix2 = Math.min(ix + 1, grid.width - 1), iy2 = Math.min(iy + 1, grid.height - 1);
    const top = mix(grid.score[iy * grid.width + ix], grid.score[iy * grid.width + ix2], gx - ix);
    const bottom = mix(grid.score[iy2 * grid.width + ix], grid.score[iy2 * grid.width + ix2], gx - ix);
    return smooth((mix(top, bottom, gy - iy) - .11 - refine * .0023) / (.22 + feather * .003));
  }

  function horizonEstimate(gray, width, height) {
    if (width < 24 || height < 24) return null;
    const angles = Array.from({ length: 41 }, (_, i) => (i - 20) * .75);
    const slopes = angles.map(angle => Math.tan(angle * Math.PI / 180));
    const bins = Math.ceil(height * .85);
    const votes = new Float32Array(bins * angles.length);
    const columns = new Uint8Array(bins * angles.length);
    const minY = Math.round(height * .16), maxY = Math.round(height * .86);
    for (let x = 2; x < width - 2; x += 2) {
      let peak = .055, bestY = -1;
      for (let y = minY; y < maxY; y++) {
        const i = y * width + x;
        const vertical = Math.abs(gray[i + width] - gray[i - width]);
        const horizontal = Math.abs(gray[i - 1] - gray[i + 1]);
        const merit = vertical - horizontal * .8;
        if (merit > peak) { peak = merit; bestY = y; }
      }
      if (bestY < 0) continue;
      for (let a = 0; a < angles.length; a++) {
        const b = Math.round((bestY - (x - width / 2) * slopes[a]) / 2);
        if (b < 0 || b >= bins) continue;
        const cell = a * bins + b;
        votes[cell] += Math.min(peak, .4);
        columns[cell] |= 1 << Math.min(7, Math.floor(x * 8 / width));
      }
    }
    let best = 0, winner = 0, coverage = 0;
    for (let i = 0; i < votes.length; i++) {
      let regions = 0;
      for (let bit = 0; bit < 8; bit++) regions += (columns[i] >> bit) & 1;
      const score = votes[i] * (regions / 8) ** 2;
      if (score > best) { best = score; winner = i; coverage = regions; }
    }
    const confidence = clamp(best / (width * .072), 0, .92);
    if (confidence < .42 || coverage < 6) return null;
    return { angle: angles[Math.floor(winner / bins)], confidence };
  }

  function differenceHash(gray, width, height) {
    let hex = '', bits = 0;
    for (let y = 0; y < 8; y++) {
      const row = Math.min(height - 1, Math.floor((y + .5) * height / 8)) * width;
      for (let x = 0; x < 8; x++) {
        const a = row + Math.min(width - 1, Math.floor((x + .5) * width / 9));
        const b = row + Math.min(width - 1, Math.floor((x + 1.5) * width / 9));
        bits = bits * 2 + +(gray[a] > gray[b]);
        if (x % 4 === 3) { hex += bits.toString(16); bits = 0; }
      }
    }
    return hex;
  }

  const pct = value => (value * 100).toLocaleString('da-DK', { maximumFractionDigits: 1 }) + ' %';

  function recommendations(metrics) {
    const { luma, highlights, shadows, sharpness, cast, horizon, sky } = metrics;
    const list = [];
    const brightSky = sky.coverage > .07 && sky.highlights > .06 && sky.confidence > .27;
    const broadSky = sky.coverage > .20 && sky.highlights > .025 && sky.confidence > .58;
    if (brightSky || broadSky) {
      const strength = 67;
      list.push({ id: 'sky', title: 'Dæmp kun himlen', area: 'Formodet himmel', strength, uncertain: true,
        observation: `${pct(sky.highlights)} af feltet nær billedets top består af meget lyse billedpunkter. Kontrollér, om masken følger himlens kant.`,
        change: 'Dæmper højlys med en redigerbar maske. Allerede klippede detaljer kan ikke genskabes.',
        patch: { masks: [{ id: 'suggestion-sky', name: 'Himmel', type: 'sky', adjustment: { highlights: -65, exposure: -.18 }, strength, points: [], feather: 40, refine: 30 }] } });
    }
    if (highlights > .009) list.push({ id: 'highlights', title: 'Dæmp højlys', area: 'Lyse toner i hele billedet', strength: 70, uncertain: false,
      observation: `${pct(highlights)} af de målte pixels har mindst én kanal ved klippegrænsen.`, change: 'Dæmper lyse toner og kan fremhæve eksisterende detaljer.', patch: { highlights: -29 } });
    if (luma < .34 || shadows > .19) list.push({ id: 'shadows', title: 'Løft skyggerne', area: 'Mørke toner i hele billedet', strength: 70, uncertain: luma > .28,
      observation: `Middeltonen er ${pct(luma)} og ${pct(shadows)} ligger tæt på sort.`, change: 'Øger eksponeringen og løfter skyggerne gradvist.', patch: { exposure: .32, shadows: 29 } });
    if (Math.abs(cast.warmth) > 10 || Math.abs(cast.tint) > 9) list.push({ id: 'cast', title: 'Prøv neutral hvidbalance', area: 'Hele billedet', strength: 65, uncertain: true,
      observation: 'De mindst mættede mellemtoner har ubalance mellem farvekanalerne. Lysets farve kan være bevidst.', change: 'Justerer temperatur og farvetone mod neutral.', patch: { warmth: clamp(-cast.warmth * 1.15, -45, 45), tint: clamp(-cast.tint * 1.15, -36, 36) } });
    if (horizon && Math.abs(horizon.angle) >= 1.5 && horizon.confidence >= .55) list.push({ id: 'horizon', title: 'Ret en mulig horisont', area: 'Hele billedet', strength: 100, uncertain: true,
      observation: `En gennemgående kant hælder ${horizon.angle.toLocaleString('da-DK')}°. Kontrollér, om kanten er horisonten.`, change: 'Roterer mod kantens hældning.', patch: { rotate: -horizon.angle } });
    if (sharpness < 34) list.push({ id: 'soft', title: 'Kontrollér skarpheden', area: 'Detaljer og kanter', strength: 65, uncertain: true,
      observation: `Lokal kantmåling på ${Math.round(sharpness)}/100. Flade motiver kan give et tilsvarende resultat.`, change: 'Øger kontrasten ved eksisterende kanter.', patch: { sharpness: 33 } });
    return list;
  }

  function percentile(histogram, count, fraction) {
    const target = Math.max(1, Math.ceil(count * fraction));
    let cumulative = 0;
    for (let bin = 0; bin < histogram.length; bin++) {
      cumulative += histogram[bin];
      if (cumulative >= target) return bin;
    }
    return histogram.length - 1;
  }

  function toneRange(histogram, count) {
    const p01 = percentile(histogram, count, .01) / 255;
    const p99 = percentile(histogram, count, .99) / 255;
    return { p01, p99, shadowHeadroom: p01, highlightHeadroom: 1 - p99 };
  }

  function toneQuality(histogram, channelHistograms, count) {
    if (!count) return { tone: null, channels: null };
    const range = toneRange(histogram, count);
    const p05 = percentile(histogram, count, .05) / 255;
    const p95 = percentile(histogram, count, .95) / 255;
    const tone = {
      ...range, p05, p95, spread: p95 - p05,
      p25: percentile(histogram, count, .25) / 255,
      p50: percentile(histogram, count, .50) / 255,
      p75: percentile(histogram, count, .75) / 255,
      nearBlack:histogram.subarray(0,8).reduce((sum,value)=>sum+value,0) / count,
      nearWhite:histogram.subarray(248).reduce((sum,value)=>sum+value,0) / count,
    };
    const channels = Object.fromEntries(['red', 'green', 'blue'].map((name, index) => {
      const histogram = channelHistograms[index];
      const lowClip = (histogram[0] + histogram[1] + histogram[2]) / count;
      const highClip = (histogram[253] + histogram[254] + histogram[255]) / count;
      return [name, { ...toneRange(histogram, count), lowClip, highClip }];
    }));
    return { tone, channels };
  }

  // Estimate high-frequency luminance residue from 2×2 diagonal differences inside
  // nearly opaque, evenly lit patches. Downsampling and compression affect the result.
  function patchQuality(data, gray, width, height) {
    const bins = new Uint32Array(257);
    const samplesPerPatch = 16, residuals = new Float32Array(samplesPerPatch);
    let opaque = 0, textured = 0, flat = 0;
    for (let y = 0; y + 8 <= height; y += 8) {
      for (let x = 0; x + 8 <= width; x += 8) {
        let means = 0, squareMeans = 0, minMean = 1, maxMean = 0;
        let diagonal = 0, squareDiagonal = 0, sample = 0;
        for (let py = y; py < y + 8; py += 2) {
          for (let px = x; px < x + 8; px += 2) {
            const i = py * width + px, j = i + width;
            if (data[i * 4 + 3] < 240 || data[i * 4 + 7] < 240 || data[j * 4 + 3] < 240 || data[j * 4 + 7] < 240) continue;
            const a = gray[i], b = gray[i + 1], c = gray[j], d = gray[j + 1];
            const mean = (a + b + c + d) / 4;
            const high = ((a - b) - (c - d)) / 2;
            means += mean; squareMeans += mean * mean;
            minMean = Math.min(minMean, mean); maxMean = Math.max(maxMean, mean);
            diagonal += high; squareDiagonal += high * high;
            residuals[sample++] = Math.abs(high);
          }
        }
        if (sample !== samplesPerPatch) continue;
        opaque++;
        const average = means / sample;
        const deviation = Math.sqrt(Math.max(0, squareMeans / sample - average ** 2));
        const diagonalRms = Math.sqrt(squareDiagonal / sample);
        textured += +(deviation > .034 || diagonalRms > .075);
        if (deviation > .052 || maxMean - minMean > .20 || minMean < .035 || maxMean > .965 ||
            Math.abs(diagonal / sample) > Math.max(.010, diagonalRms * .55)) continue;
        flat++;
        for (const residual of residuals) bins[Math.min(256, Math.round(residual * 1024))]++;
      }
    }
    const samples = flat * samplesPerPatch;
    const coverage = flat * 64 / Math.max(1, width * height);
    const estimate = samples >= 64 ? percentile(bins, samples, .5) / (1024 * .67448975) : null;
    const sigma = estimate !== null && estimate < .15 ? estimate : null;
    const confidence = sigma === null ? 0 : .85 * clamp(samples / 768) * Math.sqrt(coverage);
    return {
      noise: { sigma, coverage, confidence, samples },
      textureCoverage: textured / Math.max(1, opaque),
    };
  }

  function analyze(data, width, height) {
    const hist = Array(64).fill(0), rgbHist = [hist.slice(), hist.slice(), hist.slice()];
    const toneBins = new Uint32Array(256);
    const channelBins = Array.from({ length: 3 }, () => new Uint32Array(256));
    const gray = new Float32Array(width * height);
    const zones = Array.from({length:9},(_,i)=>({x:i%3,y:Math.floor(i/3),pixels:0,visible:0,luma:0,high:0,low:0}));
    const groupX = Uint8Array.from({length:width},(_,x)=>Math.floor(x*3/width));
    const groupY = Uint8Array.from({length:height},(_,y)=>Math.floor(y*3/height)*3);
    let count = 0, opaque = 0, highlights = 0, shadows = 0, total = 0, squares = 0;
    let red = 0, green = 0, blue = 0, samples = 0, chroma = 0, edges = 0, edgeCount = 0, strongEdges = 0;
    const channelClipping = { red: 0, green: 0, blue: 0 };
    for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
      const r = data[p], g = data[p + 1], b = data[p + 2], alpha = data[p + 3];
      const luma = luminance(r, g, b);
      gray[i] = luma;
      const zone = zones[groupY[Math.floor(i/width)] + groupX[i%width]];
      zone.pixels++;
      if (alpha < 16) continue;
      count++;
      const peak = Math.max(r, g, b);
      const colorRange = peak - Math.min(r, g, b);
      chroma += colorRange;
      const lumaLevel = Math.round(luma * 255);
      zone.visible++;
      zone.luma += luma;
      zone.high += +(peak >= 253);
      zone.low += +(lumaLevel < 8);
      opaque += +(alpha >= 240);
      toneBins[lumaLevel]++;
      channelBins[0][r]++;
      channelBins[1][g]++;
      channelBins[2][b]++;
      hist[Math.min(63, Math.floor(luma * 64))]++;
      rgbHist[0][r >> 2]++;
      rgbHist[1][g >> 2]++;
      rgbHist[2][b >> 2]++;
      total += luma;
      squares += luma * luma;
      highlights += +(peak >= 253);
      shadows += +(luma <= .038);
      channelClipping.red += +(r >= 253);
      channelClipping.green += +(g >= 253);
      channelClipping.blue += +(b >= 253);
      if (luma > .23 && luma < .79 && colorRange < 70) {
        red += r; green += g; blue += b; samples++;
      }
    }
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const i = y * width + x;
        if (data[i * 4 + 3] < 220 || data[(i - 1) * 4 + 3] < 220 || data[(i + 1) * 4 + 3] < 220 ||
            data[(i - width) * 4 + 3] < 220 || data[(i + width) * 4 + 3] < 220) continue;
        edges += Math.abs(4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - width] - gray[i + width]);
        strongEdges += +(Math.abs(gray[i + 1] - gray[i - 1]) + Math.abs(gray[i + width] - gray[i - width]) > .12);
        edgeCount++;
      }
    }
    const denominator = count || 1;
    const luma = total / denominator;
    const { coverage, highlights: skyHighlights, confidence } = skyGrid(data, width, height);
    const dominant = Math.max(1, samples);
    const { noise, textureCoverage } = patchQuality(data, gray, width, height);
    const edgeDensity = strongEdges / (edgeCount || 1);
    const neutralCoverage = samples / denominator;
    const cells = zones.map(zone=>({
      x:zone.x, y:zone.y, pixels:zone.visible, coverage:zone.visible/Math.max(1,zone.pixels),
      mean:zone.visible ? zone.luma/zone.visible : null,
      highlightClip:zone.visible ? zone.high/zone.visible : null,
      shadowClip:zone.visible ? zone.low/zone.visible : null,
    }));
    const knownMeans = cells.filter(cell=>cell.coverage >= .55 && cell.pixels >= 9).map(cell=>cell.mean);
    const quality = {
      ...toneQuality(toneBins, channelBins, count), noise,
      regions:{rows:3,columns:3,cells,range:knownMeans.length >= 2 ? Math.max(...knownMeans)-Math.min(...knownMeans) : null},
      color: {
        meanChroma: count ? chroma / (255 * count) : null,
        neutralCoverage, neutralSamples: samples,
        confidence: clamp(samples / 192) * clamp(neutralCoverage / .35),
      },
      detail: {
        edgeDensity, textureCoverage,
        confidence: clamp(strongEdges / 160) * clamp(edgeDensity / .022) * clamp(textureCoverage / .12),
      },
      sampling: { width, height, visiblePixels: count, opaquePixels: opaque, coverage: count / Math.max(1, gray.length) },
    };
    const metrics = {
      hist, rgbHist, channelClipping, quality,
      luma, contrast: Math.sqrt(Math.max(0, squares / denominator - luma * luma)),
      highlights: highlights / denominator, shadows: shadows / denominator,
      sharpness: Math.min(100, Math.sqrt(edges / (edgeCount || 1)) * 296),
      cast: { warmth: (red - blue) / dominant * .65, tint: (green - (red + blue) / 2) / dominant * .86 },
      horizon: horizonEstimate(gray, width, height), hash: differenceHash(gray, width, height),
      sky: { coverage, highlights: skyHighlights, confidence },
    };
    return { ...metrics, suggestions: count ? recommendations(metrics) : [] };
  }

  function strokeMask(points, width, height, feather, refine, data, base) {
    const coverage = new Uint8ClampedArray(width * height);
    if (base) {
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          coverage[y * width + x] = base((x + .5) / width, (y + .5) / height) * 255;
        }
      }
    }
    const short = Math.min(width, height);
    let previous = null;
    for (const point of points || []) {
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
      const to = { x: point.x * width, y: point.y * height, r: clamp(point.r ?? .08, .002, .8) * short };
      const from = !previous || point.move || previous.erase !== Boolean(point.erase) ? to : previous;
      const dx = to.x - from.x, dy = to.y - from.y, length = dx * dx + dy * dy;
      const pad = Math.max(from.r, to.r) + 1;
      const xMin = Math.max(0, Math.floor(Math.min(from.x, to.x) - pad));
      const yMin = Math.max(0, Math.floor(Math.min(from.y, to.y) - pad));
      const xMax = Math.min(width - 1, Math.ceil(Math.max(from.x, to.x) + pad));
      const yMax = Math.min(height - 1, Math.ceil(Math.max(from.y, to.y) + pad));
      const soft = Math.max(.03, feather / 100);
      const sample = (clamp(Math.round(to.y), 0, height - 1) * width + clamp(Math.round(to.x), 0, width - 1)) * 4;
      const core = refine && data ? luminance(data[sample], data[sample + 1], data[sample + 2]) : 0;
      for (let y = yMin; y <= yMax; y++) {
        for (let x = xMin; x <= xMax; x++) {
          const t = length ? clamp(((x + .5 - from.x) * dx + (y + .5 - from.y) * dy) / length) : 0;
          const radius = mix(from.r, to.r, t);
          const dist = Math.hypot(x + .5 - (from.x + dx * t), y + .5 - (from.y + dy * t));
          if (dist >= radius) continue;
          let weight = smooth((1 - dist / radius) / soft);
          const i = y * width + x;
          if (refine && weight < 1 && data) {
            const p = i * 4;
            const edge = Math.abs(core - luminance(data[p], data[p + 1], data[p + 2]));
            weight *= 1 - refine * .01 * smooth(edge * 2.8) * (1 - weight);
          }
          coverage[i] = point.erase ? coverage[i] * (1 - weight) : Math.max(coverage[i], weight * 255);
        }
      }
      previous = { ...to, erase: Boolean(point.erase) };
    }
    return coverage;
  }

  function prepareMask(mask, data, width, height, sky) {
    const feather = clamp(mask.feather ?? 35, 0, 100);
    const refine = clamp(mask.refine ?? 0, 0, 100);
    const strength = clamp((mask.strength ?? 100) / 100);
    let modifier;
    if (mask.type === 'gradient') {
      const { from = { x: .5, y: .12 }, to = { x: .5, y: .64 } } = mask.gradient || {};
      const dx = to.x - from.x, dy = to.y - from.y, denominator = dx * dx + dy * dy;
      modifier = (x, y) => {
        const progress = 1 - ((x - from.x) * dx + (y - from.y) * dy) / Math.max(.0001, denominator);
        return feather > 0 ? mix(clamp(progress), smooth(progress), feather / 100) : clamp(progress);
      };
    }
    if (mask.type === 'sky') modifier = (x, y) => readSky(sky, x, y, refine, feather);
    const points = mask.points || [];
    const manual = points.length ? strokeMask(points, width, height, feather, refine, data, modifier) : null;
    return { ...mask, strength, modifier, manual };
  }

  function maskAt(mask, x, y, i) {
    const coverage = mask.manual ? mask.manual[i] / 255 : mask.modifier?.(x, y) || 0;
    return coverage * mask.strength;
  }

  function toneParameters(settings) {
    const curve = settings.curve || [];
    return {
      changed: Boolean(settings.exposure || settings.contrast || settings.highlights || settings.shadows || settings.saturation || settings.warmth || settings.tint || curve.some(Boolean)),
      exposure: 2 ** (clamp(settings.exposure || 0, -6, 6) * .69),
      contrast: 1 + clamp(settings.contrast || 0, -100, 100) * .009,
      highlights: clamp(settings.highlights || 0, -100, 100) * .0049,
      shadows: clamp(settings.shadows || 0, -100, 100) * .0043,
      saturation: 1 + clamp(settings.saturation || 0, -100, 100) * .01,
      warmth: clamp(settings.warmth || 0, -100, 100) * .0021,
      tint: clamp(settings.tint || 0, -100, 100) * .0016,
      curve: [0, ...(curve.length === 3 ? curve : [0, 0, 0]).map(value => clamp(value || 0, -100, 100) * .0025), 0],
    };
  }

  function toneAt(rgb, config, weight) {
    if (!config.changed || weight <= 0) return;
    const r = rgb[0], g = rgb[1], b = rgb[2];
    const light = luminance(r, g, b), index = Math.min(3, Math.floor(light * 4));
    const delta = config.highlights * smooth((light - .39) / .61) * light +
      config.shadows * smooth((.72 - light) / .72) * (1 - light) + mix(config.curve[index], config.curve[index + 1], light * 4 - index);
    const contrastOffset = .5 * (1 - config.contrast) + delta;
    const neutral = light * 255;
    const scale = config.exposure * config.contrast;
    const chroma = (.43 + Math.sin(light * Math.PI) * .57) * 255;
    rgb[0] = clamp(mix(r, (neutral + (r - neutral) * config.saturation) * scale + (contrastOffset + config.warmth * chroma / 255 - config.tint * .45) * 255, weight), 0, 255);
    rgb[1] = clamp(mix(g, (neutral + (g - neutral) * config.saturation) * scale + (contrastOffset + config.tint * chroma / 255) * 255, weight), 0, 255);
    rgb[2] = clamp(mix(b, (neutral + (b - neutral) * config.saturation) * scale + (contrastOffset - config.warmth * chroma / 255 - config.tint * .45) * 255, weight), 0, 255);
  }

  function adjust(data, width, height, state, overlay) {
    const tone = toneParameters(state);
    const masks = Array.isArray(state.masks) ? state.masks : [];
    const sky = masks.some(mask => mask.type === 'sky') ? skyGrid(data, width, height) : null;
    const prepared = masks.map(mask => ({ ...prepareMask(mask, data, width, height, sky), config: toneParameters(mask.adjustment || {}) }));
    const selected = overlay && (prepared.find(mask => mask.id === overlay) || (overlay === 'suggestion' ? prepared.find(mask => mask.id?.startsWith('suggestion-')) : null));
    const detail = clamp((state.sharpness || 0) / 100, -1, 1) * 1.6 - clamp((state.noise || 0) / 100) * .76;
    if (!tone.changed && !prepared.length && !detail && !overlay) return data;
    const output = new Uint8ClampedArray(data.length);
    const rgb = new Float32Array(3);
    for (let y = 0; y < height; y++) {
      const ny = (y + .5) / height;
      for (let x = 0; x < width; x++) {
        const i = y * width + x, p = i * 4;
        const nx = (x + .5) / width;
        let alpha = data[p + 3];
        rgb[0] = data[p]; rgb[1] = data[p + 1]; rgb[2] = data[p + 2];
        if (detail && alpha === 255 && x > 0 && x < width - 1 && y > 0 && y < height - 1 &&
            data[p - 1] === 255 && data[p + 7] === 255 && data[p - width * 4 + 3] === 255 && data[p + width * 4 + 3] === 255) {
          for (let c = 0; c < 3; c++) {
            const v = p + c, average = (data[v - 4] + data[v + 4] + data[v - width * 4] + data[v + width * 4]) / 4;
            rgb[c] = clamp(rgb[c] + (rgb[c] - average) * detail, 0, 255);
          }
        }
        toneAt(rgb, tone, 1);
        let marked = 0;
        for (const mask of prepared) {
          const weight = maskAt(mask, nx, ny, i);
          if (mask.type === 'cutout') alpha *= 1 - weight;
          else toneAt(rgb, mask.config, weight);
          if (mask === selected) marked = weight;
        }
        const clipped = overlay === 'clipping' && alpha > 15 && Math.max(rgb[0], rgb[1], rgb[2]) >= 253;
        if (clipped || marked > 0) {
          const weight = clipped ? ((x + y) % 8 < 3 ? .78 : .4) : marked * .62;
          rgb[0] = mix(rgb[0], 255, weight);
          rgb[1] = mix(rgb[1], clipped ? 64 : 134, weight);
          rgb[2] = mix(rgb[2], clipped ? 104 : 105, weight);
          if (selected?.type === 'cutout') alpha = Math.max(alpha, data[p + 3] * marked * .72);
        }
        output[p] = rgb[0]; output[p + 1] = rgb[1]; output[p + 2] = rgb[2]; output[p + 3] = alpha;
      }
    }
    return output;
  }

  function hashDistance(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || !/^[0-9a-f]{16}$/i.test(a) || !/^[0-9a-f]{16}$/i.test(b)) return Infinity;
    const bits = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4];
    let total = 0;
    for (let i = 0; i < a.length; i++) total += bits[parseInt(a[i], 16) ^ parseInt(b[i], 16)];
    return total;
  }

  const api = { adjust, analyze, defaults, hashDistance };
  root.StudioPixels = api;
  if (typeof module !== 'undefined') module.exports = api;
})(globalThis);
