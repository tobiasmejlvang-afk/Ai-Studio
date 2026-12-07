// Offline photo correction. The analysis plan is plain structured-cloneable data.
(function (root) {
  'use strict';

  const MAX_SIDE = 720;
  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
  const unit = value => clamp(value, 0, 1);
  const light = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const directions = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];

  function check(image, mask) {
    if (!image || !Number.isSafeInteger(image.width) || !Number.isSafeInteger(image.height) ||
        image.width < 1 || image.height < 1 || !image.data || image.data.length !== image.width * image.height * 4)
      throw new RangeError('Billedets mål og pixeldata passer ikke sammen.');
    if (mask != null && mask.length !== image.width * image.height)
      throw new RangeError('Markeringen skal have samme mål som billedet.');
  }

  // Area resample in premultiplied alpha. Each source pixel contributes once, even on large RAW previews.
  function sample(image, mask, maxSide = MAX_SIDE) {
    check(image, mask);
    if (!Number.isFinite(maxSide) || maxSide < 1) throw new RangeError('Ugyldig analysestørrelse.');
    const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
    if (scale === 1) return {image, mask};
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const data = new Uint8ClampedArray(width * height * 4);
    const region = mask ? new Uint8Array(width * height) : undefined;
    const xEdge = new Uint32Array(width + 1);
    for (let x = 0; x <= width; x++) xEdge[x] = Math.round(x * image.width / width);
    for (let y = 0; y < height; y++) {
      const top = Math.round(y * image.height / height), bottom = Math.round((y + 1) * image.height / height);
      for (let x = 0; x < width; x++) {
        let r = 0, g = 0, b = 0, alpha = 0, selection = 0;
        const left = xEdge[x], right = xEdge[x + 1];
        for (let sy = top; sy < bottom; sy++) {
          for (let p = sy * image.width + left, end = sy * image.width + right; p < end; p++) {
            const i = p * 4, a = image.data[i + 3];
            r += image.data[i] * a; g += image.data[i + 1] * a; b += image.data[i + 2] * a;
            alpha += a;
            if (mask) selection += mask[p];
          }
        }
        const p = y * width + x, i = p * 4, area = (right - left) * (bottom - top);
        if (alpha) {
          data[i] = r / alpha; data[i + 1] = g / alpha; data[i + 2] = b / alpha;
          data[i + 3] = alpha / area;
        }
        if (region) region[p] = Math.round(selection / area);
      }
    }
    return {image: {width, height, data}, mask: region};
  }

  function pyramid(image) {
    const levels = [image];
    while (levels.length < 5) {
      const previous = levels[levels.length - 1];
      if (previous.width < 4 || previous.height < 4) break;
      const width = Math.ceil(previous.width / 2), height = Math.ceil(previous.height / 2);
      const data = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          let r = 0, g = 0, b = 0, alpha = 0, n = 0;
          for (let yy = y * 2; yy < Math.min(previous.height, y * 2 + 2); yy++) {
            for (let xx = x * 2; xx < Math.min(previous.width, x * 2 + 2); xx++) {
              const i = 4 * (yy * previous.width + xx), a = previous.data[i + 3];
              r += a * previous.data[i]; g += a * previous.data[i + 1]; b += a * previous.data[i + 2];
              alpha += a; n++;
            }
          }
          const i = 4 * (y * width + x);
          if (alpha) {
            data[i] = r / alpha; data[i + 1] = g / alpha; data[i + 2] = b / alpha;
            data[i + 3] = alpha / n;
          }
        }
      }
      levels.push({width, height, data});
    }
    return levels;
  }

  // A shadow retains much of a surface's chromaticity. A near-white veil instead
  // contracts channel differences towards white. Separate fits avoid treating
  // a red/blue material boundary as either lighting defect.
  function shadowFit(r, g, b, y, rr, gg, bb, reference) {
    const lift = reference - y;
    if (lift < 9 + y * 0.07 || y < 14 || reference > 250) return 0;
    const gain = (reference + 12) / (y + 12);
    if (gain > 4.1) return 0;
    const error = (Math.abs(rr - r * gain) + Math.abs(gg - g * gain) + Math.abs(bb - b * gain)) /
      (reference + 26);
    const material = unit(1 - (error / 0.55) ** 2);
    const blackProtection = unit((y - 14) / 30) * unit((4.1 - gain) / 0.9);
    return material * blackProtection * unit((lift - 8) / 24);
  }

  function reflectionFit(r, g, b, y, rr, gg, bb, reference) {
    const drop = y - reference;
    if (drop < 13 || reference < 18) return 0;
    const veil = drop / (255.5 - reference);
    if (veil < 0.12) return 0;
    const transmittance = 1 - veil;
    const error = Math.abs(r - (rr * transmittance + 255 * veil)) +
      Math.abs(g - (gg * transmittance + 255 * veil)) +
      Math.abs(b - (bb * transmittance + 255 * veil));
    const chroma = Math.max(rr, gg, bb) - Math.min(rr, gg, bb);
    // Neutral highlights and white objects share the same color model. Demand
    // more brightness in this case; directional enclosure is also checked below.
    const evidence = Math.max(unit((y - 177) / 48), unit((chroma - 12) / 48) * unit((veil - 0.12) / 0.25));
    return unit(1 - (error / (22 + 20 * veil)) ** 2) * evidence * unit((drop - 9) / 24);
  }

  function analyze(source, {mode, mask} = {}) {
    if (mode !== 'shadow' && mode !== 'reflection') throw new RangeError('Vælg skygger eller refleksioner.');
    const sampled = sample(source, mask);
    const image = sampled.image, region = sampled.mask;
    const {width, height, data} = image;
    const pixels = width * height, levels = pyramid(image);
    // Coordinates at every radius stay in the original analysis grid. Wider rings use larger reference patches.
    const radii = [2], limit = Math.max(3, Math.round(Math.min(Math.max(width, height) * 0.54, Math.min(width, height) * 0.8)));
    while (radii[radii.length - 1] < limit) radii.push(Math.min(limit, Math.ceil(radii[radii.length - 1] * 1.95)));
    const offsets = directions.map(([dx, dy]) => radii.map((radius, j) => {
      const length = dx && dy ? radius / Math.SQRT2 : radius;
      const level = Math.min(levels.length - 1, Math.max(0, Math.floor(Math.log2(radius)) - 2));
      return {dx: Math.round(dx * length), dy: Math.round(dy * length), level, discount: 1 / (1 + 0.045 * j)};
    }));
    const deltas = new Int16Array(3 * pixels);
    const plan = {mode, width, height, guide: new Uint8ClampedArray(data), region, deltas, confidence: 0, coverage: 0, detected: false};
    const shadow = mode === 'shadow';
    const fit = shadow ? shadowFit : reflectionFit;
    // Check a second spatial scale for coherent illumination. An isolated dark grain
    // in wood or stone should not be interpreted as a cast shadow.
    const contextLevel = Math.min(levels.length - 1, Math.max(1, Math.round(Math.log2(Math.min(width,height) / 25))));
    const context = levels[contextLevel];
    const contextMap = shadow ? new Float32Array(pixels) : null;
    if (shadow) {
      const coarse = new Float32Array(context.width * context.height);
      for (let p=0; p<coarse.length; p++) coarse[p] = light(context.data[4*p],context.data[4*p+1],context.data[4*p+2]);
      const scale = 1 << contextLevel;
      for (let row=0; row<height; row++) {
        const yy = clamp((row+0.5)/scale-0.5,0,context.height-1), top=Math.floor(yy), bottom=Math.min(top+1,context.height-1), fy=yy-top;
        for (let x=0; x<width; x++) {
          const xx=clamp((x+0.5)/scale-0.5,0,context.width-1), left=Math.floor(xx), right=Math.min(left+1,context.width-1), fx=xx-left;
          contextMap[row*width+x]=(1-fy)*((1-fx)*coarse[top*context.width+left]+fx*coarse[top*context.width+right]) +
            fy*((1-fx)*coarse[bottom*context.width+left]+fx*coarse[bottom*context.width+right]);
        }
      }
    }
    const refs = new Float32Array(8 * 5), refDx=new Int16Array(8), refDy=new Int16Array(8);
    let eligible = 0, changed = 0, quality = 0;
    for (let p = 0; p < pixels; p++) {
      const i = p * 4;
      if ((region && !region[p]) || data[i + 3] < 8) continue;
      eligible++;
      const r = data[i], g = data[i + 1], b = data[i + 2], y = light(r, g, b);
      if (shadow ? y < 14 || y > 228 : y < 92) continue;
      const x = p % width, row = Math.floor(p / width);
      const contextLight = shadow ? contextMap[p] : 0;
      let total = 0, refY = 0, support = 0, bits = 0;
      for (let ray = 0; ray < 8; ray++) {
        const j = ray * 5;
        let best = 0;
        refs[j] = 0;
        for (const offset of offsets[ray]) {
          const xx = x + offset.dx, yy = row + offset.dy;
          if (xx < 0 || xx >= width || yy < 0 || yy >= height) break;
          const level = levels[offset.level], s = level.data;
          const si = ((yy >> offset.level) * level.width + (xx >> offset.level)) * 4;
          if (s[si + 3] < 96) continue;
          const rr = s[si], gg = s[si + 1], bb = s[si + 2], ly = light(rr, gg, bb);
          if (offset.level) {
            // A coarse block can straddle an object edge. Verify that the
            // actual ray crosses the lighting change instead of running beside it.
            const raw = (yy * width + xx) * 4;
            if (data[raw + 3] < 64) continue;
            const rawLight = light(data[raw], data[raw + 1], data[raw + 2]);
            const contrast = shadow ? rawLight - y : y - rawLight;
            if (contrast < 0.42 * Math.abs(ly - y) - 2) continue;
          }
          let evidence = fit(r, g, b, y, rr, gg, bb, ly);
          if (shadow && evidence > 0) {
            const broader = contextMap[yy*width+xx] - contextLight;
            const persistence = unit((broader - 4) / (8 + 0.42 * (ly - y)));
            evidence *= region ? 0.25 + 0.75 * persistence : persistence;
          }
          if (evidence < 0.23) continue;
          // A more complete fit on the same material beats a weak correction at the nearest radius.
          const score = evidence * offset.discount * (0.52 + 0.48 * unit(Math.abs(ly - y) / (shadow ? 85 : 115)));
          if (score > best) {
            best = score;
            refDx[ray]=offset.dx; refDy[ray]=offset.dy;
            refs[j] = evidence * offset.discount; refs[j + 1] = rr; refs[j + 2] = gg; refs[j + 3] = bb; refs[j + 4] = ly;
          }
        }
        if (refs[j] > 0) {
          support++; bits |= 1 << ray;
          refY += refs[j] * refs[j + 4]; total += refs[j];
        }
      }
      if (support < 2) continue;
      refY /= total;
      let rr = 0, gg = 0, bb = 0, weight = 0, squaredWeights = 0;
      // Robust mean: reward references supported by other directions. This prevents
      // a distant clipped patch from setting the gain for an entire dark surface.
      for (let ray = 0; ray < 8; ray++) {
        const j = ray * 5;
        if (!refs[j]) continue;
        const error = (refs[j + 4] - refY) / (16 + 0.14 * Math.abs(refY - y));
        const w = refs[j] / (1 + error * error);
        rr += w * refs[j + 1]; gg += w * refs[j + 2]; bb += w * refs[j + 3];
        weight += w; squaredWeights += w * w;
      }
      if (weight < 0.85) continue;
      rr /= weight; gg /= weight; bb /= weight;
      let certainty = unit((weight / support - 0.14) / 0.60) * unit((weight * weight / squaredWeights - 1.15) / 2.25);
      if (!shadow) {
        // A white page next to dark text must not acquire a gray halo. Require
        // darker references on both sides for achromatic specular highlights.
        const opposing = (bits & (bits >> 4)) !== 0;
        const colorSignal = unit((Math.max(rr, gg, bb) - Math.min(rr, gg, bb) - 12) / 42);
        const enclosed = opposing && support >= 4 ? unit((support - 2) / 3) : 0;
        certainty *= Math.max(colorSignal * (opposing ? 1 : region ? 0.75 : 0.30), enclosed);
        if (!region && y > 180) {
          // White fabric, printed stars and labels have abrupt steps into other
          // materials. A real broad glare typically has a transition through
          // partially veiled colors on several rays, and those rays agree
          // about the color behind the highlight.
          let shoulders=0, agreeing=0;
          for (let ray=0; ray<8; ray++) {
            const j=ray*5;
            if (!refs[j]) continue;
            const colorError=Math.abs(refs[j+1]-rr)+Math.abs(refs[j+2]-gg)+Math.abs(refs[j+3]-bb);
            if (colorError>56) continue;
            agreeing++;
            const drop=y-refs[j+4];
            for (let k=1; k<=3; k++) {
              const pos=4*((row+Math.round(k*refDy[ray]/4))*width+x+Math.round(k*refDx[ray]/4));
              const mid=light(data[pos],data[pos+1],data[pos+2]), t=(y-mid)/drop;
              if (t<0.16 || t>0.84 || data[pos+3]<96) continue;
              const expected=(value,ref)=>value*(1-t)+ref*t;
              const residual=Math.abs(data[pos]-expected(r,refs[j+1]))+Math.abs(data[pos+1]-expected(g,refs[j+2]))+
                Math.abs(data[pos+2]-expected(b,refs[j+3]));
              if (residual<24) {shoulders++;break;}
            }
          }
          const neutralPatch=!colorSignal && light(rr,gg,bb)>105 && y-light(rr,gg,bb)<120 && enclosed && support>=6;
          if (agreeing < 3 || (!neutralPatch && shoulders<2)) continue;
          certainty *= unit(agreeing/(0.70*support));
        }
      }
      if (certainty < 0.16) continue;
      let dr, dg, db;
      if (shadow) {
        const gain = Math.min(3.0, (light(rr, gg, bb) + 10) / (y + 10));
        // Predominantly lift illumination. A small chromatic correction compensates for sky-colored shadows.
        dr = 0.77 * (r + 10) * (gain - 1) + 0.23 * (rr - r);
        dg = 0.77 * (g + 10) * (gain - 1) + 0.23 * (gg - g);
        db = 0.77 * (b + 10) * (gain - 1) + 0.23 * (bb - b);
      } else {
        const veil = unit((y - light(rr, gg, bb)) / (255.5 - light(rr, gg, bb)));
        const t = Math.max(0.22, 1 - veil), referenceBlend = unit((veil - 0.63) / 0.32);
        // Invert the white overlay where data remains; a fully saturated highlight
        // has lost its texture, so estimate its color from neighboring patches.
        dr = (1 - referenceBlend) * (r - 255) * (1 / t - 1) + referenceBlend * (rr - r);
        dg = (1 - referenceBlend) * (g - 255) * (1 / t - 1) + referenceBlend * (gg - g);
        db = (1 - referenceBlend) * (b - 255) * (1 / t - 1) + referenceBlend * (bb - b);
      }
      const factor = 0.94 * certainty;
      if (Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db)) * factor < 3) continue;
      const j = p * 3;
      deltas[j] = Math.round(16 * factor * dr);
      deltas[j + 1] = Math.round(16 * factor * dg);
      deltas[j + 2] = Math.round(16 * factor * db);
      quality += certainty; changed++;
    }
    // Remove isolated estimates while keeping real material edges in place.
    // Rays from neighboring pixels can land on different sides of a reference
    // patch. Smoothing the correction field (not the photograph) preserves texture.
    const meanConfidence = changed ? quality/changed : 0;
    if (changed) {
      const smooth = new Int16Array(deltas.length);
      const radii = Math.min(width,height) < 100 ? [1,2] : [1,3,6];
      changed = 0;
      for (let p=0; p<pixels; p++) {
        const i=4*p, j=3*p;
        if (!deltas[j] && !deltas[j+1] && !deltas[j+2]) continue;
        const y=Math.floor(p/width), x=p%width;
        let dr=1.8*deltas[j], dg=1.8*deltas[j+1], db=1.8*deltas[j+2], sum=1.8, valid=1.8;
        for (const radius of radii) for (const [dx,dy] of directions) {
          const xx=x+radius*dx, yy=y+radius*dy;
          if (xx<0 || yy<0 || xx>=width || yy>=height) continue;
          const q=yy*width+xx, qi=q*4, qj=q*3;
          if (data[qi+3]<16 || region && !region[q]) continue;
          const err=Math.abs(data[i]-data[qi])+Math.abs(data[i+1]-data[qi+1])+Math.abs(data[i+2]-data[qi+2]);
          const w=1/((1+radius*0.18)*(1+(err/29)**2));
          sum+=w;
          if (deltas[qj] || deltas[qj+1] || deltas[qj+2]) valid+=w;
          dr+=w*deltas[qj]; dg+=w*deltas[qj+1]; db+=w*deltas[qj+2];
        }
        const factor=unit((valid/sum-0.2)/0.45)/sum;
        if(Math.max(Math.abs(dr),Math.abs(dg),Math.abs(db))*factor<32) continue;
        smooth[j]=Math.round(dr*factor);smooth[j+1]=Math.round(dg*factor);smooth[j+2]=Math.round(db*factor);
        changed++;
      }
      plan.deltas = smooth;
    }
    plan.coverage = eligible ? changed / eligible : 0;
    plan.detected = changed >= Math.max(2, Math.min(12, Math.ceil(eligible / 10000)));
    plan.confidence = plan.detected ? meanConfidence : 0;
    return plan;
  }

  // Mask for optional local inpainting. Smooth weak boundaries without giving
  // tiny color shifts the same influence as a confidently detected highlight.
  function repairMask(plan) {
    const count = plan.width * plan.height;
    const mask = new Uint8ClampedArray(count);
    if (!plan.detected) return mask;
    for (let p = 0; p < count; p++) {
      const i = 3 * p;
      const delta = Math.max(Math.abs(plan.deltas[i]), Math.abs(plan.deltas[i+1]), Math.abs(plan.deltas[i+2])) / 16;
      const weight = unit((delta - 5) / 12);
      const alpha = plan.guide[4 * p + 3];
      const roi = plan.region ? plan.region[p] / 255 : 1;
      mask[p] = alpha * roi * weight;
    }
    if (plan.region || plan.mode !== 'reflection') return mask;
    // A generative model needs clean image context beyond the outline of the
    // reflection. The photometric correction can stop inside its weak outer
    // fringe. Pad connected high-confidence auto suggestions before review.
    const {width,height,guide} = plan;
    const radius = clamp(Math.round(Math.min(width,height)*0.044),3,14);
    const limit = 3*(radius+2);
    const distance = new Uint8Array(count).fill(limit);
    for (let p=0; p<count; p++) {
      if (mask[p]<64) continue;
      const x=p%width;
      const connected=(x>0 && mask[p-1]>=64) || (x+1<width && mask[p+1]>=64) ||
        (p>=width && mask[p-width]>=64) || (p+width<count && mask[p+width]>=64);
      if (connected) distance[p]=0;
    }
    // Two-pass 3-4 chamfer distance yields a rounded margin in linear time.
    // Fully transparent pixels remain barriers and feathered alpha is retained.
    for (const step of [1,-1]) {
      for (let p=step===1?0:count-1; p>=0 && p<count; p+=step) {
        if (!guide[4*p+3]) continue;
        const x=p%width, previous=p-step*width;
        const behind=step===1 ? x>0 : x+1<width, ahead=step===1 ? x+1<width : x>0;
        let d=distance[p];
        if (behind) d=Math.min(d,distance[p-step]+3);
        if (previous>=0 && previous<count) {
          d=Math.min(d,distance[previous]+3);
          if (behind) d=Math.min(d,distance[previous-step]+4);
          if (ahead) d=Math.min(d,distance[previous+step]+4);
        }
        distance[p]=d;
      }
    }
    for (let p=0; p<count; p++) {
      const fringe=unit(radius+0.5-distance[p]/3);
      mask[p]=Math.max(mask[p],guide[4*p+3]*fringe);
    }
    return mask;
  }

  function apply(image, plan, {strength = 1, mask, target} = {}) {
    check(image, mask);
    if (!plan || !plan.width || !plan.height || !plan.deltas || plan.deltas.length !== 3 * plan.width * plan.height ||
        !plan.guide || plan.guide.length !== 4 * plan.width * plan.height || !Number.isFinite(strength))
      throw new RangeError('Ugyldig retouchering.');
    if (target && (!(target instanceof Uint8ClampedArray) || target.length !== image.data.length))
      throw new RangeError('Ugyldig resultatbuffer.');
    const data = target || new Uint8ClampedArray(image.data.length);
    data.set(image.data);
    const {width, height} = image;
    strength = unit(strength);
    if (!plan.detected || !strength) return {width, height, data};
    const {deltas, guide, region} = plan;
    if (width === plan.width && height === plan.height) {
      const roi = mask || region;
      for (let p = 0; p < width * height; p++) {
        const i = 4 * p, j = 3 * p;
        if (!data[i + 3] || (roi && !roi[p])) continue;
        const factor = strength * (roi ? roi[p] / 255 : 1) / 16;
        for (let c = 0; c < 3; c++) data[i + c] += factor * deltas[j + c];
      }
      return {width, height, data};
    }
    // Joint bilinear upsampling uses the full-size RGB as guide. Edges in the
    // actual photograph stop a low-resolution correction bleeding across them.
    const xs = new Int32Array(width * 2), xf = new Float32Array(width);
    for (let x = 0; x < width; x++) {
      const gx = clamp((x + 0.5) * plan.width / width - 0.5, 0, plan.width - 1), left = Math.floor(gx);
      xs[2 * x] = left; xs[2 * x + 1] = Math.min(plan.width - 1, left + 1); xf[x] = gx - left;
    }
    const positions = new Int32Array(4), weights = new Float32Array(4);
    for (let y = 0; y < height; y++) {
      const gy = clamp((y + 0.5) * plan.height / height - 0.5, 0, plan.height - 1);
      const top = Math.floor(gy), bottom = Math.min(top + 1, plan.height - 1), yf = gy - top;
      for (let x = 0; x < width; x++) {
        const p = y * width + x, i = 4 * p;
        if (!data[i + 3] || (mask && !mask[p])) continue;
        const x0 = xs[2 * x], x1 = xs[2 * x + 1], fx = xf[x];
        positions[0] = top * plan.width + x0; positions[1] = top * plan.width + x1;
        positions[2] = bottom * plan.width + x0; positions[3] = bottom * plan.width + x1;
        weights[0] = (1 - fx) * (1 - yf); weights[1] = fx * (1 - yf);
        weights[2] = (1 - fx) * yf; weights[3] = fx * yf;
        let sum = 0, dr = 0, dg = 0, db = 0, roi = 0;
        for (let k = 0; k < 4; k++) {
          const q = positions[k], j = q * 4, v = q * 3;
          const err = Math.abs(data[i] - guide[j]) + Math.abs(data[i + 1] - guide[j + 1]) + Math.abs(data[i + 2] - guide[j + 2]);
          const a = weights[k] * (guide[j + 3] / 255) / (1 + (err / 34) ** 2);
          sum += a; dr += a * deltas[v]; dg += a * deltas[v + 1]; db += a * deltas[v + 2];
          if (!mask && region) roi += region[q] * a;
        }
        if (sum < 0.001) continue;
        const amount = mask ? mask[p] / 255 : region ? roi / (255 * sum) : 1;
        const factor = strength * amount * Math.min(1, sum / 0.28) / (16 * sum);
        data[i] += factor * dr; data[i + 1] += factor * dg; data[i + 2] += factor * db;
      }
    }
    return {width, height, data};
  }

  const api = Object.freeze({analyze, apply, sample, repairMask});
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.StudioRetouch = api;
})(globalThis);
