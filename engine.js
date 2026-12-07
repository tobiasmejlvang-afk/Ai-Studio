(function (root) {
  'use strict';

  const Pixels = root.StudioPixels;
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const fileTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
  const workerURL = root.document?.currentScript?.src ? new URL('worker.js', root.document.currentScript.src) : null;
  const decodeLimit = 72_000_000;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  function readString(view, offset, length) {
    return decoder.decode(new Uint8Array(view.buffer, view.byteOffset + offset, length)).replace(/\0.*$/, '').trim();
  }

  function readExif(view, base, size) {
    const meta = {};
    const end = base + size;
    if (size < 8 || end > view.byteLength) return meta;
    const signature = view.getUint16(base);
    const little = signature === 0x4949;
    if (!little && signature !== 0x4d4d) return meta;
    if (view.getUint16(base + 2, little) !== 42) return meta;
    const short = offset => view.getUint16(offset, little);
    const long = offset => view.getUint32(offset, little);
    const types = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1 };
    function directory(relative) {
      const tags = new Map(), offset = base + relative;
      if (relative < 8 || offset + 2 > end) return tags;
      const entries = Math.min(short(offset), 512);
      for (let i = 0; i < entries; i++) {
        const row = offset + 2 + i * 12;
        if (row + 12 > end) break;
        const type = short(row + 2), count = long(row + 4), total = (types[type] || 0) * count;
        if (!total) continue;
        const value = total <= 4 ? row + 8 : base + long(row + 8);
        if (value >= base && value + total <= end) tags.set(short(row), { type, count, value });
      }
      return tags;
    }
    function integer(entry) {
      if (entry?.type === 3) return short(entry.value);
      if (entry?.type === 4) return long(entry.value);
      return undefined;
    }
    function ascii(entry) { return entry?.type === 2 ? readString(view, entry.value, entry.count) : ''; }
    function coordinate(entry, ref) {
      if (entry?.type !== 5 || entry.count < 3 || !/^[NSEW]$/i.test(ref)) return null;
      let total = 0;
      for (let n = 0; n < 3; n++) {
        const d = long(entry.value + n * 8 + 4);
        if (!d) return null;
        total += long(entry.value + n * 8) / d / 60 ** n;
      }
      return /[SW]/i.test(ref) ? -total : total;
    }
    const tags = directory(long(base + 4));
    const exif = directory(integer(tags.get(0x8769)) || 0);
    const gpsAt = integer(tags.get(0x8825));
    const gps = directory(gpsAt || 0);
    const latitude = coordinate(gps.get(2), ascii(gps.get(1)));
    const longitude = coordinate(gps.get(4), ascii(gps.get(3)));
    meta.orientation = clamp(integer(tags.get(274)) || 1, 1, 8);
    const date = ascii(exif.get(0x9003)) || ascii(tags.get(306));
    if (/^\d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2}$/.test(date)) meta.date = date;
    if (latitude !== null && longitude !== null && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180) meta.gps = { latitude, longitude };
    meta.hasGPS = Boolean(gpsAt);
    return meta;
  }

  async function metadata(blob) {
    const view = new DataView(await blob.slice(0, 1024 * 1024).arrayBuffer());
    let result = { orientation: 1, date: null, gps: null, hasGPS: false, icc: false };
    if (view.byteLength < 12) return result;
    if (view.getUint16(0) === 0xffd8) {
      for (let at = 2; at + 4 < view.byteLength;) {
        const marker = view.getUint16(at);
        const length = view.getUint16(at + 2);
        if (marker === 0xffda || marker === 0xffd9 || length < 2 || at + 2 + length > view.byteLength) break;
        if (marker === 0xffe1 && length >= 8 && readString(view, at + 4, 6) === 'Exif') {
          result = { ...result, ...readExif(view, at + 10, length - 8) };
        }
        if (marker === 0xffe2 && length >= 15 && readString(view, at + 4, 12) === 'ICC_PROFILE') result.icc = true;
        at += 2 + length;
      }
    } else if (view.getUint32(0) === 0x89504e47) {
      for (let at = 8; at + 12 < view.byteLength;) {
        const length = view.getUint32(at);
        const tag = readString(view, at + 4, 4);
        if (length + at + 12 > view.byteLength) break;
        if (tag === 'eXIf') result = { ...result, ...readExif(view, at + 8, length) };
        if (tag === 'iCCP') result.icc = true;
        if (tag === 'IEND') break;
        at += 12 + length;
      }
    } else if (readString(view, 0, 4) === 'RIFF' && readString(view, 8, 4) === 'WEBP') {
      for (let at = 12; at + 8 < view.byteLength;) {
        const length = view.getUint32(at + 4, true);
        const tag = readString(view, at, 4);
        if (length + at + 8 > view.byteLength) break;
        if (tag === 'ICCP') result.icc = true;
        if (tag === 'EXIF') {
          const skip = length >= 6 && readString(view, at + 8, 6) === 'Exif' ? 6 : 0;
          result = { ...result, ...readExif(view, at + 8 + skip, length - skip) };
        }
        at += 8 + length + length % 2;
      }
    }
    return result;
  }

  function captureDate(blob, date) {
    if (!/^\d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2}$/.test(date || '')) return blob;
    const header = new Uint8Array(80), view = new DataView(header.buffer), base = 10;
    header.set([0xff, 0xe1]);
    view.setUint16(2, header.length - 2);
    header.set(encoder.encode('Exif\0\0II'), 4);
    view.setUint16(base + 2, 42, true);
    view.setUint32(base + 4, 8, true);
    view.setUint16(base + 8, 2, true);
    view.setUint16(base + 10, 274, true);
    view.setUint16(base + 12, 3, true);
    view.setUint32(base + 14, 1, true);
    view.setUint16(base + 18, 1, true);
    view.setUint16(base + 22, 306, true);
    view.setUint16(base + 24, 2, true);
    view.setUint32(base + 26, 20, true);
    view.setUint32(base + 30, 38, true);
    header.set(encoder.encode(date), base + 38);
    return new Blob([blob.slice(0, 2), header, blob.slice(2)], { type: blob.type });
  }

  function canvas(width, height) {
    if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(width, height);
    const element = root.document.createElement('canvas');
    element.width = width;
    element.height = height;
    return element;
  }

  function context(element, settings = {}) {
    const ctx = element.getContext('2d', { colorSpace: 'srgb', ...settings });
    if (!ctx) throw Error('Browseren kunne ikke oprette et billedfelt i den valgte størrelse.');
    return ctx;
  }

  async function bitmap(blob) {
    if (!(blob instanceof Blob)) throw Error('Vælg en billedfil.');
    const header = new DataView(await blob.slice(0, 12).arrayBuffer());
    if (header.byteLength < 12 || !(
      header.getUint16(0) === 0xffd8 || header.getUint32(0) === 0x89504e47 ||
      (readString(header, 0, 4) === 'RIFF' && readString(header, 8, 4) === 'WEBP')
    )) throw Error('Dette format kan ikke åbnes. Vælg JPEG, PNG eller WebP.');
    try { return await root.createImageBitmap(blob, { imageOrientation: 'from-image', colorSpaceConversion: 'default' }); }
    catch { throw Error('Billedfilen kan ikke afkodes som JPEG, PNG eller WebP.'); }
  }

  async function encode(element, format = 'image/png', quality = .92) {
    if (!fileTypes.has(format)) throw Error('Dette eksportformat er ikke understøttet.');
    const result = 'convertToBlob' in element ? await element.convertToBlob({ type: format, quality }) :
      await new Promise(resolve => element.toBlob(resolve, format, quality));
    if (!result || result.type !== format) throw Error(`Browseren kan ikke eksportere ${format.split('/')[1].toUpperCase()}.`);
    return result;
  }

  function sourceCanvas(image, width, height, read = false) {
    const surface = canvas(width, height);
    const ctx = context(surface, read ? { willReadFrequently: true } : {});
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, 0, 0, width, height);
    return { surface, ctx };
  }

  function normalizeCrop(state) {
    const crop = state.crop || {};
    const originX = clamp(Number(crop.x) || 0, 0, .9799);
    const originY = clamp(Number(crop.y) || 0, 0, .9799);
    return {
      x: originX, y: originY,
      w: clamp(Number(crop.w ?? crop.width) || 1, .02, 1 - originX),
      h: clamp(Number(crop.h ?? crop.height) || 1, .02, 1 - originY),
    };
  }

  function sourcePoint(x, y, state = {}, imageWidth = 1, imageHeight = 1) {
    const crop = normalizeCrop(state);
    const radians = (Number(state.rotate) || 0) * Math.PI / 180;
    const k = clamp((Number(state.perspective) || 0) / 100, -1, 1) * .32;
    const aspect = Math.max(.001, imageWidth * crop.w / (imageHeight * crop.h));
    const dx = (x - .5) * aspect, dy = y - .5;
    const u = (dx * Math.cos(radians) + dy * Math.sin(radians)) / aspect;
    const v = -dx * Math.sin(radians) + dy * Math.cos(radians);
    const vertical = (2 * v + k) / (1 + k * 2 * v);
    const horizontalScale = (1 + k * vertical) / (1 - Math.abs(k));
    return {
      x: clamp(crop.x + (.5 + u / horizontalScale) * crop.w, 0, 1),
      y: clamp(crop.y + (.5 + vertical * .5) * crop.h, 0, 1),
    };
  }

  function cropSurface(surface, crop, rotate, perspective, width, height, flat) {
    const full = crop.x === 0 && crop.y === 0 && crop.w === 1 && crop.h === 1;
    let adjusted = surface;
    let rect = [crop.x * surface.width, crop.y * surface.height, crop.w * surface.width, crop.h * surface.height];
    if (perspective) {
      adjusted = canvas(width, height);
      const ctx = context(adjusted);
      ctx.imageSmoothingQuality = 'high';
      const k = clamp(perspective / 100, -1, 1) * .32;
      const [x, y, w, h] = rect;
      for (let row = 0; row < height; row++) {
        const top = 2 * row / height - 1;
        const bottom = 2 * (row + 1) / height - 1;
        const t = (top + k) / (1 + k * top), b = (bottom + k) / (1 + k * bottom);
        const factor = (1 + k * t) / (1 - Math.abs(k));
        ctx.drawImage(surface, x, y + (t + 1) * .5 * h, w, Math.max(.001, (b - t) * .5 * h), (1 - factor) * width * .5, row, width * factor, 1);
      }
      rect = [0, 0, width, height];
    }
    if (full && !flat && !rotate && !perspective && surface.width === width && surface.height === height) return surface;
    const output = canvas(width, height);
    const ctx = context(output);
    ctx.imageSmoothingQuality = 'high';
    if (flat) { ctx.fillStyle = flat; ctx.fillRect(0, 0, width, height); }
    ctx.translate(width / 2, height / 2);
    if (rotate) ctx.rotate(rotate * Math.PI / 180);
    ctx.drawImage(adjusted, ...rect, -width / 2, -height / 2, width, height);
    return output;
  }

  async function drawObjects(output, layers, sources) {
    if (!Array.isArray(layers) || !Array.isArray(sources) || !layers.length) return;
    const sourceById = new Map(sources.filter(source=>source?.blob instanceof Blob).map(source=>[source.id,source.blob]));
    const ctx = context(output);
    for (const layer of layers.slice(0,6)) {
      const source = sourceById.get(layer?.id);
      if (!source || source.size > 6_000_000) continue;
      const header = new DataView(await source.slice(0,24).arrayBuffer());
      if (header.byteLength < 24 || header.getUint32(0) !== 0x89504e47 ||
          header.getUint32(16) > 1200 || header.getUint32(20) > 1200) continue;
      const object = await bitmap(source);
      ctx.save();
      try {
        const value = (key,fallback,min,max) => Number.isFinite(layer[key]) ? clamp(layer[key],min,max) : fallback;
        const width = output.width * value("scale",30,3,120) / 100;
        const height = width * object.height / object.width;
        ctx.imageSmoothingQuality = "high";
        ctx.globalAlpha = value("opacity",100,1,100) / 100;
        ctx.translate(output.width*value("x",50,0,100)/100,output.height*value("y",50,0,100)/100);
        ctx.rotate(value("rotate",0,-180,180)*Math.PI/180);
        ctx.drawImage(object,-width/2,-height/2,width,height);
      } finally {ctx.restore();object.close();}
    }
  }

  async function renderSurface(blob, state, options) {
    const image = await bitmap(blob);
    try {
      const { maxSide = 1280, original = false, overlay = null, format, flat = null } = options;
      const crop = normalizeCrop(state);
      const nativeW = image.width * crop.w, nativeH = image.height * crop.h;
      const scale = maxSide ? Math.min(1, maxSide / Math.max(nativeW, nativeH)) : 1;
      const width = Math.max(1, Math.round(nativeW * scale)), height = Math.max(1, Math.round(nativeH * scale));
      const processScale = Math.min(scale, maxSide ? Math.max(maxSide * 2, 1400) / Math.max(image.width, image.height) : 1);
      const sourceW = Math.max(1, Math.round(image.width * processScale)), sourceH = Math.max(1, Math.round(image.height * processScale));
      if (sourceW * sourceH > decodeLimit || width * height > decodeLimit || Math.max(sourceW, sourceH, width, height) > 16000) {
        throw Error('Billedet overskrider eksportgrænsen på 72 megapixel eller en side på 16.000 px. Vælg en mindre eksportstørrelse.');
      }
      const overlayMode = overlay === 'highlights' ? 'clipping' : overlay;
      const hasEdits = !original && (overlayMode || state.exposure || state.contrast || state.highlights || state.shadows || state.warmth ||
        state.tint || state.saturation || state.sharpness || state.noise || state.curve?.some(Boolean) || state.masks?.length);
      const { surface, ctx } = sourceCanvas(image, sourceW, sourceH, Boolean(hasEdits));
      if (hasEdits) {
        const rgba = ctx.getImageData(0, 0, sourceW, sourceH);
        const edited = Pixels.adjust(rgba.data, sourceW, sourceH, state, overlayMode);
        if (rgba.data !== edited) ctx.putImageData(new ImageData(edited, sourceW, sourceH), 0, 0);
      }
      const output = cropSurface(surface, crop, Number(state.rotate) || 0, Number(state.perspective) || 0, width, height, flat || (format === 'image/jpeg' ? '#ffffff' : null));
      if (!original) await drawObjects(output,state.objects,options.objectSources);
      return output;
    } finally { image.close(); }
  }

  async function inspectLocal(blob) {
    const [image, meta] = await Promise.all([bitmap(blob), metadata(blob)]);
    try {
      const scale = Math.min(1, 448 / Math.max(image.width, image.height));
      const width = Math.max(1, Math.round(image.width * scale)), height = Math.max(1, Math.round(image.height * scale));
      const { ctx } = sourceCanvas(image, width, height, true);
      const rgba = ctx.getImageData(0, 0, width, height);
      return { width: image.width, height: image.height, metadata: meta, ...Pixels.analyze(rgba.data, width, height) };
    } finally { image.close(); }
  }

  async function renderLocal(blob, state = {}, options = {}) {
    const output = await renderSurface(blob, state, options);
    let rendered = await encode(output, options.format, options.quality);
    if (options.keepMetadata && rendered.type === 'image/jpeg') rendered = captureDate(rendered, options.captureDate || (await metadata(blob)).date);
    return { blob: rendered, width: output.width, height: output.height };
  }

  async function proofLocal(blob, state = {}, options = {}) {
    const maxSide = options.maxSide || 1280;
    const flat = '#242729';
    const original = await renderSurface(blob, state, { maxSide, original: true, flat });
    const adjusted = await renderSurface(blob, state, { maxSide, flat,objectSources:options.objectSources });
    const gap = 2, header = Math.max(34, Math.round(original.width * .057));
    const output = canvas(original.width * 2 + gap, original.height + header);
    const ctx = context(output);
    ctx.fillStyle = '#242729';
    ctx.fillRect(0, 0, output.width, output.height);
    ctx.drawImage(original, 0, header);
    ctx.drawImage(adjusted, original.width + gap, header);
    ctx.fillStyle = '#f1edeb';
    ctx.font = `${Math.max(14, Math.floor(header * .37))}px system-ui, sans-serif`;
    ctx.textBaseline = 'middle';
    ctx.fillText('Original', header * .34, header * .51);
    ctx.fillText('Redigeret', original.width + gap + header * .34, header * .51);
    return { blob: await encode(output), width: output.width, height: output.height };
  }

  const operations = { inspect: inspectLocal, render: renderLocal, proof: proofLocal, metadata };

  function run(action, blob, state, options = {}) {
    const { signal, ...settings } = options;
    if (signal?.aborted) return Promise.reject(new DOMException('Handlingen er stoppet.', 'AbortError'));
    if (!workerURL || typeof Worker !== 'function' || workerURL.protocol === 'file:') return operations[action](blob, state, settings);
    return new Promise((resolve, reject) => {
      let worker;
      try { worker = new Worker(workerURL); }
      catch { operations[action](blob, state, settings).then(resolve, reject); return; }
      function finish() { worker.terminate(); signal?.removeEventListener('abort', abort); }
      function abort() { finish(); reject(new DOMException('Handlingen er stoppet.', 'AbortError')); }
      signal?.addEventListener('abort', abort, { once: true });
      worker.onmessage = event => {
        finish();
        if (event.data.ok) resolve(event.data.result);
        else reject(Error(event.data.error));
      };
      worker.onerror = () => {
        finish();
        reject(Error('Billedprocessen kunne ikke starte. Genindlæs siden og prøv igen.'));
      };
      worker.postMessage({ action, blob, state, options: settings });
    });
  }

  root.Optics = {
    defaults: Pixels.defaults, hashDistance: Pixels.hashDistance, sourcePoint, metadata,
    inspect: (blob, options) => run('inspect', blob, undefined, options),
    render: (blob, state, options) => run('render', blob, state, options),
    proof: (blob, state, options) => run('proof', blob, state, options),
    localOperations: operations,
  };
})(globalThis);
