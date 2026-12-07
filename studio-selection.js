/* Local subject selection. The caller supplies an RGBA preview and optionally a
   filled lasso. The returned 8-bit mask is in the same coordinate system. */
(function (root) {
  'use strict';

  const linear = Float32Array.from({length: 256}, (_, i) => {
    const v = i / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });

  function labCurve(x) {
    return x > 0.00885645 ? Math.cbrt(x) : 7.78704 * x + 16 / 116;
  }

  function features(data) {
    const colors = new Float32Array(data.length);
    for (let k = 0; k < data.length; k += 4) {
      const a = data[k + 3] / 255;
      if (a === 0) continue; // RGB hidden by transparency carries no evidence.
      const r = linear[data[k]], g = linear[data[k + 1]], b = linear[data[k + 2]];
      const x = labCurve((0.4124564*r + 0.3575761*g + 0.1804375*b) / 0.95047);
      const y = labCurve(0.2126729*r + 0.7151522*g + 0.0721750*b);
      const z = labCurve((0.0193339*r + 0.1191920*g + 0.9503041*b) / 1.08883);
      colors[k] = a * (116*y - 16);
      colors[k + 1] = a * 400*(x - y);
      colors[k + 2] = a * 160*(y - z);
      colors[k + 3] = a * 65;
    }
    return colors;
  }

  function dist2(a, i, b, j) {
    const l = a[i]-b[j], u = a[i+1]-b[j+1], v = a[i+2]-b[j+2], t = a[i+3]-b[j+3];
    return l*l + u*u + v*v + t*t;
  }

  function nearest(colors, k, centers) {
    let best = Infinity;
    for (let j = 0; j < centers.length; j += 4) {
      best = Math.min(best, dist2(colors, k, centers, j));
    }
    return Math.sqrt(best);
  }

  // A weighted palette models multicolour backgrounds without assuming that the
  // photographed object sits near the middle or has a single foreground colour.
  function palette(colors, sample) {
    const histogram = new Map();
    const step = Math.max(1, sample.length / 5500);
    for (let s = 0; s < sample.length; s += step) {
      const k = sample[Math.floor(s)] * 4;
      const key = [0,1,2,3].map(c => Math.floor(colors[k+c] / 6)).join(',');
      let bin = histogram.get(key);
      if (!bin) {
        bin = {sum:[0,0,0,0], n:0};
        histogram.set(key, bin);
      }
      for (let c = 0; c < 4; c++) bin.sum[c] += colors[k+c];
      bin.n++;
    }
    const bins = Array.from(histogram.values()).sort((a,b) => b.n-a.n);
    for (const bin of bins) {
      bin.mean = bin.sum.map(v => v / bin.n);
      bin.d = Infinity;
    }
    const centers = bins[0].mean.slice();
    while (centers.length / 4 < Math.min(18, bins.length)) {
      let top = 0, candidate;
      for (const bin of bins) {
        bin.d = Math.min(bin.d, dist2(bin.mean, 0, centers, centers.length - 4));
        const weight = bin.d * bin.n;
        if (weight > top) { top = weight; candidate = bin; }
      }
      if (!candidate || candidate.d < 5) break;
      centers.push(...candidate.mean);
    }
    for (let pass = 0; pass < 4; pass++) {
      const sums = new Float64Array(centers.length);
      const counts = new Float64Array(centers.length / 4);
      for (const bin of bins) {
        let best = Infinity, index = 0;
        for (let j = 0; j < centers.length; j += 4) {
          const d = dist2(bin.mean, 0, centers, j);
          if (d < best) { best = d; index = j; }
        }
        counts[index/4] += bin.n;
        for (let c = 0; c < 4; c++) sums[index+c] += bin.sum[c];
      }
      for (let j = 0; j < centers.length; j++) {
        if (counts[j >> 2]) centers[j] = sums[j] / counts[j >> 2];
      }
    }
    return centers;
  }

  // A lasso may nick a sleeve, or a subject may touch the photo border.
  // Suppress a rim colour as background evidence if that same colour is far
  // more frequent inside the search area than along its rim.
  function backgroundPalette(colors, centers, outside, guide, noise) {
    if (centers.length === 4) return centers;
    const innerCount = new Float64Array(centers.length/4);
    const outerCount = new Float64Array(centers.length/4);
    const limit = Math.max(8, noise*1.9)**2;
    function count(i, counts) {
      let index = 0, best = Infinity;
      for (let k = 0; k < centers.length; k += 4) {
        const d = dist2(colors, i*4, centers, k);
        if (d < best) { best = d; index = k >> 2; }
      }
      if (best <= limit) counts[index]++;
    }
    const n = colors.length/4;
    const innerStep = Math.max(1, Math.floor(n/8000));
    const outerStep = Math.max(1, Math.floor(outside.length/5000));
    let innerTotal = 0, outerTotal = 0;
    for (let i = 0; i < n; i += innerStep) {
      if (guide && !guide[i]) continue;
      count(i, innerCount);
      innerTotal++;
    }
    for (let j = 0; j < outside.length; j += outerStep) {
      count(outside[j], outerCount);
      outerTotal++;
    }
    if (innerTotal < 16) return centers;
    const retained = [];
    for (let k = 0; k < centers.length; k += 4) {
      const inner = innerCount[k/4]/innerTotal, outer = outerCount[k/4]/outerTotal;
      if (outer < 0.24 && inner > Math.max(0.08, 2.2*outer+0.03)) continue;
      retained.push(...centers.slice(k, k+4));
    }
    return retained.length ? retained : centers;
  }

  function distanceToMask(w, h, mask) {
    const d = new Int32Array(w*h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y*w + x;
      d[i] = mask[i] ? 0 : Math.min(x ? d[i-1] : w+h, y ? d[i-w] : w+h) + 1;
    }
    for (let y = h-1; y >= 0; y--) for (let x = w-1; x >= 0; x--) {
      const i = y*w + x;
      if (x+1 < w) d[i] = Math.min(d[i], d[i+1] + 1);
      if (y+1 < h) d[i] = Math.min(d[i], d[i+w] + 1);
    }
    return d;
  }

  function backgroundSamples(w, h, guide, area) {
    const outer = [];
    if (guide) {
      const d = distanceToMask(w, h, guide);
      const radius = Math.max(3, Math.round(Math.sqrt(area) * 0.13));
      for (let i = 0; i < d.length; i++) if (d[i] > 0 && d[i] <= radius) outer.push(i);
      if (outer.length >= Math.min(16, w*h/4)) return outer;
      outer.length = 0;
    }
    const rim = Math.max(1, Math.round(Math.min(w,h)*0.025));
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (Math.min(x,y,w-1-x,h-1-y) < rim) outer.push(y*w+x);
    }
    return outer;
  }

  // Minimax geodesic distance from the outer boundary. A dark/light transition
  // inside a subject can be more gradual than the edge separating it from the
  // background. Flood by edge strength to exploit that distinction.
  function boundaryBarriers(w, h, guide, colors) {
    const d = new Uint8Array(w*h).fill(255);
    const buckets = Array.from({length: 127}, () => []);
    function edge(i, j) {
      return Math.min(126, Math.round(Math.sqrt(dist2(colors, i*4, colors, j*4)) * 2));
    }
    function relax(i, j, level) {
      if (d[j] <= level || (guide && !guide[j])) return;
      const value = Math.max(level, edge(i,j));
      if (value < d[j]) {
        d[j] = value;
        buckets[value].push(j);
      }
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y*w+x;
      if (guide && !guide[i]) continue;
      let cost = 255;
      if (!x || !y || x === w-1 || y === h-1) cost = 0;
      else if (guide) {
        if (!guide[i-1]) cost = Math.min(cost, edge(i,i-1));
        if (!guide[i+1]) cost = Math.min(cost, edge(i,i+1));
        if (!guide[i-w]) cost = Math.min(cost, edge(i,i-w));
        if (!guide[i+w]) cost = Math.min(cost, edge(i,i+w));
      }
      if (cost < 255) { d[i] = cost; buckets[cost].push(i); }
    }
    for (let level = 0; level < buckets.length; level++) {
      const bucket = buckets[level];
      for (let p = 0; p < bucket.length; p++) {
        const i = bucket[p];
        if (d[i] !== level) continue;
        const x = i % w;
        if (x) relax(i, i-1, level);
        if (x+1 < w) relax(i, i+1, level);
        if (i >= w) relax(i, i-w, level);
        if (i+w < d.length) relax(i, i+w, level);
      }
      bucket.length = 0;
    }
    return d;
  }

  function classThreshold(hist) {
    let total = 0, sum = 0;
    for (let i = 0; i < hist.length; i++) { total += hist[i]; sum += i*hist[i]; }
    let best = 0, threshold = 0, n = 0, s = 0;
    for (let i = 0; i < hist.length-1; i++) {
      n += hist[i]; s += hist[i]*i;
      if (!n || n === total) continue;
      const left = s/n, right = (sum-s)/(total-n);
      const separation = n*(total-n)*(right-left)**2;
      if (separation > best) { best = separation; threshold = (left+right)*0.5; }
    }
    return threshold;
  }

  function chooseComponent(w, h, score, low, high, area, guided) {
    const labels = new Int32Array(w*h), queue = new Int32Array(w*h);
    const minimum = Math.max(3, Math.ceil(area * (guided ? 0.0008 : 0.0012)));
    let label = 0, winner = 0, bestRank = 0, stats;
    for (let start = 0; start < score.length; start++) {
      if (labels[start] || score[start] < low) continue;
      label++;
      labels[start] = label;
      let head = 0, count = 1, strong = 0, sum = 0, sx = 0, sy = 0, perimeter = 0;
      queue[0] = start;
      while (head < count) {
        const i = queue[head++], x = i % w, y = (i-x)/w;
        sum += Math.min(score[i], high*2.4);
        if (score[i] >= high) strong++;
        sx += x; sy += y;
        // Four neighbours prevent independent objects connecting across a
        // single corner. Count perimeter as a weak preference for coherent areas.
        for (let dir = 0; dir < 4; dir++) {
          let j;
          if (dir === 0 && x) j = i-1;
          else if (dir === 1 && x+1 < w) j = i+1;
          else if (dir === 2 && y) j = i-w;
          else if (dir === 3 && y+1 < h) j = i+w;
          else { perimeter++; continue; }
          if (score[j] < low) { perimeter++; continue; }
          if (labels[j]) continue;
          labels[j] = label;
          queue[count++] = j;
        }
      }
      if (count < minimum || strong < Math.max(2, count*0.038)) continue;
      if (!guided && count > area*0.92) continue;
      const cx = (sx/count + 0.5)/w - 0.5, cy = (sy/count + 0.5)/h - 0.5;
      const center = guided ? 1 : 1 - 0.22*Math.hypot(cx,cy);
      const compact = Math.min(1, 6*Math.sqrt(count) / perimeter);
      const rank = Math.sqrt(count) * (sum/count + high) * center * (0.6+0.4*compact);
      if (rank > bestRank) {
        bestRank = rank; winner = label;
        stats = {strong:strong/count, compact, mean:sum/count};
      }
    }
    return {labels, winner, stats};
  }

  function select(image, guide = null) {
    const {width:w, height:h, data} = image || {};
    if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w < 1 || h < 1 ||
        !data || data.length !== w*h*4 || (guide != null && guide.length !== w*h)) {
      throw new RangeError('Billeddata og lassomaske skal have samme gyldige mål.');
    }
    const mask = new Uint8ClampedArray(w*h);
    const empty = {mask, confidence:0, found:false};
    let area = mask.length;
    if (guide) {
      area = 0;
      for (let i = 0; i < guide.length; i++) if (guide[i]) area++;
    }
    if (area < 5 || Math.min(w,h) < 3) return empty;

    const colors = features(data), background = backgroundSamples(w,h,guide,area);
    const initialCenters = palette(colors, background);
    const residuals = [];
    for (let s = 0; s < background.length; s += Math.max(1,Math.ceil(background.length/2500))) {
      residuals.push(nearest(colors, background[s]*4, initialCenters));
    }
    residuals.sort((a,b) => a-b);
    const noise = residuals[Math.floor(residuals.length*0.93)];
    const centers = backgroundPalette(colors, initialCenters, background, guide, noise);
    const barriers = boundaryBarriers(w,h,guide,colors);
    const score = new Float32Array(w*h), hist = new Uint32Array(160);
    for (let i = 0; i < mask.length; i++) {
      if ((guide && !guide[i]) || data[i*4+3] < 8) continue;
      const color = nearest(colors, i*4, centers);
      const edge = barriers[i] * 0.5;
      score[i] = color + Math.min(36,edge) * 0.50 * Math.min(1, color/8);
      hist[Math.min(159, Math.floor(score[i]))]++;
    }
    const threshold = Math.max(5.2, noise*1.75 + 2.8, Math.min(44, classThreshold(hist)));
    const low = Math.max(3.2, noise*1.25 + 1.4, Math.min(14, threshold*0.48));
    const {labels,winner,stats} = chooseComponent(w,h,score,low,threshold,area,!!guide);
    if (!winner) return empty;

    // Use confidently selected colours to refine the one-pixel mixed edge.
    // Coverage is a matte only; the caller keeps the source pixel's own alpha.
    const interior = [];
    for (let i = 0; i < labels.length; i++) {
      if (labels[i] === winner && score[i] >= threshold) interior.push(i);
    }
    const foreground = palette(colors, interior);
    for (let i = 0; i < mask.length; i++) {
      if (labels[i] !== winner) continue;
      const x = i % w;
      const boundary = (x > 0 && labels[i-1] !== winner) || (x+1 < w && labels[i+1] !== winner) ||
        (i >= w && labels[i-w] !== winner) || (i+w < mask.length && labels[i+w] !== winner);
      if (!boundary || data[i*4+3] < 250) {
        mask[i] = 255;
        continue;
      }
      const bg = nearest(colors, i*4, centers), fg = nearest(colors, i*4, foreground);
      mask[i] = Math.round(255 * Math.min(1, Math.max(0, (bg/(bg+fg+0.001) - 0.05)/0.90)));
    }
    const confidence = Math.max(0, Math.min(0.98, 0.24 + 0.23*stats.strong +
      0.22*stats.compact + 0.14*Math.min(2.0, stats.mean/threshold)));
    return {mask, confidence, found:true};
  }

  const api = {select};
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.StudioSelection = api;
})(globalThis);
