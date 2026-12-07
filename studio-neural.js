// Local salient-object selection for a dedicated image worker. The recognizer and
// the WASM runtime are part of the same integrity-checked offline release.
(() => {
  'use strict';
  const side = 320;
  const plane = side * side;
  const means = [.485, .456, .406];
  const deviations = [.229, .224, .225];
  let sessionPromise;

  function session() {
    if (!sessionPromise) {
      importScripts('ai/ort.wasm.min.js');
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
      ort.env.wasm.wasmPaths = new URL('ai/', self.location.href).href;
      sessionPromise = ort.InferenceSession.create(new URL('ai/u2netp.onnx', self.location.href).href,
        {executionProviders: ['wasm'], graphOptimizationLevel: 'all'}).catch(error => {
          sessionPromise = null;
          throw error;
        });
    }
    return sessionPromise;
  }

  function region(image, mask) {
    const {width, height} = image;
    if (!mask) return {x: 0, y: 0, w: width, h: height};
    let left = width, top = height, right = -1, bottom = -1;
    for (let i = 0; i < mask.length; i++) {
      if (mask[i] < 32) continue;
      const x = i % width, y = Math.floor(i / width);
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    if (right < left || bottom < top) return null;
    const gap = Math.max(6, Math.round(.22 * Math.max(right - left, bottom - top)));
    left = Math.max(0, left - gap); top = Math.max(0, top - gap);
    return {x: left, y: top, w: Math.min(width, right + gap + 1) - left,
      h: Math.min(height, bottom + gap + 1) - top};
  }

  function prepare(image, box) {
    const source = new OffscreenCanvas(image.width, image.height);
    source.getContext('2d').putImageData(new ImageData(
      new Uint8ClampedArray(image.data.buffer, image.data.byteOffset, image.data.length),
      image.width, image.height), 0, 0);
    const grid = new OffscreenCanvas(side, side);
    const ctx = grid.getContext('2d', {willReadFrequently: true});
    ctx.fillStyle = '#808080'; ctx.fillRect(0, 0, side, side);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, box.x, box.y, box.w, box.h, 0, 0, side, side);
    const pixels = ctx.getImageData(0, 0, side, side).data;
    let peak = 1, total = 0, squares = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      peak = Math.max(peak, pixels[i], pixels[i+1], pixels[i+2]);
      const light = .299 * pixels[i] + .587 * pixels[i+1] + .114 * pixels[i+2];
      total += light; squares += light * light;
    }
    if (squares / plane - (total / plane) ** 2 < 4) return null;
    const values = new Float32Array(3 * plane);
    for (let ch = 0; ch < 3; ch++) {
      for (let i = 0; i < plane; i++) {
        values[ch * plane + i] = (pixels[4 * i + ch] / peak - means[ch]) / deviations[ch];
      }
    }
    return {values, pixels};
  }

  function project(image, guide, box, scores, colors) {
    let lo = 1, hi = 0;
    for (const score of scores) { lo = Math.min(lo, score); hi = Math.max(hi, score); }
    if (hi - lo < .34 || hi < .57) return null;
    const mask = new Uint8ClampedArray(image.width * image.height);
    let eligible = 0, solid = 0, soft = 0;
    for (let y = box.y; y < box.y + box.h; y++) {
      const fy = Math.max(0, Math.min(side - 1, (y - box.y + .5) * side / box.h - .5));
      const y0 = Math.floor(fy), y1 = Math.min(y0 + 1, side - 1), dy = fy - y0;
      for (let x = box.x; x < box.x + box.w; x++) {
        const p = y * image.width + x, offset = 4 * p;
        if (image.data[offset+3] < 4 || (guide && !guide[p])) continue;
        eligible++;
        const fx = Math.max(0, Math.min(side - 1, (x - box.x + .5) * side / box.w - .5));
        const x0 = Math.floor(fx), x1 = Math.min(x0 + 1, side - 1), dx = fx - x0;
        let prob = 0, sum = 0;
        for (let k = 0; k < 4; k++) {
          const j = (k & 2 ? y1 : y0) * side + (k & 1 ? x1 : x0);
          let diff = 0;
          for (let c = 0; c < 3; c++) diff += Math.abs(image.data[offset+c] - colors[j*4+c]);
          const weight = (k & 2 ? dy : 1-dy) * (k & 1 ? dx : 1-dx) / (1 + diff * diff / 2304);
          prob += scores[j] * weight; sum += weight;
        }
        const normalized = (prob / Math.max(1e-10,sum) - lo) / (hi - lo);
        const alpha = Math.min(1, Math.max(0, (normalized - .08) / .84));
        mask[p] = Math.round(alpha * (guide ? guide[p] : 255));
        if (mask[p] >= 190) solid++;
        else if (mask[p] >= 32) soft++;
      }
    }
    if (solid < Math.max(8, .0008 * eligible) || (!guide && solid > .985 * eligible) || soft > 4 * solid) return null;
    return {mask, found:true, confidence: Math.min(.99, (hi - lo) * solid / (solid + .5 * soft)), method:'model'};
  }

  async function select(image, guide = null) {
    try {
      const box = region(image, guide);
      const input = box && prepare(image, box);
      if (input) {
        const net = await session();
        const tensor = new ort.Tensor('float32', input.values, [1, 3, side, side]);
        let outputs;
        try {
          outputs = await net.run({[net.inputNames[0]]:tensor}, [net.outputNames[0]]);
          const detected = project(image, guide, box, outputs[net.outputNames[0]].data, input.pixels);
          if (detected) return detected;
        } finally {
          tensor.dispose();
          if (outputs) Object.values(outputs).forEach(value => value.dispose());
        }
      }
    } catch (error) {
      console.warn('Den lokale motivmodel kunne ikke køre.', error.message);
    }
    const backup = self.StudioSelection.select(image, guide);
    return {...backup, method:backup.found ? 'edges' : 'none'};
  }
  self.StudioNeural = {select};
})();
