(() => {
  const $ = id => document.getElementById(id);
  const labels = {remove:"Fjern",extend:"Udvid",replace:"Erstat"};
  const transitions = {studio:"Studio 1.3",natural:"Studio 1.2",previous:"Studio 1.1"};
  const headers = {"X-Glassline-Local":"1"};
  let editor;
  const editOptions = [
    ["right","Højre"],["left","Venstre"],["top","Top"],["bottom","Bund"],["all","Alle sider"],
  ];
  const button = (operation,label,primary=false) =>
    `<button type="button" class="button ${primary ? "primary" : "subtle-button"}" data-do="${operation}">${label}</button>`;
  const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
  const sizeText = (width,height) => `${width} × ${height} px`;
  const safe = value => String(value??"").replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
  const canvas = (width,height) => Object.assign(document.createElement("canvas"),{width,height});
  const png = surface => new Promise((resolve,reject) =>
    surface.toBlob(blob=>blob ? resolve(blob) : reject(Error("PNG-kopien kunne ikke klargøres.")),"image/png"));
  function url(current,blob) {
    const value=URL.createObjectURL(blob);
    current.urls.push(value);
    return value;
  }
  async function cleanup(current) {
    if (!current) return;
    current.abort.abort();
    for (const address of current.urls) URL.revokeObjectURL(address);
    if (current.bitmap) { current.bitmap.close();current.bitmap=null; }
    if (current.jobId) {
      const id=current.jobId;
      current.jobId=null;
      await request(`/local-model/jobs/${id}`,{method:"DELETE",keepalive:true}).catch(()=>{});
    }
  }
  async function request(target, options={}) {
    const response=await fetch(target,{...options,headers:{...headers,...options.headers},cache:"no-store"});
    if(!response.ok) throw Error((await response.text()).slice(0,480)||"Den lokale model svarer ikke.");
    return response;
  }
  function renderForm(current) {
    const model=current.model;
    const actionOptions=(model.modes||Object.keys(labels)).map(mode=>`<option value="${mode}" ${mode===current.ui.mode?"selected":""}>${labels[mode]}</option>`).join("");
    current.ui.showModal("Generativ redigering",`<form id="local-generation-form" class="stack local-generation">
      <div class="local-model-badge"><span aria-hidden="true"></span>${safe(model.engine||"Lokal model")} · ${safe(model.device||"Værtscomputer")}</div>
      <label class="field">Handling<select name="mode" data-autofocus>${actionOptions}</select></label>
      <label id="local-transition-tools" class="field" hidden>Kantovergang
        <select name="transition"><option value="studio">${transitions.studio}</option><option value="natural">${transitions.natural}</option><option value="previous">${transitions.previous}</option></select>
      </label>
      <section id="local-mask-tools" class="stack">
        <p class="subtle" id="local-mask-help">Mal over området der skal fjernes, inklusive eventuel skygge. Markeringen viser, hvad modellen får lov til at ændre.</p>
        <div class="local-mask-view" style="aspect-ratio:${current.bitmap.width}/${current.bitmap.height}">
          <img src="${current.sourceURL}" alt="Redigeret billedkopi til maskering" draggable="false">
          <canvas id="local-generation-mask" aria-label="Mal maske på billedkopien" width="${current.bitmap.width}" height="${current.bitmap.height}"></canvas>
        </div>
        <div class="control-actions wrap">${button("local-generation-paint","Mal")}${button("local-generation-erase","Visk ud")}${button("local-generation-clear","Ryd maske")}</div>
        <label class="field">Penselbredde<input name="brush" type="range" min="2" max="35" value="10" aria-label="Penselbredde i procent af billedets korteste side"></label>
      </section>
      <section id="local-extend-tools" class="stack" hidden>
        <label class="field">Tilføj plads ved<select name="direction">${editOptions.map(([direction,label])=>`<option value="${direction}">${label}</option>`).join("")}</select></label>
        <label class="field">Ekstra plads pr. valgt kant i procent<input name="margin" type="number" min="5" max="40" value="25"></label>
        <output id="local-extend-dimensions" class="subtle"></output>
      </section>
      <div id="local-replace-tools" class="stack" hidden>${model.replacement==="prompt" ?
        '<label class="field">Beskriv erstatningen<textarea name="prompt" rows="2" maxlength="2000"></textarea></label>' :
        '<label class="field">Referencebillede<input name="reference" type="file" accept="image/png,image/jpeg,image/webp,.png,.jpeg,.jpg,.webp"></label><p class="subtle">Referencen giver motivet til maskens midte. Modellen udfylder overgangen. Et PNG-motiv med gennemsigtig baggrund giver kontrol over motivets form.</p>'}
      </div>
      <div id="local-shadow-tools" class="stack" hidden>
        <label class="field">Underlag<select name="shadow_surface">
          <option value="auto">Find automatisk</option><option value="confirmed">Underlag under motivets fod</option>
        </select></label>
        <label class="field">Kontaktskygge <input name="shadow" type="range" min="0" max="150" value="100" step="5"></label>
        <output id="local-shadow-strength" class="subtle">100 %</output>
        <p class="subtle">Bekræft underlaget manuelt, hvis motivets fod hviler på en flade, som er svær at aflæse. 0 % slår skyggen fra.</p>
      </div>
      <output id="local-form-error" aria-live="polite"></output>
      <div class="control-actions wrap"><button type="submit" class="button primary">Gennemse generering</button>${button("generate-comfy","ComfyUI-arbejdsgang")}</div>
      </form>`);
    const form=$("local-generation-form");
    const overlay=$("local-generation-mask");
    const mask=current.mask.getContext("2d",{willReadFrequently:true});
    const visible=overlay.getContext("2d");
    function point(event) {
      const rect=overlay.getBoundingClientRect();
      return {x:(event.clientX-rect.left)*overlay.width/rect.width,y:(event.clientY-rect.top)*overlay.height/rect.height,pressure:window.BissePen.scale(event)};
    }
    function draw(previous,next) {
      const width=Math.max(2,Math.min(overlay.width,overlay.height)*Number(form.elements.brush.value)/100 * next.pressure);
      mask.strokeStyle=mask.fillStyle=current.erase?"#000":"#fff";
      mask.lineWidth=width;
      mask.lineCap="round";
      mask.beginPath();
      if (previous) {mask.moveTo(previous.x,previous.y);mask.lineTo(next.x,next.y);mask.stroke();}
      else {mask.arc(next.x,next.y,width/2,0,Math.PI*2);mask.fill();}
    }
    let paintFrame=0;
    function paintMarks() {
      paintFrame=0;
      const source=mask.getImageData(0,0,overlay.width,overlay.height).data;
      const image=visible.createImageData(overlay.width,overlay.height);
      for(let index=0;index<source.length;index+=4) {
        image.data[index]=242; image.data[index+1]=130; image.data[index+2]=96;
        image.data[index+3]=source[index]*.68;
      }
      visible.putImageData(image,0,0);
    }
    function scheduleMarks() { if(!paintFrame) paintFrame=requestAnimationFrame(paintMarks); }
    let pointer;
    let previous;
    overlay.addEventListener("pointerdown",event=>{
      if(event.button!==0 || pointer!==undefined) return;
      event.preventDefault();
      overlay.setPointerCapture(event.pointerId);
      pointer=event.pointerId;previous=point(event);
      draw(null,previous);scheduleMarks();
    });
    overlay.addEventListener("pointermove",event=>{
      if(pointer!==event.pointerId) return;
      const next=point(event);draw(previous,next);previous=next;scheduleMarks();
    });
    for(const name of ["pointerup","pointercancel","lostpointercapture"]) overlay.addEventListener(name,event=>{if(pointer===event.pointerId) pointer=undefined;});
    current.clear=()=>{mask.fillStyle="#000";mask.fillRect(0,0,overlay.width,overlay.height);paintMarks();};
    for (const type of ["paint","erase"]) form.querySelector(`[data-do="local-generation-${type}"]`).setAttribute("aria-pressed",String(type===(current.erase?"erase":"paint")));
    form.elements.mode.value=current.choice?.mode||current.ui.mode||"remove";
    if (current.choice) {
      form.elements.direction.value=current.choice.direction;
      form.elements.margin.value=current.choice.margin;
      form.elements.transition.value=current.choice.transition;
      form.elements.shadow.value=current.choice.shadowStrength ?? 100;
      form.elements.shadow_surface.value=current.choice.shadowSurface ?? "auto";
      if (form.elements.prompt) form.elements.prompt.value=current.choice.prompt;
      if (current.referenceName) $("local-form-error").textContent=`Beholder referencen ${current.referenceName}.`;
    }
    function updateMode() {
      const mode=form.elements.mode.value;
      $("local-transition-tools").hidden=mode==="remove";
      $("local-mask-tools").hidden=mode==="extend";
      $("local-extend-tools").hidden=mode!=="extend";
      $("local-replace-tools").hidden=mode!=="replace";
      $("local-shadow-tools").hidden=mode!=="replace" || form.elements.transition.value!=="studio";
      $("local-shadow-strength").textContent=`${form.elements.shadow.value} %`;
      $("local-mask-help").textContent=mode==="replace" ?
        "Mal det område, hvor referencen skal indgå. Tag lidt af overgangens baggrund med." :
        "Mal over området der skal fjernes, inklusive eventuel skygge. Markeringen viser, hvad modellen får lov til at ændre.";
      if (form.elements.prompt) form.elements.prompt.required=mode==="replace";
      const frame=extension(current,form.elements.direction.value,Number(form.elements.margin.value));
      $("local-extend-dimensions").textContent=`Efter udvidelse ${sizeText(frame.width,frame.height)}.`;
    }
    updateMode();paintMarks();
    form.addEventListener("input",updateMode);
    form.addEventListener("submit",event=>{event.preventDefault();prepare(current,form);});
  }
  function extension(current,direction,margin) {
    const {width,height}=current.bitmap;
    const w=Math.round(width*margin/100), h=Math.round(height*margin/100);
    const has=edge=>direction===edge||direction==="all";
    const left=has("left")?w:0, top=has("top")?h:0;
    return {left,top,width:width+left+(has("right")?w:0),height:height+top+(has("bottom")?h:0)};
  }
  function boundsOfMask(bits,width,height) {
    let left=width, right=-1, top=height, bottom=-1;
    for(let i=0;i<bits.length;i+=4) if(bits[i]>127) {
      const x=(i/4)%width, y=Math.floor(i/(4*width));
      left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
    }
    return right<0 ? null : {left,right:right+1,top,bottom:bottom+1};
  }
  function edgeLocations(current) {
    const {plan,bitmap}=current;
    const edge=plan.mode==="extend" ?
      {left:plan.frame.left,right:plan.frame.left+bitmap.width,top:plan.frame.top,bottom:plan.frame.top+bitmap.height} : plan.bounds;
    if(!edge) return [];
    const x=(edge.left+edge.right)/2, y=(edge.top+edge.bottom)/2;
    const locations=[
      {edge:"right",label:"Højre kant",x:edge.right,y},
      {edge:"left",label:"Venstre kant",x:edge.left,y},
      {edge:"top",label:"Øverste kant",x,y:edge.top},
      {edge:"bottom",label:"Nederste kant",x,y:edge.bottom},
    ];
    if(plan.mode==="extend") {
      const active=locations.filter(location=>current.choice.direction==="all" || current.choice.direction===location.edge);
      const outer={right:[(edge.right+plan.width)/2,y],left:[edge.left/2,y],top:[x,edge.top/2],bottom:[x,(edge.bottom+plan.height)/2]};
      return [...active,...active.map(location=>({edge:location.edge+"-outer",
        label:`I den nye flade · ${location.label.toLowerCase()}`,x:outer[location.edge][0],y:outer[location.edge][1]}))];
    }
    return [...locations,{edge:"mask-center",label:"Midt i masken",x,y},
      {edge:"contact",label:"Under motivet",x,y:edge.top+(edge.bottom-edge.top)*.80}];
  }
  function offerEdgeZoom(current) {
    const spots=edgeLocations(current);
    const selector=$("local-edge-zoom");
    if(!spots.length || !selector) return;
    selector.addEventListener("change",async()=>{
      const spot=spots.find(location=>location.edge===selector.value);
      const figures=$("local-generation-result")?.querySelectorAll("figure");
      if(!figures) return;
      const status=$("local-edge-size");
      if(!spot) {
        for(const figure of figures) {figure.querySelector("img").hidden=false;figure.querySelector("canvas").hidden=true;}
        status.textContent="";
        return;
      }
      const {plan}=current;
      const cropWidth=Math.min(spot.edge.endsWith("-outer") ? 96 : 128,plan.width);
      const cropHeight=Math.min(spot.edge==="contact" ? 88 : 112,plan.height);
      const left=Math.round(Math.max(0,Math.min(plan.width-cropWidth,spot.x-cropWidth/2)));
      const top=Math.round(Math.max(0,Math.min(plan.height-cropHeight,spot.y-cropHeight/2)));
      let expanded;
      try {
        if (plan.mode==="extend") expanded=await createImageBitmap(plan.input);
        const displayed=expanded||current.bitmap;
        const after=figures[1].querySelector("img");
        await after.decode();
        if(selector.value!==spot.edge || current.abort.signal.aborted) return;
        figures.forEach((figure,index)=>{
          const target=figure.querySelector("canvas");
          const source=index===0 ? displayed : after;
          target.width=cropWidth;target.height=cropHeight;
          target.getContext("2d").drawImage(source,left,top,cropWidth,cropHeight,0,0,cropWidth,cropHeight);
          target.hidden=false;
          figure.querySelector("img").hidden=true;
        });
        status.textContent=`Udsnit ${sizeText(cropWidth,cropHeight)} · x ${left}, y ${top} på begge billeder`;
      } catch {
        if(!current.abort.signal.aborted) status.textContent="Nærvisningen kunne ikke åbnes.";
      } finally {expanded?.close();}
    });
  }
  async function refPNG(file) {
    if(file.size>35_000_000) throw Error("Referencefilen må højst fylde 35 MB.");
    const image=await createImageBitmap(file,{imageOrientation:"from-image"});
    try {
      const scale=Math.min(1,1024/Math.max(image.width,image.height));
      const surface=canvas(Math.round(image.width*scale),Math.round(image.height*scale));
      surface.getContext("2d").drawImage(image,0,0,surface.width,surface.height);
      return await png(surface);
    } finally {image.close();}
  }
  async function prepare(current,form) {
    const delta=form.elements;
    if (current.preparing) return;
    current.preparing=true;
    const error=$("local-form-error");
    try {
      const choice={mode:delta.mode.value,direction:delta.direction.value,margin:Number(delta.margin.value),prompt:delta.prompt?.value?.trim()||"",
        transition:delta.mode.value==="remove" ? "previous" : delta.transition.value,shadowStrength:Number(delta.shadow.value),
        shadowSurface:delta.shadow_surface.value};
      const mode=choice.mode;
      let input=current.source, mask, bounds;
      let width=current.bitmap.width,height=current.bitmap.height;
      const frame=mode==="extend" ? extension(current,choice.direction,choice.margin) : {left:0,top:0,width,height};
      if(mode==="extend") {
        width=frame.width;height=frame.height;
        const expanded=canvas(width,height);
        const context=expanded.getContext("2d");
        context.drawImage(current.bitmap,frame.left,frame.top);
        const marks=canvas(width,height).getContext("2d");
        marks.fillStyle="#fff";marks.fillRect(0,0,width,height);
        marks.fillStyle="#000";marks.fillRect(frame.left,frame.top,current.bitmap.width,current.bitmap.height);
        [input,mask]=await Promise.all([png(expanded),png(marks.canvas)]);
      } else {
        const bits=current.mask.getContext("2d").getImageData(0,0,width,height).data;
        bounds=boundsOfMask(bits,width,height);
        if(!bounds) throw Error("Mal først den del af billedet, der skal ændres.");
        mask=await png(current.mask);
      }
      if(mode==="replace" && current.model.replacement==="reference") {
        const file=delta.reference.files[0];
        if(file) {current.reference=await refPNG(file);current.referenceName=file.name;}
        if(!current.reference) throw Error("Tilføj et referencebillede til erstatningen.");
      }
      if(current.abort.signal.aborted) return;
      current.choice=choice;
      current.plan={input,mask,width,height,mode,frame,bounds,transition:choice.transition,shadowStrength:choice.shadowStrength,
        shadowSurface:choice.shadowSurface,
        reference:mode==="replace"?current.reference:null,prompt:choice.prompt};
      let selectionView="";
      if (current.ui.initialMask && mode==="remove") {
        const overlay=$("local-generation-mask");
        const preview=await png(overlay);
        if(current.abort.signal.aborted) return;
        if(current.reviewURL) URL.revokeObjectURL(current.reviewURL);
        current.reviewURL=url(current,preview);
        selectionView=`<div class="local-mask-view" style="aspect-ratio:${width}/${height}">
          <img src="${current.sourceURL}" alt="Billedkopi til lokal rekonstruktion">
          <img src="${current.reviewURL}" alt="Det markerede område er fremhævet med orange">
          </div><p>Modellen udfylder det orange område med nye billeddetaljer. Gennemse resultatet, før du gemmer en ny version.</p>`;
      }
      current.ui.showModal("Godkend lokal generering",`<section class="stack" id="local-generation-review">
        ${selectionView}<p>Studiet sender følgende til sin server på denne computer eller din valgte vært på lokalnettet. Modellen kører dér på CPU.</p>
        <dl class="metric-list"><div><dt>Handling</dt><dd>${labels[mode]}</dd></div>
        ${mode!=="remove" ? `<div><dt>Kantovergang</dt><dd>${transitions[choice.transition]}</dd></div>` : ""}
        ${mode==="replace" && choice.transition==="studio" ? `<div><dt>Kontaktskygge</dt><dd>${choice.shadowStrength} %</dd></div>` : ""}
        ${mode==="replace" && choice.transition==="studio" && choice.shadowSurface==="confirmed" ? "<div><dt>Underlag</dt><dd>Bekræftet ved motivets fod</dd></div>" : ""}
        <div><dt>Modtager</dt><dd>${safe(location.host)} · ${safe(current.model.engine)}</dd></div>
        <div><dt>Billedkopi</dt><dd>${safe(current.ui.item.name)} · ${sizeText(width,height)}</dd></div>
        <div><dt>Maske</dt><dd>${mode==="extend"?"De tilføjede billedkanter":"Det markerede område"}</dd></div>
        ${mode==="replace"&&current.referenceName ? `<div><dt>Reference</dt><dd>${safe(current.referenceName)}</dd></div>`:""}
        ${choice.prompt ? `<div><dt>Instruktion</dt><dd>${safe(choice.prompt)}</dd></div>`:""}</dl>
        <p class="subtle">Billedkopi og reference er PNG uden metadata. Resultatet vises til godkendelse, før det gemmes i projektet.</p>
        <div class="control-actions wrap">${button("local-generation-run","Kør lokal model",true)}${button("local-generation-back","Tilbage")}</div>
        </section>`);
    } catch (reason) { error.textContent=reason.message||"Billedpakken kunne ikke klargøres."; }
    finally {current.preparing=false;}
  }
  async function run(current) {
    if (!current?.plan || current.running) return;
    current.running=true;
    const {plan,ui}=current;
    const {signal}=current.abort;
    ui.showModal("Lokal model kører",`<div class="stack"><p id="local-generation-progress" role="status">Sender den godkendte billedpakke til den lokale server …</p><progress aria-label="Lokal modelberegning"></progress>${button("local-generation-stop","Stop")}</div>`);
    try {
      const form=new FormData();
      form.append("mode",plan.mode);
      form.append("transition",plan.transition);
      if(plan.mode==="replace" && plan.transition==="studio") {
        form.append("shadow_strength",String(plan.shadowStrength));
        form.append("shadow_surface",plan.shadowSurface);
      }
      form.append("input",plan.input,"input.png");
      form.append("mask",plan.mask,"mask.png");
      if(plan.reference) form.append("reference",plan.reference,"reference.png");
      if(plan.prompt) form.append("prompt",plan.prompt);
      if (!await window.StudioInstall.hostAvailable()) throw Error("Den lokale studioserver er ikke tilgængelig. Start den, og prøv igen.");
      if (signal.aborted) return;
      const created=await (await request("/local-model/jobs",{method:"POST",body:form})).json();
      current.jobId=created.jobId;
      if(signal.aborted) {await cleanup(current);return;}
      const endpoint=`/local-model/jobs/${created.jobId}`;
      for(let attempt=0;attempt<520;attempt++) {
        const job=await (await request(endpoint,{signal})).json();
        if(job.status==="done") {
          current.result=await (await request(endpoint+"/image",{signal})).blob();
          if(signal.aborted) return;
          const spots=plan.mode==="remove" ? [] : edgeLocations(current);
          ui.showModal("Gennemse resultat",`<div class="stack" id="local-generation-result">
            ${spots.length ? `<label class="field">Nærvisning<select id="local-edge-zoom"><option value="">Hele billedet</option>
              ${spots.map(spot=>`<option value="${spot.edge}">${spot.label}</option>`).join("")}</select></label>
              <output id="local-edge-size" class="subtle" aria-live="polite"></output>` : ""}
            <div class="local-generation-compare">
              <figure><img src="${current.sourceURL}" alt="Før den generative redigering"><canvas hidden role="img" aria-label="Forstørret udsnit før redigering"></canvas><figcaption>Før · ${sizeText(current.bitmap.width,current.bitmap.height)}</figcaption></figure>
              <figure><img src="${url(current,current.result)}" alt="Resultat fra den lokale model"><canvas hidden role="img" aria-label="Samme forstørrede udsnit efter redigering"></canvas><figcaption>Genereret · ${sizeText(plan.width,plan.height)}</figcaption></figure>
            </div><p class="subtle">${safe(job.engine||current.model.engine)} · Lokal ${{remove:"fjernelse",extend:"udvidelse",replace:"erstatning"}[plan.mode]}${plan.mode!=="remove" ? ` · ${transitions[plan.transition]}` : ""}</p>
            <div class="control-actions wrap">${button("local-generation-accept","Gem genereret version",true)}${button("local-generation-stop","Kassér resultat")}</div></div>`);
          offerEdgeZoom(current);
          return;
        }
        if(job.status==="error" || job.status==="cancelled") throw Error(job.message||"Den lokale beregning blev afbrudt.");
        $("local-generation-progress").textContent=job.message||"Modellen arbejder lokalt …";
        await wait(1000);
        if(signal.aborted) return;
      }
      throw Error("Den lokale model overskred ventetiden.");
    } catch(error) {
      if(!signal.aborted) ui.showModal("Lokal beregning mislykkedes",`<p role="alert">${safe(ui.errorMessage?.(error) || error?.message || "Prøv igen med en mindre maske.")}</p><div class="control-actions">${button("local-generation-back","Tilbage til maske")}${button("close-modal","Luk")}</div>`);
    } finally {current.running=false;}
  }
  async function open(ui) {
    if(editor) await cleanup(editor);
    const current={ui,urls:[],abort:new AbortController()};
    editor=current;
    ui.showModal("Generativ redigering","<p role=\"status\">Kontrollerer den lokale model …</p>");
    try {
      const {signal}=current.abort;
      if (!await window.StudioInstall.hostAvailable()) throw Error("Denne funktion kræver den lokale studioserver. Start den på pc’en, og åbn studiet på serverens adresse.");
      if (signal.aborted) return;
      const model=await (await request("/local-model/status",{signal})).json();
      if(signal.aborted) return;
      current.model=model;
      if(!model.ready) {
        ui.showModal("Lokal model er ikke klar",`<p role="status">${safe(model.detail||"Installér den lokale model efter startvejledningen.")}</p><div class="control-actions wrap">${button("local-generation-reload","Kontrollér igen")}${button("generate-comfy","ComfyUI-arbejdsgang")}</div>`);
        return;
      }
      const result=await ui.render({maxSide:1024,format:"image/png",signal});
      if(signal.aborted) return;
      current.source=result.blob;
      current.sourceURL=url(current,result.blob);
      current.bitmap=await createImageBitmap(result.blob);
      if(signal.aborted) {current.bitmap.close();return;}
      current.mask=canvas(current.bitmap.width,current.bitmap.height);
      const fill=current.mask.getContext("2d",{willReadFrequently:true});
      if (ui.initialMask) {
        // The toolbox stores selection strength in alpha. Its RGB may be black.
        // Create the opaque grayscale PNG expected by MI-GAN at the render size.
        const initial=ui.initialMask, w=current.mask.width, h=current.mask.height;
        if (!initial.width || !initial.height ||
            Math.abs(initial.width * h - initial.height * w) > 2 * Math.max(initial.width,initial.height,w,h))
          throw Error("Lassoen passer ikke længere til billedets beskæring.");
        fill.drawImage(initial,0,0,w,h);
        fill.globalCompositeOperation="source-in";
        fill.fillStyle="#fff";fill.fillRect(0,0,w,h);
        fill.globalCompositeOperation="destination-over";
        fill.fillStyle="#000";fill.fillRect(0,0,w,h);
        fill.globalCompositeOperation="source-over";
      } else {
        fill.fillStyle="#000";fill.fillRect(0,0,current.mask.width,current.mask.height);
      }
      renderForm(current);
      if (ui.initialMask) await prepare(current,$("local-generation-form"));
    } catch(error) {
      if(!current.abort.signal.aborted) ui.showModal("Lokal model kunne ikke åbnes",`<p role="alert">${safe(ui.errorMessage?.(error) || error?.message || "Kontrollér den lokale server, og prøv igen.")}</p>${button("local-generation-reload","Kontrollér igen")}`);
    }
  }
  document.addEventListener("click",event=>{
    const op=event.target.closest("[data-do]")?.dataset.do;
    const current=editor;
    if(!current) return;
    if(op==="local-generation-reload") open(current.ui);
    if(op==="local-generation-run") run(current);
    if(op==="local-generation-back") renderForm(current);
    if(op==="local-generation-paint" || op==="local-generation-erase") {
      current.erase=op.endsWith("erase");
      for(const type of ["paint","erase"]) $("local-generation-form")?.querySelector(`[data-do="local-generation-${type}"]`)?.setAttribute("aria-pressed",String(type===(current.erase?"erase":"paint")));
    }
    if(op==="local-generation-clear") current.clear?.();
    if(op==="local-generation-stop") current.ui.closeModal();
    if(op==="local-generation-accept" && current.result && !current.accepting) {
      current.accepting=true;
      event.target.disabled=true;
      const plan=current.plan;
      current.ui.accept(current.result,{mode:plan.mode,transition:plan.transition,engine:current.model.engine,width:plan.width,height:plan.height,
        ...(plan.mode==="replace" && plan.transition==="studio" ? {shadowStrength:plan.shadowStrength,shadowSurface:plan.shadowSurface} : {})}).catch(error=>{
        current.accepting=false;
        current.ui.notify(current.ui.errorMessage?.(error) || error?.message || "Resultatet kunne ikke gemmes.",true);
        event.target.disabled=false;
      });
    }
    if(op==="generate-comfy") {editor=null;cleanup(current);}
  });
  document.addEventListener("close",event=>{
    if(event.target.id==="modal" && editor && !event.target.open) {
      const current=editor;
      editor=null;
      cleanup(current);
    }
  },true);
  window.GlassLocalGeneration={open};
})();
