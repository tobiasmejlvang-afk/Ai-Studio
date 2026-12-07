(() => {
  'use strict';

  const workerURL = new URL('studio-worker.js', document.currentScript.src);
  const toolGlyphs = {
    lasso: '<ellipse cx="11" cy="9" rx="8" ry="6"/><path d="M7 14c-2 1-2.7 3.1-1.3 4.1 1.7 1.1 3.2-1.2 1.4-2.4M7.6 17.1c2.4 4.4 8.9 5.3 12 1"/>',
    shadow: '<circle cx="12" cy="12" r="6"/><path d="M12 6a6 6 0 0 0 0 12Z" fill="currentColor"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.8 4.8l1.4 1.4m11.6 11.6 1.4 1.4"/>',
    reflection: '<path d="M3 15h18M7 12l4-8 3 8M7.5 18l3.5 3 2.5-3M18 2v5m-2.5-2.5h5"/>'
  };
  const icon = name => toolGlyphs[name] ? '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + toolGlyphs[name] + '</svg>' : '<svg class="icon" aria-hidden="true" focusable="false"><use href="#i-' + name + '"/></svg>';
  const button = (id, label, glyph = '') => '<button type="button" data-st="' + id + '">' +
    (glyph ? icon(glyph) : '') + label + '</button>';
  const modeButton = (id, label, glyph) => button(id, label, glyph).replace('<button ', '<button class="st-mode" ');
  const modes = {lasso: 'Lasso', shadow: 'Fjern skygger', reflection: 'Fjern refleksioner'};
  const makeCanvas = (width, height) => Object.assign(document.createElement('canvas'), {width, height});
  const ctx = canvas => canvas.getContext('2d', {willReadFrequently: true});
  const pixels = canvas => ctx(canvas).getImageData(0, 0, canvas.width, canvas.height);

  function alphaBytes(maskCanvas) {
    const rgba = pixels(maskCanvas).data;
    const bytes = new Uint8Array(rgba.length / 4);
    for (let i = 0; i < bytes.length; i++) bytes[i] = rgba[i * 4 + 3];
    return bytes;
  }

  function alphaCanvas(mask, width, height) {
    const result = makeCanvas(width, height);
    const plane = new ImageData(width, height);
    plane.data.fill(255);
    for (let i = 0; i < mask.length; i++) plane.data[i * 4 + 3] = mask[i];
    ctx(result).putImageData(plane, 0, 0);
    return result;
  }

  function drawPath(context, points, width, height) {
    context.beginPath();
    points.forEach(([x, y], i) => {
      if (i) context.lineTo(x * width, y * height);
      else context.moveTo(x * width, y * height);
    });
    context.closePath();
  }

  function renderMask(steps, width, height) {
    const canvas = makeCanvas(width, height);
    const context = ctx(canvas);
    context.fillStyle = '#fff';
    let start = steps.length - 1;
    while (start > 0 && steps[start].op !== 'replace') start--;
    for (const step of steps.slice(Math.max(0, start))) {
      if (step.op === 'replace') context.clearRect(0, 0, width, height);
      context.globalCompositeOperation = step.op === 'subtract' ? 'destination-out' : 'source-over';
      if (step.points) {
        drawPath(context, step.points, width, height);
        context.fill('evenodd');
      } else if (step.bitmap) {
        context.drawImage(step.bitmap, 0, 0, width, height);
      }
    }
    context.globalCompositeOperation = 'source-over';
    return canvas;
  }

  function maskedImage(source, mask, effect) {
    const out = makeCanvas(source.width, source.height);
    const context = ctx(out);
    context.drawImage(source, 0, 0);
    context.globalCompositeOperation = effect === 'keep' ? 'destination-in' : 'destination-out';
    context.drawImage(mask, 0, 0);
    context.globalCompositeOperation = 'source-over';
    return out;
  }

  function tintMask(maskCanvas, alpha) {
    const {width, height} = maskCanvas;
    const plane = new ImageData(width, height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x, m = alpha[i];
        if (!m) continue;
        const boundary = m >= 96 && (x === 0 || y === 0 || x === width - 1 || y === height - 1 ||
          Math.min(alpha[i - 1], alpha[i + 1], alpha[i - width], alpha[i + width]) < 96);
        plane.data[i * 4] = boundary ? 255 : 69;
        plane.data[i * 4 + 1] = boundary ? 255 : 211;
        plane.data[i * 4 + 2] = boundary ? 255 : 191;
        plane.data[i * 4 + 3] = boundary ? 235 : Math.round(m * .26);
      }
    }
    const tint = makeCanvas(width, height);
    ctx(tint).putImageData(plane, 0, 0);
    return tint;
  }

  // Read narrow strips, so trimming a high-resolution PNG needs no full-size RGBA copy.
  function trimToContent(canvas) {
    const {width, height} = canvas, context = ctx(canvas);
    let left = width, top = height, right = -1, bottom = -1;
    for (let y = 0; y < height; y += 48) {
      const rows = Math.min(48, height - y);
      const strip = context.getImageData(0, y, width, rows).data;
      for (let r = 0; r < rows; r++) {
        for (let x = 0; x < width; x++) {
          if (!strip[4 * (r * width + x) + 3]) continue;
          if (x < left) left = x;
          if (x > right) right = x;
          if (y + r < top) top = y + r;
          bottom = y + r;
        }
      }
    }
    if (right < left) throw Error('Markeringen indeholder ingen synlige billedpunkter.');
    if (!left && !top && right + 1 === width && bottom + 1 === height) return canvas;
    const out = makeCanvas(right - left + 1, bottom - top + 1);
    ctx(out).drawImage(canvas, left, top, out.width, out.height, 0, 0, out.width, out.height);
    return out;
  }

  function localProcessor(image) {
    let plan, mask;
    return {
      close() {},
      async run(type, job) {
        if (type === 'select') return {...window.StudioSelection.select(image, job.mask), method: 'edges'};
        if (type === 'analyze') {
          mask = job.mask;
          plan = window.StudioRetouch.analyze(image, {mode: job.mode, mask});
        }
        if (!plan?.detected) return {detected: false};
        if (type === 'repairMask') return {mask: window.StudioRetouch.repairMask(plan)};
        const target = type === 'apply' ? job.image : image;
        const options = {strength: job.strength, mask: type === 'apply' ? job.mask : mask};
        return {detected: true, pixels: window.StudioRetouch.apply(target, plan, options).data};
      }
    };
  }

  function backgroundProcessor() {
    const worker = new Worker(workerURL);
    const pending = new Map();
    let next = 0, failure = null;
    function stop(error) {
      failure = error;
      worker.terminate();
      for (const entry of pending.values()) entry.reject(error);
      pending.clear();
    }
    worker.onmessage = ({data}) => {
      const entry = pending.get(data.id);
      if (!entry) return;
      pending.delete(data.id);
      if (data.error) entry.reject(Error(data.error));
      else entry.resolve(data.result);
    };
    worker.onerror = () => stop(Error('Billedbehandlingen kunne ikke starte. Luk værktøjskassen, og åbn den igen.'));
    worker.onmessageerror = worker.onerror;
    return {
      close() { stop(Error('Værktøjskassen er lukket.')); },
      run(type, data, buffers = []) {
        if (failure) return Promise.reject(failure);
        const id = ++next;
        return new Promise((resolve, reject) => {
          pending.set(id, {resolve, reject});
          try { worker.postMessage({id, type, ...data}, buffers); }
          catch (error) { pending.delete(id); reject(error); }
        });
      }
    };
  }

  function mount(adapter) {
    const previous = document.querySelector('#studio-tools-open');
    if (previous) return previous.studioTools;
    const anchor = adapter.anchor || document.querySelector('.view-actions');
    if (!anchor) throw Error('Værktøjslinjen mangler.');
    const launcher = document.createElement('button');
    launcher.id = 'studio-tools-open';
    launcher.type = 'button';
    launcher.setAttribute('aria-haspopup', 'dialog');
    launcher.setAttribute('aria-controls', 'studio-tools-dialog');
    launcher.innerHTML = icon('select') + '<span>Værktøjskasse</span>';
    anchor.prepend(launcher);

    const dialog = document.createElement('dialog');
    dialog.id = 'studio-tools-dialog';
    dialog.setAttribute('aria-labelledby', 'st-heading');
    dialog.innerHTML = `
      <header class="st-bar">
        <div class="st-title">${icon('select')}<h2 id="st-heading">Værktøjskasse</h2></div>
        <button type="button" data-st="close" aria-label="Luk værktøjskassen" title="Luk (Esc)">${icon('close')}</button>
      </header>
      <nav class="st-modes" aria-label="Fotoværktøjer">
        ${modeButton('lasso','Lasso','lasso')}${modeButton('shadow','Fjern skygger','shadow')}${modeButton('reflection','Fjern refleksioner','reflection')}
      </nav>
      <div class="st-empty" id="st-empty" hidden>Importér eller vælg et billede for at bruge fotoværktøjerne.</div>
      <div class="st-grid" id="st-work" hidden>
        <div class="st-sheet">
          <div class="st-canvas-wrap" id="st-stage"><canvas id="st-image" role="img" aria-label="Forhåndsvisning. Tegn en lasso med finger, pen eller mus."></canvas></div>
          <div class="st-caption"><output id="st-size"></output>${button('compare','Vis før','compare')}</div>
        </div>
        <aside class="st-side">
          <section id="st-select-panel" aria-label="Markér motiv">
            <h3>Markér motiv</h3><p>Tegn en lasso om motivet, eller brug automatisk motivmarkering. En løs lasso hjælper modellen med at finde det rigtige motiv.</p>
            ${button('auto','Markér motiv automatisk','ai')}
            <div class="st-segments" role="group" aria-label="Lassotilstand">
              ${button('replace','Ny lasso')}${button('add','Tilføj')}${button('subtract','Træk fra')}
            </div>
            <div class="st-actions">${button('back','Fortryd streg','undo')}${button('clear','Ryd')}</div>
          </section>
          <section id="st-cut-panel" aria-label="Brug markeringen">
            <h3>Brug markeringen</h3>
            <div class="st-actions">${button('keep','Isolér motiv','mask')}${button('remove','Fjern det markerede','eraser')}${button('export','Klip ud som PNG','export')}</div>
            <details id="st-layer-tools" hidden>
              <summary>Placér på et andet billede</summary>
              <p id="st-layer-empty" hidden>Importér også det billede, motivet skal placeres på.</p>
              <div id="st-layer-fields">
                <label for="st-layer-target">Vælg baggrundsbillede</label>
                <select id="st-layer-target"></select>
                ${button('layer','Placér som objektlag','plus')}
              </div>
            </details>
          </section>
          <section id="st-repair-panel" hidden>
            <h3 id="st-effect-title"></h3><p id="st-about"></p>
            <p id="st-area"></p>${button('analyze','Analysér igen','ai')}
            <div class="st-level"><label for="st-strength">Styrke <output id="st-level">100 %</output></label>
              <input id="st-strength" type="range" min="0" max="100" value="100" step="1">
            </div>
            <section id="st-model-option" hidden><p id="st-model-help"></p>
              ${button('model','Udfyld med lokal model','ai')}</section>
          </section>
        </aside>
      </div>
      <footer class="st-foot"><p role="status" aria-live="polite" id="st-status"></p>${button('apply','Gem som nyt billede','check')}</footer>
      <details id="st-quick" hidden><summary>Flere værktøjer i studiet</summary><div class="st-actions"></div></details>`;
    document.body.append(dialog);
    const q = id => dialog.querySelector('#st-' + id);
    const b = id => dialog.querySelector('[data-st="' + id + '"]');
    const image = q('image'), view = ctx(image);
    let session = null;
    const current = s => session === s && dialog.open;
    function status(message, error = false) {
      q('status').textContent = message;
      q('status').dataset.error = String(error);
    }
    function update(s) {
      if (!current(s)) return;
      const ready = Boolean(s.src);
      const locked = s.busy || Boolean(s.stroke);
      q('work').hidden = !ready;
      const lasso = s.mode === 'lasso';
      for (const key of Object.keys(modes)) {
        b(key).disabled = !ready || locked;
        b(key).setAttribute('aria-pressed', String(key === s.mode));
      }
      for (const key of ['replace','add','subtract']) {
        b(key).setAttribute('aria-pressed', String(s.op === key));
        b(key).disabled = locked || (key === 'subtract' && !s.hasMask);
      }
      for (const key of ['keep','remove']) {
        b(key).setAttribute('aria-pressed', String(s.effect === key));
        b(key).disabled = locked || !s.hasMask;
      }
      b('back').disabled = locked || !s.steps.length;
      b('clear').disabled = b('export').disabled = locked || !s.hasMask;
      q('layer-tools').hidden = !s.hasMask || !adapter.placeLayer;
      b('layer').disabled = locked || !s.hasMask || !q('layer-target').value;
      q('layer-target').disabled = locked;
      b('auto').disabled = b('analyze').disabled = locked || !s.processor;
      q('strength').disabled = locked || !s.detected;
      q('model-option').hidden = s.mode !== 'reflection' || !(s.hasMask || (s.detected && s.strength > 0)) || !adapter.openModel;
      q('model-help').textContent = s.hasMask
        ? 'MI-GAN på værtscomputeren kan udfylde din lassomarkering. Du kan se og rette masken før kørsel.'
        : 'MI-GAN på værtscomputeren kan udfylde området med refleksioner. Du kan se og rette masken, før du kører modellen.';
      b('model').disabled = locked;
      const result = lasso ? Boolean(s.effect) && s.hasMask : s.detected && s.strength > 0;
      b('apply').hidden = !ready;
      b('apply').disabled = locked || !result;
      b('compare').disabled = !ready || Boolean(s.stroke);
      b('compare').setAttribute('aria-pressed', String(s.compare));
      b('compare').innerHTML = icon('compare') + (s.compare ? 'Vis efter' : 'Vis før');
      b('close').disabled = s.saving;
      dialog.setAttribute('aria-busy', String(s.busy));
      q('cut-panel').hidden = q('select-panel').hidden = !lasso;
      q('repair-panel').hidden = lasso;
      image.classList.toggle('st-draw', lasso && !s.busy);
      q('area').textContent = s.hasMask ? 'Område · Kun din lassomarkering' : 'Område · Hele billedet';
      q('effect-title').textContent = s.mode === 'shadow' ? 'Skygger' : 'Refleksioner';
      q('about').textContent = s.mode === 'shadow'
        ? 'Analysen leder efter mørke områder, hvor farverne ligner omgivelserne. Brug lassoen til at afgrænse rettelsen.'
        : 'Rettelsen dæmper genskin og lyse reflekser. Brug lassoen til at afgrænse området.';
      q('level').textContent = q('strength').value + ' %';
      for (const el of q('quick').querySelectorAll('button')) el.disabled = s.saving;
    }

    function layout(s) {
      if (!current(s) || !s.preview) return;
      const scale = Math.min(q('stage').clientWidth / s.preview.width, q('stage').clientHeight / s.preview.height);
      image.style.width = Math.max(1, Math.floor(s.preview.width * scale)) + 'px';
      image.style.height = Math.max(1, Math.floor(s.preview.height * scale)) + 'px';
    }
    function paint(s) {
      if (!current(s) || !s.preview) return;
      view.clearRect(0, 0, image.width, image.height);
      const lasso = s.mode === 'lasso';
      const output = s.compare ? s.preview : (lasso ? s.cut : s.repaired) || s.preview;
      view.drawImage(output, 0, 0);
      if (!s.compare && lasso && !s.effect && s.tint) view.drawImage(s.tint, 0, 0);
      if (s.stroke) {
        drawPath(view, s.stroke.points, image.width, image.height);
        const d = Math.max(1, image.width / (image.clientWidth || image.width));
        view.lineWidth = 3 * d;
        view.strokeStyle = '#161616';
        view.stroke();
        view.lineWidth = 1.6 * d;
        view.setLineDash([6*d, 4*d]);
        view.strokeStyle = '#fff';
        view.stroke();
        view.setLineDash([]);
      }
    }
    function rebuild(s) {
      s.maskCanvas = renderMask(s.steps, image.width, image.height);
      s.mask = alphaBytes(s.maskCanvas);
      s.hasMask = s.mask.some(a => a > 0);
      if (!s.hasMask && s.op === 'subtract') s.op = 'replace';
      s.tint = s.hasMask ? tintMask(s.maskCanvas, s.mask) : null;
      s.effect = s.cut = s.repaired = null;
      s.detected = s.compare = false;
      update(s);
      paint(s);
    }

    async function task(s, message, fn) {
      if (!current(s) || s.busy) return;
      s.busy = true;
      status(message);
      update(s);
      try { await fn(); }
      catch (error) { if (current(s)) status(adapter.errorMessage?.(error) || error?.message || 'Handlingen mislykkedes.', true); }
      finally { if (current(s)) { s.saving = s.busy = false; update(s); } }
    }

    function reset() {
      if (!session) return;
      clearTimeout(session.previewTimer);
      session.processor?.close();
      session = null;
      view.clearRect(0, 0, image.width, image.height);
      image.width = image.height = 1;
    }
    function close() {
      if (session?.saving) return;
      reset();
      if (dialog.open) dialog.close();
      if (dialog.contains(document.activeElement)) launcher.focus({preventScroll:true});
    }

    async function open(initialMode = 'lasso') {
      if (dialog.open) return;
      const s = session = {
        mode: Object.hasOwn(modes, initialMode) ? initialMode : 'lasso', op: 'replace', steps: [],
        strength: 1, compare: false, busy: false, saving: false, detected: false, previewSerial: 0
      };
      q('empty').hidden = true;
      q('strength').value = '100';
      q('quick').open = false;
      q('layer-tools').open = false;
      const targets = adapter.layerTargets?.() || [];
      const target = q('layer-target');
      target.replaceChildren();
      if (targets.length > 1) target.add(new Option('Vælg billede …', ''));
      for (const item of targets) target.add(new Option(item.name, item.id));
      q('layer-empty').hidden = targets.length > 0;
      q('layer-fields').hidden = targets.length === 0;
      dialog.showModal();
      await task(s, 'Åbner billedet …', async () => {
        const source = await adapter.snapshot();
        if (!current(s)) return;
        if (!source || !source.width || !source.height) {
          q('empty').hidden = false;
          q('quick').open = true;
          status('');
          return;
        }
        const ratio = Math.min(1, 720 / Math.max(source.width, source.height));
        const w = Math.max(1, Math.round(source.width * ratio)), h = Math.max(1, Math.round(source.height * ratio));
        s.src = source;
        s.preview = makeCanvas(w, h);
        ctx(s.preview).drawImage(source, 0, 0, w, h);
        image.width = w;
        image.height = h;
        q('size').textContent = source.width + ' × ' + source.height + ' px';
        rebuild(s);
        layout(s);
        try {
          s.processor = backgroundProcessor();
          const preview = pixels(s.preview);
          await s.processor.run('init', {image: preview}, [preview.data.buffer]);
        } catch (error) {
          if (!current(s)) return;
          s.processor?.close();
          s.processor = window.StudioSelection && window.StudioRetouch ? localProcessor(pixels(s.preview)) : null;
          if (!s.processor) throw error;
        }
        if (current(s)) status('Tegn en lasso, eller vælg Markér motiv automatisk.');
      });
      if (current(s) && s.src && s.processor && s.mode !== 'lasso') await analyze(s);
    }

    function setRepair(s, result) {
      s.detected = result.detected;
      s.repaired = null;
      if (result.detected) {
        s.repaired = makeCanvas(image.width, image.height);
        ctx(s.repaired).putImageData(new ImageData(result.pixels, image.width, image.height), 0, 0);
      }
      paint(s);
      update(s);
    }
    async function analyze(s) {
      s.detected = false;
      s.repaired = null;
      s.compare = false;
      paint(s);
      await task(s, 'Analyserer lys og farver …', async () => {
        const result = await s.processor.run('analyze', {mode: s.mode, mask: s.hasMask ? s.mask : null, strength: s.strength});
        if (!current(s)) return;
        setRepair(s, result);
        const noun = s.mode === 'shadow' ? 'skygger' : 'reflekser';
        status(result.detected ? 'Forslaget er klar. Brug Vis før til at sammenligne.'
          : 'Ingen tydelige ' + noun + ' fundet. Prøv at tegne en lasso om området.');
      });
    }
    async function auto(s) {
      await task(s, 'Finder motivet på denne enhed …', async () => {
        const result = await s.processor.run('select', {mask: s.hasMask ? s.mask : null});
        if (!current(s)) return;
        if (!result.found) {
          status(s.hasMask ? 'Kanten kunne ikke bestemmes. Din markering er bevaret.' : 'Intet tydeligt motiv fundet. Tegn en løs lasso, og prøv den automatiske motivmarkering igen.');
          return;
        }
        s.steps.push({op: 'replace', bitmap: alphaCanvas(result.mask, image.width, image.height)});
        rebuild(s);
        status(result.method === 'model' ? 'Motiv markeret med lokal AI. Ret kanten med Tilføj eller Træk fra.'
          : 'Motivets kanter er fundet lokalt. Ret markeringen med Tilføj eller Træk fra.');
      });
    }

    function changeMode(s, mode) {
      if (s.busy || !s.src || s.stroke || s.mode === mode) return;
      clearTimeout(s.previewTimer);
      s.previewSerial++;
      s.mode = mode;
      s.compare = s.detected = false;
      s.cut = s.effect = s.repaired = null;
      update(s);
      paint(s);
      if (mode === 'lasso') status(s.hasMask ? 'Markeringen er klar.' : 'Tegn en lasso, eller vælg Markér motiv automatisk.');
      else if (s.processor) analyze(s);
      else status('Den lokale billedanalyse er utilgængelig.', true);
    }
    function changeStrength(s) {
      s.strength = Number(q('strength').value) / 100;
      const serial = ++s.previewSerial;
      s.compare = false;
      clearTimeout(s.previewTimer);
      update(s);
      s.previewTimer = setTimeout(async () => {
        try {
          const result = await s.processor.run('preview', {strength: s.strength});
          if (current(s) && s.previewSerial === serial) setRepair(s, result);
        } catch (error) { if (current(s) && s.previewSerial === serial) status(adapter.errorMessage?.(error) || error?.message || 'Forhåndsvisningen mislykkedes.', true); }
      }, 50);
    }

    async function apply(s) {
      if (b('apply').disabled || s.busy) return;
      s.saving = true;
      await task(s, 'Behandler billedet i fuld opløsning …', async () => {
        let result, label;
        if (s.mode === 'lasso') {
          result = maskedImage(s.src, renderMask(s.steps, s.src.width, s.src.height), s.effect);
          label = s.effect === 'keep' ? 'Isolér motiv' : 'Fjern det markerede';
        } else {
          const original = pixels(s.src);
          const mask = s.hasMask ? alphaBytes(renderMask(s.steps, original.width, original.height)) : null;
          const transfers = [original.data.buffer];
          if (mask) transfers.push(mask.buffer);
          const repaired = await s.processor.run('apply', {image: original, mask, strength: s.strength}, transfers);
          if (!current(s)) return;
          result = makeCanvas(s.src.width, s.src.height);
          ctx(result).putImageData(new ImageData(repaired.pixels, result.width, result.height), 0, 0);
          label = modes[s.mode];
        }
        const saved = await adapter.commit(result, label);
        if (saved === false) throw Error('Billedet har ændret sig. Luk værktøjskassen, og åbn billedet igen.');
        s.saving = false;
        close();
      });
    }

    async function cutoutPNG(s, maxSide = 0) {
      const mask = renderMask(s.steps, s.src.width, s.src.height);
      let cut = trimToContent(maskedImage(s.src, mask, 'keep'));
      const longest = Math.max(cut.width, cut.height);
      if (maxSide && longest > maxSide) {
        const scale = maxSide / longest;
        const smaller = makeCanvas(Math.max(1, Math.round(cut.width*scale)), Math.max(1, Math.round(cut.height*scale)));
        const graphics = ctx(smaller);
        graphics.imageSmoothingQuality = 'high';
        graphics.drawImage(cut, 0, 0, smaller.width, smaller.height);
        cut = smaller;
      }
      return new Promise((resolve, reject) => cut.toBlob(
        data => data ? resolve(data) : reject(Error('PNG-udklippet kunne ikke oprettes.')), 'image/png'));
    }

    async function placeOnPhoto(s) {
      const targetId = q('layer-target').value;
      if (!s.hasMask || !targetId) return;
      await task(s, 'Klargør motivet som objektlag …', async () => {
        s.saving = true;
        update(s);
        const blob = await cutoutPNG(s, 1200);
        if (!current(s)) return;
        const name = document.getElementById('asset-title')?.textContent || 'Motiv';
        await adapter.placeLayer(new File([blob], name + ' · udklip.png', {type:'image/png'}), targetId);
        s.saving = false;
        close();
        document.getElementById('studio-object-x')?.focus({preventScroll:true});
      });
    }

    async function exportCutout(s) {
      await task(s, 'Opretter et gennemsigtigt PNG-udklip …', async () => {
        const blob = await cutoutPNG(s);
        if (!current(s)) return;
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        const name = (document.querySelector('#asset-title')?.textContent || 'Bisse').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/\.[a-z\d]{1,6}$/i, '');
        link.href = url;
        link.download = (name.trim() || 'Bisse') + '-udklip.png';
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        status('PNG-udklippet er klar til download.');
      });
    }

    function samplePoint(event) {
      const rect = image.getBoundingClientRect();
      const unit = a => Math.max(0, Math.min(1, a));
      return [unit((event.clientX - rect.left) / rect.width), unit((event.clientY - rect.top) / rect.height)];
    }
    function appendPoints(s, event) {
      const samples = event.getCoalescedEvents?.() || [];
      for (const item of (samples.length ? [...samples, event] : [event])) {
        const point = samplePoint(item), previous = s.stroke.points.at(-1);
        if (previous && Math.abs(point[0] - previous[0]) * image.width < .35 &&
          Math.abs(point[1] - previous[1]) * image.height < .35) continue;
        s.stroke.points.push(point);
      }
    }
    // A drawn lasso must not start a native fling, which would consume the next tool tap.
    image.addEventListener('touchstart', event => {
      if (session?.mode === 'lasso') event.preventDefault();
    }, {passive: false});
    image.addEventListener('pointerdown', event => {
      const s = session;
      if (!s?.src || s.busy || s.mode !== 'lasso' || !event.isPrimary || event.button !== 0) return;
      if (s.stroke) {
        // Prefer an S Pen over a palm that touched the glass just before it.
        if (event.pointerType !== 'pen' || s.stroke.pointerType !== 'touch') return;
        const touchId = s.stroke.id;
        s.stroke = null;
        if (image.hasPointerCapture(touchId)) image.releasePointerCapture(touchId);
      }
      event.preventDefault();
      s.stroke = {id: event.pointerId, pointerType: event.pointerType, points: [samplePoint(event)], op: s.op};
      s.compare = false;
      s.effect = s.cut = null;
      image.setPointerCapture(event.pointerId);
      update(s);
      paint(s);
    });
    image.addEventListener('pointermove', event => {
      const s = session;
      if (!s?.stroke || s.stroke.id !== event.pointerId) return;
      appendPoints(s, event);
      paint(s);
    });
    function finish(event) {
      const s = session;
      if (!s?.stroke || s.stroke.id !== event.pointerId) return;
      const step = s.stroke;
      if (event.type === 'pointerup') appendPoints(s, event);
      s.stroke = null;
      if (image.hasPointerCapture(event.pointerId)) image.releasePointerCapture(event.pointerId);
      if (event.type !== 'pointerup' || step.points.length < 3) {
        status(event.type === 'pointerup' ? 'Tegn en lukket flade om dit motiv.' : 'Stregen blev afbrudt.');
        update(s);
        return paint(s);
      }
      s.steps.push({op: step.op, points: step.points});
      rebuild(s);
      status(s.hasMask ? 'Markeringen er klar. Finjustér kanten med automatisk motivmarkering, eller vælg en handling.'
        : 'Markeringen er tom.');
    }
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) image.addEventListener(name, finish);
    for (const mode of Object.keys(modes)) b(mode).addEventListener('click', () => changeMode(session, mode));
    for (const op of ['replace','add','subtract']) b(op).addEventListener('click', () => {
      session.op = op;
      session.compare = false;
      session.cut = session.effect = null;
      update(session);
      paint(session);
      status(({replace:'Tegn en ny lasso.', add:'Tegn om et område, der skal føjes til markeringen.', subtract:'Tegn om det område, du vil trække fra.'})[op]);
    });
    for (const effect of ['keep','remove']) b(effect).addEventListener('click', () => {
      const s = session;
      s.effect = s.effect === effect ? null : effect;
      s.cut = s.effect ? maskedImage(s.preview, s.maskCanvas, s.effect) : null;
      s.compare = false;
      paint(s);
      update(s);
      status(s.effect ? 'Skaktern viser gennemsigtighed. Gem for at føje resultatet til projektet.' : 'Markering klar.');
    });
    b('back').addEventListener('click', () => {
      session.steps.pop();
      rebuild(session);
      status('Seneste markering fortrudt.');
    });
    b('clear').addEventListener('click', () => {
      session.steps.push({op: 'replace'});
      rebuild(session);
      status('Markeringen er ryddet.');
    });
    b('model').addEventListener('click', () => {
      const s = session;
      task(s, 'Klargør masken til den lokale model …', async () => {
        let mask = s.maskCanvas;
        if (!s.hasMask) {
          const result = await s.processor.run('repairMask', {});
          if (!current(s)) return;
          if (!result.mask?.some(alpha => alpha > 0)) throw Error('Tegn en lasso om området til modellen.');
          mask = alphaCanvas(result.mask, image.width, image.height);
        }
        close();
        try { await adapter.openModel(mask); }
        catch (error) {
          const message = adapter.errorMessage?.(error) || error?.message || 'Modelværktøjet kunne ikke åbnes.';
          if (adapter.notify) adapter.notify(message, true);
          else window.alert(message);
        }
      });
    });
    b('auto').addEventListener('click', () => auto(session));
    b('analyze').addEventListener('click', () => analyze(session));
    q('layer-target').addEventListener('change', () => { if (session) update(session); });
    b('layer').addEventListener('click', () => placeOnPhoto(session));
    b('export').addEventListener('click', () => exportCutout(session));
    b('apply').addEventListener('click', () => apply(session));
    q('strength').addEventListener('input', () => changeStrength(session));
    b('compare').addEventListener('click', () => {
      session.compare = !session.compare;
      update(session);
      paint(session);
    });
    b('close').addEventListener('click', close);
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
    dialog.addEventListener('close', () => { if (!dialog.open) reset(); });
    dialog.addEventListener('keydown', event => {
      if (!dialog.open || !session) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && session.mode === 'lasso') {
        event.preventDefault();
        if (!b('back').disabled) b('back').click();
      }
      event.stopPropagation();
    });
    new ResizeObserver(() => { if (session) layout(session); }).observe(q('stage'));
    launcher.addEventListener('click', () => open());
    for (const shortcut of adapter.shortcuts || []) {
      const el = document.createElement('button');
      el.type = 'button';
      el.textContent = shortcut.label;
      if (shortcut.title) el.title = shortcut.title;
      el.addEventListener('click', () => { close(); shortcut.run(); });
      q('quick').querySelector('.st-actions').append(el);
      q('quick').hidden = false;
    }
    return launcher.studioTools = Object.freeze({open, close});
  }
  window.StudioTools = Object.freeze({mount});
})();
