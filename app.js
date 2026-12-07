(() => {
  const $ = (id) => document.getElementById(id);
  const {name, version, logos, projectBasename, projectExtension} = window.GlassBrand;
  const Project = window.GlassProject;
  const Engine = window.Optics;
  const Native = window.GlassNative;
  const Skills = window.GlassSkills;
  const escape = value => String(value ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
  const decimal = (n, digits = 1) => Number(n || 0).toLocaleString("da-DK", {maximumFractionDigits: digits});
  const percent = n => `${decimal(Number(n) * 100)} %`;
  const captureDateFormat = new Intl.DateTimeFormat("da-DK",{dateStyle:"medium",timeZone:"UTC"});
  const historyCopy = {
    "Auto · målt forbedring":"Automatisk rettelse · målt forbedring",
    "Auto · gennemset forslag":"Automatisk rettelse · gennemset forslag",
  };
  const historyLabel = label => Object.hasOwn(historyCopy,label) ? historyCopy[label] : label;
  const baseName = name => name.replace(/\.[^.]+$/, "");
  const supported = new Map([["jpg","image/jpeg"],["jpeg","image/jpeg"],["png","image/png"],["webp","image/webp"]]);
  const names = {library:"Bibliotek",edit:"Redigering",ai:"AI-studie",portrait:"Portrætstudio",design:"Bøger og design",batch:"Seriebehandling",settings:"Indstillinger"};
  const sliders = {
    exposure:["Eksponering",-3,3,.05," EV"], highlights:["Højlys",-100,100,1], shadows:["Skygger",-100,100,1],
    contrast:["Kontrast",-100,100,1], saturation:["Mætning",-100,100,1], warmth:["Temperatur",-100,100,1],
    tint:["Farvetone",-100,100,1], noise:["Støjreduktion",0,100,1], sharpness:["Skarphed",-100,100,1],
    rotate:["Rotation",-30,30,.1,"°"], perspective:["Perspektiv",-75,75,1],
  };
  const thumbnails = new Map();
  const rendered = {};
  const ui = {room:"edit", tab:"tones", compare:false, split:50, zoom:100, panX:0, panY:0, clean:false,
    clipping:false, overlays:true, maskId:null, tool:"paint", brush:.07, suggestion:null, sort:"recent"};
  let project = Project.defaults();
  let renderController, renderTimer, toastTimer, saveTimer, stroke, pinch, pan;
  let writes = Promise.resolve();
  let generationController;
  let importController;
  const skillMeasures = new WeakMap();
  let skillWork, skillPreview, skillNotice;
  let portraitCleanup, portraitSession;
  let skillFilter = "all";
  let tabConflict = false;
  let localChannel;
  const tabId = Project.uuid();
  const asset = () => project.assets.find(item => item.id === project.activeId && !item.deleted);
  const current = () => Project.state(asset());
  const image = item => item.decoded || item.blob;
  function objectSources(item) {
    const pending = advanced.active();
    return pending?.item === item && pending?.resource ? [...(item.objectSources || []),pending.resource] : item.objectSources;
  }
  const render = (item, state, options) => Engine.render(image(item), state, {...options,objectSources:objectSources(item),captureDate:item.info?.metadata?.date});
  const isViewer = () => ["edit","ai","portrait"].includes(ui.room);
  const isBusyError = error => error?.name === "AbortError";
  const browserErrors = {
    AbortError:"Handlingen blev afbrudt.",
    EncodingError:"Browseren kunne ikke læse billedet.",
    NetworkError:"Forbindelsen blev afbrudt. Prøv igen.",
    NotAllowedError:"Browseren tillod ikke handlingen.",
    NotReadableError:"Filen kunne ikke læses. Prøv at vælge den igen.",
    QuotaExceededError:"Browserens lager er fyldt.",
    SecurityError:"Browseren blokerede handlingen.",
    TimeoutError:"Forbindelsen svarede ikke i tide. Prøv igen.",
  };
  function errorMessage(error) {
    if (Object.hasOwn(browserErrors,error?.name)) return browserErrors[error.name];
    if (/^(Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.)$/i.test(error?.message ?? "")) {
      return "Forbindelsen blev afbrudt. Prøv igen.";
    }
    return error?.message || "Der opstod en fejl.";
  }
  const advanced = window.StudioAdvanced.create({
    project:()=>project,asset,current,render,commit,save,notify,errorMessage,sliders,uuid:Project.uuid,
    compare:()=>setCompare(),schedule:scheduleRender,redraw:refresh,
    prepare:()=>{
      if (!isViewer()) setRoom("ai");
      clearSkills();
      Object.assign(ui,{suggestion:null,draft:null,maskId:null,clean:false});
    },
    preferences:(prefs,key)=>{
      if (key === "zoom" || key === "reset") {ui.zoom=prefs.zoom;ui.panX=0;ui.panY=0;}
      if (key === "split" || key === "reset") ui.split=prefs.split;
    },
  });

  function status(message) { $("status-text").textContent = message; }
  function notify(message, error = false) {
    const node = $("toast");
    node.textContent = message;
    node.dataset.error = String(error);
    node.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { node.hidden = true; }, 5400);
  }
  function persist() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (tabConflict) { status("Automatisk lagring er sat på pause i denne fane"); return; }
    const snapshot = structuredClone(project);
    writes = writes.catch(() => {}).then(async () => {
      if (tabConflict) return false;
      await Project.localWrite(snapshot);
      if (localChannel) localChannel.postMessage({id:tabId});
      if (asset()) status("Gemt lokalt");
      return true;
    }).catch(error => {
      status("Lokal lagring mislykkedes");
      notify(`Gem en projektfil. ${errorMessage(error)}`, true);
      return false;
    });
    return writes;
  }
  function save() { clearTimeout(saveTimer); saveTimer = setTimeout(persist, 160); }
  function download(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  function saveProject() {
    const filename = `${projectBasename}-projekt.${projectExtension}`;
    download(Project.pack(project), filename);
    persist();
    notify(`Projekt gemt som ${filename}`);
  }
  async function inspect(item) { return item.info ||= await Engine.inspect(image(item)); }
  function thumb(item) {
    if (!thumbnails.has(item.id)) {
      thumbnails.set(item.id, item.demo ? "assets/coast.jpg" : "");
      render(item, Engine.defaults(), {maxSide:220, format:"image/webp", quality:.74}).then(result => {
        if (!project.assets.some(asset => asset.id === item.id && asset.blob === item.blob)) return;
        const url = URL.createObjectURL(result.blob);
        thumbnails.set(item.id, url);
        for (const node of document.querySelectorAll("img[data-thumb]")) {
          if (node.dataset.thumb === item.id) node.src = url;
        }
      }).catch(() => {});
    }
    return thumbnails.get(item.id);
  }
  function thumbnail(item) {
    return `<img alt="" data-thumb="${escape(item.id)}" ${thumb(item) ? `src="${escape(thumb(item))}"` : ""}>`;
  }
  async function importFiles(files, options = {}) {
    if (!files.length) return [];
    if (importController) { notify("Vent, mens studiet importerer de valgte billeder."); return []; }
    const controller=new AbortController();
    const {signal}=controller;
    const targetProject=project;
    importController=controller;
    $("stop-import").hidden=false;
    const errors = [], added = [];
    try {
      for (const [index, file] of files.entries()) {
        if (signal.aborted || project!==targetProject) break;
        const ext=file.name.split(".").at(-1).toLowerCase();
        const native=Native.classify(file.name,file.type);
        const type=native ? native.mime : supported.get(ext) ||
          ([...supported.values()].includes(file.type) ? file.type : "");
        if(!type) {errors.push(`${file.name} · formatet understøttes endnu ikke`);continue;}
        status(`${native ? "Dekoder og analyserer" : "Analyserer"} ${index+1} af ${files.length} …`);
        try {
          const original=file.type===type ? file : file.slice(0,file.size,type);
          const derivative=native ? await Native.decode(original,native.format,{signal}) : null;
          const info=await Engine.inspect(derivative?.blob || original,{signal});
          if(signal.aborted || project!==targetProject) break;
          if(derivative) info.metadata={...info.metadata,...derivative.metadata};
          const item=Project.add(project,original,file.name,info,{
            imported:Date.now(),folder:file.webkitRelativePath ? file.webkitRelativePath.split("/").slice(0,-1).join("/") : "",
            ...(derivative ? {decoded:derivative.blob,nativeFormat:native.format} : {}),...options,
          });
          added.push(item);
        } catch(error) {
          if (isBusyError(error) || signal.aborted) break;
          errors.push(`${file.name} · ${errorMessage(error)}`);
        }
      }
    } finally {
      importController=null;
      $("stop-import").hidden=true;
    }
    if (project!==targetProject) return [];
    if (added.length) {
      activate(added.at(0).id, options.demo ? undefined : "edit");
      await persist();
      if (!options.demo) notify(`${added.length} ${added.length === 1 ? "billede indlæst" : "billeder indlæst"}`);
    }
    if (errors.length) {
      status(errors.length === 1 ? errors[0] : `${errors.length} filer kunne ikke indlæses`);
      if (errors.length > 1) showModal("Import kunne ikke fuldføres", `<ul>${errors.map(error => `<li>${escape(error)}</li>`).join("")}</ul>`);
      else notify(errors[0], true);
    }
    if (signal.aborted && !added.length) {status("Import stoppet");notify("Importen blev stoppet.");}
    return added;
  }
  function activate(id, room) {
    if (!project.assets.some(item => item.id === id && !item.deleted)) return;
    if (project.activeId !== id) clearViewer();
    project.activeId = id;
    advanced.cancel();
    Object.assign(ui,{suggestion:null, maskId:null, draft:null, zoom:advanced.prefs().zoom, panX:0, panY:0});
    if (room) setRoom(room);
    else refresh();
    save();
  }
  function commit(item, next, label, key) {
    if (!Project.commit(item, next, label, key)) return false;
    advanced.cancel();
    clearSkills();
    ui.draft = null;
    ui.suggestion = null;
    save();
    if (isViewer()) {
      const focusedControl = $("inspector").contains(document.activeElement) ? document.activeElement.id : "";
      renderInspector();
      if (focusedControl) $(focusedControl)?.focus({preventScroll:true});
      renderFilm();
      scheduleRender();
    }
    return true;
  }
  function jump(direction) {
    const item = asset();
    if (!item) return;
    const next = Math.min(item.history.length - 1, Math.max(0, item.cursor + direction));
    if (next === item.cursor) return;
    item.cursor = next;
    Object.assign(ui,{suggestion:null, draft:null, maskId:null});
    refresh();
    save();
    notify(historyLabel(item.history[item.cursor].label));
  }
  function geometry(state) {
    return {crop:state.crop, rotate:state.rotate, perspective:state.perspective};
  }
  function liveState() {
    if (ui.suggestion) return suggestionState(ui.suggestion);
    const extra = advanced.active();
    if (extra) return extra.state;
    const skill = activeSkill();
    if (skill) return skillState(skill).state;
    return ui.draft || current();
  }
  function cacheImage(id, blob) {
    const node = $(`image-${id}`);
    if (rendered[id]) URL.revokeObjectURL(rendered[id]);
    if (blob) {
      rendered[id] = URL.createObjectURL(blob);
      node.src = rendered[id];
    } else {
      delete rendered[id];
      node.removeAttribute("src");
    }
  }
  function clearViewer() {
    originalKey = null;
    for (const id of ["original","edited","overlay"]) cacheImage(id,null);
  }
  function layoutImage(width, height) {
    const el = $("artboard"), viewer = $("viewer");
    if (width && height) el.dataset.ratio = String(width / height);
    const ratio = Number(el.dataset.ratio);
    if (!ratio || viewer.hidden || !asset() || !isViewer()) return;
    const inset = window.innerWidth < 750 ? 18 : 28;
    const fitWidth = Math.min(Math.max(100,viewer.clientWidth - inset * 2), Math.max(100,viewer.clientHeight - inset * 2) * ratio);
    el.style.width = `${fitWidth}px`;
    el.style.height = `${fitWidth / ratio}px`;
    el.style.transform = `translate(${ui.panX}px,${ui.panY}px) scale(${ui.zoom / 100})`;
  }
  function paintViewControls() {
    const item = asset();
    const board = $("artboard");
    const compareVisible = Boolean(item && ui.compare && !ui.clean);
    $("image-original").hidden = !compareVisible;
    $("image-original").style.clipPath = `inset(0 ${100 - ui.split}% 0 0)`;
    $("image-overlay").style.clipPath = $("image-edited").style.clipPath = compareVisible ? `inset(0 0 0 ${ui.split}%)` : "";
    $("split-range").hidden = !compareVisible;
    if ($("split-line")) $("split-line").hidden = !compareVisible;
    $("viewer-labels").hidden = !compareVisible;
    const skill = activeSkill();
    const extra = advanced.active();
    $("viewer-before-label").textContent = extra?.beforeLabel || (skill ? "Før færdighed" : "Original");
    $("viewer-after-label").textContent = extra?.afterLabel || (skill ? "Med færdighed" : "Redigeret");
    $("image-original").alt = $("viewer-before-label").textContent;
    $("image-edited").alt = $("viewer-after-label").textContent;
    $("skill-compare")?.setAttribute("aria-pressed", String(compareVisible));
    board.style.setProperty("--split", `${ui.split}%`);
    $("split-range").value = String(ui.split);
    $("zoom-range").value = String(ui.zoom);
    $("zoom-label").textContent = `${ui.zoom} %`;
    const showOverlay = Boolean(item && ui.overlays && !ui.clean && (ui.clipping || ui.maskId || ui.suggestion?.maskId) && rendered.overlay);
    $("image-overlay").hidden = !showOverlay;
    $("image-edited").style.visibility = showOverlay ? "hidden" : "";
    $("brush-surface").hidden = !item || (ui.tab !== "masks" && !ui.suggestion?.drawing) || !ui.maskId || ui.clean || ui.compare;
    for (const [id,on] of Object.entries({compare:ui.compare,clean:ui.clean,clipping:ui.clipping,overlays:ui.overlays,mask:ui.tab === "masks"})) {
      pressed(id,on);
    }
    $("action-undo").disabled = !item || (item.cursor === 0 && !toolParent(item));
    $("action-redo").disabled = !item || (item.cursor >= item.history.length - 1 && !toolChild(item));
    for (const id of ["export","compare","mask","clipping"]) $(`action-${id}`).disabled = !item;
    document.body.classList.toggle("clean-mode", ui.clean);
    $("workbench").classList.toggle("is-clean", ui.clean);
    layoutImage();
  }
  function pressed(id, on) { $(`action-${id}`)?.setAttribute("aria-pressed", String(on)); }
  function scheduleRender() {
    renderController?.abort();
    clearTimeout(renderTimer);
    if (isViewer()) renderTimer = setTimeout(updateViewer, 35);
  }
  async function updateViewer() {
    const item = asset();
    $("viewer-empty").hidden = Boolean(item);
    $("artboard").hidden = !item;
    paintViewControls();
    if (!item) return;
    const controller = new AbortController();
    renderController = controller;
    const {signal} = controller;
    const state = structuredClone(liveState());
    const options = {maxSide:advanced.prefs().quality,signal};
    const overlay = ui.clipping ? "clipping" : (ui.suggestion ? ui.suggestion.maskId : ui.maskId);
    $("viewer").setAttribute("aria-busy","true");
    try {
      const jobs = [render(item,state,options)];
      const compare = ui.compare;
      const mark = Boolean(ui.overlays && !ui.clean && overlay);
      if (compare) jobs.push(render(item,advanced.active()?.base || activeSkill()?.base || geometry(state),options));
      if (mark) jobs.push(render(item,state,{...options,overlay}));
      const [edited, ...extras] = await Promise.all(jobs);
      if (signal.aborted || asset() !== item) return;
      cacheImage("edited", edited.blob);
      cacheImage("original", compare ? extras.shift().blob : null);
      cacheImage("overlay", mark ? extras.shift().blob : null);
      layoutImage(edited.width,edited.height);
      paintViewControls();
    } catch (error) { if (!isBusyError(error) && !signal.aborted) notify(errorMessage(error),true); }
    finally { if (renderController === controller) $("viewer").setAttribute("aria-busy","false"); }
  }
  function setZoom(value) {
    ui.zoom = Math.max(50, Math.min(300,Math.round(Number(value))));
    if (ui.zoom <= 100) { ui.panX = 0; ui.panY = 0; }
    paintViewControls();
  }
  function setCompare(on = !ui.compare) {
    if (!asset()) return;
    if (!isViewer()) setRoom("edit");
    ui.clean = false; ui.compare = on;
    paintViewControls();
    scheduleRender();
  }
  function setClean(on = !ui.clean) {
    if (on && !isViewer()) setRoom("edit");
    ui.clean = on;
    paintViewControls();
    scheduleRender();
  }
  function showModal(title, content, {command = false} = {}) {
    stopPortrait();
    const dialog = $("modal");
    dialog.classList.toggle("command-mode", command);
    $("modal-content").innerHTML = `<header class="dialog-heading"><h2 id="modal-title">${escape(title)}</h2><button class="tool-button" type="button" data-do="close-modal" aria-label="Luk dialog">×</button></header>${content}`;
    if (!dialog.open) dialog.showModal();
    requestAnimationFrame(() => dialog.querySelector("[data-autofocus]")?.focus());
  }
  function closeModal() { if ($("modal").open) $("modal").close(); stopPortrait(); }
  function stopPortrait() {
    portraitSession = null;
    portraitCleanup?.();
    portraitCleanup = null;
    $("modal").classList.remove("studio-portrait-modal");
  }
  function point(event) {
    const bounds = $("brush-surface").getBoundingClientRect();
    const state = current();
    const crop = state.crop ?? {x:0,y:0,w:1,h:1};
    const unit = n => Math.min(1,Math.max(0,n));
    const mapped = Engine.sourcePoint(unit((event.clientX - bounds.left) / bounds.width),unit((event.clientY - bounds.top) / bounds.height),
      state,asset()?.info?.width || 1,asset()?.info?.height || 1);
    return {
      ...mapped,
      r:ui.brush * Math.min(crop.w,crop.h) * window.BissePen.scale(event), erase:ui.tool === "erase",
    };
  }
  const action = (id, label, klass = "", data = "", disabled = false, icon = "") =>
    `<button type="button" class="button ${klass}" data-do="${id}" ${data} ${disabled ? "disabled" : ""}>${icon ? `<svg class="icon" aria-hidden="true"><use href="#i-${icon}"></use></svg>` : ""}${escape(label)}</button>`;
  const heading = label => `<h3 class="section-title">${escape(label)}</h3>`;
  const segment = (id,label,on) => `<button type="button" data-do="inspector-tab" data-value="${id}" aria-pressed="${on}">${label}</button>`;
  function range(key,label,min,max,step,value,unit = "") {
    const text = `${decimal(value,2)}${unit}`;
    return `<div class="range-row control-row"><label for="slider-${key}">${label}</label><input id="value-${key}" aria-label="${label} talværdi" title="${text}" class="range-number" type="number" data-number="${key}" value="${value}" min="${min}" max="${max}" step="${step}"><input type="range" id="slider-${key}" data-slider="${key}" min="${min}" max="${max}" step="${step}" value="${value}"></div>`;
  }
  function adjustment(key,state) { const [label,min,max,step,unit] = sliders[key]; return range(key,label,min,max,step,state[key] || 0,unit); }
  function histogram(info) {
    const histogram = info.hist || [];
    const max = Math.max(1,...histogram);
    const bars = histogram.map((n,i) => {
      const h = Math.sqrt(n / max) * 55;
      return `<rect x="${i * 4}" y="${60 - h}" width="3.3" height="${h}" rx="1"/>`;
    }).join("");
    return `<section class="inspector-section histogram-section"><div class="inspector-heading">${heading("Histogram")}<span class="subtle mono">Original</span></div><svg class="histogram" viewBox="0 0 256 64" role="img" aria-label="Luminanshistogram for originalen" preserveAspectRatio="none"><path class="hist-grid" d="M0 19H256M0 39H256M64 0V64M128 0V64M192 0V64"/><g>${bars}</g><path class="hist-baseline" d="M0 60H256"/></svg><div class="histogram-meta"><span>Skygger ${percent(info.shadows)}</span><span>Højlys ${percent(info.highlights)}</span></div></section>`;
  }
  function suggestionState(active) {
    const state = structuredClone(current());
    const {suggestion, strength, maskId, rejectedKeys} = active;
    for (const [key,value] of Object.entries(suggestion.patch)) {
      if (key === "masks") {
        const masks = active.masks || value;
        state.masks = [...(state.masks || []), ...masks.map(mask => ({...mask,id:maskId,strength}))];
      } else if (typeof value === "number") {
        const baseline = state[key] || 0;
        state[key] = Math.min(sliders[key]?.[2] ?? Infinity,Math.max(sliders[key]?.[1] ?? -Infinity,baseline + value * strength / 100));
      } else if (!rejectedKeys?.includes(key)) state[key] = value;
    }
    return state;
  }
  function suggestions(item) {
    return (item.info?.suggestions || []).filter(suggestion => !item.rejected?.includes(suggestion.id) &&
      !item.history.slice(0,item.cursor+1).some(entry => entry.key === `suggestion:${suggestion.id}`));
  }
  function suggestionCard(suggestion, preview = false) {
    if (!suggestion) return '<p class="subtle">Ingen aktuelle forslag fra de lokale målinger.</p>';
    const active = ui.suggestion;
    const changes = Object.entries(suggestion.patch || {}).map(([key,value]) => key === "masks" ?
      value.flatMap(mask => Object.entries(mask.adjustment || {}).map(([key,value]) => `${sliders[key]?.[0] || key} ${decimal(value,2)}`)).join(" · ")
      : `${sliders[key]?.[0] || key} ${decimal(value,2)}`).join(" · ");
    const tune = preview ? `${range("suggestion","Styrke",0,100,1,active.strength)}
      ${active.maskId ? `<div class="control-actions">${action("suggestion-mask",active.drawing ? "Afslut markering" : "Justér masken","subtle-button")}</div>
      ${active.drawing ? `<div class="control-actions">${action("paint","Tilføj",ui.tool === "paint" ? "selected" : "")}${action("erase","Træk fra",ui.tool === "erase" ? "selected" : "")}</div>` : ""}` : ""}
      <div class="control-actions">${action("accept-suggestion","Anvend","primary")}${action("dismiss-suggestion","Afvis","subtle-button")}</div>` :
      action("preview-suggestion","Se forslag","subtle-button",`data-value="${escape(suggestion.id)}"`);
    return `<div class="suggestion-card"><div class="suggestion-kicker">${suggestion.uncertain ? "USIKKERT FUND" : "LOKAL ANALYSE"}</div><strong>${escape(suggestion.title)}</strong><p>${escape(suggestion.observation)}</p>${preview ? `<p class="subtle"><b>Område</b> ${escape(suggestion.area)}<br><b>Justering ved fuld styrke</b> ${escape(changes)}</p>` : ""}${tune}</div>`;
  }
  function activeSkill() {
    return skillPreview?.item === asset() && skillPreview?.base === current() ? skillPreview : null;
  }
  const skillState = preview => Skills.apply(preview.base,preview.result.patch,preview.strength,sliders);
  function clearSkills() {
    skillWork?.controller.abort();
    skillWork = skillPreview = skillNotice = null;
  }
  function savedSkillInfo(item, base) {
    const saved = skillMeasures.get(item);
    if (saved?.base === base) return saved.info;
    return item.cursor === 0 && item.info?.quality ? item.info : null;
  }
  function skillMetrics(info) {
    const quality = info?.quality;
    if (!quality?.tone) return `<p class="subtle">${quality ? "Der er ingen synlige billedpunkter i den aktuelle udgave." : "Mål den aktuelle udgave, eller vælg en færdighed."}</p>`;
    const {tone,channels,noise,color} = quality;
    const rows = [
      ["Mellemtone",percent(tone.p50)],
      ["Toner fra 5 til 95 %",`${percent(tone.p05)} – ${percent(tone.p95)}`],
      ["Klipning i højlys · R / G / B",["red","green","blue"].map(key=>channels?.[key] ? percent(channels[key].highClip) : "—").join(" / ")],
      ["Kantskarphed",`${decimal(info.sharpness,0)} / 100`],
      ["Farveintensitet",color?.meanChroma == null ? "Ingen måling" : percent(color.meanChroma)],
      ["Estimeret støj",noise?.sigma == null ? "For få jævne prøver" : `${decimal(noise.sigma * 255)} / 255${noise.confidence < .65 ? " · usikker" : ""}`],
    ];
    return `<dl class="skills-metrics">${rows.map(([label,value])=>`<div><dt>${escape(label)}</dt><dd>${escape(value)}</dd></div>`).join("")}</dl>`;
  }
  function skillChanges(preview) {
    return Object.entries(skillState(preview).changed).map(([key,value])=>{
      const delta = value - (preview.base[key] || 0);
      return `${sliders[key][0]} ${delta > 0 ? "+" : ""}${decimal(delta,2)}${sliders[key][4] || ""}`;
    });
  }
  function skillPanel(item) {
    const base = current(), preview = activeSkill(), info = savedSkillInfo(item,base);
    const notice = skillNotice?.item === item && skillNotice.base === base ? skillNotice.text : "";
    const catalog = Skills.catalog.filter(skill=>skillFilter === "all" || skill.group === skillFilter);
    const options = Object.entries({all:"Alle færdigheder",...Skills.groups}).map(([key,label])=>
      `<option value="${key}" ${key === skillFilter ? "selected" : ""}>${escape(label)}</option>`).join("");
    const changes = preview ? skillChanges(preview) : [];
    const adjustable = preview && Object.values(preview.result.patch).some(Boolean);
    return `<section class="inspector-section skills-section" aria-labelledby="skills-title">
      <div class="skills-heading"><h3 id="skills-title" class="section-title">Billedfærdigheder</h3>
        <p>Vælg en færdighed for at se et forslag baseret på den aktuelle redigering.</p>
      </div>
      <div class="skills-controls"><label class="skills-filter">Kategori<select id="skills-filter">${options}</select></label>
        ${skillWork ? action("skill-close","Stop måling","subtle-button",'id="skill-stop"') : action("skill-measure","Mål billedet","subtle-button",'id="skill-measure"')}
      </div>
      <div class="skills-results">
        <div class="skill-summary" role="status">${escape(skillWork ? "Måler de synlige billedpunkter …" : notice)}</div>
        ${skillMetrics(info)}
      </div>
      ${preview ? `<section class="skill-preview" aria-labelledby="skill-preview-title">
        <span class="skill-meta">${preview.result.uncertain ? "Usikkert fund" : preview.skill.group === "kreativ" ? "Kreativt forslag" : "Lokal måling"}</span>
        <h4 id="skill-preview-title">${escape(preview.skill.label)}</h4><p class="skill-summary">${escape(preview.result.observation)}</p>
        ${adjustable ? `<label class="field" for="skill-strength">Styrke <output class="skill-preview-value" id="skill-strength-value" for="skill-strength">${preview.strength} %</output></label>
          <input type="range" id="skill-strength" min="0" max="100" step="1" value="${preview.strength}">
          <p class="skill-summary" id="skill-change-summary">${escape(changes.join(" · ") || "Ingen ved den valgte styrke.")}</p>` : ""}
        <div class="skill-preview-actions">
          ${adjustable ? action("skill-apply","Anvend","primary",'id="skill-apply"',!changes.length) : ""}
          ${adjustable ? action("compare","Før/efter","subtle-button",`id="skill-compare" aria-pressed="${ui.compare}"`,false,"compare") : ""}
          ${action("skill-close","Luk","subtle-button",'id="skill-close"')}
        </div></section>` : ""}
      <div class="skills-grid">${catalog.map(skill=>`<button type="button" class="skill-card" id="skill-card-${skill.id}" data-do="skill" data-value="${skill.id}" aria-pressed="${preview?.skill.id === skill.id}">
        <svg class="icon skill-icon" aria-hidden="true"><use href="#i-${skill.icon}"></use></svg>
        <span class="skill-top"><strong>${escape(skill.label)}</strong><small class="skill-meta">${escape(skill.detail)}</small></span>
      </button>`).join("")}</div></section>`;
  }
  function redrawSkills(focus) {
    const focusIsInPanel = document.activeElement?.closest?.(".skills-section");
    renderInspector();
    if (focusIsInPanel && focus) $(focus)?.focus();
    paintViewControls();
  }
  async function measureSkill(id) {
    const item = asset(), base = current();
    const selected = id && Skills.catalog.find(skill=>skill.id === id);
    if (!item || (id && !selected)) return;
    const cached = selected && savedSkillInfo(item,base);
    const hadPreview = Boolean(advanced.active() || activeSkill() || ui.suggestion || ui.draft);
    advanced.cancel();
    clearSkills();
    ui.suggestion = ui.maskId = ui.draft = null;
    if (cached) {
      skillPreview = {item,base,skill:selected,result:Skills.evaluate(selected,cached,base),strength:100};
      redrawSkills(Object.values(skillPreview.result.patch).some(Boolean) ? "skill-strength" : "skill-close");
      scheduleRender();
      return;
    }
    const controller = new AbortController();
    const work = skillWork = {item,base,controller};
    const {signal} = controller;
    redrawSkills("skill-stop");
    if (hadPreview) scheduleRender();
    try {
      const source = item.cursor === 0 ? image(item) : (await render(item,base,{maxSide:448,format:"image/png",signal})).blob;
      const info = await Engine.inspect(source,{signal});
      if (skillWork !== work || asset() !== item || current() !== base) return;
      skillMeasures.set(item,{base,info});
      if (selected) skillPreview = {item,base,skill:selected,result:Skills.evaluate(selected,info,base),strength:100};
      else skillNotice = {item,base,text:info.quality?.tone ? "Målingerne er opdateret for den aktuelle udgave." : "Der er ingen synlige billedpunkter i den aktuelle udgave."};
    } catch (error) {
      if (signal.aborted || skillWork !== work) return;
      skillNotice = {item,base,text:"Målingen mislykkedes."};
      notify(errorMessage(error),true);
    } finally {
      if (skillWork === work) {
        skillWork = null;
        const preview = activeSkill();
        redrawSkills(preview ? Object.values(preview.result.patch).some(Boolean) ? "skill-strength" : "skill-close" : "skill-measure");
        if (preview) scheduleRender();
      }
    }
  }
  function setSkillStrength(value) {
    const preview = activeSkill();
    if (!preview) return;
    preview.strength = Number(value);
    const changes = skillChanges(preview);
    $("skill-strength-value").textContent = `${preview.strength} %`;
    $("skill-change-summary").textContent = changes.join(" · ") || "Ingen ved den valgte styrke.";
    $("skill-apply").disabled = !changes.length;
    scheduleRender();
  }
  function masksPanel(state) {
    const mask = state.masks?.find(mask => mask.id === ui.maskId);
    return `<section class="inspector-section"><div class="inspector-heading">${heading("Lokale masker")}</div>
      <div class="control-actions wrap">${action("add-mask","Pensel","subtle-button",'data-value="brush"',false,"brush")}${action("add-mask","Gradient","subtle-button",'data-value="gradient"',false,"gradient")}${action("add-mask","Frilæg","subtle-button",'data-value="cutout"',false,"select")}</div>
      <div class="stack mask-list">${(state.masks || []).map(mask => action("select-mask",mask.name,mask.id === ui.maskId ? "selected" : "subtle-button",`data-value="${escape(mask.id)}"`)).join("") || '<p class="subtle">Opret en maske for at påvirke et afgrænset område.</p>'}</div>
      ${mask ? `<div class="inspector-heading">${heading(mask.name)}</div>
      <p class="subtle">${mask.type === "gradient" ? "Træk fra fuld til ingen effekt." : mask.type === "cutout" ? "Mal baggrunden væk. Gendan bringer kildens alfa tilbage." : "Mal på billedet for at justere maskens område."}</p>
      <div class="control-actions">${action("paint",mask.type === "cutout" ? "Fjern" : "Tilføj",ui.tool === "paint" ? "selected" : "",`aria-pressed="${ui.tool === "paint"}"`,false,"brush")}${action("erase",mask.type === "cutout" ? "Gendan" : "Træk fra",ui.tool === "erase" ? "selected" : "",`aria-pressed="${ui.tool === "erase"}"`,false,"eraser")}</div>
      ${range("brush","Penselstørrelse",1,35,1,Math.round(ui.brush*100))}
      ${range("mask-strength","Styrke",0,100,1,mask.strength)}
      ${range("mask-feather","Blød kant",0,100,1,mask.feather)}
      ${range("mask-refine","Kantforfining",0,100,1,mask.refine)}
      ${mask.type !== "cutout" ? range("mask-exposure","Lokal eksponering",-3,3,.05,mask.adjustment?.exposure || 0," EV") : ""}
      <div class="control-actions">${action("delete-mask","Fjern masken","subtle-button")}</div>` : ""}
      </section>`;
  }
  function renderInspector() {
    const item = asset();
    const node = $("inspector");
    if (!item) {
      node.innerHTML = `<section class="inspector-section">${heading("Inspektør")}<p class="subtle">Importér et billede for at se histogram, forslag og værktøjer.</p></section>`;
      return;
    }
    if (ui.suggestion) {
      node.innerHTML = `${histogram(item.info || {})}<section class="inspector-section"><div class="inspector-heading">${heading("Forhåndsvisning")}${action("close-preview","Luk","subtle-button")}</div>${suggestionCard(ui.suggestion.suggestion,true)}</section>`;
      return;
    }
    if (ui.room === "portrait") {
      node.innerHTML = `${histogram(item.info || {})}<section class="inspector-section studio-portrait-group">
        ${heading("Portrætstudio")}
        <p>Arbejd på et valgt område med hudtone, rødme og skygger. Se før og efter i samme udsnit.</p>
        ${action("portrait-studio","Åbn portrætstudio","primary")}
        ${action("portrait-background","Fjern baggrund med pensel","subtle-button")}
        ${action("toolbox-lasso","Frilæg med lasso og motivmarkering","subtle-button")}
        ${action("object-remove","Fjern objekt med lokal model","subtle-button")}
      </section>${advanced.objectsPanel()}`;
      return;
    }
    if (ui.room === "ai") {
      const info = item.info || {};
      node.innerHTML = `${histogram(info)}<nav class="inspector-section studio-panel-nav" aria-label="Værktøjer i AI-studie">
        ${action("studio-jump","Automatisk analyse","subtle-button",'data-value="studio-auto"')}
        ${action("studio-jump","Hukommelse","subtle-button",'data-value="studio-memory"')}
        ${action("studio-jump","Færdigheder","subtle-button",'data-value="skills-title"')}
        ${action("studio-jump","Objektlag","subtle-button",'data-value="studio-objects"')}
      </nav>${advanced.autoPanel()}${advanced.memoryPanel()}${skillPanel(item)}
        <section class="inspector-section">${heading("Forslag fra originalen")}<div class="stack">${suggestions(item).length ? suggestions(item).map(suggestion => suggestionCard(suggestion)).join("") : suggestionCard(null)}</div>
        ${action("duplicates","Find mulige dubletter","subtle-button")}</section>
        <section class="inspector-section">${heading("Generativ redigering")}<p class="subtle">Fjern, udvid og erstat med den lokale Windows-model. Resultatet gemmes som et selvstændigt billede.</p>${action("generate","Åbn generativ redigering","subtle-button")}</section>
        ${advanced.objectsPanel()}`;
      return;
    }
    const state = current();
    const tabs = `<div class="tab-row" aria-label="Inspektørværktøjer">${segment("tones","Tone",ui.tab === "tones")}${segment("color","Farve",ui.tab === "color")}${segment("shape","Geometri",ui.tab === "shape")}${segment("masks","Masker",ui.tab === "masks")}${segment("history","Historik",ui.tab === "history")}</div>`;
    let panel;
    if (ui.tab === "masks") panel = masksPanel(state);
    if (ui.tab === "history") panel = `<section class="inspector-section"><div class="inspector-heading">${heading("Historik")}${action("name-version","Ny version","subtle-button")}</div>
      <ol class="history-list">${item.history.map((entry,index) => `<li>${action("history",historyLabel(entry.label),index === item.cursor ? "selected" : "subtle-button",`data-value="${index}"`)}</li>`).reverse().join("")}</ol>
      ${action("remember","Gem justeringer i stilhukommelsen","subtle-button")}</section>`;
    if (ui.tab === "tones") panel = `<section class="inspector-section">${heading("Lys og kontrast")}${["exposure","highlights","shadows","contrast"].map(key=>adjustment(key,state)).join("")}</section>
      <section class="inspector-section">${heading("Forslag")}${suggestionCard(suggestions(item)[0])}</section>`;
    if (ui.tab === "color") panel = `<section class="inspector-section">${heading("Hvidbalance og farver")}${["warmth","tint","saturation"].map(key=>adjustment(key,state)).join("")}</section>
      <section class="inspector-section">${heading("Tonekurve")}${["Skyggetoner","Mellemtoner","Lyse toner"].map((label,index)=>range(`curve-${index}`,label,-100,100,1,state.curve?.[index]||0)).join("")}</section>
      <section class="inspector-section">${heading("Detaljer")}${["noise","sharpness"].map(key=>adjustment(key,state)).join("")}</section>`;
    if (ui.tab === "shape") {
      const crop = state.crop || {x:0,y:0,w:1,h:1};
      panel = `<section class="inspector-section">${heading("Beskæring")}${Object.entries({x:"Fra venstre",y:"Fra toppen",w:"Bredde",h:"Højde"}).map(([key,label])=>range(`crop-${key}`,label,"wh".includes(key) ? 5 : 0,"wh".includes(key) ? 100 : 95,1,Math.round(crop[key]*100))).join("")}
        ${action("reset-geometry","Nulstil geometri","subtle-button")}</section>
        <section class="inspector-section">${heading("Opretning")}${["rotate","perspective"].map(key=>adjustment(key,state)).join("")}</section>`;
    }
    node.innerHTML = `${histogram(item.info || {})}${tabs}${panel || ""}`;
  }
  function renderFilm() {
    const item = asset();
    const node = $("filmstrip");
    const frame = (actionName,photo,label,sub,selected,id) => `<button type="button" class="film-frame ${selected ? "selected" : ""}" data-do="${actionName}" data-value="${escape(id)}" aria-pressed="${selected}">${thumbnail(photo)}<span class="frame-copy"><strong>${escape(label)}</strong><small>${escape(sub)}</small></span></button>`;
    if (!item) {
      node.innerHTML = '<p class="subtle">Importerede billeder og versioner vises her.</p>';
      return;
    }
    node.innerHTML = frame("current",item,baseName(item.name),item.generated ? "Genereret" : "Aktivt billede",true,item.id)
      + frame("version",item,"Original","Importeret",false,"original")
      + item.versions.map(version => frame("version",item,version.name,"Navngiven version",false,version.id)).join("")
      + project.assets.filter(photo=>photo !== item && !photo.deleted).map(photo=> frame("choose-asset",photo,baseName(photo.name),photo.generated ? "Genereret" : "Bibliotek",false,photo.id)).join("")
      + `<button type="button" class="film-frame film-add" data-do="name-version"><span aria-hidden="true">+</span><span class="frame-copy"><strong>Ny version</strong><small>Gem øjebliksbillede</small></span></button>`;
  }
  function displayedMetadata(item) {
    const meta = item.info?.metadata || {};
    const date=typeof meta.date==="string"?meta.date:"";
    const parts=date.match(/^(\d{4})[:-](\d{2})[:-](\d{2})(?:[T ](\d{2}):(\d{2}))?/);
    let dateLabel=date;
    if (parts) {
      const [,year,month,day,hour,minute]=parts;
      const calendar=new Date(Date.UTC(Number(year),Number(month)-1,Number(day)));
      if (calendar.getUTCFullYear()===Number(year)&&calendar.getUTCMonth()+1===Number(month)&&calendar.getUTCDate()===Number(day)) {
        const time=hour!==undefined&&Number(hour)<24&&Number(minute)<60?` kl. ${hour}.${minute}`:"";
        dateLabel=captureDateFormat.format(calendar)+time;
      }
    }
    const gps = meta.gps;
    const coordinates = Array.isArray(gps) ? gps : [gps?.lat ?? gps?.latitude, gps?.lon ?? gps?.longitude];
    return {
      date,dateLabel,
      place:coordinates.every(Number.isFinite) ? coordinates.map(n=>decimal(n,4)).join(" / ") : "",
    };
  }
  function library() {
    const candidates = project.assets.filter(item => Boolean(item.deleted) === Boolean(ui.trash));
    const folders = [...new Set(project.assets.map(item=>item.folder).filter(Boolean))].sort();
    const matches = candidates.filter(item => {
      const {date,dateLabel,place} = displayedMetadata(item);
      return (!ui.folder || item.folder === ui.folder) && (!ui.rating || item.rating >= ui.rating) &&
        (!ui.date || date.replace(/:/g,"-").startsWith(ui.date)) && (!ui.place || place) &&
        (!ui.query || [item.name,item.folder,date,dateLabel,place].join(" ").toLocaleLowerCase("da").includes(ui.query.toLocaleLowerCase("da")));
    });
    if (ui.sort === "sharp") matches.sort((a,b)=>(b.info?.sharpness||0)-(a.info?.sharpness||0));
    else matches.sort((a,b)=>(b.imported||0)-(a.imported||0));
    return `<header class="room-heading"><div><h1>${ui.trash ? "Papirkurv" : "Bibliotek"}</h1><p class="subtle">${matches.length===1?"1 billede":`${decimal(matches.length,0)} billeder`}</p></div><div class="control-actions wrap">${action("import","Importér billeder","primary")}${action("import-folder","Importér mappe","subtle-button")}${action("trash",ui.trash ? "Tilbage til biblioteket" : "Papirkurv","subtle-button")}</div></header>
      <div class="library-filters"><label>Søg<input id="library-search" type="search" value="${escape(ui.query)}" placeholder="Filnavn, dato, mappe eller sted"></label>
      <label>Mappe<select id="library-folder"><option value="">Alle mapper</option>${folders.map(folder=>`<option value="${escape(folder)}" ${ui.folder === folder ? "selected" : ""}>${escape(folder)}</option>`).join("")}</select></label>
      <label>Mindste bedømmelse<select id="library-rating">${[0,1,2,3,4,5].map(r=>`<option value="${r}" ${(ui.rating||0)===r ? "selected" : ""}>${r===1?"1 stjerne":r?`${r} stjerner`:"Alle"}</option>`).join("")}</select></label>
      <label>Optagedato<input id="library-date" type="date" value="${escape(ui.date)}"></label>
      <label class="inline-field"><input type="checkbox" id="library-place" ${ui.place ? "checked" : ""}> Med GPS</label>
      <label>Sortering<select id="library-sort"><option value="recent">Senest importeret</option><option value="sharp" ${ui.sort === "sharp" ? "selected" : ""}>Målt kantskarphed</option></select></label></div>
      <p class="subtle">Motivfiltre kræver en genkendelsesmodel. Dato og koordinater vises, når de er tilgængelige i billedets metadata.</p><div class="library-grid">${matches.map(item => {
        const {dateLabel,place} = displayedMetadata(item);
        const meta = [item.folder,dateLabel,place, item.generated ? "Genereret" : ""].filter(Boolean).join(" · ");
        const id = `data-value="${escape(item.id)}"`;
        return `<article class="library-photo"><button type="button" class="photo-preview" data-do="${ui.trash ? "restore" : "open-asset"}" ${id} aria-label="${ui.trash ? "Gendan " : "Åbn "}${escape(item.name)}">${thumbnail(item)}</button><div class="photo-detail"><strong>${escape(item.name)}</strong>${meta ? `<small>${escape(meta)}</small>` : ""}${ui.trash ? action("restore","Gendan","subtle-button",id) :
          `<label class="field">Bedømmelse<select data-rating="${escape(item.id)}">${[0,1,2,3,4,5].map(n=>`<option value="${n}" ${item.rating === n ? "selected" : ""}>${n || "Ingen"}</option>`).join("")}</select></label><div class="control-actions wrap">${action("move-folder","Flyt til mappe","subtle-button",id)}${action("delete-asset","Til papirkurv","subtle-button",id)}</div>`}</div></article>`;
      }).join("") || `<p class="subtle">${ui.trash?"Papirkurven er tom.":candidates.length?"Ingen billeder passer til filtrene. Prøv at rydde søgningen eller ændre filtrene.":"Biblioteket er tomt. Vælg Importér billeder for at tilføje et foto."}</p>`}</div>`;
  }
  function settings() {
    const size = project.assets.reduce((sum,item)=>sum+item.blob.size,0);
    const derivatives = project.assets.reduce((sum,item)=>sum+(item.decoded?.size||0),0);
    return `<header class="room-heading"><div><h1>Indstillinger</h1><p class="subtle">For dette projekt</p></div></header>
    <div class="settings-grid"><section>${heading("Udseende")}<label class="field">Tema<select id="settings-theme"><option value="mineral">Grafit / Rav</option><option value="pearl" ${project.theme==="pearl" ? "selected" : ""}>Perlemor</option></select></label>
    <label class="field">Kameralogo<select id="settings-brand-logo">${Object.entries(logos).map(([key,{label}])=>`<option value="${key}" ${key===brandLogoKey() ? "selected" : ""}>${label}</option>`).join("")}</select></label>
    <p class="subtle">Billedfeltet har neutral baggrund i begge temaer.</p></section>
    ${advanced.preferencesPanel()}
    ${installPanel()}
    <section>${heading("Lager og privatliv")}<p>${project.assets.length} originaler · ${decimal(size / 1024 / 1024,2)} MB${derivatives ? ` · ${decimal(derivatives / 1024 / 1024,2)} MB dekodede kopier` : ""}</p><p class="subtle">Originaler og historik lagres i browserens IndexedDB. Projektfilen kan flyttes til en anden installation.</p><div class="control-actions wrap">${action("save","Gem projekt","primary")}${action("open","Åbn projekt","subtle-button")}</div></section>
    <section>${heading("Farve og filformater")}<p class="subtle">RAW dekodes med LibRaw og HEIF med libheif. Studiet redigerer en 8-bit sRGB-kopi og bevarer originalens bytes. Kamerastøtte følger den lokale dekoder. CMYK og ICC-softproof er ikke implementeret.</p></section>
    <section>${heading("Genveje")}<dl class="metric-list"><div><dt>Kommandoer</dt><dd>Ctrl K</dd></div><div><dt>Fortryd / gentag</dt><dd>Ctrl Z / Ctrl Y</dd></div><div><dt>Sammenlign</dt><dd>B</dd></div><div><dt>Ren visning</dt><dd>F / Esc</dd></div><div><dt>Gem projekt</dt><dd>Ctrl S</dd></div></dl></section>
    <section>${heading("AI-kilder")}<p class="subtle">Fjernelse, udvidelse og erstatning ud fra en reference kan køre lokalt med MI-GAN. Du kan også bruge dine egne arbejdsgange fra ComfyUI.</p><label class="field">Lokal ComfyUI-port<input id="settings-port" type="number" min="1024" max="65535" value="${project.aiSource?.port || 8188}"></label></section>
    ${advanced.memoryPanel()}
    <section>${heading("Stilbibliotek")}<p class="subtle">Gem justeringer manuelt fra Historik og anvend dem som faste værdier.</p>
    ${project.styleMemory.map(preset=>`<div class="stack memory-row"><strong>${escape(preset.name)}</strong><small>${Object.entries(preset.values).map(([k,v])=>escape((sliders[k]?.[0] || k) + " " + decimal(v,2))).join(" · ") || "Neutrale indstillinger"}</small><div class="control-actions wrap">${action("apply-memory","Anvend på aktivt foto","subtle-button",`data-value="${escape(preset.id)}"`,!asset())}${action("edit-memory","Redigér","subtle-button",`data-value="${escape(preset.id)}"`)}${action("delete-memory","Slet","subtle-button",`data-value="${escape(preset.id)}"`)}</div></div>`).join("") || '<p>Ingen gemte valg.</p>'}</section></div>`;
  }
  function installPanel() {
    const install = window.StudioInstall.status();
    const message = install.installed ? "Studiet er åbnet som installeret webapp." :
      "Brug browserens installationsmenu. På iPhone og iPad kan du vælge Del → Føj til hjemmeskærm.";
    const offline = install.offline === "klar" ? "Webværktøjerne er klargjort til offlinebrug på denne enhed." :
      install.offline === "forbereder" ? "Webværktøjerne klargøres til offlinebrug." : "Offlineinstallation kræver HTTPS eller localhost.";
    return `<section>${heading("Installér appen")}<p>${message}</p><p class="subtle">${offline}</p>
      ${install.prompt ? action("install-app","Installér på denne enhed","primary") : ""}
      <p class="subtle">RAW, HEIF og den lokale MI-GAN-model bruger Windows-pakken.</p></section>`;
  }
  const roomsContext = () => ({assets:project.assets.filter(item=>!item.deleted),active:asset(),project,
    save,notify,thumb,image,settings:Project.state,render,download,inspect,commit});
  function renderRoom() {
    const panel = $("room-panel");
    const showing = !isViewer();
    panel.hidden = !showing;
    $("stage-shell").hidden = showing;
    if (!showing || ui.room === "library" || ui.room === "settings") window.GlasslineRooms?.unmount?.(panel);
    if (!showing) {panel.replaceChildren();return;}
    if (ui.room === "library") panel.innerHTML = library();
    else if (ui.room === "settings") panel.innerHTML = settings();
    else if (window.GlasslineRooms) window.GlasslineRooms.mount(panel,ui.room,roomsContext());
    else panel.innerHTML = `<h1>${names[ui.room]}</h1><p>Arbejdsrummet kunne ikke indlæses.</p>`;
  }
  function brandLogoKey() {
    return Object.hasOwn(logos, project.brandLogo) ? project.brandLogo : "steel";
  }
  function applyBrandLogo() {
    const image = $("brand-logo");
    const {src} = logos[brandLogoKey()];
    if (image.getAttribute("src") !== src) image.src = src;
  }
  function refresh() {
    advanced.sync();
    if ((skillWork && (skillWork.item !== asset() || skillWork.base !== current())) || (skillPreview && !activeSkill())) clearSkills();
    const item = asset();
    $("asset-title").textContent = item ? baseName(item.name) : "Intet aktivt billede";
    $("asset-meta").textContent = item ? `${item.info?.width || "?"} × ${item.info?.height || "?"} px · ${(item.nativeFormat || item.blob.type.split("/")[1]).toUpperCase()}${item.generated ? " · genereret" : ""}` : "Importér JPEG, PNG, WebP, HEIF eller RAW";
    document.documentElement.dataset.theme = project.theme === "pearl" ? "light" : "dark";
    applyBrandLogo();
    for (const button of $("room-nav").querySelectorAll("[data-room]")) {
      if (button.dataset.room === ui.room) button.setAttribute("aria-current","page");
      else button.removeAttribute("aria-current");
    }
    const shell = document.querySelector(".app-shell");
    if (shell) shell.dataset.room = ui.room;
    if (isViewer()) { renderInspector(); renderFilm(); }
    else $("inspector").replaceChildren();
    renderRoom();
    paintViewControls();
    scheduleRender();
  }
  function setRoom(room) {
    if (!names[room]) return;
    if (ui.room !== room) { advanced.cancel();clearSkills();ui.suggestion = null; ui.draft = null; ui.clean = false; ui.maskId = null; }
    ui.room = room;
    refresh();
  }
  const commands = [
    {key:"sharp",label:"Vis mine skarpeste billeder",detail:"Sorterer biblioteket efter målte kanter i originalerne. Ingen billeder ændres."},
    {key:"sky",label:"Dæmp kun himlen",detail:"Viser en lokal forhåndsvisning med en beregnet, redigerbar maske. Ændringen afventer dit valg."},
    {key:"duplicates",label:"Find mulige dubletter",detail:"Sammenligner luminans-fingeraftryk og proportioner. Mulige match vises til manuel kontrol."},
    {key:"compare",label:"Sammenlign før/efter",detail:"Viser Original og Redigeret med fælles geometri."},
    {key:"clean",label:"Vis ren billedvisning",detail:"Viser billedet uden værktøjer og markeringer."},
    {key:"save",label:"Gem projekt",detail:"Opretter en projektfil med originaler og historik."},
    {key:"export",label:"Eksportér billedkopi",detail:"Åbner valg af format, størrelse og metadata."},
    {key:"skills",label:"Åbn billedfærdigheder",detail:"Viser de lokale, målestyrede billedfærdigheder."},
    {key:"auto",label:"Beregn automatisk forslag",detail:"Måler billedet før og efter en foreslået lokal rettelse."},
    {key:"portrait",label:"Åbn portrætstudio",detail:"Åbner portrætredigering og frilægning."},
    {key:"toolbox:lasso",label:"Lasso og udklip",detail:"Markér et motiv, fjern baggrunden eller lav et objektlag til et andet billede."},
    {key:"toolbox:shadow",label:"Fjern skygger",detail:"Se en lokal lyskorrektion og tilpas styrken."},
    {key:"toolbox:reflection",label:"Fjern refleksioner",detail:"Dæmp genskin i billedet eller i en lassomarkering."},
    {key:"books",label:"Åbn fotobog og scrapbog",detail:"Går til Bøger og design."},
  ];
  function commandResults(value = "") {
    const normalize = s => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu,"").replace(/[^a-z0-9 ]/g,"");
    const q = normalize(value).trim();
    const candidates = q ? [...commands,...skillCommands] : commands;
    const matches = q ? candidates.filter(command=>normalize(command.label + " " + command.detail).includes(q)) : candidates;
    if (!matches.length && /himmel|sky/.test(q)) matches.push(commands[1]);
    if (!matches.length && /skarp|sharp/.test(q)) matches.push(commands[0]);
    $("command-results").innerHTML = matches.map(cmd =>
      `<li><button type="button" data-do="command-pick" data-value="${cmd.key}"><strong>${cmd.label}</strong><small>${cmd.detail}</small></button></li>`
    ).join("") || "<li>Ingen kendt handling matcher. Prøv et af studiets kommandoord.</li>";
  }
  function openCommands() {
    showModal("Hvad vil du gøre?", `<div class="command-content"><label for="command-entry">Søg efter en handling</label><input id="command-entry" type="search" data-autofocus placeholder="Prøv Dæmp kun himlen"><ul id="command-results" class="command-results"></ul><div id="command-confirmation" aria-live="polite"></div></div>`,{command:true});
    commandResults();
  }
  function duplicateReport() {
    const candidates = project.assets.filter(item=>!item.deleted && item.info?.hash);
    const pairs = [];
    for (const [index,a] of candidates.entries()) for (const b of candidates.slice(index+1)) {
      const distance = Engine.hashDistance(a.info.hash,b.info.hash);
      if (distance <= 8 && Math.abs(Math.log((a.info.width/a.info.height)/(b.info.width/b.info.height))) < .12) pairs.push({a,b,distance});
    }
    showModal("Mulige dubletter", `<p>Foreslået ud fra luminans-fingeraftryk og billedforhold. Lignende kompositioner kan give falske match.</p>
      ${pairs.length ? `<ul class="stack">${pairs.map(({a,b,distance})=>`<li>${escape(a.name)} ↔ ${escape(b.name)} · afstand ${distance}</li>`).join("")}</ul>` : "<p>Ingen match ved den valgte afstand.</p>"}`);
  }
  function openExport() {
    if (!asset()) { notify("Importér først et billede."); return; }
    showModal("Eksportér billedkopi", `<form id="export-form" class="stack"><label class="field">Format<select name="format" data-autofocus><option value="image/jpeg">JPEG</option><option value="image/png">PNG</option><option value="image/webp">WebP</option></select></label>
      <label class="field">Længste side i billedpunkter<input name="side" type="number" min="1" max="16384" placeholder="Original opløsning"></label>
      <label class="field">Kvalitet for JPEG og WebP<input name="quality" type="number" value="92" min="1" max="100"></label>
      <label class="inline-field"><input name="transparent" type="checkbox" checked> Bevar gennemsigtighed i PNG/WebP</label>
      <label class="inline-field"><input name="metadata" type="checkbox"> Bevar optagedato i JPEG (EXIF)</label>
      <p class="subtle">GPS udelades. JPEG får hvid baggrund. Ændringer bages ind i en kopi.</p>
      <div class="control-actions wrap"><button type="submit" class="button primary">Hent billedkopi</button>
      <button type="submit" class="button subtle-button" name="proof" value="1">Hent godkendelsesark</button>
      ${action("cancel-export","Stop","subtle-button")}</div><output id="export-progress" aria-live="polite"></output></form>`);
  }
  let exportController;
  async function doExport(form, makeProof) {
    const item=asset(), data = new FormData(form);
    if (!item || exportController) return;
    const output = $("export-progress");
    const format = data.get("format");
    const options = {maxSide:Number(data.get("side")) || null, format, quality:Number(data.get("quality"))/100,
      keepMetadata: data.has("metadata"), flat: format==="image/jpeg" || !data.has("transparent") ? "#fff" : null};
    exportController = new AbortController();
    const {signal} = exportController;
    output.textContent = "Behandler billedet …";
    try {
      const result = await (makeProof ? Engine.proof(image(item),current(),{...options,signal,objectSources:objectSources(item)}) : render(item,current(),{...options,signal}));
      if (signal.aborted) return;
      const suffix = makeProof ? "-godkendelse.png" : `-redigeret.${{"image/jpeg":"jpg","image/png":"png","image/webp":"webp"}[format]}`;
      download(result.blob,`${baseName(item.name)}${suffix}`);
      output.textContent = `${result.width} × ${result.height} px · klar`;
    } catch (error) { output.textContent = isBusyError(error) ? "Eksport stoppet." : errorMessage(error); }
    finally { exportController = null; }
  }
  function previewSuggestion(suggestion) {
    if (!suggestion || !asset()) return;
    advanced.cancel();
    clearSkills();
    ui.maskId = null;
    ui.overlays = true;
    ui.suggestion = {suggestion, strength:suggestion.strength ?? 70,
      maskId:suggestion.patch.masks?.length ? Project.uuid() : null,
      masks:suggestion.patch.masks ? structuredClone(suggestion.patch.masks) : null};
    renderInspector();
    paintViewControls();
    scheduleRender();
  }
  function runCommand(key) {
    closeModal();
    if (key.startsWith("toolbox:")) {
      if (!isViewer()) setRoom("edit");
      toolbox.open(key.slice(8));
      return;
    }
    if (key === "skills" || key.startsWith("skill:")) {
      ui.suggestion = ui.maskId = null;
      ui.clean = false;
      setRoom("ai");
      $("skill-measure")?.focus({preventScroll:true});
      if (key.startsWith("skill:")) measureSkill(key.slice(6));
      return;
    }
    if (key === "sharp") { ui.sort = "sharp"; ui.trash = false; setRoom("library"); }
    if (key === "sky") {
      if (!asset()) { notify("Importér først et billede."); return; }
      if (!isViewer()) setRoom("edit");
      const suggestion = (asset().info?.suggestions || []).find(candidate=>candidate.patch?.masks?.some(mask=>mask.type === "sky"));
      if (suggestion) previewSuggestion(suggestion);
      else { notify("Analysen fandt ingen tilstrækkelig sikker himmelmaske. Brug en gradient eller pensel."); }
    }
    if (key === "duplicates") duplicateReport();
    if (key === "compare") setCompare(true);
    if (key === "clean") setClean(true);
    if (key === "save") saveProject();
    if (key === "export") openExport();
    if (key === "auto") {setRoom("ai");advanced.runAuto();}
    if (key === "portrait") {setRoom("portrait");openPortrait("portrait");}
    if (key === "books") setRoom("design");
  }
  const skillCommands = Skills.catalog.map(skill=>({key:`skill:${skill.id}`,label:skill.label,detail:`${skill.detail} Viser et forslag til godkendelse.`}));
  function stringModal(title,label,operation,value="",id="") {
    showModal(title,`<form id="string-form" data-operation="${operation}" data-value="${escape(id)}" class="stack"><label class="field">${label}<input name="name" value="${escape(value)}" maxlength="80" data-autofocus ${operation === "folder" ? "" : "required"}></label><button class="button primary" type="submit">Gem</button></form>`);
  }
  function memoryForm(id) {
    if (!id && !asset()) return;
    const stored = project.styleMemory.find(preset=>preset.id === id);
    const keys = ["exposure","highlights","shadows","contrast","warmth","tint","saturation"];
    showModal(stored ? "Redigér gemte valg" : "Gem i stilhukommelsen", `<form id="memory-form" data-value="${escape(id)}" class="stack">
      <label class="field">Navn<input name="name" value="${escape(stored?.name || "Mit udtryk")}" required data-autofocus maxlength="60"></label>
      <p class="subtle">Kun de værdier, du vælger her, gemmes som et udtryk.</p>
      ${keys.map(key=>{const [label,min,max,step] = sliders[key];return `<div class="memory-input"><label><input name="use-${key}" type="checkbox" ${(!stored || key in stored.values) ? "checked" : ""}> ${label}</label><input aria-label="${label}" name="${key}" type="number" step="${step}" min="${min}" max="${max}" value="${stored?.values[key] ?? current()[key] ?? 0}"></div>`;}).join("")}
      <button class="button primary" type="submit">Gem valgte værdier</button></form>`);
  }
  function addMask(type) {
    const label = {brush:"Pensel",gradient:"Gradient",cutout:"Frilægning"}[type];
    if (!label || !asset()) return;
    const state = structuredClone(current());
    const next = {id:Project.uuid(),name:label,type,adjustment:{exposure:.55},strength:100,feather:18,refine:0,points:[]};
    if (type === "gradient") next.gradient = {from:{x:.5,y:0},to:{x:.5,y:.5}};
    state.masks = [...(state.masks || []),next];
    Object.assign(ui,{tab:"masks",maskId:next.id,tool:"paint",overlays:true,compare:false});
    commit(asset(),state,`Opret ${label.toLocaleLowerCase("da")}`);
    paintViewControls();
  }
  function slide(event) {
    const el = event.target;
    const key = el.dataset.slider || el.dataset.number;
    const item = asset();
    if (!key || !item || el.value === "") return;
    const end = event.type === "change";
    const value = Math.min(Number(el.max),Math.max(Number(el.min),Number(el.value)));
    if (!Number.isFinite(value)) return;
    const counterpart = document.getElementById(`${el.dataset.slider ? "value" : "slider"}-${key}`);
    if (counterpart) counterpart.value = String(value);
    if (key === "suggestion") { ui.suggestion.strength=value; scheduleRender(); return; }
    if (key === "brush") { ui.brush=value/100; return; }
    const state = structuredClone(current());
    let label = el.parentElement.querySelector("label")?.textContent || "Justering";
    if (key.startsWith("curve-")) {
      state.curve ||= [0,0,0];
      state.curve[Number(key.at(-1))] = value;
      label = "Tonekurve";
    } else if (key.startsWith("crop-")) {
      const field = key.at(-1), crop=state.crop ||= {x:0,y:0,w:1,h:1};
      crop[field] = value/100;
      crop.w = Math.min(crop.w,1-crop.x);
      crop.h = Math.min(crop.h,1-crop.y);
      label = "Beskæring";
    } else if (key.startsWith("mask-")) {
      const mask = state.masks?.find(mask=>mask.id === ui.maskId);
      if (!mask) return;
      if (key === "mask-exposure") mask.adjustment.exposure=value;
      else mask[key.slice(5)]=value;
    } else if (sliders[key]) state[key] = value;
    if (end) { ui.draft = null; commit(item,state,label); scheduleRender(); }
    else { ui.draft=state; scheduleRender(); }
  }
  function startStroke(event) {
    if (event.button !== 0 || !asset()) return;
    if (stroke) return;
    const state = ui.suggestion ? suggestionState(ui.suggestion) : structuredClone(current());
    const mask = state.masks?.find(mask=>mask.id === (ui.suggestion?.maskId || ui.maskId));
    if (!mask) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const first = point(event);
    stroke = {state,mask,first,pointer:event.pointerId};
    if (mask.type === "gradient" && ui.tool === "paint") mask.gradient={from:first,to:first};
    else (mask.points ||= []).push({...first,move:true});
    updateStrokePreview();
  }
  function updateStrokePreview() {
    if (ui.suggestion) ui.suggestion.masks = [structuredClone(stroke.mask)];
    else ui.draft = stroke.state;
    scheduleRender();
  }
  function moveStroke(event) {
    if (!stroke || stroke.pointer !== event.pointerId) return;
    const next = point(event);
    if (stroke.mask.type === "gradient" && ui.tool === "paint") stroke.mask.gradient.to=next;
    else {
      const last = stroke.mask.points.at(-1);
      if (Math.hypot(last.x-next.x,last.y-next.y) < .003) return;
      stroke.mask.points.push(next);
    }
    updateStrokePreview();
  }
  function finishStroke(event) {
    if (!stroke || stroke.pointer !== event.pointerId) return;
    if (!ui.suggestion) {
      ui.draft = null;
      commit(asset(),stroke.state,ui.tool === "erase" ? "Gendan i maske" : "Tegn på maske");
    }
    stroke = null;
    scheduleRender();
  }
  function generateDialog() {
    if (!asset()) return;
    showModal("Generativ redigering",`<form id="generation-form" class="stack">
      <label class="field">Opgave<select name="mode"><option>Fjern</option><option>Udvid</option><option>Erstat</option></select></label>
      <label class="field">Instruktion<textarea name="prompt" required maxlength="2500" rows="3" placeholder="Beskriv ændringen"></textarea></label>
      <label class="field">ComfyUI-arbejdsgang som API-JSON<input name="workflow" type="file" accept=".json,application/json" required></label>
      <label class="field">PNG-maske, hvis arbejdsgangen bruger en<input name="mask" type="file" accept="image/png,.png"></label>
      <p class="subtle">Vælg en arbejdsgang, du har gjort klar i ComfyUI. Se startvejledningen for at eksportere den. Forbindelsen afprøves ved afsendelse.</p>
      <button class="button primary" type="submit">Se hvad der sendes</button></form>`);
  }
  function localGeneration(mode = "remove", initialMask = null) {
    const item=asset(), target=project;
    if (!item) return;
    const snapshot=structuredClone(current());
    return window.GlassLocalGeneration.open({item,mode,initialMask,showModal,closeModal,notify,errorMessage,render:options=>render(item,snapshot,options),
      accept:async (blob,generation)=>{
        if(project!==target || !project.assets.includes(item) || item.deleted) throw Error("Åbn kildebilledets projekt, før resultatet gemmes.");
        const labels={remove:"fjernelse",extend:"udvidelse",replace:"erstatning"};
        const filename=`${baseName(item.name)} · ${labels[generation.mode]}.png`;
        const info=await Engine.inspect(blob);
        if(project!==target || item.deleted) throw Error("Projektet eller kilden er ændret.");
        const result=Project.add(project,blob,filename,info,{generated:true,sourceId:item.id,
          generation:{...generation,at:Date.now()},folder:item.folder,imported:Date.now()});
        closeModal();activate(result.id,"edit");await persist();
        notify("Genereret version gemt");
      },
    });
  }
  function openPortrait(initialMode) {
    const selected = asset(), target = project;
    if (!selected) {notify("Importér et billede til portrætstudiet.");return;}
    const previous = selected.portrait;
    const prior = previous?.kind === initialMode && project.assets.find(item=>item.id===previous.sourceId && !item.deleted);
    const source = prior || selected;
    const base = structuredClone(prior ? previous.state : current());
    showModal(initialMode === "background" ? "Fjern baggrund" : "Portrætstudio",'<div id="studio-portrait-host"></div>');
    $("modal").classList.add("studio-portrait-modal");
    const session = portraitSession = {};
    portraitCleanup = window.GlassPortrait.mount($("studio-portrait-host"),{
      initialMode,errorMessage,
      load:async()=>{
        let rendered;
        try { rendered=await render(source,base,{maxSide:null,format:"image/png"}); }
        catch(error) {
          if (!String(error.message).includes("eksportgrænsen")) throw error;
          rendered=await render(source,base,{maxSide:4096,format:"image/png"});
        }
        return {blob:rendered.blob,name:source.name,config:prior ? previous.config : undefined};
      },
      apply:async({blob,name,kind,config})=>{
        if (project!==target || source.deleted || !target.assets.includes(source)) throw Error("Åbn kildens projekt, før resultatet gemmes.");
        const info=await Engine.inspect(blob);
        if (project!==target || source.deleted || portraitSession!==session) throw Error("Portrætvinduet eller kilden er ændret.");
        const portrait=Project.add(target,blob,name,info,{folder:source.folder,sourceId:source.id,
          portrait:{sourceId:source.id,state:base,config,kind},imported:Date.now()});
        closeModal();activate(portrait.id,"portrait");await persist();
        notify("Portrætversionen er gemt i projektet.");
      },
      onCancel:closeModal,
    });
  }
  let generationPlan;
  async function planGeneration(form) {
    const data = new FormData(form), item = asset();
    if (!item) return;
    try {
      const file = data.get("workflow"), mask = data.get("mask");
      if (file.size > 2_000_000) throw Error("Arbejdsgangsfilen fylder mere end 2 MB.");
      const content = await file.text();
      let workflow;
      try { workflow = JSON.parse(content); }
      catch { throw Error("Arbejdsgangsfilen indeholder ikke gyldig JSON. Eksportér den igen fra ComfyUI som API-JSON."); }
      if (!workflow || !Object.values(workflow).every(node=>typeof node?.class_type==="string" && node.inputs) ||
          !content.includes("GLASSLINE_INPUT") || !content.includes("GLASSLINE_PROMPT")) throw Error("Arbejdsgangen skal være i API-JSON med GLASSLINE_INPUT og GLASSLINE_PROMPT.");
      const needsMask = content.includes("GLASSLINE_MASK");
      if (Boolean(mask.size) !== needsMask) throw Error(needsMask ?
        "Vælg en PNG-maske til GLASSLINE_MASK." : "Fjern maskefilen, eller vælg en arbejdsgang med GLASSLINE_MASK.");
      const port = project.aiSource?.port || 8188;
      generationPlan = {workflow,item,state:structuredClone(current()),mask:mask.size ? mask : null,prompt:data.get("prompt"),mode:data.get("mode"),port, projectId:project.id};
      showModal("Godkend afsendelse til ComfyUI",`<dl class="metric-list"><div><dt>Modtager</dt><dd>127.0.0.1:${port}</dd></div><div><dt>Billedkopi</dt><dd>${escape(item.name)} som PNG uden metadata</dd></div><div><dt>Arbejdsgang</dt><dd>${escape(file.name)}</dd></div><div><dt>Maske</dt><dd>${escape(mask.size ? mask.name : "Ingen")}</dd></div><div><dt>Instruktion</dt><dd>${escape(data.get("prompt"))}</dd></div></dl><p>Brug arbejdsgange og modeller, du har gennemgået. ComfyUI kan køre brugerinstallerede noder.</p><div class="control-actions wrap">${action("send-generation","Godkend og kør","primary")}${action("close-modal","Annuller","subtle-button")}</div>`);
    } catch (error) { notify(errorMessage(error),true); }
  }
  async function generation() {
    const plan = generationPlan;
    if (!plan || generationController) return;
    generationPlan = null;
    generationController = new AbortController();
    const {signal} = generationController;
    showModal("ComfyUI",`<p id="generation-status" role="status">Forbereder billedkopi …</p>${action("stop-generation","Stop ventetid","subtle-button")}<p class="subtle">Et job, der allerede er i ComfyUI, styres fra ComfyUI.</p>`);
    const progress = $("generation-status");
    const call = async (target,options = {}) => {
      const response = await fetch(`/comfy/${plan.port}/${target}`,{...options,signal,headers:{"X-Glassline-Local":"1",...options.headers}});
      if (!response.ok) throw Error(`ComfyUI afviste anmodningen (HTTP ${response.status}). Se ComfyUI for detaljerne.`);
      return response;
    };
    async function upload(blob,filename) {
      const form = new FormData();
      form.append("image",blob,filename);
      const saved = await (await call("upload/image",{method:"POST",body:form})).json();
      if (!saved.name) throw Error("ComfyUI gav ikke et filnavn.");
      return saved.subfolder ? `${saved.subfolder}/${saved.name}` : saved.name;
    }
    try {
      if (!await window.StudioInstall.hostAvailable()) throw Error("ComfyUI kræver den lokale studioserver på Windows.");
      await call("system_stats");
      const image = await render(plan.item,plan.state,{maxSide:2048,format:"image/png",signal});
      const id = Project.uuid();
      progress.textContent = "Sender den godkendte billedkopi …";
      const source = await upload(image.blob,`glassline-${id}.png`);
      const mask = plan.mask ? await upload(plan.mask,`glassline-${id}-mask.png`) : "";
      const replacements = {GLASSLINE_INPUT:source,GLASSLINE_MASK:mask,GLASSLINE_PROMPT:plan.prompt};
      const workflow = JSON.parse(JSON.stringify(plan.workflow),(_,value)=>typeof value==="string" ?
        value.replace(/GLASSLINE_(INPUT|MASK|PROMPT)/g,tag=>replacements[tag]) : value);
      const queue = await (await call("prompt",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({prompt:workflow,client_id:id})})).json();
      if (!queue.prompt_id) throw Error("ComfyUI accepterede ikke arbejdsgangen.");
      progress.textContent = "Arbejdsgangen er sendt. Venter på billedet …";
      for (let attempt=0;attempt<360;attempt++) {
        await new Promise(resolve=>setTimeout(resolve,1500));
        if (signal.aborted) break;
        const history = (await (await call(`history/${encodeURIComponent(queue.prompt_id)}`)).json())[queue.prompt_id];
        if (history?.status?.status_str === "error") throw Error("Modellen rapporterede en fejl. Se ComfyUI for detaljerne.");
        const result = Object.values(history?.outputs || {}).flatMap(output=>output.images || [])[0];
        if (!result) {
          if (history?.status?.completed) throw Error("Arbejdsgangen sluttede uden et billede. Tilføj noden Save Image i ComfyUI.");
          continue;
        }
        const query = new URLSearchParams({filename:result.filename,subfolder:result.subfolder||"",type:result.type||"output"});
        const blob = await (await call(`view?${query}`)).blob();
        if (project.id !== plan.projectId) throw Error("Åbn projektet med kildebilledet igen, før du kører arbejdsgangen.");
        const extension = ({"image/jpeg":"jpg","image/png":"png","image/webp":"webp"})[blob.type];
        if (!extension) throw Error("ComfyUI leverede et billedformat, som studiet ikke kan åbne.");
        closeModal();
        await importFiles([new File([blob],`${baseName(plan.item.name)} · genereret.${extension}`,{type:blob.type})],
          {generated:true, sourceId:plan.item.id, generation:{mode:plan.mode,source:"ComfyUI",at:Date.now()}});
        return;
      }
      progress.textContent = signal.aborted ? "Ventetiden er stoppet." : "Der kom intet billede inden for ventetiden. Se status i ComfyUI.";
    } catch (error) { progress.textContent = signal.aborted ? "Ventetiden er stoppet." : errorMessage(error); }
    finally { generationController = null; }
  }
  const handlers = {
    import:()=> $("import-file").click(),
    "import-folder":()=> $("folder-file").click(),
    open:()=> $("project-file").click(),
    save:saveProject,
    export:openExport,
    command:openCommands,
    undo:()=>undoOrRedo(-1),
    redo:()=>undoOrRedo(1),
    compare:()=>setCompare(),
    clean:()=>setClean(),
    clipping:()=>{ui.clipping=!ui.clipping;ui.overlays=true;paintViewControls();scheduleRender();},
    overlays:()=>{ui.overlays=!ui.overlays;paintViewControls();scheduleRender();},
    mask:()=>{if (!isViewer() || ui.room==="ai") setRoom("edit");ui.tab=ui.tab==="masks" ? "tones" : "masks";ui.suggestion=null;renderInspector();paintViewControls();scheduleRender();},
    "close-modal":closeModal,
    "choose-asset":id=>activate(id),
    "open-asset":id=>activate(id,"edit"),
    current:()=>setRoom("edit"),
    "inspector-tab":tab=>{Object.assign(ui,{tab,draft:null,suggestion:null});renderInspector();paintViewControls();scheduleRender();},
    "name-version":()=>{if(asset()) stringModal("Gem navngiven version","Versionsnavn","version","",asset().id);},
    history:index=>{
      const item=asset(), next=Number(index);
      if (item?.history[next]) {jump(next-item.cursor);renderInspector();}
    },
    version:id=>{
      const item=asset();
      if (!item) return;
      if (id==="original") {jump(-item.cursor);return;}
      const saved=item.versions.find(version=>version.id===id);
      if (saved && commit(item,saved.state,`Version · ${saved.name}`)) notify(`Versionen ${saved.name} er aktiv`);
    },
    "preview-suggestion":id=>previewSuggestion(suggestions(asset()).find(suggestion=>suggestion.id===id)),
    skill:measureSkill,
    "skill-measure":()=>measureSkill(),
    "skill-close":()=>{
      const selected = activeSkill()?.skill.id;
      clearSkills();
      redrawSkills(selected ? `skill-card-${selected}` : "skill-measure");
      scheduleRender();
    },
    "skill-apply":()=>{
      const preview = activeSkill();
      if (!preview) return;
      const next = skillState(preview);
      if (Object.keys(next.changed).length && commit(preview.item,next.state,`Færdighed · ${preview.skill.label}`)) {
        $(`skill-card-${preview.skill.id}`)?.focus({preventScroll:true});
        notify("Færdigheden er anvendt.");
      }
    },
    "close-preview":()=>{ui.suggestion=null;ui.maskId=null;refresh();},
    "accept-suggestion":()=>{
      if (!ui.suggestion) return;
      const pending=ui.suggestion;
      ui.maskId=null;
      if (commit(asset(),suggestionState(pending),pending.suggestion.title,`suggestion:${pending.suggestion.id}`)) notify("Forslaget er anvendt");
      refresh();
    },
    "dismiss-suggestion":()=>{
      if (!ui.suggestion || !asset()) return;
      (asset().rejected ||= []).push(ui.suggestion.suggestion.id);
      Object.assign(ui,{suggestion:null,maskId:null});
      refresh();save();notify("Forslaget er afvist");
    },
    "suggestion-mask":()=>{
      if (!ui.suggestion?.maskId) return;
      ui.suggestion.drawing=!ui.suggestion.drawing;
      ui.maskId=ui.suggestion.drawing ? ui.suggestion.maskId : null;
      if (ui.suggestion.drawing) ui.compare=false;
      renderInspector();paintViewControls();scheduleRender();
    },
    "add-mask":addMask,
    "select-mask":id=>{ui.maskId=id;ui.overlays=true;ui.compare=false;renderInspector();paintViewControls();scheduleRender();},
    "delete-mask":()=>{
      const next=structuredClone(current());next.masks=next.masks.filter(mask=>mask.id!==ui.maskId);ui.maskId=null;commit(asset(),next,"Fjern maske");paintViewControls();
    },
    paint:()=>{ui.tool="paint";renderInspector();},
    erase:()=>{ui.tool="erase";renderInspector();},
    "reset-geometry":()=>commit(asset(),{...current(),...geometry(Engine.defaults())},"Nulstil geometri"),
    "cancel-export":()=>exportController?.abort(),
    trash:()=>{ui.trash=!ui.trash;renderRoom();},
    "delete-asset":id=>{
      const item=project.assets.find(image=>image.id===id);if(!item)return;
      item.deleted=true;
      if (project.activeId===id) project.activeId=project.assets.find(image=>!image.deleted)?.id || null;
      refresh();save();notify("Billedet ligger i papirkurven");
    },
    restore:id=>{
      const item=project.assets.find(image=>image.id===id);if(!item)return;
      item.deleted=false;refresh();save();notify("Billedet er gendannet");
    },
    "move-folder":id=>{
      const item=project.assets.find(image=>image.id===id);
      if(item) stringModal("Flyt billede","Mappenavn · tomt felt flytter til roden","folder",item.folder,id);
    },
    remember:()=>memoryForm(""),
    "edit-memory":id=>memoryForm(id),
    "delete-memory":id=>{project.styleMemory=project.styleMemory.filter(preset=>preset.id!==id);save();renderRoom();},
    "apply-memory":id=>{
      const preset=project.styleMemory.find(preset=>preset.id===id);
      if (preset && commit(asset(),{...current(),...preset.values},`Stilhukommelse · ${preset.name}`)) notify("De gemte justeringer er anvendt");
    },
    duplicates:duplicateReport,
    "command-pick":key=>{
      const cmd=[...commands,...skillCommands].find(command=>command.key===key);if(!cmd)return;
      $("command-confirmation").innerHTML=`<h3>${cmd.label}</h3><p>${cmd.detail}</p>${action("command-run","Fortsæt","primary",`data-value="${cmd.key}"`)}`;
      $("command-confirmation").querySelector("button")?.focus();
    },
    "command-run":runCommand,
    generate:()=>localGeneration(),
    "object-remove":()=>localGeneration("remove"),
    "toolbox-lasso":()=>toolbox.open("lasso"),
    "portrait-studio":()=>openPortrait("portrait"),
    "portrait-background":()=>openPortrait("background"),
    "studio-jump":id=>{
      if (!["studio-auto","studio-memory","skills-title","studio-objects"].includes(id)) return;
      const target=$(id);
      if (target) {target.tabIndex=-1;target.focus({preventScroll:true});target.scrollIntoView({block:"start"});}
    },
    "install-app":()=>window.StudioInstall.prompt().catch(error=>notify(errorMessage(error),true)),
    "generate-comfy":generateDialog,
    "stop-import":()=>importController?.abort(),
    "send-generation":generation,
    "stop-generation":()=>generationController?.abort(),
    "reload-local":()=>location.reload(),
    "open-project-confirm":()=>{
      if (!pendingProject) return;
      importController?.abort();
      project=pendingProject;pendingProject=null;
      clearViewer();
      for (const url of thumbnails.values()) if (url.startsWith("blob:")) URL.revokeObjectURL(url);
      thumbnails.clear();
      Object.assign(ui,{compare:false,split:50,zoom:100,panX:0,panY:0,draft:null,suggestion:null,maskId:null,tab:"tones"});
      closeModal();
      setRoom("edit");
      persist();
      notify("Projektet er genåbnet");
    },
  };
  let pendingProject;
  async function loadProject(file) {
    if (!file) return;
    try {
      pendingProject=await Project.unpack(file);
      if (!pendingProject.assets.some(item=>item.id===pendingProject.activeId && !item.deleted)) pendingProject.activeId=pendingProject.assets.find(item=>!item.deleted)?.id ?? null;
      if (!project.assets.some(item=>!item.demo || item.cursor>0 || item.versions.length)) handlers["open-project-confirm"]();
      else showModal("Åbn projekt",`<p>Fortsæt med ${escape(file.name)}, som indeholder ${pendingProject.assets.length} originale billeder. Gem først det projekt, der er åbent, hvis du vil kunne vende tilbage til det.</p><div class="control-actions wrap">${action("save","Gem aktuelt projekt","subtle-button")}${action("open-project-confirm","Åbn valgt projekt","primary")}</div>`);
    } catch (error) { notify(errorMessage(error),true); }
  }
  // The designer works on a rendered copy. The project retains its original,
  // native derivative, slider history and all the new PNG assets.
  let toolbox, toolboxSource;
  function hasPendingToolEdits() {
    return Boolean(ui.suggestion || ui.draft || activeSkill() || skillWork || advanced.active() || advanced.isBusy());
  }
  let toolboxTicket = 0;
  const toolboxRedo = new WeakMap();

  function stillCurrent(source) {
    return source && source.project === project && source.item === asset()
      && source.entry === source.item.history[source.item.cursor]
      && !tabConflict && !hasPendingToolEdits();
  }
  async function toolboxSnapshot() {
    const ticket = ++toolboxTicket, item = asset();
    toolboxSource = null;
    if (!item) return null;
    if (tabConflict) throw Error('En anden fane har gemt projektet. Gem dit arbejde og genåbn det i én fane.');
    if (hasPendingToolEdits()) throw Error('Afslut den åbne forhåndsvisning, inden du bruger værktøjskassen.');
    const source = {project, item, entry:item.history[item.cursor]};
    const frame = await render(item, source.entry.state, {maxSide:0, format:'image/png'});
    const bitmap = await createImageBitmap(frame.blob);
    try {
      if (ticket !== toolboxTicket || !stillCurrent(source)) throw Error('Billedet er ændret. Åbn værktøjskassen igen.');
      const canvas = Object.assign(document.createElement('canvas'), {width:bitmap.width, height:bitmap.height});
      canvas.getContext('2d', {willReadFrequently:true}).drawImage(bitmap, 0, 0);
      toolboxSource = source;
      return canvas;
    } finally {bitmap.close();}
  }
  async function toolboxCommit(canvas, label) {
    const source = toolboxSource;
    const changed = () => Error('Billedet eller projektet er ændret. Åbn værktøjskassen igen.');
    if (!stillCurrent(source)) throw changed();
    const blob = await new Promise((resolve, reject) => canvas.toBlob(
      result => result ? resolve(result) : reject(Error('Billedkopien kunne ikke gemmes som PNG.')), 'image/png'));
    const info = await Engine.inspect(blob);
    if (!stillCurrent(source) || source !== toolboxSource) throw changed();
    const parent = source.item;
    const stem = parent.studioBase || baseName(parent.name);
    const item = Project.add(project, blob, stem + ' · ' + label + '.png', info, {
      imported:Date.now(), folder:parent.folder, sourceId:parent.id, studioBase:stem,
      studioTool:{label, parentCursor:parent.cursor, parentAt:source.entry.at},
    });
    toolboxSource = null;
    activate(item.id, 'edit');
    const saved = await persist();
    if (saved) notify(label + ' er gemt som en ny billedkopi.');
    else notify('Kopien er åben, men den lokale lagring mislykkedes. Brug Gem projekt for at beholde den.', true);
    return true;
  }
  function toolParent(item) {
    if (!item?.studioTool || item.cursor !== 0) return null;
    return project.assets.find(parent => !parent.deleted && parent.id === item.sourceId
      && parent.cursor === item.studioTool.parentCursor
      && parent.history[parent.cursor]?.at === item.studioTool.parentAt);
  }
  function toolChild(item) {
    const next = item && toolboxRedo.get(item);
    if (next && next.entry === item.history[item.cursor] && !next.child.deleted
      && project.assets.includes(next.child)) return next.child;
    return null;
  }
  function undoOrRedo(direction) {
    const item = asset();
    if (!item) return;
    const parent = direction === -1 && toolParent(item);
    const child = direction === 1 && toolChild(item);
    if (parent) {
      toolboxRedo.set(parent, {entry:parent.history[parent.cursor], child:item});
      activate(parent.id, 'edit');
      notify('Tilbage til kildebilledet. Kopien ligger i biblioteket.');
    } else if (child) {
      toolboxRedo.delete(item);
      activate(child.id, 'edit');
    } else {
      jump(direction);
    }
  }
  function mountToolbox() {
    const tab = key => () => {
      setRoom('edit');
      handlers['inspector-tab'](key);
    };
    toolbox = window.StudioTools.mount({
      anchor:document.querySelector('.view-actions'),
      snapshot:toolboxSnapshot, commit:toolboxCommit, notify,errorMessage,
      openModel(maskCanvas) {
        if (!stillCurrent(toolboxSource)) throw Error('Åbn værktøjskassen igen på det billede, du vil redigere.');
        return localGeneration('remove', maskCanvas);
      },
      layerTargets:() => project.assets.filter(item => !item.deleted && item !== asset())
        .map(({id,name}) => ({id,name})),
      async placeLayer(file, targetId) {
        const source=toolboxSource;
        if (!stillCurrent(source)) throw Error('Kildebilledet er ændret. Åbn værktøjskassen igen.');
        const target=project.assets.find(item=>item.id===targetId && !item.deleted && item!==source.item);
        if (!target) throw Error('Vælg et andet billede i projektet.');
        if ((Project.state(target).objects?.length || 0)>=6 || (target.objectSources?.length || 0)>=48)
          throw Error('Der er ikke plads til flere objektlag på dette billede.');
        const returnRoom=ui.room;
        activate(target.id,'portrait');
        try {
          if (!await advanced.addObject(file)) throw Error('Objektlaget kunne ikke klargøres.');
        } catch (error) {
          if (source.project === project && target === asset() && !source.item.deleted)
            activate(source.item.id,returnRoom);
          throw error;
        }
        $('studio-objects')?.scrollIntoView({block:'nearest'});
      },
      shortcuts:[
        {label:'Importér billeder', run:handlers.import},
        {label:'Tone og lys', run:tab('tones')}, {label:'Farve', run:tab('color')},
        {label:'Beskæring og rotation', run:tab('shape')}, {label:'Penselmasker', run:tab('masks')},
        {label:'Automatisk analyse og færdigheder', run:() => setRoom('ai')},
        {label:'Portrætstudio', run:() => setRoom('portrait')},
        {label:'Objektlag', run:() => {setRoom('portrait');handlers['studio-jump']('studio-objects');}},
        {label:'Bøger og design', run:() => setRoom('design')},
        {label:'Lokal modelredigering', run:handlers.generate}, {label:'Eksportér billede', run:handlers.export}
      ]
    });
  }

  function bind() {
    mountToolbox();
    document.addEventListener("click",event=>{
      const studioAction=event.target.closest("[data-studio-action]");
      if (studioAction) {advanced.action(studioAction);return;}
      const operation=event.target.closest("[data-do]");
      if (operation) { handlers[operation.dataset.do]?.(operation.dataset.value);return; }
      const room=event.target.closest("#room-nav [data-room]");
      if (room) setRoom(room.dataset.room);
    });
    for (const id of ["import","open","save","export","command","undo","redo","compare","clean","mask","clipping","overlays"]) $(`action-${id}`)?.addEventListener("click",()=>handlers[id]());
    $("import-file").addEventListener("change",event=>{const files=Array.from(event.target.files);event.target.value="";importFiles(files);});
    if (!$("folder-file")) {
      const folder=document.createElement("input");folder.type="file";folder.id="folder-file";folder.hidden=true;folder.multiple=true;folder.setAttribute("webkitdirectory","");document.body.append(folder);
    }
    $("folder-file").addEventListener("change",event=>{const files=Array.from(event.target.files);event.target.value="";importFiles(files);});
    $("project-file").addEventListener("change",event=>{const file=event.target.files[0];event.target.value="";loadProject(file);});
    $("split-range").addEventListener("input",event=>{ui.split=Number(event.target.value);paintViewControls();});
    $("zoom-range").addEventListener("input",event=>setZoom(event.target.value));
    $("brush-surface").addEventListener("pointerdown",startStroke);
    $("brush-surface").addEventListener("pointermove",moveStroke);
    $("brush-surface").addEventListener("pointerup",finishStroke);
    $("brush-surface").addEventListener("pointercancel",finishStroke);
    $("brush-surface").addEventListener("lostpointercapture",finishStroke);
    const viewer=$("viewer");
    viewer.addEventListener("pointerdown",event=>{
      if (!asset() || event.target.closest("button,input,.viewer-toolbar,.viewer-controls") || event.target.id==="brush-surface") return;
      if (ui.zoom<=100 && event.pointerType!=="touch") return;
      viewer.setPointerCapture(event.pointerId);
      if (event.pointerType==="touch" && pan) {
        pinch={id:event.pointerId,x:event.clientX,y:event.clientY, zoom:ui.zoom, initial:Math.hypot(event.clientX-pan.x,event.clientY-pan.y)};
      } else pan={id:event.pointerId,x:event.clientX,y:event.clientY};
    });
    viewer.addEventListener("pointermove",event=>{
      if (!pan) return;
      if (pinch && event.pointerId===pinch.id) {pinch.x=event.clientX;pinch.y=event.clientY;}
      else if (event.pointerId===pan.id) {
        if (!pinch && ui.zoom>100) {
          const limitX=$("artboard").offsetWidth*(ui.zoom/100)/2, limitY=$("artboard").offsetHeight*(ui.zoom/100)/2;
          ui.panX=Math.min(limitX,Math.max(-limitX,ui.panX+event.clientX-pan.x));
          ui.panY=Math.min(limitY,Math.max(-limitY,ui.panY+event.clientY-pan.y));
        }
        pan.x=event.clientX;pan.y=event.clientY;
      }
      if (pinch && pinch.initial>0) setZoom(pinch.zoom*Math.hypot(pinch.x-pan.x,pinch.y-pan.y)/pinch.initial);
      else layoutImage();
    });
    for (const name of ["pointerup","pointercancel"]) viewer.addEventListener(name,event=>{if(pan?.id===event.pointerId) pan=null;if(pinch?.id===event.pointerId || !pan) pinch=null;});
    viewer.addEventListener("wheel",event=>{if (event.ctrlKey && asset()) {event.preventDefault();setZoom(ui.zoom+(event.deltaY<0?10:-10));}},{passive:false});
    new ResizeObserver(()=>layoutImage()).observe(viewer);
    document.addEventListener("input",event=>{
      const node=event.target;
      if (node.dataset.studioObject) {advanced.moveObject(node);return;}
      if (node.dataset.slider || node.dataset.number) slide(event);
      if (node.id==="skill-strength") setSkillStrength(node.value);
      if (node.id==="command-entry") commandResults(node.value);
      if (node.id==="library-search") {
        ui.query=node.value;
        const selection=node.selectionStart;
        renderRoom();
        $("library-search").focus();
        $("library-search").setSelectionRange(selection,selection);
      }
    });
    const filters={"library-folder":"folder","library-rating":"rating","library-date":"date","library-place":"place","library-sort":"sort"};
    document.addEventListener("change",event=>{
      const node=event.target;
      if (advanced.change(node)) return;
      if (node.dataset.slider || node.dataset.number) slide(event);
      if (node.id==="skills-filter") {
        skillFilter = node.value;
        redrawSkills("skills-filter");
      }
      if (filters[node.id]) {ui[filters[node.id]]=node.type==="checkbox" ? node.checked : node.id==="library-rating" ? Number(node.value) : node.value;renderRoom();}
      if (node.dataset.rating) {
        const photo=project.assets.find(item=>item.id===node.dataset.rating);
        if(photo){photo.rating=Number(node.value);save();if(ui.rating)renderRoom();}
      }
      if (node.id==="settings-theme") {project.theme=node.value;document.documentElement.dataset.theme=project.theme === "pearl" ? "light" : "dark";save();}
      if (node.id==="settings-brand-logo" && Object.hasOwn(logos,node.value)) {project.brandLogo=node.value;applyBrandLogo();save();}
      if (node.id==="settings-port" && node.validity.valid && node.value) {project.aiSource={port:Number(node.value)};save();}
    });
    document.addEventListener("submit",event=>{
      const form=event.target;
      if (form.id==="export-form") {event.preventDefault();doExport(form,event.submitter?.name==="proof");}
      if (form.id==="generation-form") {event.preventDefault();planGeneration(form);}
      if (form.id==="string-form") {
        event.preventDefault();
        const item=project.assets.find(item=>item.id===form.dataset.value);
        if (!item) return;
        const text=String(new FormData(form).get("name")).trim();
        if (form.dataset.operation==="folder") item.folder=text;
        if (form.dataset.operation==="version" && text) item.versions.push({id:Project.uuid(),name:text,state:structuredClone(Project.state(item))});
        save();closeModal();refresh();
      }
      if (form.id==="memory-form") {
        event.preventDefault();
        const data=new FormData(form);
        const values=Object.fromEntries(Object.keys(sliders).filter(key=>data.has(`use-${key}`)).map(key=>[key,Number(data.get(key))]));
        const existing=project.styleMemory.find(preset=>preset.id===form.dataset.value);
        const change={name:String(data.get("name")).trim(),values};
        if (!change.name) return;
        if (existing) Object.assign(existing,change);
        else project.styleMemory.push({id:Project.uuid(),...change});
        save();closeModal();refresh();notify("Stilhukommelsen er opdateret");
      }
    });
    document.addEventListener("keydown",event=>{
      if ($("studio-tools-dialog")?.open) return;
      const writing=event.target.matches("input,textarea,select,[contenteditable]");
      const key=event.key.toLowerCase(), mod=event.ctrlKey||event.metaKey;
      if (mod && key==="k") {event.preventDefault();openCommands();return;}
      if (mod && key==="s") {event.preventDefault();saveProject();return;}
      if (event.key==="Escape" && ui.clean && !$("modal").open) {setClean(false);return;}
      if (writing || $("modal").open) return;
      if (mod && ["z","y","o"].includes(key)) {
        event.preventDefault();
        if (key==="o") handlers.open();
        else undoOrRedo(key==="y" || event.shiftKey ? 1 : -1);
      }
      if (!mod && key==="b") setCompare();
      if (!mod && key==="f") setClean();
    });
    viewer.addEventListener("dragover",event=>{if(event.dataTransfer.types.includes("Files"))event.preventDefault();});
    viewer.addEventListener("drop",event=>{event.preventDefault();importFiles(Array.from(event.dataTransfer.files));});
    $("modal").addEventListener("close",()=>{if (!$("modal").open) stopPortrait();});
    document.addEventListener("studio-install",()=>{if (ui.room === "settings") renderRoom();});
    window.addEventListener("pagehide",()=>{if(saveTimer)persist();});
    if ("BroadcastChannel" in window) {
      localChannel=new BroadcastChannel("glassline-autosave-v2");
      localChannel.onmessage=event=>{
        if(event.data?.id!==tabId && !tabConflict) {
          tabConflict=true;status("Automatisk lagring er sat på pause i denne fane");notify("En anden fane har gemt. Gem en projektfil her, eller genindlæs fanen.");
        }
      };
    }
  }
  async function boot() {
    document.title = `${name} ${version} · Billedstudio`;
    document.querySelector('meta[name="application-name"]').content = name;
    document.querySelector(".brand").setAttribute("aria-label",`${name} – start`);
    $("modal").setAttribute("aria-label",`Handlinger i ${name}`);
    for (const element of document.querySelectorAll("[data-brand-name]")) element.textContent=name;
    bind();
    const prefs=advanced.prefs();
    Object.assign(ui,{room:prefs.home,zoom:prefs.zoom,split:prefs.split});
    status("Åbner lokalt projekt …");
    try {
      const saved=await Project.localRead();
      if (saved) {
        project=saved;
        refresh();status("Gemt lokalt");
        return;
      }
    } catch (error) { notify(errorMessage(error),true); }
    refresh();
    try {
      const response=await fetch("assets/coast.jpg");
      if(!response.ok) throw Error("Demobilledet er utilgængeligt.");
      const blob=await response.blob();
      if (!project.assets.length) {
        const sample=await importFiles([new File([blob],"Nordkysten.jpg",{type:"image/jpeg"})],{demo:true,folder:"Demomateriale"});
        if (sample?.[0]) {
          const photo=sample[0];
          photo.versions.push({id:Project.uuid(),name:"Køligt udtryk",state:{...Engine.defaults(),warmth:-12,contrast:9}});
          renderFilm();save();
        }
      }
    } catch (error) { notify(errorMessage(error),true); }
    if (!asset()) status("Klar til import");
  }
  boot().catch(error=>{console.error(error);status(errorMessage(error));});
})();
