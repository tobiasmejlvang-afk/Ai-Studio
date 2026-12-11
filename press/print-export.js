(function (root) {
  'use strict';

  const inches = 25.4;
  const limits = Object.freeze({pages: 96, pagePixels: 40_000_000, runPixels: 240_000_000, edge: 12_000, bytes: 512 * 1024 ** 2});
  const encoder = new TextEncoder();
  const crcTable = Uint32Array.from({length: 256}, (_, value) => {
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
    return value >>> 0;
  });
  const mime = {png: 'image/png', jpg: 'image/jpeg'};
  const value = (input, fallback) => input == null || input === '' ? fallback : Number(input);
  const slug = title => (String(title || 'Bog').normalize('NFC').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/[ .]+$/u, '').trim().slice(0, 100) || 'Bog');
  const number = (input, lower, upper, description) => {
    const result = Number(input);
    if (!Number.isFinite(result) || result < lower || result > upper) throw new RangeError(description);
    return result;
  };
  const px = (millimeters, ppi) => Math.round(millimeters * ppi / inches);
  const points = millimeters => (millimeters * 72 / inches).toFixed(5);
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));
  const aborted = signal => signal?.throwIfAborted();

  function geometry(profile, options = {}) {
    const trimWidthMm = number(profile?.trimWidthMm, 20, 1200, 'Sidebredden skal ligge mellem 20 og 1.200 mm.');
    const trimHeightMm = number(profile?.trimHeightMm, 20, 1200, 'Sidehøjden skal ligge mellem 20 og 1.200 mm.');
    const ppi = number(value(options.ppi, value(profile.targetPpi, 300)), 30, 600, 'Opløsningen skal ligge mellem 30 og 600 ppi.');
    const bleedMm = number(value(options.bleedMm, value(profile.bleedMm, 0)), 0, 50, 'Udfald skal ligge mellem 0 og 50 mm.');
    const mediaWidthMm = trimWidthMm + 2 * bleedMm;
    const mediaHeightMm = trimHeightMm + 2 * bleedMm;
    const widthPx = px(mediaWidthMm, ppi);
    const heightPx = px(mediaHeightMm, ppi);
    if (widthPx > limits.edge || heightPx > limits.edge || widthPx * heightPx > limits.pagePixels)
      throw new RangeError('En side er for stor til sikker eksport i browseren. Vælg et mindre format eller en lavere opløsning.');
    const x = widthPx / mediaWidthMm, y = heightPx / mediaHeightMm;
    return {
      trimWidthMm, trimHeightMm, bleedMm, mediaWidthMm, mediaHeightMm, ppi, widthPx, heightPx,
      scaleX: x, scaleY: y, trim: {x: bleedMm * x, y: bleedMm * y, width: trimWidthMm * x, height: trimHeightMm * y}
    };
  }

  function makeCanvas(width, height) {
    if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(width, height);
    return Object.assign(document.createElement('canvas'), {width, height});
  }

  function encode(canvas, type, quality) {
    const options = {type, quality};
    return 'convertToBlob' in canvas ? canvas.convertToBlob(options) : new Promise((resolve, reject) => {
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Browseren kunne ikke skrive sidebilledet.')), type, quality);
    });
  }

  function localImage(source) {
    const url = new URL(source, document.baseURI);
    if (!['blob:', 'data:'].includes(url.protocol) && (url.origin !== location.origin ||
      (url.protocol === 'file:' && location.protocol !== 'file:')))
      throw new Error('Billedet skal ligge lokalt i projektet eller på samme appadresse.');
    const image = new Image();
    image.src = url.href;
    return image.decode().then(() => image);
  }

  async function decode(asset) {
    const source = asset.blob || asset.src;
    if (source instanceof Blob && typeof createImageBitmap === 'function') return createImageBitmap(source);
    if (source instanceof Blob) {
      const url = URL.createObjectURL(source);
      try { return await localImage(url); } finally { URL.revokeObjectURL(url); }
    }
    if (typeof source !== 'string' || !source) throw new Error('Billedkilden mangler.');
    return localImage(source);
  }

  function clip(ctx, rect) {
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.width, rect.height);
    ctx.clip();
  }

  function turn(ctx, angle, origin) {
    if (!angle) return;
    ctx.translate(origin.x, origin.y);
    ctx.rotate(angle * Math.PI / 180);
    ctx.translate(-origin.x, -origin.y);
  }

  function frameOf(element) {
    const frame = {
      x: Number(element.xMm), y: Number(element.yMm),
      width: Number(element.widthMm), height: Number(element.heightMm)
    };
    if (!Object.values(frame).every(Number.isFinite) || frame.width <= 0 || frame.height <= 0)
      throw new Error('Et element har et ugyldigt felt på siden.');
    return frame;
  }

  function wordLines(text, context, width) {
    const lines = [];
    for (const paragraph of text.split(/\r?\n/)) {
      let line = '';
      for (let word of paragraph.trim().split(/\s+/u)) {
        const joined = line ? line + ' ' + word : word;
        if (context.measureText(joined).width <= width) { line = joined; continue; }
        if (line) { lines.push(line); line = ''; }
        if (context.measureText(word).width > width) {
          let part = '';
          for (const letter of word) {
            if (part && context.measureText(part + letter).width > width) { lines.push(part); part = ''; }
            part += letter;
          }
          word = part;
        }
        line = word;
      }
      lines.push(line);
    }
    return lines;
  }

  function textLayout(ctx, element, frame) {
    const fromPoints = Number.isFinite(element.fontSizePt) ? element.fontSizePt * 25.4 / 72 : 4;
    const fontSize = number(value(element.fontSizeMm, fromPoints), 0.5, 120, 'Et tekstfelt har en ugyldig skriftstørrelse.');
    const typeface = {
      serif: 'Georgia, serif', sans: 'Segoe UI, sans-serif', 'sans-serif': 'Segoe UI, sans-serif',
      mono: 'Consolas, monospace', Georgia: 'Georgia, serif', 'Segoe UI': 'Segoe UI, sans-serif'
    };
    const bold = element.bold || element.fontWeight === 'bold' || Number(element.fontWeight) >= 600;
    ctx.font = `${bold ? '700' : '400'} ${fontSize}px ${typeface[element.fontFamily || element.font] || typeface.sans}`;
    const text = String(element.value ?? element.text ?? '');
    ctx.textBaseline = 'top';
    const align = ['left', 'center', 'right'].includes(element.align) ? element.align : 'left';
    ctx.textAlign = align;
    const textX = frame.x + (align === 'center' ? frame.width / 2 : align === 'right' ? frame.width : 0);
    const lineHeight = fontSize * Math.max(1.05, Math.min(2.5, value(element.lineHeight, 1.23)));
    const lines = wordLines(text, ctx, frame.width);
    const clipped = text.length > 0 && ((lines.length - 1) * lineHeight + fontSize > frame.height ||
      lines.some(line => ctx.measureText(line).width > frame.width));
    return {textX,lineHeight,lines,clipped};
  }

  function textElement(ctx, element, frame) {
    const {textX,lineHeight,lines,clipped} = textLayout(ctx,element,frame);
    clip(ctx, frame);
    for (const [index, line] of lines.entries()) ctx.fillText(line, textX, frame.y + index * lineHeight);
    return clipped;
  }

  const textClips = (element, context) => textLayout(context,element,frameOf(element)).clipped;

  function shape(ctx, type, frame) {
    if (type === 'ellipse') {
      ctx.beginPath();
      ctx.ellipse(frame.x + frame.width / 2, frame.y + frame.height / 2, frame.width / 2, frame.height / 2, 0, 0, Math.PI * 2);
      ctx.fill();
    } else ctx.fillRect(frame.x, frame.y, frame.width, frame.height);
  }

  function pageGuides(ctx, g, profile, page) {
    ctx.save();
    const line = 1 / Math.max(g.scaleX, g.scaleY);
    ctx.lineWidth = line;
    ctx.setLineDash([4 * line, 3 * line]);
    ctx.strokeStyle = '#b25a30';
    ctx.strokeRect(0, 0, g.trimWidthMm, g.trimHeightMm);
    const safe = Math.max(0, value(profile.safeMm, 0));
    const gutter = profile.facingPages ? Math.max(safe, value(profile.gutterMm, 0)) : safe;
    const left = page.side === 'right' ? gutter : safe;
    const right = page.side === 'left' ? gutter : safe;
    if (g.trimWidthMm > left + right && g.trimHeightMm > safe * 2) {
      ctx.strokeStyle = '#2c785e';
      ctx.strokeRect(left, safe, g.trimWidthMm - left - right, g.trimHeightMm - 2 * safe);
    }
    ctx.restore();
  }

  function placedImage(element, asset) {
    const calculate = root.PrintPreflight?.placement;
    if (!calculate) throw new Error('Den fælles billedgeometri kunne ikke indlæses.');
    const placed = calculate(element.type === 'photo' ? {...element,type:'image'} : element, asset);
    if (!placed?.frame || !placed.draw || !placed.sourceCropPixels)
      throw new Error('Billedets udsnit eller placeringsfelt er ugyldigt.');
    return placed;
  }

  function imagePlaceholder(ctx, frame) {
    ctx.fillStyle = '#ded8d2';
    ctx.fillRect(frame.x, frame.y, frame.width, frame.height);
    ctx.fillStyle = '#493f34';
    ctx.font = '3px Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Billede mangler', frame.x + frame.width / 2, frame.y + frame.height / 2, frame.width);
  }

  async function paint(canvas, page, profile, assets, options = {}) {
    const g = geometry(profile, options);
    const target = options.preview ? makeCanvas(g.widthPx, g.heightPx) : canvas;
    target.width = g.widthPx;
    target.height = g.heightPx;
    // Export reads back the full raster. Keep its rendering on a single software path.
    const ctx = target.getContext('2d', {alpha:false, colorSpace:'srgb', willReadFrequently:!options.preview});
    if (!ctx) throw new Error('Browserens billedmotor kunne ikke startes.');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#ffffff';
    ctx.fillStyle = page.background || '#ffffff';
    ctx.fillRect(0, 0, g.widthPx, g.heightPx);
    ctx.setTransform(g.scaleX, 0, 0, g.scaleY, g.bleedMm * g.scaleX, g.bleedMm * g.scaleY);
    const known = new Map((assets || []).map(asset => [asset.id, asset]));
    const decoded = new Map();
    const positions = [], warnings = [];
    const warn = (level, code, id, message) => warnings.push({level, code, elementId:id || null, message});

    try {
      for (const element of page.elements || []) {
        aborted(options.signal);
        const frame = frameOf(element);
        ctx.save();
        try {
          ctx.globalAlpha = Math.min(1, Math.max(0, value(element.opacity, 1)));
          ctx.fillStyle = '#181614';
          ctx.fillStyle = element.color || '#181614';
          const angle = value(element.rotationDeg, 0);
          const origin = {x: frame.x + frame.width / 2, y: frame.y + frame.height / 2};
          if (element.type === 'image' || element.type === 'photo') {
            const asset = known.get(element.sourceId);
            try {
              if (!asset) throw new Error('Billedkilden mangler.');
              if (!decoded.has(asset.id)) decoded.set(asset.id, decode(asset));
              const image = await decoded.get(asset.id);
              aborted(options.signal);
              const actual = {
                ...asset,
                widthPx: image.naturalWidth || image.width,
                heightPx: image.naturalHeight || image.height,
                orientationApplied: true
              };
              const swaps = asset.orientationApplied === false && [5,6,7,8].includes(asset.orientation);
              const expected = swaps ? [asset.heightPx, asset.widthPx] : [asset.widthPx, asset.heightPx];
              if ((expected[0] && expected[0] !== actual.widthPx) || (expected[1] && expected[1] !== actual.heightPx))
                warn('warning', 'asset-dimensions', element.id, 'Billedets faktiske pixelmål afviger fra de gemte oplysninger.');
              const placed = placedImage(element, actual);
              turn(ctx, angle, placed.transformOrigin || origin);
              const {frame: cut, draw, visibleCropPixels: crop} = placed;
              clip(ctx, cut);
              ctx.drawImage(image, crop.x, crop.y, crop.width, crop.height, draw.x, draw.y, draw.width, draw.height);
              positions.push({elementId:element.id, sourceId:asset.id, ...placed});
            } catch (error) {
              aborted(options.signal);
              warn('error', 'missing-image', element.id, error instanceof DOMException ? 'Browseren kunne ikke læse billedet.' : error.message || 'Billedet kunne ikke læses.');
              if (options.preview) imagePlaceholder(ctx, frame);
            }
          } else {
            turn(ctx, angle, origin);
            if (element.type === 'text') {
              if (textElement(ctx, element, frame)) warn('warning', 'text-clipped', element.id, 'Teksten er længere end feltet og klippes ved eksport.');
            } else if (['rect', 'rectangle', 'ellipse', 'shape'].includes(element.type)) {
              shape(ctx, element.type === 'shape' ? element.shape : element.type, frame);
            } else {
              warn('error', 'unknown-element', element.id, 'Siden indeholder et ukendt element.');
            }
          }
        } finally { ctx.restore(); }
      }
      aborted(options.signal);
      if (options.guides) pageGuides(ctx, g, profile, page);
      if (options.preview) {
        canvas.width = g.widthPx;
        canvas.height = g.heightPx;
        canvas.getContext('2d').drawImage(target, 0, 0);
      }
    } finally {
      for (const promise of decoded.values()) {
        const image = await promise.catch(() => null);
        image?.close?.();
      }
      if (options.preview) { target.width = 1; target.height = 1; }
    }
    return {geometry:g, warnings, positions};
  }

  function crcUpdate(crc, bytes) {
    for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
    return crc;
  }

  async function crc32(blob, signal) {
    const reader = blob.stream().getReader();
    let crc = 0xffffffff;
    try {
      while (true) {
        aborted(signal);
        const {value: bytes, done} = await reader.read();
        if (done) return (crc ^ 0xffffffff) >>> 0;
        crc = crcUpdate(crc, bytes);
      }
    } finally { await reader.cancel().catch(() => {}); }
  }

  async function pngDensity(blob, dpi) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const source = new DataView(bytes.buffer);
    if (bytes.length < 45 || source.getUint32(0) !== 0x89504e47 || source.getUint32(12) !== 0x49484452)
      throw new Error('Browseren leverede ikke en gyldig PNG.');
    const chunk = new Uint8Array(21), view = new DataView(chunk.buffer);
    const density = Math.round(dpi / 0.0254);
    view.setUint32(0, 9);
    chunk.set(encoder.encode('pHYs'), 4);
    view.setUint32(8, density);
    view.setUint32(12, density);
    view.setUint8(16, 1);
    view.setUint32(17, (crcUpdate(0xffffffff, chunk.subarray(4,17)) ^ 0xffffffff) >>> 0);
    const parts = [bytes.subarray(0,33), chunk];
    let offset = 33;
    while (offset + 12 <= bytes.length) {
      const next = offset + 12 + source.getUint32(offset);
      if (next > bytes.length) throw new Error('PNG har en ugyldig bloklængde.');
      if (source.getUint32(offset + 4) !== 0x70485973) parts.push(bytes.subarray(offset, next));
      offset = next;
    }
    if (offset !== bytes.length) throw new Error('PNG mangler slutningen.');
    return new Blob(parts, {type:mime.png});
  }

  async function jpgDensity(blob, dpi) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const view = new DataView(bytes.buffer);
    if (bytes.length < 20 || view.getUint16(0) !== 0xffd8) throw new Error('Browseren leverede ikke en gyldig JPEG.');
    const jfif = new Uint8Array([0xff,0xe0,0,16,74,70,73,70,0,1,1,1,0,0,0,0,0,0]);
    const header = new DataView(jfif.buffer);
    header.setUint16(12, Math.round(dpi));
    header.setUint16(14, Math.round(dpi));
    const firstJfif = view.getUint16(2) === 0xffe0 && view.getUint16(4) >= 16 && view.getUint32(6) === 0x4a464946 && bytes[10] === 0;
    const rest = firstJfif ? 4 + view.getUint16(4) : 2;
    if (rest > bytes.length) throw new Error('JPEG har en ugyldig JFIF-blok.');
    return new Blob([bytes.subarray(0, 2), jfif, bytes.subarray(rest)], {type:mime.jpg});
  }

  async function zip(records, signal) {
    const parts = [], directory = [];
    let offset = 0, directoryLength = 0;
    for (const {name, blob} of records) {
      aborted(signal);
      const file = encoder.encode(name), checksum = await crc32(blob, signal);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x800, true);
      local.setUint16(12, 0x21, true);
      local.setUint32(14, checksum, true);
      local.setUint32(18, blob.size, true);
      local.setUint32(22, blob.size, true);
      local.setUint16(26, file.length, true);
      const entry = new DataView(new ArrayBuffer(46));
      entry.setUint32(0, 0x02014b50, true);
      entry.setUint16(4, 20, true);
      entry.setUint16(6, 20, true);
      entry.setUint16(8, 0x800, true);
      entry.setUint16(14, 0x21, true);
      entry.setUint32(16, checksum, true);
      entry.setUint32(20, blob.size, true);
      entry.setUint32(24, blob.size, true);
      entry.setUint16(28, file.length, true);
      entry.setUint32(42, offset, true);
      parts.push(local.buffer, file, blob);
      directory.push(entry.buffer, file);
      offset += local.byteLength + file.length + blob.size;
      directoryLength += entry.byteLength + file.length;
    }
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0,0x06054b50,true);
    end.setUint16(8,records.length,true);
    end.setUint16(10,records.length,true);
    end.setUint32(12,directoryLength,true);
    end.setUint32(16,offset,true);
    return new Blob([...parts, ...directory, end.buffer], {type:'application/zip'});
  }

  function pdf(pages, press) {
    const parts = [], offsets = [0];
    let length = 0;
    const push = value => {
      const part = typeof value === 'string' ? encoder.encode(value) : value;
      parts.push(part);
      length += part.size ?? part.byteLength;
    };
    const object = (id, value, stream) => {
      offsets[id] = length;
      push(`${id} 0 obj\n${value}`);
      if (stream) { push('\nstream\n'); push(stream); push('\nendstream'); }
      push('\nendobj\n');
    };
    push('%PDF-1.4\n');
    push(new Uint8Array([37,226,227,207,211,10]));
    object(1, '<< /Type /Catalog /Pages 2 0 R >>');
    object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => (3 + i * 3) + ' 0 R').join(' ')}] >>`);
    for (const [index, {blob, geometry:g}] of pages.entries()) {
      const id = 3 + index * 3;
      const width = points(g.mediaWidthMm), height = points(g.mediaHeightMm);
      const media = `[0 0 ${width} ${height}]`, margin = points(g.bleedMm);
      const trim = `[${margin} ${margin} ${points(g.trimWidthMm + g.bleedMm)} ${points(g.trimHeightMm + g.bleedMm)}]`;
      const boxes = press ? ` /TrimBox ${trim} /BleedBox ${media}` : '';
      object(id, `<< /Type /Page /Parent 2 0 R /MediaBox ${media}${boxes} /Resources << /XObject << /S ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>`);
      object(id + 1, `<< /Type /XObject /Subtype /Image /Width ${g.widthPx} /Height ${g.heightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${blob.size} >>`, blob);
      const command = encoder.encode(`q\n${width} 0 0 ${height} 0 0 cm\n/S Do\nQ\n`);
      object(id + 2, `<< /Length ${command.byteLength} >>`, command);
    }
    const startxref = length;
    push(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
    for (const offset of offsets.slice(1)) push(`${String(offset).padStart(10,'0')} 00000 n \n`);
    push(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${startxref}\n%%EOF\n`);
    return new Blob(parts, {type:'application/pdf'});
  }

  const json = data => new Blob([JSON.stringify(data,null,2) + '\n'], {type:'application/json;charset=utf-8'});
  const formatAliases = {'print-pdf':'press-pdf','press-check':'press-pdf','jpeg':'jpg','print-zip':'zip'};

  async function exportBook(project, options = {}) {
    const requested = options.format || 'press-pdf';
    const format = formatAliases[requested] || requested;
    if (!['press-pdf','pdf','png','jpg','zip','proof'].includes(format)) throw new Error('Vælg et kendt eksportformat.');
    const {profile, assets, title} = project;
    const pageList = project.pages || [];
    const isImage = ['png','jpg'].includes(format);
    const chosen = options.pageId || project.activePageId || pageList[0]?.id;
    const numbered = pageList.map((page, index) => ({page, number:index + 1}));
    const pages = isImage ? numbered.filter(item => item.page.id === chosen)
      : options.pageIds ? numbered.filter(item => options.pageIds.includes(item.page.id)) : numbered;
    if (!pages.length || pages.length > limits.pages) throw new Error('Vælg mellem 1 og ' + limits.pages + ' sider til én eksport.');
    const fallbackDpi = format === 'pdf' ? 144 : format === 'proof' ? 60 : value(profile.targetPpi,300);
    const ppi = Math.round(number(value(options.ppi,fallbackDpi),30,600,'Opløsningen skal ligge mellem 30 og 600 ppi.'));
    const includeBleed = format === 'press-pdf' || ((format === 'zip' || isImage) && options.includeBleed !== false);
    const bleedMm = includeBleed ? value(profile.bleedMm,0) : 0;
    const g = geometry(profile,{ppi,bleedMm});
    if (g.widthPx * g.heightPx * pages.length > limits.runPixels)
      throw new RangeError('Eksporten er for stor til én browserkørsel. Vælg færre sider eller en lavere opløsning.');
    const quality = number(value(options.quality,.97),.55,1,'JPEG-kvalitet skal ligge mellem 0,55 og 1.');
    const {signal} = options;
    const notify = (phase,completed,message) => options.onProgress?.({phase,completed,total:pages.length,message});
    const report = {schemaVersion:1,title,process:'RGB',format,sourceColor:'sRGB',intendedDpi:ppi,geometry:g,
      note:'Browserens PDF er rasteriseret RGB til korrektur eller trykkontrol. PDF/X og profilmærket CMYK kræver en separat produktion.', preflight:options.preflight ?? root.PrintPreflight?.analyze?.(project) ?? null,pages:[]};
    const output = [];
    const columns = Math.min(4,pages.length), pad = 18, tileWidth = g.widthPx + pad * 2, tileHeight = g.heightPx + pad * 3;
    let sheet, sheetCtx, outputBytes = 0;

    if (format === 'proof') {
      const width = columns * tileWidth, height = Math.ceil(pages.length / columns) * tileHeight;
      if (width > limits.edge || height > limits.edge || width * height > limits.pagePixels)
        throw new RangeError('Prøvearket er for stort. Vælg færre sider eller en lavere opløsning.');
      sheet = makeCanvas(width,height);
      sheetCtx = sheet.getContext('2d',{alpha:false});
      sheetCtx.fillStyle = '#e9e3da';
      sheetCtx.fillRect(0,0,width,height);
      sheetCtx.font = '13px Segoe UI, sans-serif';
    }

    for (const [index, {page,number}] of pages.entries()) {
      aborted(signal);
      notify('render',index,`Tegner side ${number} …`);
      await tick();
      const canvas = makeCanvas(g.widthPx,g.heightPx);
      try {
        const rendered = await paint(canvas,page,profile,assets,{ppi,bleedMm,signal});
        const errors = rendered.warnings.filter(item => item.level === 'error');
        if (errors.length) throw new Error(`Side ${number}: ${errors[0].message}`);
        report.pages.push({id:page.id,name:page.name,number,warnings:rendered.warnings,positions:rendered.positions});
        if (sheetCtx) {
          const x = index % columns * tileWidth + pad, y = Math.floor(index / columns) * tileHeight + pad;
          sheetCtx.drawImage(canvas,x,y);
          sheetCtx.strokeStyle = '#93877a';
          sheetCtx.strokeRect(x,y,g.widthPx,g.heightPx);
          sheetCtx.fillStyle = '#2b2620';
          sheetCtx.fillText(page.name || 'Side ' + number,x,y + g.heightPx + pad,tileWidth - pad * 2);
        } else {
          const type = format === 'zip' || format === 'png' ? mime.png : mime.jpg;
          const encoded = await encode(canvas,type,quality);
          const blob = type === mime.png ? await pngDensity(encoded,ppi)
            : isImage ? await jpgDensity(encoded,ppi) : encoded;
          outputBytes += blob.size;
          if (outputBytes > limits.bytes) throw new RangeError('De færdige sider fylder for meget til én fil. Vælg færre sider eller lavere opløsning.');
          output.push({blob,geometry:g,number});
        }
      } finally { canvas.width = 1; canvas.height = 1; }
    }

    aborted(signal);
    notify('pack',pages.length,'Samler eksporten …');
    const base = slug(title);
    let blob, name;
    if (sheet) {
      try { blob = await pngDensity(await encode(sheet,mime.png),ppi); }
      finally { sheet.width = 1; sheet.height = 1; }
      name = base + '-prøveark.png';
    } else if (format === 'zip') {
      const records = output.map(({blob,number}) => ({blob,name:`Side-${String(number).padStart(3,'0')}.png`}));
      const handoff = {schemaVersion:1,title,process:'RGB',pages:records.map(({name:file}) =>
        ({file,trimWidthMm:g.trimWidthMm,trimHeightMm:g.trimHeightMm,bleedMm,dpi:ppi}))};
      records.push({name:'preflight.json',blob:json(report)},{name:'trykgrundlag.json',blob:json(handoff)});
      blob = await zip(records,signal);
      name = base + '-tryksider-rgb.zip';
    } else if (isImage) {
      blob = output[0].blob;
      name = `${base}-side-${output[0].number}.${format}`;
    } else {
      blob = pdf(output,format === 'press-pdf');
      name = base + (format === 'press-pdf' ? '-trykkontrol-rgb.pdf' : '.pdf');
    }
    aborted(signal);
    notify('done',pages.length,'Eksporten er klar.');
    const pagePng = format === 'zip' && output.length === 1 ? output[0].blob : undefined;
    return {blob,name,format,report,pages:report.pages,pagePng};
  }

  const api = Object.freeze({geometry,paint,exportBook,limits,textClips});
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PrintExport = api;
})(globalThis);
