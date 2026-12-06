(() => {
  'use strict';

  const views = new WeakMap();
  const queues = new Map();
  const settings = [
    ['contrast', 'Kontrast'], ['saturation', 'Mætning'], ['curve', 'Tonekurve'],
    ['highlights', 'Højlys'], ['shadows', 'Skygger'], ['noise', 'Støjreduktion'],
    ['sharpness', 'Skarphed'],
  ];
  const mime = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
  const statuses = {
    ready: 'Klar', running: 'Eksporterer', paused: 'På pause',
    cancelled: 'Afbrudt', finished: 'Færdig', error: 'Stoppet ved fejl',
  };
  const safe = (value) => String(value ?? '').replace(/[&<>"']/g, (char) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const copy = (value) => JSON.parse(JSON.stringify(value));
  const uuid = () => window.crypto?.randomUUID?.() || `id-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const filename = (value) => String(value).trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').replace(/[. ]+$/, '') || 'Billedserie';
  const waitForPaint = () => new Promise((resolve) => setTimeout(resolve, 18));
  const integer = (value) => Math.round(value);
  const number = (value) => Number(value || 0);

  let databasePromise;
  function database() {
    if (!databasePromise) databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open('GlasslineBatchResults', 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore('results', { keyPath: ['jobId', 'itemId'] });
        store.createIndex('byJob', 'jobId');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch((error) => { databasePromise = null; throw error; });
    return databasePromise;
  }

  async function resultTransaction(mode, operate) {
    const db = await database();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('results', mode);
      let request;
      try { request = operate(transaction.objectStore('results')); }
      catch (error) { reject(error); return; }
      transaction.oncomplete = () => resolve(request?.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error || new Error('Lagring afbrudt.'));
    });
  }

  function getResults(jobId) {
    return resultTransaction('readonly', (store) => store.index('byJob').getAll(jobId));
  }

  function deleteResults(jobId) {
    return resultTransaction('readwrite', (store) => {
      const request = store.index('byJob').openKeyCursor(jobId);
      request.onsuccess = () => {
        const cursor = request.result;
        if (cursor) {
          store.delete(cursor.primaryKey);
          cursor.continue();
        }
      };
      return request;
    });
  }

  function matchState(current, refStyle, info, target, styleKeys, match) {
    const state = copy(current);
    for (const key of styleKeys) if (refStyle[key] !== undefined) state[key] = copy(refStyle[key]);
    const delta = {
      ev: Math.log2(clamp(target.luma, .02, 1) / clamp(info.luma, .02, 1)),
      warmth: number(info.cast?.warmth) - number(target.cast?.warmth),
      tint: number(info.cast?.tint) - number(target.cast?.tint),
    };
    if (match.light) state.exposure = Math.round(clamp(delta.ev / .69, -2, 2) * 100) / 100;
    if (match.balance) {
      state.warmth = integer(clamp(-delta.warmth * 1.15, -100, 100));
      state.tint = integer(clamp(-delta.tint * 1.15, -100, 100));
    }
    const notes = [];
    if (Math.abs(delta.ev) > .85) notes.push(delta.ev > 0 ? 'Markant mørkere' : 'Markant lysere');
    if (Math.abs(delta.warmth) > 22 || Math.abs(delta.tint) > 20) notes.push('Afvigende farvebalance');
    if (info.highlights > .18 && target.highlights < .08) notes.push('Mange klippede højlys');
    return { state, notes };
  }

  async function makePlan(batch, ctx) {
    const config = batch.config;
    const reference = ctx.assets.find((asset) => asset.id === config.reference && !asset.deleted);
    if (!reference) throw new Error('Vælg et referencefoto.');
    const targets = ctx.assets.filter((asset) => config.chosen.includes(asset.id) && !asset.deleted);
    if (!targets.length) throw new Error('Vælg mindst ét billede til serien.');
    const refStyle = ctx.settings(reference);
    const finishedReference = await ctx.render(reference, refStyle, { maxSide: 256, format: 'image/png' });
    const target = await Optics.inspect(finishedReference.blob);
    const items = [];
    const previews = new Map();
    for (const [index, asset] of targets.entries()) {
      const info = await ctx.inspect(asset);
      const result = asset.id === reference.id
        ? { state: copy(refStyle), notes: [] }
        : matchState(ctx.settings(asset), refStyle, info, target, config.styles, config.match);
      const preview = await ctx.render(asset, result.state, { maxSide: 320, format: 'image/webp', quality: .79 });
      previews.set(asset.id, preview.blob);
      const extension = config.format;
      const suffix = String(index + 1).padStart(Math.max(2, String(targets.length).length), '0');
      items.push({
        id: asset.id, label: asset.name, filename: `${filename(config.prefix)}-${suffix}.${extension}`,
        state: result.state, notes: result.notes, include: result.notes.length === 0,
      });
    }
    const plan = { id: uuid(), status: 'ready', items, format: config.format, quality: config.quality, prefix: filename(config.prefix), reference: reference.name };
    const queue = getQueue(plan);
    for (const [id, blob] of previews) queue.previews.set(id, URL.createObjectURL(blob));
    return plan;
  }

  function emit(queue) { for (const listener of queue.listeners) listener(); }
  function getQueue(plan) {
    if (!queues.has(plan.id)) queues.set(plan.id, { listeners: new Set(), results: [], previews: new Map(), promise: null });
    return queues.get(plan.id);
  }

  function stop(plan, ctx, status) {
    const queue = getQueue(plan);
    plan.status = status;
    queue.controller?.abort();
    ctx.save();
    emit(queue);
  }

  function start(plan, ctx) {
    const queue = getQueue(plan);
    if (queue.promise) return queue.promise;
    plan.status = 'running';
    plan.error = '';
    ctx.save();
    const process = async () => {
        queue.results = await getResults(plan.id);
        const done = new Set(queue.results.map((item) => item.itemId));
        emit(queue);
        for (const item of plan.items) {
          if (!item.include || done.has(item.id)) continue;
          if (plan.status !== 'running') return;
          queue.current = item.id;
          queue.controller = new AbortController();
          emit(queue);
          await waitForPaint();
          if (plan.status !== 'running') return;
          const asset = ctx.assets.find((candidate) => candidate.id === item.id && !candidate.deleted);
          if (!asset) throw new Error(`${item.label} mangler i biblioteket.`);
          const result = await ctx.render(asset, item.state, {
            maxSide: 0, format: mime[plan.format], quality: plan.quality / 100,
            signal: queue.controller.signal,
          });
          if (plan.status !== 'running') return;
          const record = { jobId: plan.id, itemId: item.id, name: item.filename, blob: result.blob };
          await resultTransaction('readwrite', (store) => store.put(record));
          queue.results.push(record);
          done.add(item.id);
          queue.current = null;
          emit(queue);
        }
        if (plan.status === 'running') plan.status = 'finished';
    };
    queue.promise = (async () => {
      try {
        if (navigator.locks) await navigator.locks.request(`glassline-batch-${plan.id}`, process);
        else await process();
      } catch (error) {
        if (plan.status === 'running') {
          plan.status = 'error';
          plan.error = error.message || 'Eksporten kunne ikke gennemføres.';
        }
      } finally {
        queue.current = null;
        queue.controller = null;
        queue.promise = null;
        ctx.save();
        emit(queue);
      }
    })();
    emit(queue);
    return queue.promise;
  }

  const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
    return value >>> 0;
  });

  async function crc32(blob) {
    const stream = blob.stream().getReader();
    let crc = 0xffffffff;
    while (true) {
      const { value, done } = await stream.read();
      if (done) return (crc ^ 0xffffffff) >>> 0;
      for (const byte of value) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
    }
  }

  const utf8 = new TextEncoder();
  async function zip(records) {
    const limit = 0xffffffff;
    if (records.length > 65535) throw new Error('ZIP-filen kan indeholde højst 65.535 billeder.');
    if (records.reduce((sum, record) => sum + record.blob.size + 1024, 0) > limit) {
      throw new Error('ZIP-filen kan indeholde knap 4 GB. Del serien i mindre eksportkørsler.');
    }
    const files = [];
    const central = [];
    let offset = 0;
    let directoryLength = 0;
    for (const file of records) {
      const name = utf8.encode(file.name);
      const size = file.blob.size;
      const crc = await crc32(file.blob);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x800, true);
      local.setUint16(12, 0x21, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, size, true);
      local.setUint32(22, size, true);
      local.setUint16(26, name.length, true);
      files.push(local.buffer, name, file.blob);
      const entry = new DataView(new ArrayBuffer(46));
      entry.setUint32(0, 0x02014b50, true);
      entry.setUint16(4, 20, true);
      entry.setUint16(6, 20, true);
      entry.setUint16(8, 0x800, true);
      entry.setUint16(14, 0x21, true);
      entry.setUint32(16, crc, true);
      entry.setUint32(20, size, true);
      entry.setUint32(24, size, true);
      entry.setUint16(28, name.length, true);
      entry.setUint32(42, offset, true);
      central.push(entry.buffer, name);
      directoryLength += entry.byteLength + name.length;
      offset += local.byteLength + name.length + size;
    }
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, records.length, true);
    end.setUint16(10, records.length, true);
    end.setUint32(12, directoryLength, true);
    end.setUint32(16, offset, true);
    return new Blob([...files, ...central, end.buffer], { type: 'application/zip' });
  }

  function batchRoom(container, ctx) {
    const batch = ctx.project.rooms.batch ||= {};
    const assets = ctx.assets.filter((asset) => !asset.deleted);
    const config = batch.config ||= {
      reference: ctx.active?.id || assets[0]?.id || '', chosen: assets.map((asset) => asset.id),
      styles: ['contrast', 'saturation', 'curve'], match: { light: true, balance: true },
      prefix: 'Serie', format: 'jpg', quality: 92,
    };
    let busy = false;
    let queue;
    const forgetListener = () => queue?.listeners.delete(draw);
    const previewImage = (asset, preview, planPreview = false) => {
      const source = preview || ctx.thumb(asset);
      return `<img ${preview ? '' : `data-thumb="${safe(asset.id)}"`} ${planPreview ? `data-plan-preview="${safe(asset.id)}"` : ''} ${source ? `src="${safe(source)}"` : ''} alt="" loading="lazy">`;
    };

    function setup(plan) {
      forgetListener();
      queue = getQueue(plan);
      queue.listeners.add(draw);
      if (plan.status === 'running' && !queue.promise) {
        plan.status = 'paused';
        ctx.save();
      }
      getResults(plan.id).then((results) => {
        if (batch.plan !== plan) return;
        if (!queue.promise) queue.results = results;
        draw();
      }).catch((error) => ctx.notify(`Kølager: ${error.message}`));
      const currentQueue = queue;
      if (!currentQueue.previews.size && !currentQueue.previewPromise && !currentQueue.promise) {
        currentQueue.previewPromise = (async () => {
          for (const item of plan.items) {
            if (batch.plan !== plan || currentQueue.promise) return;
            const asset = assets.find((entry) => entry.id === item.id);
            if (!asset) continue;
            const image = await ctx.render(asset, item.state, { maxSide: 320, format: 'image/webp', quality: .79 });
            if (batch.plan !== plan) return;
            const url = URL.createObjectURL(image.blob);
            currentQueue.previews.set(item.id, url);
            for (const preview of container.querySelectorAll('[data-plan-preview]')) {
              if (preview.dataset.planPreview !== item.id) continue;
              preview.removeAttribute('data-thumb');
              preview.src = url;
            }
          }
        })().catch(() => {}).finally(() => { currentQueue.previewPromise = null; });
      }
    }

    function draw() {
      if (views.get(container)?.draw !== draw) return;
      const plan = batch.plan;
      const running = plan?.status === 'running';
      const engaged = Boolean(queue?.promise);
      const done = new Set(queue?.results.map((result) => result.itemId));
      const selected = plan?.items.filter((item) => item.include) || [];
      const completed = selected.filter((item) => done.has(item.id)).length;
      const options = assets.map((asset) => `<option value="${safe(asset.id)}"${asset.id === config.reference ? ' selected' : ''}>${safe(asset.name)}</option>`).join('');
      container.innerHTML = `
        <div class="room-page batch-room">
          <header class="room-heading"><div><p class="room-kicker">SERIEBEHANDLING</p><h2>Batch</h2><p>Ensret en serie med lys og hvidbalance beregnet for hvert billede.</p></div></header>
          ${assets.length ? `
          <section class="room-section batch-config" aria-label="Klargør serie"${plan ? ' hidden' : ''}>
            <label>Referencefoto<select data-batch="reference">${options}</select></label>
            <div class="batch-options">
              <fieldset><legend>Fælles udtryk</legend>${settings.map(([key, title]) =>
                `<label class="room-check"><input type="checkbox" data-style="${key}"${config.styles.includes(key) ? ' checked' : ''}>${title}</label>`).join('')}</fieldset>
              <fieldset><legend>Tilpas pr. billede</legend>
                <label class="room-check"><input type="checkbox" data-match="light"${config.match.light ? ' checked' : ''}>Lys efter reference</label>
                <label class="room-check"><input type="checkbox" data-match="balance"${config.match.balance ? ' checked' : ''}>Hvidbalance efter reference</label>
                <p class="room-hint">Lokale masker fra referencefotoet overføres ikke.</p>
              </fieldset>
            </div>
            <div class="room-row">
              <label>Filnavn <input data-batch="prefix" maxlength="100" value="${safe(config.prefix)}"></label>
              <label>Format <select data-batch="format">${Object.keys(mime).map((format) => `<option value="${format}"${format === config.format ? ' selected' : ''}>${format.toUpperCase()}</option>`).join('')}</select></label>
              <label>Kvalitet (%) <input data-batch="quality" type="number" min="10" max="100" value="${config.quality}"${config.format === 'png' ? ' disabled' : ''}></label>
            </div>
            <fieldset><legend>Billeder i serien</legend><div class="room-contact">${assets.map((asset) => `
              <label class="room-frame">${previewImage(asset)}<span><input type="checkbox" data-choose="${safe(asset.id)}"${config.chosen.includes(asset.id) ? ' checked' : ''}>${safe(asset.name)}</span></label>`).join('')}</div>
            </fieldset>
            <button type="button" class="room-primary" data-action="analyse"${busy ? ' disabled' : ''}>${busy ? 'Måler billeder…' : 'Klargør kontaktark'}</button>
          </section>` : '<p class="room-section">Importér billeder i Bibliotek for at klargøre en serie.</p>'}
          ${plan ? `
          <section class="room-section" aria-label="Kontaktark og kø">
            <h3>Kontaktark</h3><p class="room-hint">Reference: ${safe(plan.reference)}. Forhåndsvisninger viser serierettelser. Gennemgå markerede afvigere og vælg dem til enkeltvis.</p>
            <div class="room-contact">${plan.items.map((item) => {
              const asset = assets.find((entry) => entry.id === item.id);
              return `<label class="room-frame${item.notes.length ? ' room-outlier' : ''}">${asset ? previewImage(asset, queue?.previews.get(item.id), true) : '<div class="room-no-thumbnail"></div>'}
                <span><input type="checkbox" data-approve="${safe(item.id)}"${item.include ? ' checked' : ''}${engaged || done.has(item.id) || !asset ? ' disabled' : ''}>${safe(item.label)}</span>
                ${item.notes.length ? `<strong>${safe(item.notes.join(' · '))}</strong>` : ''}
                <small>${safe(item.filename)} · ${item.state.exposure >= 0 ? '+' : ''}${number(item.state.exposure).toLocaleString('da-DK')} EV</small>
                ${done.has(item.id) ? '<small class="room-success">Eksporteret</small>' : ''}
                ${queue?.current === item.id ? '<small role="status">Behandles…</small>' : ''}
              </label>`;
            }).join('')}</div>
            <div class="room-progress"><progress value="${completed}" max="${Math.max(1, selected.length)}"></progress><p role="status">${statuses[plan.status]} · ${completed} / ${selected.length} eksporteret</p></div>
            ${plan.error ? `<p class="room-error" role="alert">${safe(plan.error)}</p>` : ''}
            <div class="room-actions">
              ${running ? '<button data-action="pause">Sæt på pause</button><button data-action="cancel">Afbryd</button>' : `
                <button class="room-primary" data-action="start"${engaged || !selected.length || completed === selected.length ? ' disabled' : ''}>${plan.status === 'ready' ? 'Start eksport' : 'Genoptag eksport'}</button>
                ${plan.status === 'paused' ? '<button data-action="cancel">Afbryd</button>' : ''}`}
              <button data-action="zip"${engaged || !completed || busy ? ' disabled' : ''}>Hent ${completed || ''} som ZIP</button>
              ${ctx.commit ? `<button data-action="apply"${engaged || !selected.length ? ' disabled' : ''}>Anvend i bibliotek</button>` : ''}
              <button data-action="new"${engaged || busy ? ' disabled' : ''}>Ny serie</button>
            </div>
          </section>` : ''}
        </div>`;
    }

    async function action(event) {
      const key = event.target.closest('[data-action]')?.dataset.action;
      if (!key || !container.contains(event.target)) return;
      const plan = batch.plan;
      try {
        if (key === 'analyse') {
          busy = true;
          draw();
          batch.plan = await makePlan(batch, ctx);
          setup(batch.plan);
        }
        if (key === 'start') start(plan, ctx);
        if (key === 'pause') stop(plan, ctx, 'paused');
        if (key === 'cancel') stop(plan, ctx, 'cancelled');
        if (key === 'new') {
          busy = true;
          draw();
          await deleteResults(plan.id);
          forgetListener();
          for (const url of queue.previews.values()) URL.revokeObjectURL(url);
          queues.delete(plan.id);
          queue = null;
          delete batch.plan;
        }
        if (key === 'apply') {
          for (const item of plan.items.filter((entry) => entry.include)) {
            const asset = assets.find((entry) => entry.id === item.id);
            if (asset) ctx.commit(asset, item.state, `Batch · ${plan.reference}`, plan.id);
          }
          ctx.notify('Seriens valgte rettelser er gemt i billedhistorikken.');
        }
        if (key === 'zip') {
          busy = true;
          draw();
          const records = (await getResults(plan.id))
            .filter((record) => plan.items.some((item) => item.id === record.itemId && item.include))
            .sort((a, b) => a.name.localeCompare(b.name, 'da'));
          ctx.download(await zip(records), `${plan.prefix}.zip`);
        }
        ctx.save();
      } catch (error) {
        ctx.notify(error.message || 'Handlingen kunne ikke fuldføres.', true);
      } finally {
        busy = false;
        draw();
      }
    }

    function change(event) {
      const { dataset, checked, value } = event.target;
      if (dataset.batch) {
        config[dataset.batch] = dataset.batch === 'quality' ? clamp(number(value), 10, 100) : value;
      }
      if (dataset.match) config.match[dataset.match] = checked;
      if (dataset.style) config.styles = settings.map(([key]) => key)
        .filter((key) => key === dataset.style ? checked : config.styles.includes(key));
      if (dataset.choose) config.chosen = assets.map((asset) => asset.id)
        .filter((id) => id === dataset.choose ? checked : config.chosen.includes(id));
      if (dataset.approve) {
        const item = batch.plan.items.find((candidate) => candidate.id === dataset.approve);
        item.include = checked;
        if (checked && batch.plan.status === 'finished') batch.plan.status = 'paused';
      }
      ctx.save();
      if (dataset.approve || dataset.batch === 'format') draw();
    }

    views.set(container, { draw, dispose: () => {
      forgetListener();
      container.removeEventListener('click', action);
      container.removeEventListener('change', change);
    } });
    container.addEventListener('click', action);
    container.addEventListener('change', change);
    if (batch.plan) setup(batch.plan);
    draw();
  }

  const paper = {
    'a4p': { title: 'A4 · stående', w: 210, h: 297 },
    'a4l': { title: 'A4 · liggende', w: 297, h: 210 },
    'book': { title: 'Fotobog · 240 × 180 mm', w: 240, h: 180 },
    'square': { title: 'Kvadrat · 200 × 200 mm', w: 200, h: 200 },
  };
  const fonts = { serif: 'Georgia, serif', sans: 'Segoe UI, sans-serif', mono: 'Consolas, monospace' };
  const kinds = { text: 'Tekst', rect: 'Rektangel', ellipse: 'Ellipse', photo: 'Foto' };
  const designActions = { png: 'PNG · web', print: 'Tryk-PNG · 300 ppi', pdf: 'Almindelig PDF', proof: 'Prøveark · PNG' };
  const firstPage = () => ({ id: uuid(), background: '#efebdf', layers: [] });
  const layerBase = (type) => ({
    id: uuid(), type, x: .20, y: .20, w: .60, h: .60, opacity: 1, color: '#282625',
  });
  const toBlob = (canvas, type, quality) => new Promise((resolve, reject) => canvas.toBlob(
    (blob) => blob ? resolve(blob) : reject(new Error('Browseren kunne ikke eksportere siden.')), type, quality));
  const makeCanvas = (width, height) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  };
  const designSource = (ctx, layer) => ctx.assets.find((asset) => asset.id === layer.assetId && !asset.deleted);

  function drawCover(context, image, x, y, w, h, fit) {
    const scale = fit === 'inside'
      ? Math.min(w / image.width, h / image.height)
      : Math.max(w / image.width, h / image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    context.save();
    context.beginPath();
    context.rect(x, y, w, h);
    context.clip();
    context.drawImage(image, x + (w - width) / 2, y + (h - height) / 2, width, height);
    context.restore();
  }

  function drawText(context, layer, x, y, w, h, pageHeight) {
    const size = pageHeight * layer.size / 100;
    const lineHeight = 1.24 * size;
    const align = layer.align || 'left';
    const lines = [];
    for (const paragraph of layer.text.split('\n')) {
      let line = '';
      for (const word of paragraph.split(/\s+/)) {
        const proposal = line ? `${line} ${word}` : word;
        if (line && context.measureText(proposal).width > w) {
          lines.push(line);
          line = word;
        } else line = proposal;
      }
      lines.push(line);
    }
    context.save();
    context.beginPath();
    context.rect(x, y, w, h);
    context.clip();
    context.fillStyle = layer.color;
    context.textBaseline = 'top';
    context.textAlign = align;
    const textX = x + (align === 'center' ? w / 2 : align === 'right' ? w : 0);
    lines.forEach((text, index) => context.fillText(text, textX, y + lineHeight * index, w));
    context.restore();
  }

  async function paintPage(canvas, page, ctx, size, bleed = 0, selected = null, cache = null, shouldPaint = () => true, signal) {
    const target = makeCanvas(canvas.width, canvas.height);
    const context = target.getContext('2d');
    const w = target.width - bleed * 2;
    const h = target.height - bleed * 2;
    context.fillStyle = page.background;
    context.fillRect(0, 0, target.width, target.height);
    for (const layer of page.layers) {
      if (signal?.aborted) return;
      context.save();
      context.globalAlpha = layer.opacity;
      context.fillStyle = layer.color;
      const x = bleed + layer.x * w;
      const y = bleed + layer.y * h;
      const width = layer.w * w;
      const height = layer.h * h;
      if (layer.type === 'rect') context.fillRect(x, y, width, height);
      if (layer.type === 'ellipse') {
        context.beginPath();
        context.ellipse(x + width / 2, y + height / 2, width / 2, height / 2, 0, 0, 2 * Math.PI);
        context.fill();
      }
      if (layer.type === 'text') {
        context.font = `${h * layer.size / 100}px ${fonts[layer.font] || fonts.serif}`;
        drawText(context, layer, x, y, width, height, h);
      }
      if (layer.type === 'photo') {
        const asset = designSource(ctx, layer);
        if (!asset && !cache) throw new Error('Et foto i layoutet mangler. Gendan det i biblioteket, eller fjern laget.');
        if (asset) {
          const settingsSnapshot = ctx.settings(asset);
          const key = `${asset.id}:${asset.cursor}:${JSON.stringify(settingsSnapshot)}:${size}`;
          const imagePromise = cache?.get(key) || ctx.render(asset, settingsSnapshot, { maxSide: size, format: 'image/png', signal })
            .then((result) => createImageBitmap(result.blob));
          if (cache && !cache.has(key)) {
            cache.set(key, imagePromise);
            imagePromise.catch(() => cache.delete(key));
          }
          const image = await imagePromise;
          const left = layer.x <= .001 ? bleed : 0;
          const top = layer.y <= .001 ? bleed : 0;
          const right = layer.x + layer.w >= .999 ? bleed : 0;
          const bottom = layer.y + layer.h >= .999 ? bleed : 0;
          drawCover(context, image, x - left, y - top, width + left + right, height + top + bottom, layer.fit);
          if (!cache) image.close();
        } else {
          context.fillStyle = '#c4bcb0';
          context.fillRect(x, y, width, height);
        }
      }
      context.restore();
    }
    const selectedLayer = page.layers.find((layer) => layer.id === selected);
    if (selectedLayer) {
      const edges = [selectedLayer.x * w, selectedLayer.y * h, selectedLayer.w * w, selectedLayer.h * h];
      context.lineWidth = Math.max(2, w * .003);
      context.setLineDash([6, 4]);
      context.strokeStyle = '#ffffff';
      context.strokeRect(...edges);
      context.lineDashOffset = 6;
      context.strokeStyle = '#7b3b21';
      context.strokeRect(...edges);
    }
    if (shouldPaint()) {
      const display = canvas.getContext('2d');
      display.clearRect(0, 0, canvas.width, canvas.height);
      display.drawImage(target, 0, 0);
    }
  }

  function dimensions(layout, ppi, bleedMm) {
    const format = paper[layout.format];
    const pixels = (mm) => Math.round(mm / 25.4 * ppi);
    const bleed = pixels(bleedMm);
    return { width: pixels(format.w) + 2 * bleed, height: pixels(format.h) + 2 * bleed, bleed };
  }

  async function pngWithDpi(blob, dpi) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const pixels = Math.round(dpi / .0254);
    const chunk = new Uint8Array(21);
    const data = new DataView(chunk.buffer);
    data.setUint32(0, 9);
    chunk.set(utf8.encode('pHYs'), 4);
    data.setUint32(8, pixels);
    data.setUint32(12, pixels);
    data.setUint8(16, 1);
    let crc = 0xffffffff;
    for (const byte of chunk.slice(4, 17)) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
    data.setUint32(17, (crc ^ 0xffffffff) >>> 0);
    const parts = [bytes.slice(0, 33), chunk];
    const source = new DataView(bytes.buffer);
    let offset = 33;
    while (offset + 8 < bytes.length) {
      const next = offset + 12 + source.getUint32(offset);
      const kind = source.getUint32(offset + 4);
      if (kind !== 0x70485973) parts.push(bytes.subarray(offset, next));
      offset = next;
    }
    return new Blob(parts, { type: 'image/png' });
  }

  function normalPdf(pages, format) {
    const parts = [];
    const offsets = [0];
    let length = 0;
    const push = (part) => {
      const data = typeof part === 'string' ? utf8.encode(part) : part;
      parts.push(data);
      length += data.size ?? data.byteLength;
    };
    const object = (id, body, stream) => {
      offsets[id] = length;
      push(`${id} 0 obj\n${body}`);
      if (stream) { push('\nstream\n'); push(stream); push('\nendstream'); }
      push('\nendobj\n');
    };
    const mm = (value) => (value * 72 / 25.4).toFixed(3);
    const width = mm(format.w);
    const height = mm(format.h);
    push('%PDF-1.4\n%Bisses Ai Studio\n');
    object(1, '<< /Type /Catalog /Pages 2 0 R >>');
    object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, index) => `${3 + index * 3} 0 R`).join(' ')}] >>`);
    pages.forEach(({ blob, width: pxW, height: pxH }, index) => {
      const id = 3 + index * 3;
      object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /Img ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>`);
      object(id + 1, `<< /Type /XObject /Subtype /Image /Width ${pxW} /Height ${pxH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${blob.size} >>`, blob);
      const stream = utf8.encode(`q\n${width} 0 0 ${height} 0 0 cm\n/Img Do\nQ`);
      object(id + 2, `<< /Length ${stream.length} >>`, stream);
    });
    const startxref = length;
    push(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
    offsets.slice(1).forEach((offset) => push(`${String(offset).padStart(10, '0')} 00000 n \n`));
    push(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${startxref}\n%%EOF\n`);
    return new Blob(parts, { type: 'application/pdf' });
  }

  async function designExport(layout, type, ctx, signal, progress) {
    const pages = type === 'png' || type === 'print'
      ? layout.pages.filter((page) => page.id === layout.pageId)
      : layout.pages;
    const exportPpi = type === 'print' ? 300 : type === 'proof' ? 65 : 144;
    const { width, height, bleed } = dimensions(layout, exportPpi, type === 'print' ? 3 : 0);
    const results = [];
    const proofColumns = Math.min(3, pages.length);
    const tileW = width + 40;
    const tileH = height + 72;
    const sheet = type === 'proof' ? makeCanvas(tileW * proofColumns, tileH * Math.ceil(pages.length / proofColumns)) : null;
    const sheetCtx = sheet?.getContext('2d');
    if (sheetCtx) {
      sheetCtx.fillStyle = '#e6e3dd';
      sheetCtx.fillRect(0, 0, sheet.width, sheet.height);
      sheetCtx.font = '18px Segoe UI';
    }
    for (const [index, page] of pages.entries()) {
      if (signal.aborted) return;
      progress(index, pages.length);
      await waitForPaint();
      const canvas = makeCanvas(width, height);
      await paintPage(canvas, page, ctx, Math.max(width, height), bleed, null, null, () => !signal.aborted, signal);
      if (signal.aborted) return;
      if (sheet) {
        const x = index % proofColumns * tileW + 20;
        const y = Math.floor(index / proofColumns) * tileH + 20;
        sheetCtx.drawImage(canvas, x, y);
        sheetCtx.strokeStyle = '#a4a09a';
        sheetCtx.strokeRect(x, y, width, height);
        sheetCtx.fillStyle = '#272525';
        sheetCtx.fillText(`Side ${index + 1}`, x, y + height + 26);
      } else {
        const blob = await toBlob(canvas, type === 'pdf' ? 'image/jpeg' : 'image/png', .94);
        results.push({ blob, width, height });
      }
    }
    if (signal.aborted) return;
    const label = filename(layout.name);
    const side = layout.pages.findIndex((page) => page.id === layout.pageId) + 1;
    let file;
    if (type === 'proof') file = [await toBlob(sheet, 'image/png'), `${label}-prøveark.png`];
    if (type === 'pdf') file = [normalPdf(results, paper[layout.format]), `${label}.pdf`];
    if (type === 'png') file = [results[0].blob, `${label}-side-${side}.png`];
    if (type === 'print') file = [await pngWithDpi(results[0].blob, 300), `${label}-side-${side}-300ppi-udfald.png`];
    if (!signal.aborted) ctx.download(...file);
  }

  function designRoom(container, ctx) {
    if (!ctx.project.rooms.design) {
      const page = firstPage();
      ctx.project.rooms.design = { name: 'Mit layout', mode: 'poster', format: 'a4p', pages: [page], pageId: page.id };
    }
    const layout = ctx.project.rooms.design;
    let layerId = '';
    let drag;
    let exportTask;
    let progress = '';
    let template = 'cover';
    let paintId = 0;
    const imageCache = new Map();
    const activePage = () => layout.pages.find((entry) => entry.id === layout.pageId) || layout.pages[0];
    const activeLayer = () => activePage().layers.find((entry) => entry.id === layerId);
    const layerLabel = (layer) => layer.type === 'photo' ? designSource(ctx, layer)?.name || 'Foto mangler'
      : layer.type === 'text' ? layer.text.trim().slice(0, 28) || 'Tekst' : kinds[layer.type];

    function paintPreview() {
      const canvas = container.querySelector('[data-design-preview]');
      if (!canvas) return;
      const id = ++paintId;
      const current = copy(activePage());
      paintPage(canvas, current, ctx, 800, 0, layerId, imageCache, () => canvas.isConnected && paintId === id)
        .catch((error) => { if (canvas.isConnected && paintId === id) ctx.notify(error.message, true); });
    }

    function draw() {
      if (views.get(container)?.draw !== draw) return;
      const current = activePage();
      const layer = activeLayer();
      const format = paper[layout.format];
      const preview = dimensions(layout, 66, 0);
      const hasActive = ctx.active && !ctx.active.deleted;
      const disabled = exportTask ? ' disabled' : '';
      const layerInput = (key, title) => `<label>${title} (%) <input type="number" min="${key === 'w' || key === 'h' ? 1 : 0}" max="100" step="1" value="${integer(layer[key] * 100)}" data-layer="${key}"></label>`;
      container.innerHTML = `
        <div class="room-page design-room">
          <header class="room-heading"><div><p class="room-kicker">LAYOUT</p><h2>Design</h2><p>Byg en plakat eller en fotobog med billeder fra biblioteket.</p></div></header>
          <div class="room-section design-format">
            <label>Titel<input data-layout="name" value="${safe(layout.name)}" maxlength="100"></label>
            <label>Produkt<select data-layout="mode"><option value="poster"${layout.mode === 'poster' ? ' selected' : ''}>Plakat</option><option value="book"${layout.mode === 'book' ? ' selected' : ''}>Fotobog</option></select></label>
            <label>Sideformat<select data-layout="format">${Object.entries(paper).map(([key, value]) => `<option value="${key}"${layout.format === key ? ' selected' : ''}>${value.title}</option>`).join('')}</select></label>
          </div>
          <div class="design-workspace">
            <div class="room-section design-stage">
              <canvas aria-label="Forhåndsvisning af side ${layout.pages.indexOf(current) + 1}" data-design-preview width="${preview.width}" height="${preview.height}" style="--page-ratio:${format.w / format.h}"></canvas>
              <div class="room-actions design-pages" aria-label="Sider">
                ${layout.pages.map((item, index) => `<button data-page="${item.id}" aria-pressed="${item.id === current.id}">Side ${index + 1}</button>`).join('')}
                <button data-design="add-page"${layout.mode !== 'book' || layout.pages.length >= 24 ? ' disabled' : ''}>Tilføj side</button>
                <button data-design="remove-page"${layout.pages.length === 1 ? ' disabled' : ''}>Fjern aktiv side</button>
              </div>
            </div>
            <aside class="room-section design-panel" aria-label="Layout og lag">
              <label>Sidebaggrund<input type="color" value="${current.background}" data-layout="background"></label>
              <div class="room-row"><label>Layouts<select data-layout="template">
                <option value="cover"${template === 'cover' ? ' selected' : ''}>Forside</option>
                <option value="caption"${template === 'caption' ? ' selected' : ''}>Foto og billedtekst</option>
                <option value="full"${template === 'full' ? ' selected' : ''}>Foto til kant</option>
              </select></label><button data-design="template"${hasActive ? '' : ' disabled'}>Tilføj layout</button></div>
              <h3>Lag</h3>
              <div class="room-actions">
                <button data-design="text">Tekst</button><button data-design="rect">Rektangel</button><button data-design="ellipse">Ellipse</button>
                <button data-design="photo"${hasActive ? '' : ' disabled'}>Aktivt foto</button>
              </div>
              ${current.layers.length ? `<ol class="design-layers" aria-label="Lagstak">${current.layers.slice().reverse().map((entry) =>
                `<li><button data-layer-id="${entry.id}" aria-pressed="${entry.id === layerId}"><span>${safe(kinds[entry.type])}</span>${safe(layerLabel(entry))}</button></li>`).join('')}</ol>` : '<p class="room-hint">Siden er tom. Tilføj et lag eller et layout.</p>'}
              ${layer ? `
                <div class="room-actions"><button data-design="up"${current.layers.at(-1) === layer ? ' disabled' : ''}>Hæv</button>
                  <button data-design="down"${current.layers[0] === layer ? ' disabled' : ''}>Sænk</button><button data-design="remove-layer">Fjern lag</button></div>
                ${layer.type === 'text' ? `<label>Tekst<textarea data-layer="text" rows="3" maxlength="5000">${safe(layer.text)}</textarea></label>
                  <div class="room-row"><label>Skrift<select data-layer="font">${Object.keys(fonts).map((font) => `<option value="${font}"${font === layer.font ? ' selected' : ''}>${fonts[font].split(',')[0]}</option>`).join('')}</select></label>
                  <label>Skriftstørrelse (%)<input type="number" min="1" max="25" step=".1" value="${layer.size}" data-layer="size"></label></div>
                  <label>Justering<select data-layer="align">${[['left', 'Venstre'], ['center', 'Midt'], ['right', 'Højre']].map(([value, name]) => `<option value="${value}"${value === layer.align ? ' selected' : ''}>${name}</option>`).join('')}</select></label>` : ''}
                ${layer.type !== 'photo' ? `<label>Farve<input type="color" data-layer="color" value="${layer.color}"></label>` : `
                  <label>Foto<select data-layer="assetId">${ctx.assets.filter((asset) => !asset.deleted).map((asset) => `<option value="${safe(asset.id)}"${asset.id === layer.assetId ? ' selected' : ''}>${safe(asset.name)}</option>`).join('')}</select></label>
                  <label>Tilpasning<select data-layer="fit"><option value="cover"${layer.fit === 'cover' ? ' selected' : ''}>Fyld felt</option><option value="inside"${layer.fit === 'inside' ? ' selected' : ''}>Hele fotoet</option></select></label>`}
                <div class="room-row design-geometry">${layerInput('x', 'X')}${layerInput('y', 'Y')}${layerInput('w', 'Bredde')}${layerInput('h', 'Højde')}${layerInput('opacity', 'Dækning')}</div>
              ` : ''}
            </aside>
          </div>
          <section class="room-section" aria-label="Eksportér layout"><h3>Eksport</h3>
            <div class="room-actions">${Object.entries(designActions).map(([id, title]) =>
              `<button data-design-export="${id}"${disabled}>${title}</button>`).join('')}
              ${exportTask ? '<button data-design="cancel-export">Stop eksport</button>' : ''}
            </div>
            <p class="room-hint">Prøvearket viser alle sider. Almindelig PDF samler sider i RGB. Tryk-PNG giver den aktive side i sRGB med 3 mm udfald og 300 ppi. CMYK og PDF/X er ikke tilgængelige.</p>
            <p role="status" data-design-status>${safe(progress)}</p>
          </section>
        </div>`;
      paintPreview();
    }

    function addLayer(type) {
      const layer = layerBase(type);
      if (type === 'text') Object.assign(layer, { text: 'Din tekst', size: 5.2, font: 'serif', align: 'left', h: .15 });
      if (type === 'photo') Object.assign(layer, { assetId: ctx.active.id, fit: 'cover' });
      activePage().layers.push(layer);
      layerId = layer.id;
      return layer;
    }

    function addTemplate() {
      const photo = addLayer('photo');
      if (template === 'full') {
        Object.assign(photo, { x: 0, y: 0, w: 1, h: 1 });
        return;
      }
      if (template === 'cover') {
        Object.assign(photo, { x: .08, y: .08, w: .84, h: .69 });
        Object.assign(addLayer('text'), { x: .08, y: .79, w: .84, h: .15, text: layout.name, size: 6.4 });
      } else {
        Object.assign(photo, { x: .10, y: .10, w: .80, h: .62 });
        Object.assign(addLayer('text'), { x: .10, y: .75, w: .80, h: .15, text: 'Skriv din billedtekst', size: 3.8, font: 'sans' });
      }
    }

    async function click(event) {
      const element = event.target.closest('button');
      if (!element || !container.contains(element)) return;
      const { design, designExport: exportType, page: pageId, layerId: chosenLayer } = element.dataset;
      if (!design && !exportType && !pageId && !chosenLayer) return;
      if (exportType && !exportTask) {
        exportTask = new AbortController();
        progress = 'Klargør sider…';
        draw();
        try {
          await designExport(copy(layout), exportType, ctx, exportTask.signal, (index, total) => {
            progress = `Eksporterer side ${index + 1} af ${total}…`;
            const label = container.querySelector('[data-design-status]');
            if (label) label.textContent = progress;
          });
          progress = exportTask.signal.aborted ? 'Eksport stoppet.' : 'Eksport hentet.';
        } catch (error) { progress = exportTask.signal.aborted ? 'Eksport stoppet.' : error.message || 'Eksport mislykkedes.'; }
        finally { exportTask = null; draw(); }
        return;
      }
      if (design === 'cancel-export') { exportTask?.abort(); return; }
      const current = activePage();
      if (pageId) { layout.pageId = pageId; layerId = ''; }
      if (chosenLayer) layerId = chosenLayer;
      if (kinds[design]) addLayer(design);
      if (design === 'template') addTemplate();
      if (design === 'add-page') {
        const next = firstPage();
        layout.pages.push(next);
        layout.pageId = next.id;
        layerId = '';
      }
      if (design === 'remove-page') {
        const index = layout.pages.indexOf(current);
        layout.pages.splice(index, 1);
        layout.pageId = layout.pages[Math.max(0, index - 1)].id;
        layerId = '';
      }
      if (['remove-layer', 'up', 'down'].includes(design)) {
        const from = current.layers.findIndex((entry) => entry.id === layerId);
        const [layer] = current.layers.splice(from, 1);
        if (design === 'remove-layer') layerId = '';
        else current.layers.splice(from + (design === 'up' ? 1 : -1), 0, layer);
      }
      ctx.save();
      draw();
      const button = chosenLayer ? container.querySelector(`[data-layer-id="${chosenLayer}"]`) : null;
      button?.focus();
    }

    function change(event) {
      const { dataset, value } = event.target;
      if (!dataset.layout && !dataset.layer) return;
      if (dataset.layout === 'template') { template = value; return; }
      if (dataset.layout === 'background') activePage().background = value;
      else if (dataset.layout) layout[dataset.layout] = value;
      if (dataset.layout === 'mode' && value === 'book' && layout.format === 'a4p') layout.format = 'book';
      if (dataset.layer) {
        const layer = activeLayer();
        if (['x', 'y', 'w', 'h', 'opacity'].includes(dataset.layer)) {
          layer[dataset.layer] = clamp(number(value) / 100, ['w', 'h'].includes(dataset.layer) ? .01 : 0, 1);
        } else {
          layer[dataset.layer] = dataset.layer === 'size' ? clamp(number(value), 1, 25) : value;
        }
      }
      ctx.save();
      if (event.target.matches('input:not([type="color"]), textarea')) {
        if (dataset.layer === 'text') {
          const button = container.querySelector(`[data-layer-id="${layerId}"]`);
          if (button) button.innerHTML = `<span>Tekst</span>${safe(layerLabel(activeLayer()))}`;
        }
        if (dataset.layer) paintPreview();
        return;
      }
      draw();
      if (dataset.layer || dataset.layout) {
        const attrs = dataset.layer ? `[data-layer="${dataset.layer}"]` : `[data-layout="${dataset.layout}"]`;
        container.querySelector(attrs)?.focus();
      }
    }

    function point(event) {
      const bounds = event.target.getBoundingClientRect();
      return { x: (event.clientX - bounds.left) / bounds.width, y: (event.clientY - bounds.top) / bounds.height };
    }
    function pointer(event) {
      if (!event.target.matches('[data-design-preview]')) return;
      const p = point(event);
      if (event.type === 'pointerdown') {
        const found = activePage().layers.slice().reverse().find((layer) =>
          p.x >= layer.x && p.x <= layer.x + layer.w && p.y >= layer.y && p.y <= layer.y + layer.h);
        if (!found) { layerId = ''; draw(); return; }
        layerId = found.id;
        drag = { id: event.pointerId, layer: found, x: p.x - found.x, y: p.y - found.y };
        event.target.setPointerCapture(event.pointerId);
        paintPreview();
      } else if (drag?.id === event.pointerId) {
        if (event.type === 'pointermove') {
          drag.layer.x = clamp(p.x - drag.x, 0, 1 - drag.layer.w);
          drag.layer.y = clamp(p.y - drag.y, 0, 1 - drag.layer.h);
          paintPreview();
        } else {
          drag = null;
          ctx.save();
          draw();
        }
      }
    }

    const pointerTypes = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'];
    views.set(container, { draw, dispose: () => {
      container.removeEventListener('click', click);
      container.removeEventListener('change', change);
      for (const type of pointerTypes) container.removeEventListener(type, pointer);
      for (const promise of imageCache.values()) promise.then((image) => image.close()).catch(() => {});
    } });
    container.addEventListener('click', click);
    container.addEventListener('change', change);
    for (const type of pointerTypes) container.addEventListener(type, pointer);
    draw();
  }

  function mount(container, room, ctx) {
    // Both rooms persist their data through the same project as the active image.
    views.get(container)?.dispose();
    views.delete(container);
    ctx.project.rooms ||= {};
    if (room === 'batch') batchRoom(container, ctx);
    if (room === 'design') designRoom(container, ctx);
  }

  function unmount(container) {
    views.get(container)?.dispose();
    views.delete(container);
  }

  window.GlasslineRooms = { mount, unmount };
})();
