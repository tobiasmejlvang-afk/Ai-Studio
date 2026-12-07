(() => {
  const Intelligence = window.StudioIntelligence;
  const escape = value => String(value ?? "").replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
  const percent = value => new Intl.NumberFormat("da-DK",{style:"percent",maximumFractionDigits:1}).format(value);
  const numeric = (value, digits = 2) => new Intl.NumberFormat("da-DK",{maximumFractionDigits:digits}).format(value);
  const metrics = {midtone:"Mellemtone",highlightClip:"Klippede højlys",shadowClip:"Dybe skygger",noise:"Estimeret støj",
    chroma:"Farveintensitet",spread:"Tonespænd",visible:"Synlige billedpunkter"};
  const button = (operation,label,style="",value="") => `<button type="button" class="button ${style}" data-studio-action="${operation}" data-value="${escape(value)}">${escape(label)}</button>`;
  const select = (section,key,label,value,options) => `<label class="field">${label}<select id="studio-${section}-${key}" data-studio-${section}="${key}">
    ${options.map(([id,text])=>`<option value="${id}" ${String(id)===String(value)?"selected":""}>${text}</option>`).join("")}</select></label>`;
  const check = (section,key,label,value) => `<label class="inline-field"><input type="checkbox" id="studio-${section}-${key}" data-studio-${section}="${key}" ${value?"checked":""}> ${label}</label>`;

  function create(ctx) {
    const reason = error => ctx.errorMessage?.(error) || error?.message || "Handlingen mislykkedes.";
    let preferences;
    try { preferences = Intelligence.settings(JSON.parse(localStorage.getItem("bisse-studio-options") || "{}")); }
    catch { preferences = Intelligence.settings(); }
    let busy, preview, report, notice = "";
    const ties = (snapshot) => snapshot && snapshot.item === ctx.asset() && snapshot.base === ctx.current() && snapshot.project === ctx.project();
    const active = () => ties(preview) ? preview : null;
    const layers = state => Array.isArray(state?.objects) ? state.objects.slice(0,6) : [];
    const readMemory = () => Intelligence.memory(ctx.project().intelligence);
    const writeMemory = value => { ctx.project().intelligence = value; ctx.save(); };
    const isCancelled = error => error?.name === "AbortError";
    function syncAppearance() {
      const {dataset,style} = document.documentElement;
      dataset.studioDensity = preferences.density;
      dataset.studioAccent = preferences.accent;
      dataset.studioInspector = preferences.inspector;
      dataset.studioFilm = String(preferences.filmstrip);
      dataset.studioMotion = preferences.reducedMotion ? "reduced" : "system";
      style.setProperty("--studio-text-size",`${13*preferences.scale/100}px`);
    }

    function renderUI(focus = "") {
      ctx.redraw();
      if (focus) document.getElementById(focus)?.focus({preventScroll:true});
    }
    function cancel() {
      busy?.controller.abort();
      busy = preview = report = null;
      notice = "";
    }
    function sync() {
      if ((busy && !ties(busy)) || (preview && !ties(preview)) || (report && !ties(report))) cancel();
    }
    function focusStatus(message, bad=false) {
      notice = message;
      ctx.notify(message,bad);
    }

    async function measure(item, state, signal) {
      const photo = await ctx.render(item,state,{maxSide:560,format:"image/png",signal});
      return window.Optics.inspect(photo.blob,{signal});
    }

    function snapshot(kind) {
      const item = ctx.asset();
      if (!item) { ctx.notify("Importér et billede først."); return null; }
      cancel();
      return {kind,item,base:ctx.current(),project:ctx.project()};
    }
    function start(kind) {
      const task = snapshot(kind);
      if (!task) return null;
      ctx.prepare();
      busy = {...task,controller:new AbortController()};
      const currentTask = busy;
      renderUI();
      return currentTask;
    }
    function completed(task) { return busy === task && ties(task); }

    async function runAuto() {
      const task = start("auto");
      if (!task) return;
      const {signal} = task.controller;
      try {
        const info = await measure(task.item,task.base,signal);
        const profile = readMemory();
        const match = profile.useInAuto ? Intelligence.suggest(profile,info,task.item.id) : null;
        const plan = window.StudioAuto.plan(info,task.base,{style:match?.delta});
        if (!completed(task)) return;
        const candidate = window.GlassSkills.apply(task.base,plan.patch || {},100,ctx.sliders);
        const changed = Object.keys(candidate.changed).length > 0;
        const after = changed ? await measure(task.item,candidate.state,signal) : info;
        const review = window.StudioAuto.review(info,after,plan);
        if (!completed(task)) return;
        const warnings = [...(plan.risks || []),...(review.risks || [])].some(risk=>risk.level === "warning");
        busy = null;
        if (changed && preferences.auto === "verified" && review.status === "improved" && !warnings) {
          ctx.commit(task.item,candidate.state,"Automatisk rettelse · målt forbedring");
          report = {...task,base:ctx.current(),plan,review,applied:true,match};
          focusStatus("Den målte forbedring er anvendt.");
        } else {
          report = {...task,plan,review,match};
          if (changed) preview = {...task,state:candidate.state,info,remember:false,beforeLabel:"Før automatisk rettelse",afterLabel:"Med automatisk rettelse"};
        }
        renderUI();
      } catch (error) {
        if (completed(task) && !isCancelled(error)) { focusStatus(reason(error),true);busy=null;renderUI(); }
      } finally {
        if (busy === task) {busy=null;renderUI();}
      }
    }

    function evidenceList(values, labels = false) {
      const seen = new Set();
      const rows = (values || []).filter(entry=>{
        const text = entry.text || "";
        if (!text || seen.has(text)) return false;
        seen.add(text);
        return true;
      });
      return rows.length ? `<ul class="studio-evidence">${rows.map(entry=>`<li>${labels && entry.label ? `<strong>${escape(entry.label)}</strong> ` : ""}${escape(entry.text)}</li>`).join("")}</ul>` : "";
    }
    function autoPanel() {
      const result = ties(report) ? report : null;
      const current = active();
      const working = busy?.kind === "auto";
      const labels = result?.review.measurements || {};
      const rows = Object.entries(labels).filter(([key,value])=>metrics[key] && Number.isFinite(value.before) && Number.isFinite(value.after));
      const remembered = result?.match?.matches || [];
      return `<section class="inspector-section studio-section" id="studio-auto">
        <h3 class="section-title">Automatisk analyse og kontrolmåling</h3>
        <p>Analyserer den aktuelle redigering, afprøver et forslag og måler billedet igen.</p>
        <div class="control-actions wrap">${working ? button("cancel","Stop måling","subtle-button") : button("auto","Beregn automatisk forslag","primary")}</div>
        ${working ? '<p role="status">Måler billedet før og efter …</p>' : ''}
        ${result ? `<div class="studio-review" aria-live="polite">
          <strong>${escape(result.review.summary || result.plan.summary)}</strong>
          ${result.applied ? "<p>Tilføjet som ét trin i historikken.</p>" : ""}
          ${remembered.length ? `<p>Stilhukommelse foreslog ${remembered.length} lignende valg.</p>` : ""}
          ${rows.length ? `<dl class="skills-metrics">${rows.map(([key,value])=>`<div><dt>${metrics[key]}</dt><dd>${percent(value.before)} → ${percent(value.after)}</dd></div>`).join("")}</dl>` : ""}
          ${evidenceList(result.plan.evidence,true)}
          ${evidenceList([...(result.plan.risks || []),...(result.review.risks || [])])}
          ${current?.kind === "auto" ? `<div class="control-actions wrap">
            ${button("apply","Anvend forslaget","primary")}
            ${button("compare","Før/efter","subtle-button")}
            ${button("cancel","Luk forslag","subtle-button")}</div>
            ${readMemory().enabled ? check("option","remember","Lær af dette valg ved anvendelse",current.remember) : ""}` : ""}
        </div>` : ""}
      </section>`;
    }

    async function learnLast() {
      if (!readMemory().enabled) { focusStatus("Slå intelligent hukommelse til først."); return; }
      const item = ctx.asset();
      const entry = item?.history?.[item?.cursor], previous = item?.history?.[item?.cursor-1];
      if (!previous || !entry) { focusStatus("Vælg et billede med et gemt rettelsestrin."); return; }
      const task = start("remember");
      if (!task) return;
      try {
        const info = await measure(item,previous.state,task.controller.signal);
        if (!completed(task)) return;
        const profile = readMemory();
        const example = Intelligence.learn(profile,{id:ctx.uuid(),source:item.id,title:entry.label,before:previous.state,after:entry.state,info});
        if (example) { writeMemory(profile);focusStatus("Valget er gemt i hukommelsen."); }
        else focusStatus("Der er ingen målbar tone- eller farvejustering i trinnet.");
      } catch(error) {
        if (completed(task) && !isCancelled(error)) focusStatus(reason(error),true);
      } finally {
        if (busy === task) {busy=null;renderUI();}
      }
    }

    async function showMemory() {
      if (!readMemory().enabled) { focusStatus("Slå intelligent hukommelse til først.");return; }
      const task = start("memory");
      if (!task) return;
      try {
        const info = await measure(task.item,task.base,task.controller.signal);
        if (!completed(task)) return;
        const match = Intelligence.suggest(readMemory(),info,task.item.id);
        if (!match) focusStatus("Der er endnu for få samstemmende valg fra lignende billeder.");
        else {
          const next = window.GlassSkills.apply(task.base,match.delta,100,ctx.sliders);
          if (Object.keys(next.changed).length) preview = {...task,kind:"memory",state:next.state,match,beforeLabel:"Før stilforslag",afterLabel:"Med stilforslag"};
          else focusStatus("Den aktuelle redigering ligger ved justeringens grænse.");
        }
      } catch(error) {
        if (completed(task) && !isCancelled(error)) focusStatus(reason(error),true);
      } finally {
        if (busy === task) {busy=null;renderUI();}
      }
    }

    function memoryPanel() {
      const profile = readMemory(), current = active(), waiting = busy?.kind === "memory" || busy?.kind === "remember";
      const names = new Map(Object.entries(ctx.sliders).map(([key,value])=>[key,value[0]]));
      const examples = profile.examples.map(example=>`<li class="studio-memory-row">
        <label class="field">Valgets navn<input data-memory-title="${escape(example.id)}" maxlength="68" value="${escape(example.title)}"></label>
        <small>Mellemtone ${percent(example.context.light)} · tonespænd ${percent(example.context.spread)} · ${Object.entries(example.delta).map(([key,value])=>`${escape(names.get(key) || key)} ${numeric(value)}`).join(" / ")}</small>
        <label class="field">Indflydelse<select data-memory-weight="${escape(example.id)}">${[1,2,3].map((n)=>`<option ${n===example.weight?"selected":""} value="${n}">${["Lav","Normal","Høj"][n-1]}</option>`).join("")}</select></label>
        ${button("erase-memory","Fjern valg","subtle-button",example.id)}
      </li>`).join("");
      return `<section class="inspector-section studio-section" id="studio-memory">
        <h3 class="section-title">Intelligent hukommelse</h3>
        <p>Studiet sammenligner lys, tonespænd og farve med dine gemte valg fra lignende billeder. Du vælger, hvad der læres.</p>
        ${check("memory","enabled","Aktivér hukommelse for dette projekt",profile.enabled)}
        ${profile.enabled ? `<div class="control-actions wrap">${waiting ? button("cancel","Stop","subtle-button") : button("learn","Lær af seneste gemte trin","subtle-button")+button("memory-preview","Se et stilforslag","subtle-button")}</div>` : ""}
        ${waiting ? '<p role="status">Måler billedet …</p>' : ""}
        ${current?.kind === "memory" ? `<div class="studio-review"><strong>Forslag fra ${current.match.matches.length} lignende billeder</strong>
          <ul class="studio-evidence">${current.match.matches.map(match=>`<li>${escape(match.title)} <span class="subtle">${percent(match.similarity)} lighed</span></li>`).join("")}</ul>
          <div class="control-actions wrap">${button("apply","Anvend stil","primary")}${button("compare","Før/efter","subtle-button")}${button("cancel","Luk forslag","subtle-button")}</div></div>` : ""}
        ${notice ? `<p class="subtle" role="status">${escape(notice)}</p>` : ""}
        <details><summary>${profile.examples.length} gemte valg og indstillinger</summary>
          ${check("memory","useInAuto","Brug lignende valg i automatiske forslag",profile.useInAuto)}
          ${select("memory","minimum","Minimum lignende valg",profile.minimum,[[2,"2"],[3,"3"],[4,"4"],[5,"5"],[6,"6"]])}
          <ul class="studio-memory-list">${examples || "<li>Hukommelsen er tom.</li>"}</ul>
        </details>
      </section>`;
    }

    function stageObject(task, layer) {
      const others = layers(task.base);
      const existing = others.some(existing=>existing.id === layer.id);
      const objects = existing ? others.map(item=>item.id === layer.id ? layer : item) : [...others,layer];
      preview = {...task,kind:"object",layer,state:{...task.base,objects},beforeLabel:"Før objekt",afterLabel:"Med objekt"};
    }
    async function addObject(file) {
      if (!file) return false;
      if (file.size > 18_000_000) { focusStatus("Vælg et objektbillede på højst 18 MB.",true);return false; }
      if (layers(ctx.current()).length >= 6) { focusStatus("Der er seks objektlag. Fjern et lag for at gøre plads.");return false; }
      if ((ctx.asset()?.objectSources?.length || 0) >= 48) {focusStatus("Historikken indeholder 48 objektkilder til dette foto.");return false;}
      const task = start("object");
      if (!task) return false;
      try {
        const photo = await window.Optics.render(file,window.Optics.defaults(),{maxSide:1200,format:"image/png",signal:task.controller.signal});
        if (!completed(task)) return false;
        if (photo.blob.size > 6_000_000) throw Error("Objektet fylder mere end 6 MB efter klargøring.");
        const id = ctx.uuid();
        stageObject({...task,resource:{id,blob:photo.blob}},{id,name:file.name.replace(/\.[^.]+$/,"").slice(0,80),x:50,y:50,scale:30,opacity:100,rotate:0});
        return true;
      } catch(error) {
        if (completed(task) && !isCancelled(error)) focusStatus(reason(error),true);
        return false;
      } finally {
        if (busy === task) {busy=null;renderUI();}
      }
    }

    function editObject(id) {
      const task = snapshot("object");
      const layer = layers(task?.base).find(layer=>layer.id===id);
      if (layer) {ctx.prepare();stageObject(task,{...layer});renderUI();}
    }
    function removeObject(id) {
      const list = layers(ctx.current());
      const layer = list.find(layer=>layer.id === id);
      if (layer) {ctx.commit(ctx.asset(),{...ctx.current(),objects:list.filter(candidate=>candidate.id!==id)},`Fjern objekt · ${layer.name}`);renderUI();}
    }
    function moveObject(input) {
      const current = active();
      if (current?.kind !== "object") return;
      const key = input.dataset.studioObject;
      if (!["x","y","scale","opacity","rotate"].includes(key)) return;
      const layer = {...current.layer,[key]:Number(input.value)};
      stageObject(current,layer);
      const output = document.getElementById(`studio-object-value-${key}`);
      if (output) output.value = `${input.value}${key==="rotate"?"°":" %"}`;
      ctx.schedule();
    }
    function objectsPanel() {
      const current = active();
      const staged = current?.kind === "object" ? current.layer : null;
      const controls = [["x","Vandret",0,100],["y","Lodret",0,100],["scale","Bredde",3,120],["opacity","Opacitet",1,100],["rotate","Rotation",-180,180]];
      return `<section class="inspector-section studio-section" id="studio-objects">
        <h3 class="section-title">Tilføj et objekt</h3>
        <p>Indsæt et billede som et flytbart lag. PNG med gennemsigtighed bevarer de frilagte kanter.</p>
        <label class="field">Vælg objektbillede<input type="file" id="studio-object-file" data-studio-file="object" accept="image/png,image/jpeg,image/webp,.png,.jpeg,.jpg,.webp" ${busy?.kind==="object"?"disabled":""}></label>
        ${busy?.kind==="object" ? '<p role="status">Klargør objektbilledet …</p>' : ""}
        ${staged ? `<div class="studio-review"><strong>${escape(staged.name)}</strong>
          ${controls.map(([key,title,min,max])=>`<label class="field studio-slider">${title}<output id="studio-object-value-${key}">${staged[key]}${key==="rotate"?"°":" %"}</output>
            <input id="studio-object-${key}" data-studio-object="${key}" type="range" min="${min}" max="${max}" value="${staged[key]}"></label>`).join("")}
          <div class="control-actions wrap">${button("apply","Gem objektlag","primary")}${button("compare","Før/efter","subtle-button")}${button("cancel","Annuller","subtle-button")}</div></div>` : ""}
        ${layers(ctx.current()).map(layer=>`<div class="studio-layer"><strong>${escape(layer.name)}</strong><div class="control-actions wrap">
          ${button("edit-object","Placér","subtle-button",layer.id)}${button("remove-object","Fjern lag","subtle-button",layer.id)}</div></div>`).join("")}
      </section>`;
    }

    function apply() {
      const current = active();
      if (!current) return;
      const labels = {object:"Objektlag",auto:"Automatisk rettelse · gennemset forslag",memory:"Stil fra hukommelse"};
      if (current.remember && current.info) {
        const profile = readMemory();
        if (Intelligence.learn(profile,{id:ctx.uuid(),source:current.item.id,title:labels[current.kind],before:current.base,after:current.state,info:current.info}))
          writeMemory(profile);
      }
      const previousSources = current.item.objectSources;
      if (current.resource) current.item.objectSources = [...(previousSources || []),current.resource];
      cancel();
      if (ctx.commit(current.item,current.state,labels[current.kind])) focusStatus("Ændringen er gemt i historikken.");
      else if (current.resource) current.item.objectSources = previousSources;
      renderUI();
    }

    function preferencesPanel() {
      const p=preferences;
      return `<section class="studio-settings"><h3 class="section-title">Personligt arbejdsområde</h3>
        <p class="subtle">Gemmes på denne enhed og bruges i alle dine projekter.</p>
        ${select("pref","home","Arbejdsrum ved opstart",p.home,[["edit","Redigering"],["library","Bibliotek"],["ai","AI-studie"],["portrait","Portræt"],["design","Bøger og design"],["batch","Seriebehandling"]])}
        ${select("pref","density","Afstand mellem værktøjer",p.density,[["normal","Normal"],["compact","Kompakt"],["touch","Store berøringsmål"]])}
        ${select("pref","accent","Fremhævelsesfarve",p.accent,[["copper","Standard"],["amber","Rav"],["glacier","Isblå"]])}
        ${select("pref","scale","Tekststørrelse i værktøjerne",p.scale,[[90,"90 %"],[100,"100 %"],[110,"110 %"],[125,"125 %"]])}
        ${select("pref","inspector","Inspektør på brede skærme",p.inspector,[["right","Højre"],["left","Venstre"]])}
        ${select("pref","quality","Forhåndsvisningens opløsning",p.quality,[[768,"Hurtig · 768 px"],[1250,"Normal · 1.250 px"],[1800,"Detaljeret · 1.800 px"]])}
        ${select("pref","zoom","Startzoom i Lysbord",p.zoom,[[100,"100 %"],[125,"125 %"],[150,"150 %"]])}
        ${select("pref","split","Startposition for før/efter",p.split,[[25,"25 %"],[35,"35 %"],[50,"50 %"],[65,"65 %"],[75,"75 %"]])}
        ${check("pref","filmstrip","Vis filmstrimlen",p.filmstrip)}
        ${check("pref","reducedMotion","Reducér bevægelse",p.reducedMotion)}
        ${select("pref","auto","Når jeg beregner automatiske forslag",p.auto,[["preview","Vis altid kontrol og forslag"],["verified","Anvend målte forbedringer, når der ikke er advarsler"]])}
        ${button("reset-settings","Nulstil arbejdsområdet","subtle-button")}
      </section>`;
    }

    function change(input) {
      if (input.dataset.studioObject) {moveObject(input);return true;}
      if (input.dataset.studioFile === "object") { const file=input.files[0];input.value="";addObject(file);return true;}
      if (input.dataset.studioOption === "remember") {
        if (active()?.kind === "auto") active().remember = input.checked;
        return true;
      }
      const value = input.type === "checkbox" ? input.checked : input.value;
      if (input.dataset.studioPref) {
        preferences = Intelligence.settings({...preferences,[input.dataset.studioPref]:value});
        saveSettings();
        ctx.preferences(preferences,input.dataset.studioPref);
        renderUI(input.id);
        return true;
      }
      if (input.dataset.studioMemory) {
        const profile = readMemory();
        writeMemory(Intelligence.memory({...profile,[input.dataset.studioMemory]:value}));
        renderUI(input.id);
        return true;
      }
      if (input.dataset.memoryTitle || input.dataset.memoryWeight) {
        const profile = readMemory();
        const sample = profile.examples.find(item=>item.id === (input.dataset.memoryTitle || input.dataset.memoryWeight));
        if (sample) {
          if (input.dataset.memoryTitle) sample.title = value;
          else sample.weight = Number(value);
          writeMemory(Intelligence.memory(profile));
        }
        return true;
      }
      return false;
    }

    function saveSettings() {
      try { localStorage.setItem("bisse-studio-options",JSON.stringify(preferences)); }
      catch { ctx.notify("Enhedens indstillinger kunne ikke gemmes.",true); }
      syncAppearance();
    }

    function action(node) {
      const operations = {
        auto:runAuto, apply, compare:ctx.compare, learn:learnLast,
        "memory-preview":showMemory,
        "edit-object":()=>editObject(node.dataset.value), "remove-object":()=>removeObject(node.dataset.value),
        cancel:()=>{cancel();renderUI();},
        "erase-memory":()=>{const profile=readMemory();profile.examples=profile.examples.filter(item=>item.id!==node.dataset.value);writeMemory(profile);renderUI();},
        "reset-settings":()=>{preferences=Intelligence.settings();saveSettings();ctx.preferences(preferences,"reset");renderUI();},
      };
      operations[node.dataset.studioAction]?.();
    }

    syncAppearance();
    return {prefs:()=>preferences, active,cancel,sync,action,change,moveObject,addObject,isBusy:()=>Boolean(busy),
      autoPanel,memoryPanel,objectsPanel,preferencesPanel,runAuto};
  }
  window.StudioAdvanced = {create};
})();
