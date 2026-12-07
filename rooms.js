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
  const previewOptions = { maxSide: 320, format: 'image/png' };
  const photoNumber = new Intl.NumberFormat('da-DK', { maximumFractionDigits: 1 });
  const controlNumber = new Intl.NumberFormat('da-DK', { maximumFractionDigits: 2, signDisplay: 'exceptZero' });
  const measureFields = [
    { key: 'light', label: 'Gennemsnitligt lys', suffix: ' %', threshold: .6 },
    { key: 'warmth', label: 'Varmt ↔ køligt', suffix: '', threshold: 1 },
    { key: 'tint', label: 'Grønt ↔ magenta', suffix: '', threshold: 1 },
    { key: 'clipping', label: 'Klippede højlys', suffix: ' %', threshold: .5 },
  ];

  function batchMetrics(info) {
    return {
      light: info.luma * 100,
      warmth: info.cast?.warmth ?? 0,
      tint: info.cast?.tint ?? 0,
      clipping: info.highlights * 100,
    };
  }

  function distanceLabel(field, before, proposal, reference) {
    if (![before, proposal, reference].every(Number.isFinite)) return 'Ukendt';
    const difference = field.key === 'clipping'
      ? before - proposal
      : Math.abs(before - reference) - Math.abs(proposal - reference);
    if (Math.abs(difference) < field.threshold) return 'Omtrent uændret';
    if (field.key === 'clipping') return difference > 0 ? 'Mindre klipning' : 'Mere klipning';
    return difference > 0 ? 'Tættere på' : 'Længere fra';
  }

  function measurementPanel(plan, item) {
    if (!plan?.referenceMetrics || !item?.measurements) return '';
    const { before, proposal } = item.measurements;
    const measure = (value, suffix) => Number.isFinite(value) ? `${photoNumber.format(value)}${suffix}` : '—';
    return `
      <section id="batch-measurements" class="batch-measurements" data-batch-measurements aria-labelledby="batch-measurements-title">
        <div class="batch-measurements-heading">
          <div>
            <h4 id="batch-measurements-title" tabindex="-1">${safe(item.label)}</h4>
            <p class="room-hint">${item.isReference ? 'Dette foto er seriens reference.' : `Forslagets afstand til ${safe(plan.reference)}.`} Før viser billedet med de rettelser, det havde ved klargøring.</p>
          </div>
          <button type="button" data-batch-close-review>Luk målinger</button>
        </div>
        <div class="batch-measurement-table" role="region" aria-label="Målinger før og efter forslag" tabindex="0">
          <table>
            <thead><tr><th scope="col">Måling</th><th scope="col">Før</th><th scope="col">Forslag</th><th scope="col">Reference</th><th scope="col">Vurdering</th></tr></thead>
            <tbody>${measureFields.map((field) => {
              const reference = plan.referenceMetrics[field.key];
              return `<tr><th scope="row">${field.label}</th><td>${measure(before[field.key], field.suffix)}</td><td>${measure(proposal[field.key], field.suffix)}</td><td>${measure(reference, field.suffix)}</td><td>${distanceLabel(field, before[field.key], proposal[field.key], reference)}</td></tr>`;
            }).join('')}</tbody>
          </table>
        </div>
        <p class="batch-proposed-controls">Forslagets indstillinger <span>Eksponering ${controlNumber.format(number(item.state.exposure))} EV</span><span>Temperatur ${controlNumber.format(number(item.state.warmth))}</span><span>Farvetone ${controlNumber.format(number(item.state.tint))}</span></p>
        <p class="room-hint">Farvebalancen måles i udvalgte mellemtoner. Positive tal peger mod varmt eller grønt. Motiver kan have naturlige forskelle.</p>
      </section>`;
  }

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

  async function makePlan(batch, ctx, reportProgress) {
    const config = copy(batch.config);
    const reference = ctx.assets.find((asset) => asset.id === config.reference && !asset.deleted);
    if (!reference) throw new Error('Vælg et referencefoto.');
    const targets = ctx.assets.filter((asset) => config.chosen.includes(asset.id) && !asset.deleted);
    if (!targets.length) throw new Error('Vælg mindst ét billede til serien.');
    const refStyle = ctx.settings(reference);
    const finishedReference = await ctx.render(reference, refStyle, previewOptions);
    const target = await Optics.inspect(finishedReference.blob);
    const referenceMetrics = batchMetrics(target);
    const items = [];
    const previews = new Map();
    for (const [index, asset] of targets.entries()) {
      reportProgress(index + 1, targets.length);
      const current = ctx.settings(asset);
      const isReference = asset.id === reference.id;
      const result = isReference
        ? { state: copy(refStyle), notes: [] }
        : matchState(current, refStyle, await ctx.inspect(asset), target, config.styles, config.match);
      const preview = isReference ? finishedReference : await ctx.render(asset, result.state, previewOptions);
      const proposal = isReference ? referenceMetrics : batchMetrics(await Optics.inspect(preview.blob));
      let before = proposal;
      if (!isReference && JSON.stringify(current) !== JSON.stringify(result.state)) {
        const currentPreview = await ctx.render(asset, current, previewOptions);
        before = batchMetrics(await Optics.inspect(currentPreview.blob));
      }
      previews.set(asset.id, preview.blob);
      const extension = config.format;
      const suffix = String(index + 1).padStart(Math.max(2, String(targets.length).length), '0');
      items.push({
        id: asset.id, label: asset.name, filename: `${filename(config.prefix)}-${suffix}.${extension}`,
        state: result.state, notes: result.notes, include: result.notes.length === 0,
        measurements: { before, proposal }, isReference,
      });
    }
    const plan = { id: uuid(), status: 'ready', items, format: config.format, quality: config.quality, prefix: filename(config.prefix), reference: reference.name, referenceMetrics };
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
    let reviewId = '';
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
            const image = await ctx.render(asset, item.state, previewOptions);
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
      const review = plan?.items.find((item) => item.id === reviewId);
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
            ${busy ? '<p class="room-hint" data-batch-progress role="status">Måler reference…</p>' : ''}
          </section>` : '<p class="room-section">Importér billeder i Bibliotek for at klargøre en serie.</p>'}
          ${plan ? `
          <section class="room-section" aria-label="Kontaktark og kø">
            <h3>Kontaktark</h3><p class="room-hint">Reference: ${safe(plan.reference)}. Forhåndsvisninger viser serierettelser. Gennemgå markerede afvigere og vælg dem til enkeltvis.</p>
            ${measurementPanel(plan, review)}
            <div class="room-contact">${plan.items.map((item) => {
              const asset = assets.find((entry) => entry.id === item.id);
              const expanded = reviewId === item.id;
              return `<article class="room-frame batch-plan-frame${item.notes.length ? ' room-outlier' : ''}">
                <label class="room-check batch-frame-selection">${asset ? previewImage(asset, queue?.previews.get(item.id), true) : '<div class="room-no-thumbnail"></div>'}
                  <span><input type="checkbox" data-approve="${safe(item.id)}"${item.include ? ' checked' : ''}${engaged || done.has(item.id) || !asset ? ' disabled' : ''}>${safe(item.label)}</span>
                </label>
                ${item.notes.length ? `<strong>${safe(item.notes.join(' · '))}</strong>` : ''}
                <small>${safe(item.filename)} · ${item.state.exposure >= 0 ? '+' : ''}${number(item.state.exposure).toLocaleString('da-DK')} EV</small>
                ${item.measurements && plan.referenceMetrics ? `<button type="button" data-batch-review="${safe(item.id)}" aria-label="${expanded ? 'Skjul' : 'Vis'} målinger for ${safe(item.label)}" aria-expanded="${expanded}"${expanded ? ' aria-controls="batch-measurements"' : ''}>${expanded ? 'Skjul målinger' : 'Vis målinger'}</button>` : ''}
                ${done.has(item.id) ? '<small class="room-success">Eksporteret</small>' : ''}
                ${queue?.current === item.id ? '<small role="status">Behandles…</small>' : ''}
              </article>`;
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
      const reviewButton = event.target.closest('[data-batch-review], [data-batch-close-review]');
      if (reviewButton && container.contains(reviewButton)) {
        const requestedId = reviewButton.dataset.batchReview;
        const previousId = reviewId;
        reviewId = requestedId && requestedId !== reviewId ? requestedId : '';
        draw();
        if (reviewId) container.querySelector('#batch-measurements-title')?.focus();
        else Array.from(container.querySelectorAll('[data-batch-review]'))
          .find((button) => button.dataset.batchReview === previousId)?.focus();
        return;
      }
      const key = event.target.closest('[data-action]')?.dataset.action;
      if (!key || !container.contains(event.target)) return;
      const plan = batch.plan;
      try {
        if (key === 'analyse') {
          busy = true;
          draw();
          batch.plan = await makePlan(batch, ctx, (index, total) => {
            const progress = container.querySelector('[data-batch-progress]');
            if (progress) progress.textContent = `Måler billede ${index} af ${total}…`;
          });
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
          reviewId = '';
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
      if (dataset.approve || dataset.batch === 'format') {
        draw();
        if (dataset.approve) Array.from(container.querySelectorAll('[data-approve]'))
          .find((checkbox) => checkbox.dataset.approve === dataset.approve)?.focus();
      }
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
    'bookportrait': { title: 'Bog · 180 × 240 mm', w: 180, h: 240 },
    'square': { title: 'Kvadrat · 200 × 200 mm', w: 200, h: 200 },
  };
  const designModes = {
    book: { title: 'Fotobog', description: 'Rolige billedsider med plads til billedtekster.', format: 'book', structure: 'story', template: 'caption', color: '#f5f0e5' },
    scrapbook: { title: 'Scrapbog', description: 'Collager med overlappende fotos, papir og noter.', format: 'square', structure: 'memory', template: 'scrap-collage', color: '#eadcc6' },
    poster: { title: 'Plakat', description: 'Én side til et foto, en tekst eller en komposition.', format: 'a4p', structure: 'poster-photo', template: 'cover', color: '#efebdf' },
  };
  const structures = {
    book: [['story', 'Forside, billedsider og bagside'], ['pairs', 'Forside og to fotos pr. billedside'], ['blank', 'Tomme sider']],
    scrapbook: [['memory', 'Forside, collager og notesider'], ['collages', 'Collage på hver side'], ['blank', 'Tomme sider']],
    poster: [['poster-photo', 'Foto og titel'], ['blank', 'Tom side']],
  };
  const templates = {
    book: [['cover', 'Forside'], ['caption', 'Foto og billedtekst'], ['pair', 'To fotos med billedtekster'], ['full', 'Foto til kant'], ['back', 'Bagside']],
    scrapbook: [['scrap-cover', 'Forside med papir og foto'], ['scrap-collage', 'Overlappende fotocollage'], ['scrap-note', 'Foto med notekort'], ['full', 'Foto til kant']],
    poster: [['cover', 'Foto og titel'], ['caption', 'Foto og billedtekst'], ['full', 'Foto til kant']],
  };
  const placementNames = { center: 'Midt i feltet', top: 'Mod toppen', bottom: 'Mod bunden', left: 'Mod venstre', right: 'Mod højre' };
  const placementFactors = { center: [.5, .5], top: [.5, 0], bottom: [.5, 1], left: [0, .5], right: [1, .5] };
  const fonts = { serif: 'Georgia, serif', sans: 'Segoe UI, sans-serif', mono: 'Consolas, monospace' };
  const kinds = { text: 'Tekst', rect: 'Rektangel', ellipse: 'Ellipse', photo: 'Foto' };
  const designActions = {
    pdf: 'Almindelig PDF', proof: 'Prøveark · PNG', png: 'Aktiv side · PNG',
    'print-pdf': 'Tryk-PDF · 300 ppi', print: 'Aktiv side · 300 ppi PNG', 'print-zip': 'Alle sider · 300 ppi PNG (ZIP)',
  };
  const firstPage = (mode = 'poster') => ({ id: uuid(), background: designModes[mode].color, layers: [] });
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

  function templateLayers(template, layout, nextAsset) {
    const photo = (x, y, w, h, turn = 0) => ({
      ...layerBase('photo'), x, y, w, h, turn, assetId: nextAsset() || '',
      fit: layout.defaultFit || 'cover', placement: layout.defaultPlacement || 'center',
    });
    const text = (value, x, y, w, h, size, opts = {}) => ({
      ...layerBase('text'), text: value, x, y, w, h, size, font: 'serif', align: 'left', ...opts,
    });
    const shape = (x, y, w, h, color, turn = 0, opacity = 1) => ({
      ...layerBase('rect'), x, y, w, h, color, turn, opacity,
    });
    const caption = (x, y, w) => text('', x, y, w, .12, 3.8, { font: 'sans', placeholder: 'Billedtekst' });
    switch (template) {
      case 'cover':
        return [photo(.08, .08, .84, .66), text(layout.name, .08, .79, .84, .16, 6.4)];
      case 'caption':
        return [photo(.10, .09, .80, .62), caption(.10, .76, .80)];
      case 'pair':
        return [photo(.07, .13, .40, .57), photo(.53, .13, .40, .57), caption(.07, .75, .40), caption(.53, .75, .40)];
      case 'full':
        return [photo(0, 0, 1, 1)];
      case 'back':
        return [text(layout.name, .11, .77, .77, .16, 4.2, { color: '#544f49' })];
      case 'scrap-cover':
        return [
          shape(.13, .14, .74, .57, '#fbf4e3', -6), photo(.16, .17, .68, .51, -6),
          shape(.33, .13, .31, .06, '#cf9d68', 4, .82),
          text(layout.name, .14, .77, .74, .17, 7.2, { align: 'center', color: '#583a2e' }),
        ];
      case 'scrap-collage':
        return [
          shape(.08, .16, .54, .53, '#fff8e7', -7), photo(.103, .188, .494, .466, -7),
          shape(.43, .32, .48, .47, '#fff8e7', 8), photo(.452, .347, .436, .409, 8),
          shape(.33, .80, .51, .12, '#a54636', -3, .92),
          text('Et lille øjeblik', .35, .826, .47, .07, 4.0, { align: 'center', color: '#fff8ea', turn: -3 }),
        ];
      case 'scrap-note':
        return [
          shape(.09, .13, .53, .62, '#fff8e7', -5), photo(.115, .16, .48, .55, -5),
          shape(.50, .47, .42, .39, '#eab999', 5), shape(.60, .45, .22, .05, '#e7cc88', -5, .85),
          text('', .55, .54, .33, .24, 4.2, { turn: 5, color: '#593b32', placeholder: 'Skriv et minde' }),
        ];
      default:
        return [];
    }
  }

  function pageTemplate(mode, structure, index, count) {
    if (structure === 'blank') return '';
    if (mode === 'poster') return 'cover';
    if (mode === 'book') {
      if (index === 0) return 'cover';
      if (structure === 'story' && count >= 3 && index === count - 1) return 'back';
      return structure === 'pairs' ? 'pair' : 'caption';
    }
    if (structure === 'collages') return 'scrap-collage';
    if (index === 0) return 'scrap-cover';
    return index % 2 ? 'scrap-collage' : 'scrap-note';
  }

  function turnLayer(context, turns, x, y, w, h) {
    if (!turns) return;
    const centerX = x + w / 2;
    const centerY = y + h / 2;
    context.translate(centerX, centerY);
    context.rotate(turns * Math.PI / 180);
    context.translate(-centerX, -centerY);
  }

  function drawCover(context, image, x, y, w, h, fit, placement, margins) {
    const scale = fit === 'inside'
      ? Math.min(w / image.width, h / image.height)
      : Math.max(w / image.width, h / image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    context.save();
    context.beginPath();
    const minX = x - margins.left;
    const minY = y - margins.top;
    const maxX = x + w + margins.right;
    const maxY = y + h + margins.bottom;
    context.rect(minX, minY, maxX - minX, maxY - minY);
    context.clip();
    const [left, top] = placementFactors[placement] || placementFactors.center;
    const imageX = x + (w - width) * left;
    const imageY = y + (h - height) * top;
    if (fit !== 'inside' && Object.values(margins).some(Boolean)) {
      // Keep the trim composition fixed. Extend only the image edges the source cannot cover.
      const segments = (origin, size, sourceSize, min, max) => {
        const parts = [[0, sourceSize, origin, size]];
        if (origin > min) parts.push([0, 1, min, origin - min]);
        if (origin + size < max) parts.push([sourceSize - 1, 1, origin + size, max - origin - size]);
        return parts;
      };
      for (const [sx, sw, dx, dw] of segments(imageX, width, image.width, minX, maxX)) {
        for (const [sy, sh, dy, dh] of segments(imageY, height, image.height, minY, maxY)) {
          context.drawImage(image, sx, sy, sw, sh, dx, dy, dw, dh);
        }
      }
    } else {
      context.drawImage(image, imageX, imageY, width, height);
    }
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
      turnLayer(context, layer.turn, x, y, width, height);
      const left = !layer.turn && layer.x <= .001 ? bleed : 0;
      const top = !layer.turn && layer.y <= .001 ? bleed : 0;
      const right = !layer.turn && layer.x + layer.w >= .999 ? bleed : 0;
      const bottom = !layer.turn && layer.y + layer.h >= .999 ? bleed : 0;
      if (layer.type === 'rect') context.fillRect(x - left, y - top, width + left + right, height + top + bottom);
      if (layer.type === 'ellipse') {
        context.beginPath();
        context.ellipse(x + width / 2, y + height / 2, width / 2, height / 2, 0, 0, 2 * Math.PI);
        context.fill();
      }
      if (layer.type === 'text') {
        context.font = `${h * layer.size / 100}px ${fonts[layer.font] || fonts.serif}`;
        const text = layer.text || (cache ? layer.placeholder : '');
        if (text) drawText(context, { ...layer, text }, x, y, width, height, h);
      }
      if (layer.type === 'photo') {
        const asset = designSource(ctx, layer);
        if (!asset && layer.assetId && !cache) throw new Error('Et foto i layoutet mangler. Gendan det i biblioteket, vælg et andet foto eller tøm feltet.');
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
          drawCover(context, image, x, y, width, height, layer.fit, layer.placement, { left, top, right, bottom });
          if (!cache) image.close();
        } else if (cache) {
          context.fillStyle = '#c6bcad';
          context.fillRect(x, y, width, height);
          context.fillStyle = '#423833';
          context.font = `${Math.max(11, h * .022)}px Segoe UI`;
          context.textAlign = 'center';
          context.textBaseline = 'middle';
          context.fillText(layer.assetId ? 'Foto mangler' : 'Tomt billedfelt', x + width / 2, y + height / 2, width * .92);
        }
      }
      context.restore();
    }
    const selectedLayer = page.layers.find((layer) => layer.id === selected);
    if (selectedLayer) {
      const edges = [selectedLayer.x * w, selectedLayer.y * h, selectedLayer.w * w, selectedLayer.h * h];
      turnLayer(context, selectedLayer.turn, ...edges);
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

  function pagePdf(pages, format, printBleed = null) {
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
    const bleedMm = printBleed ?? 0;
    const width = mm(format.w + bleedMm * 2);
    const height = mm(format.h + bleedMm * 2);
    const boxes = printBleed === null ? ''
      : ` /BleedBox [0 0 ${width} ${height}] /TrimBox [${mm(bleedMm)} ${mm(bleedMm)} ${mm(format.w + bleedMm)} ${mm(format.h + bleedMm)}]`;
    push('%PDF-1.4\n%Bisses Ai Studio\n');
    object(1, '<< /Type /Catalog /Pages 2 0 R >>');
    object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, index) => `${3 + index * 3} 0 R`).join(' ')}] >>`);
    pages.forEach(({ blob, width: pxW, height: pxH }, index) => {
      const id = 3 + index * 3;
      object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}]${boxes} /Resources << /XObject << /Img ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>`);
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
    const side = Math.max(0, layout.pages.findIndex((page) => page.id === layout.pageId)) + 1;
    const pages = type === 'png' || type === 'print' ? [layout.pages[side - 1]] : layout.pages;
    const isPrint = ['print', 'print-pdf', 'print-zip'].includes(type);
    const isPdf = type === 'pdf' || type === 'print-pdf';
    const format = paper[layout.format];
    const exportPpi = isPrint ? 300 : type === 'proof' ? 65 : 144;
    const bleedMm = isPrint ? (layout.bleedMm ?? 3) : 0;
    const { width, height, bleed } = dimensions(layout, exportPpi, bleedMm);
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
        const pageBlob = await toBlob(canvas, isPdf ? 'image/jpeg' : 'image/png', isPrint ? .97 : .94);
        const blob = isPrint && !isPdf ? await pngWithDpi(pageBlob, 300) : pageBlob;
        results.push({ blob, width, height });
      }
    }
    if (signal.aborted) return;
    const label = filename(layout.name);
    let file;
    if (type === 'proof') file = [await toBlob(sheet, 'image/png'), `${label}-prøveark.png`];
    if (type === 'pdf') file = [pagePdf(results, format), `${label}.pdf`];
    if (type === 'print-pdf') file = [pagePdf(results, format, bleedMm), `${label}-tryk-300ppi-rgb.pdf`];
    if (type === 'png') file = [results[0].blob, `${label}-side-${side}.png`];
    if (type === 'print') file = [results[0].blob, `${label}-side-${side}-300ppi.png`];
    if (type === 'print-zip') {
      progress(pages.length - 1, pages.length, 'Pakker trykfiler…');
      const records = results.map((page, index) => ({
        name: `Side-${String(index + 1).padStart(2, '0')}.png`,
        blob: page.blob,
      }));
      const details = [
        layout.name, `${pages.length} sider. Side-01 er første side.`,
        `Færdigformat ${format.w} × ${format.h} mm.`,
        `Udfald ${bleedMm} mm langs hver kant (${bleed} pixel afrundet pr. kant).`,
        `Leverede sider ${width} × ${height} pixel ved 300 ppi i sRGB.`,
        'Trim til færdigformatet ved at fjerne udfaldet fra alle fire kanter.',
      ].join('\n');
      records.push({ name: 'Trykoplysninger.txt', blob: new Blob([details], { type: 'text/plain;charset=utf-8' }) });
      file = [await zip(records), `${label}-tryksider-300ppi.zip`];
    }
    if (!signal.aborted) ctx.download(...file);
  }

  function designRoom(container, ctx) {
    const savedDesigns = ctx.project.rooms.savedDesigns ||= [];
    let layout = ctx.project.rooms.design || null;
    if (layout && !layout.id) layout.id = uuid();
    let layerId = '';
    let drag;
    let exportTask;
    let closePrint;
    let progress = '';
    let template = designModes[layout?.mode]?.template || 'cover';
    let paintId = 0;
    const startDraft = (mode = 'book') => ({
      mode, name: '', format: designModes[mode].format, structure: designModes[mode].structure,
      count: mode === 'poster' ? 1 : 4, source: 'library', fit: 'cover', placement: 'center',
    });
    let draft = layout ? null : startDraft();
    const imageCache = new Map();
    const activePage = () => layout.pages.find((entry) => entry.id === layout.pageId) || layout.pages[0];
    const activeLayer = () => activePage().layers.find((entry) => entry.id === layerId);
    const layerLabel = (layer) => layer.type === 'photo' ? designSource(ctx, layer)?.name || (layer.assetId ? 'Foto mangler' : 'Tomt billedfelt')
      : layer.type === 'text' ? layer.text.trim().slice(0, 28) || layer.placeholder || 'Tekst' : kinds[layer.type];
    const options = (entries, selected) => entries.map(([value, name]) =>
      `<option value="${safe(value)}"${value === selected ? ' selected' : ''}>${safe(name)}</option>`).join('');
    const paperOptions = (selected) => options(Object.entries(paper).map(([key, definition]) => [key, definition.title]), selected);
    const layoutTitle = (book) => `${book.name} · ${designModes[book.mode]?.title || 'Layout'}`;

    function openDesign(next) {
      if (layout && layout !== next) savedDesigns.push(layout);
      const saved = savedDesigns.indexOf(next);
      if (saved >= 0) savedDesigns.splice(saved, 1);
      layout = next;
      ctx.project.rooms.design = next;
      layerId = '';
      template = designModes[next.mode].template;
      draft = null;
      progress = '';
      ctx.save();
      draw();
      container.querySelector('[data-layout="name"]')?.focus();
    }

    function createDesign() {
      const { mode, format, structure, source, fit, placement } = draft;
      const count = mode === 'poster' ? 1 : clamp(integer(number(draft.count)), 2, 24);
      const name = draft.name.trim() || designModes[mode].title;
      const next = {
        id: uuid(), name, mode, format, structure, defaultFit: fit, defaultPlacement: placement,
        bleedMm: 3, pages: [], pageId: '',
      };
      const assets = source === 'library' ? ctx.assets.filter((asset) => !asset.deleted)
        : source === 'active' && ctx.active && !ctx.active.deleted ? [ctx.active] : [];
      let nextPhoto = 0;
      for (let index = 0; index < count; index++) {
        const page = firstPage(mode);
        const type = pageTemplate(mode, structure, index, count);
        page.layers = templateLayers(type, next, () => assets[nextPhoto++]?.id);
        if (type) page.template = type;
        next.pages.push(page);
      }
      next.pageId = next.pages[0].id;
      openDesign(next);
    }

    function renderStart() {
      const mode = designModes[draft.mode];
      const blank = draft.structure === 'blank';
      return `
        <div class="room-page design-room">
          <header class="room-heading"><div><p class="room-kicker">LAYOUT</p><h2>Bøger og design</h2><p>Vælg format og opbygning, før du placerer billeder og tekst.</p></div></header>
          <form class="room-section design-creation" data-book-create-form>
            <h3>Opret layout</h3>
            <div class="design-type-picker" role="group" aria-label="Produkttype">${Object.entries(designModes).map(([value, detail]) =>
              `<button type="button" data-book-mode="${value}" aria-pressed="${draft.mode === value}"><strong>${detail.title}</strong><span>${detail.description}</span></button>`).join('')}</div>
            <div class="design-creation-fields">
              <label>Titel<input name="title" data-book-create="name" value="${safe(draft.name)}" placeholder="${mode.title}" maxlength="100"></label>
              <label>Færdigformat<select data-book-create="format">${paperOptions(draft.format)}</select></label>
              <label>Opbygning<select data-book-create="structure">${options(structures[draft.mode], draft.structure)}</select></label>
              ${draft.mode === 'poster' ? '' : `<label>Antal sider<input type="number" min="2" max="24" step="1" value="${draft.count}" data-book-create="count" required></label>`}
              <label>Startbilleder<select data-book-create="source"${blank ? ' disabled' : ''}>${options([['library', 'Brug bibliotekets fotos i rækkefølge'], ['active', 'Brug det aktive foto i første felt'], ['empty', 'Lad billedfelterne stå tomme']], draft.source)}</select></label>
              <label>Tilpasning i felterne<select data-book-create="fit"${blank ? ' disabled' : ''}>${options([['cover', 'Fyld feltet'], ['inside', 'Vis hele fotoet']], draft.fit)}</select></label>
              <label>Placering i felterne<select data-book-create="placement"${blank ? ' disabled' : ''}>${options(Object.entries(placementNames), draft.placement)}</select></label>
            </div>
            <div class="room-actions"><button type="submit" class="room-primary" data-book-create-submit>Opret ${mode.title.toLocaleLowerCase('da-DK')}</button>
              ${layout ? '<button type="button" data-design="cancel-creation">Tilbage til åbent layout</button>' : ''}</div>
          </form>
        </div>`;
    }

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
      if (draft) { container.innerHTML = renderStart(); return; }
      const current = activePage();
      const layer = activeLayer();
      const mode = designModes[layout.mode];
      const format = paper[layout.format];
      const preview = dimensions(layout, 66, 0);
      const hasActive = ctx.active && !ctx.active.deleted;
      const disabled = exportTask ? ' disabled' : '';
      const allowMore = layout.mode !== 'poster' && layout.pages.length < 24;
      const pageIndex = layout.pages.indexOf(current);
      const bleedMm = layout.bleedMm ?? 3;
      const bleedOptions = [...new Set([0, 3, 5, bleedMm])].sort((a, b) => a - b);
      const layerInput = (key, title) => `<label>${title} (%) <input type="number" min="${key === 'w' || key === 'h' ? 1 : 0}" max="100" step="1" value="${integer(layer[key] * 100)}" data-layer="${key}"></label>`;
      container.innerHTML = `
        <div class="room-page design-room">
          <header class="room-heading"><div><p class="room-kicker">LAYOUT</p><h2>${mode.title}</h2><p>${mode.description}</p></div>
            <div class="room-actions"><button type="button" data-design="new-layout"${disabled}>Nyt layout</button>
              <button type="button" class="room-primary" data-design="print"${disabled}>Print &amp; Publishing Studio</button></div>
          </header>
          <div class="room-section design-format">
            <label>Titel<input data-layout="name" value="${safe(layout.name)}" maxlength="100"></label>
            <label>Færdigformat<select data-layout="format">${paperOptions(layout.format)}</select></label>
            ${savedDesigns.length ? `<label>Layout i projektet<select data-layout="design-id"${disabled}>${options([[layout.id, layoutTitle(layout)], ...savedDesigns.map((design) => [design.id, layoutTitle(design)])], layout.id)}</select></label>` : ''}
          </div>
          <div class="design-workspace">
            <div class="room-section design-stage">
              <canvas aria-label="Forhåndsvisning af side ${layout.pages.indexOf(current) + 1}" data-design-preview width="${preview.width}" height="${preview.height}" style="--page-ratio:${format.w / format.h}"></canvas>
              <div class="room-actions design-pages" aria-label="Sider">
                ${layout.pages.map((item, index) => `<button data-page="${item.id}" aria-pressed="${item.id === current.id}">Side ${index + 1}</button>`).join('')}
              </div>
              ${layout.mode !== 'poster' ? `<div class="room-actions design-pages" aria-label="Redigér sider">
                <button data-design="add-page"${allowMore ? '' : ' disabled'}>Tilføj tom side</button>
                <button data-design="duplicate-page"${allowMore ? '' : ' disabled'}>Duplikér side</button>
                <button data-design="page-earlier"${pageIndex > 0 ? '' : ' disabled'}>Flyt før</button>
                <button data-design="page-later"${pageIndex < layout.pages.length - 1 ? '' : ' disabled'}>Flyt efter</button>
                <button data-design="remove-page"${layout.pages.length === 1 ? ' disabled' : ''}>Fjern aktiv side</button>
              </div>` : ''}
            </div>
            <aside class="room-section design-panel" aria-label="Layout og lag">
              <label>Sidebaggrund<input type="color" value="${current.background}" data-layout="background"></label>
              <div class="room-row"><label>Sidelayout<select data-layout="template">${options(templates[layout.mode], template)}</select></label>
                <button data-design="template">Tilføj layout</button></div>
              ${layout.mode !== 'poster' ? `<p class="room-hint" data-design-page-summary>Side ${pageIndex + 1} af ${layout.pages.length}${current.template ? ` · ${safe(templates[layout.mode].find(([id]) => id === current.template)?.[1] || '')}` : ''}</p>` : ''}
              <h3>Lag</h3>
              <div class="room-actions">
                <button data-design="text">Tekst</button><button data-design="caption">Billedtekst</button><button data-design="rect">Rektangel</button><button data-design="ellipse">Ellipse</button>
                <button data-design="photo"${hasActive ? '' : ' disabled'}>Aktivt foto</button>
              </div>
              ${current.layers.length ? `<ol class="design-layers" aria-label="Lagstak">${current.layers.slice().reverse().map((entry) =>
                `<li><button data-layer-id="${entry.id}" aria-pressed="${entry.id === layerId}"><span>${safe(kinds[entry.type])}</span>${safe(layerLabel(entry))}</button></li>`).join('')}</ol>` : '<p class="room-hint">Siden er tom. Tilføj et lag eller et layout.</p>'}
              ${layer ? `
                <div class="room-actions"><button data-design="up"${current.layers.at(-1) === layer ? ' disabled' : ''}>Hæv</button>
                  <button data-design="down"${current.layers[0] === layer ? ' disabled' : ''}>Sænk</button><button data-design="remove-layer">Fjern lag</button></div>
                ${layer.type === 'text' ? `<label>Tekst<textarea data-layer="text" rows="3" maxlength="5000" placeholder="${safe(layer.placeholder)}">${safe(layer.text)}</textarea></label>
                  <div class="room-row"><label>Skrift<select data-layer="font">${Object.keys(fonts).map((font) => `<option value="${font}"${font === layer.font ? ' selected' : ''}>${fonts[font].split(',')[0]}</option>`).join('')}</select></label>
                  <label>Skriftstørrelse (%)<input type="number" min="1" max="25" step=".1" value="${layer.size}" data-layer="size"></label></div>
                  <label>Justering<select data-layer="align">${[['left', 'Venstre'], ['center', 'Midt'], ['right', 'Højre']].map(([value, name]) => `<option value="${value}"${value === layer.align ? ' selected' : ''}>${name}</option>`).join('')}</select></label>` : ''}
                ${layer.type !== 'photo' ? `<label>Farve<input type="color" data-layer="color" value="${layer.color}"></label>` : `
                  <label>Foto<select data-layer="assetId">${options([['', 'Tomt billedfelt'], ...(layer.assetId && !designSource(ctx, layer) ? [[layer.assetId, 'Foto mangler']] : []), ...ctx.assets.filter((asset) => !asset.deleted).map((asset) => [asset.id, asset.name])], layer.assetId || '')}</select></label>
                  <div class="room-row">
                    <label>Tilpasning<select data-layer="fit">${options([['cover', 'Fyld feltet'], ['inside', 'Vis hele fotoet']], layer.fit)}</select></label>
                    <label>Placering<select data-layer="placement">${options(Object.entries(placementNames), layer.placement || 'center')}</select></label>
                  </div>`}
                <div class="room-row design-geometry">${layerInput('x', 'X')}${layerInput('y', 'Y')}${layerInput('w', 'Bredde')}${layerInput('h', 'Højde')}${layerInput('opacity', 'Dækning')}
                  <label>Rotation (°)<input type="number" min="-180" max="180" step="1" value="${number(layer.turn)}" data-layer="turn"></label>
                </div>
              ` : ''}
            </aside>
          </div>
          <section class="room-section" aria-label="Eksportér layout"><h3>Eksport</h3>
            <div class="room-actions">${['pdf', 'proof', 'png'].map((id) =>
              `<button data-design-export="${id}"${disabled}>${designActions[id]}</button>`).join('')}
            </div>
            <p class="room-hint">Almindelig PDF samler siderne i RGB uden udfald. Prøvearket viser alle sider på ét ark.</p>
            <fieldset class="design-print"><legend>Til tryk</legend>
              <label>Udfald pr. kant<select data-layout="bleedMm"${disabled}>${bleedOptions.map((mm) => `<option value="${mm}"${mm === bleedMm ? ' selected' : ''}>${mm} mm</option>`).join('')}</select></label>
              <p class="room-hint" data-design-print-size>Færdigformat ${format.w} × ${format.h} mm · Fil med udfald ${format.w + bleedMm * 2} × ${format.h + bleedMm * 2} mm.</p>
              <div class="room-actions">${['print-pdf', 'print', 'print-zip'].map((id) =>
                `<button data-design-export="${id}"${disabled}>${designActions[id]}</button>`).join('')}
              </div>
              <p class="room-hint">Hurtig eksport af tryk-PDF og tryksider i RGB. Åbn Print &amp; Publishing Studio for sidekorrektur, trykkontrol og lokale CMYK-formater.</p>
            </fieldset>
            ${exportTask ? '<button data-design="cancel-export">Stop eksport</button>' : ''}
            <p role="status" data-design-status>${safe(progress)}</p>
          </section>
        </div>`;
      paintPreview();
    }

    function addLayer(type) {
      const layer = layerBase(type);
      if (type === 'text') Object.assign(layer, { text: '', placeholder: 'Din tekst', size: 5.2, font: 'serif', align: 'left', h: .15 });
      if (type === 'photo') Object.assign(layer, {
        assetId: ctx.active?.id || '', fit: layout.defaultFit || 'cover', placement: layout.defaultPlacement || 'center',
      });
      activePage().layers.push(layer);
      layerId = layer.id;
      return layer;
    }

    function addTemplate() {
      const current = activePage();
      let next = ctx.active?.id;
      const layers = templateLayers(template, layout, () => {
        const id = next;
        next = '';
        return id;
      });
      if (!current.layers.length) current.template = template;
      current.layers.push(...layers);
      layerId = layers.at(-1)?.id || '';
    }

    async function click(event) {
      const element = event.target.closest('button');
      if (!element || !container.contains(element)) return;
      const { bookMode, design, designExport: exportType, page: pageId, layerId: chosenLayer } = element.dataset;
      if (bookMode && draft) {
        draft = { ...startDraft(bookMode), name: draft.name };
        draw();
        container.querySelector(`[data-book-mode="${bookMode}"]`)?.focus();
        return;
      }
      if (!design && !exportType && !pageId && !chosenLayer) return;
      if (design === 'new-layout') {
        draft = startDraft(layout.mode);
        draw();
        container.querySelector('[data-book-create="name"]')?.focus();
        return;
      }
      if (design === 'cancel-creation') {
        draft = null;
        draw();
        container.querySelector('[data-design="new-layout"]')?.focus();
        return;
      }
      if (design === 'print') {
        if (!window.BissePrintStudio) { ctx.notify('Print Studio kunne ikke indlæses.', true); return; }
        closePrint = window.BissePrintStudio.open(layout, ctx, (saved) => {
          closePrint = null;
          if (saved) {
            draw();
            container.querySelector('[data-design="print"]')?.focus();
          }
        });
        return;
      }
      if (exportType && !exportTask) {
        exportTask = new AbortController();
        progress = 'Klargør sider…';
        draw();
        try {
          await designExport(copy(layout), exportType, ctx, exportTask.signal, (index, total, message) => {
            progress = message || `Eksporterer side ${index + 1} af ${total}…`;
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
      if (design === 'caption') Object.assign(addLayer('text'), {
        x: .10, y: .83, w: .80, h: .11, text: '', placeholder: 'Billedtekst', size: 3.8, font: 'sans',
      });
      if (design === 'template') addTemplate();
      if (design === 'add-page') {
        const next = firstPage(layout.mode);
        layout.pages.push(next);
        layout.pageId = next.id;
        layerId = '';
      }
      if (design === 'duplicate-page') {
        const next = copy(current);
        next.id = uuid();
        for (const layer of next.layers) layer.id = uuid();
        layout.pages.splice(layout.pages.indexOf(current) + 1, 0, next);
        layout.pageId = next.id;
        layerId = '';
      }
      if (design === 'page-earlier' || design === 'page-later') {
        const index = layout.pages.indexOf(current);
        const destination = index + (design === 'page-earlier' ? -1 : 1);
        layout.pages.splice(index, 1);
        layout.pages.splice(destination, 0, current);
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
      const layerAction = chosenLayer || kinds[design] || design === 'caption' || design === 'template';
      if (layerAction && layerId) container.querySelector(`[data-layer-id="${layerId}"]`)?.focus();
      if (pageId || ['add-page', 'duplicate-page', 'page-earlier', 'page-later', 'remove-page'].includes(design)) {
        container.querySelector(`[data-page="${activePage().id}"]`)?.focus();
      }
    }

    function change(event) {
      const { dataset, value } = event.target;
      if (dataset.bookCreate && draft) {
        draft[dataset.bookCreate] = value;
        if (dataset.bookCreate === 'structure') {
          draw();
          container.querySelector('[data-book-create="structure"]')?.focus();
        }
        return;
      }
      if (!dataset.layout && !dataset.layer) return;
      if (dataset.layout === 'template') { template = value; return; }
      if (dataset.layout === 'design-id') {
        const selected = savedDesigns.find((entry) => entry.id === value);
        if (selected) openDesign(selected);
        return;
      }
      if (dataset.layout === 'background') activePage().background = value;
      else if (dataset.layout === 'bleedMm') layout.bleedMm = Number(value);
      else if (dataset.layout) layout[dataset.layout] = value;
      if (dataset.layer) {
        const layer = activeLayer();
        if (!layer) return;
        if (['x', 'y', 'w', 'h', 'opacity'].includes(dataset.layer)) {
          layer[dataset.layer] = clamp(number(value) / 100, ['w', 'h'].includes(dataset.layer) ? .01 : 0, 1);
        } else if (dataset.layer === 'turn') {
          layer.turn = clamp(number(value), -180, 180);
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

    function submit(event) {
      if (!draft || !event.target.matches('[data-book-create-form]')) return;
      event.preventDefault();
      for (const field of event.target.querySelectorAll('[data-book-create]:not(:disabled)')) {
        draft[field.dataset.bookCreate] = field.value;
      }
      createDesign();
    }

    function point(event) {
      const bounds = event.target.getBoundingClientRect();
      return { x: (event.clientX - bounds.left) / bounds.width, y: (event.clientY - bounds.top) / bounds.height };
    }
    function pointer(event) {
      if (!event.target.matches('[data-design-preview]')) return;
      const p = point(event);
      if (event.type === 'pointerdown') {
        const ratio = event.target.width / event.target.height;
        const found = activePage().layers.slice().reverse().find((layer) => {
          const dx = (p.x - layer.x - layer.w / 2) * ratio;
          const dy = p.y - layer.y - layer.h / 2;
          const angle = number(layer.turn) * Math.PI / 180;
          const x = Math.cos(angle) * dx + Math.sin(angle) * dy;
          const y = Math.cos(angle) * dy - Math.sin(angle) * dx;
          return Math.abs(x) <= layer.w * ratio / 2 && Math.abs(y) <= layer.h / 2;
        });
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
      closePrint?.();
      container.removeEventListener('click', click);
      container.removeEventListener('change', change);
      container.removeEventListener('submit', submit);
      for (const type of pointerTypes) container.removeEventListener(type, pointer);
      for (const promise of imageCache.values()) promise.then((image) => image.close()).catch(() => {});
    } });
    container.addEventListener('click', click);
    container.addEventListener('change', change);
    container.addEventListener('submit', submit);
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
