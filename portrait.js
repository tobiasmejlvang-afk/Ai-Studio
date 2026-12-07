(function () {
  "use strict";

  const limit = (value, min, max) => Math.min(max, Math.max(min, value));
  const finite = (value, fallback, min, max) => Number.isFinite(value) ? limit(value, min, max) : fallback;
  const luma = (r,g,b) => r * .2126 + g * .7152 + b * .0722;
  const effects = { tone: "Jævn hudtone", light: "Lysn skygger", redness: "Dæmp rødme" };
  const tools = { keep: "Behold", background: "Fjern", restore: "Gendan", erase: "Skjul" };
  const toolColors = { keep: "#68e0ad", background: "#ff7b76", restore: "#7ee5c9", erase: "#ffb05b" };

  function settings(saved, preferredMode) {
    const value = saved && typeof saved === "object" ? saved : {};
    const region = value.region && Number.isFinite(value.region.x) && Number.isFinite(value.region.y)
      ? { x: limit(value.region.x,0,1), y: limit(value.region.y,0,1) } : null;
    const marks = Array.isArray(value.marks) ? value.marks.slice(0, 250).flatMap(mark => {
      if (!mark || !Object.hasOwn(tools, mark.kind) || !Array.isArray(mark.points)) return [];
      const points = mark.points.slice(0, 1800).filter(point => Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1]))
        .map(([x,y,pressure]) => Number.isFinite(pressure)
          ? [limit(x,0,1), limit(y,0,1), limit(pressure,.35,1.65)]
          : [limit(x,0,1), limit(y,0,1)]);
      return points.length ? [{kind:mark.kind,size:finite(mark.size,.055,.01,.28),points}] : [];
    }) : [];
    return {
      mode: preferredMode === "background" || preferredMode === "portrait" ? preferredMode : value.mode === "portrait" ? "portrait" : "background",
      marks, region, effect:Object.hasOwn(effects,value.effect) ? value.effect : "tone",
      strength:finite(value.strength,40,0,100), radius:finite(value.radius,15,2,47),
      feather:finite(value.feather,1,0,5), brush:finite(value.brush,6,1,28),
    };
  }

  // Older projects store two coordinates per point. S Pen strokes optionally
  // carry a third value so their recorded width matches preview and export.
  function walkStroke(mark, width, height, disk) {
    const brush = mark.size * Math.min(width,height) / 2;
    let previous;
    for (const [u,v,pressure=1] of mark.points) {
      const x=u*(width-1), y=v*(height-1), radius=Math.max(.65,brush*pressure);
      if (previous) {
        const dx=x-previous.x, dy=y-previous.y, dr=radius-previous.radius;
        const spacing=Math.max(1,Math.min(previous.radius,radius)*.45);
        const steps=Math.max(1,Math.ceil(Math.hypot(dx,dy)/spacing));
        for (let step=1;step<=steps;step++) {
          const t=step/steps;
          disk(previous.x+dx*t,previous.y+dy*t,previous.radius+dr*t);
        }
      } else disk(x,y,radius);
      previous={x,y,radius};
    }
  }

  function paintMark(mark, width, height, paint) {
    walkStroke(mark,width,height,(x,y,radius) => {
      const left = Math.max(0,Math.floor(x-radius));
      const right = Math.min(width-1,Math.ceil(x+radius));
      const top = Math.max(0,Math.floor(y-radius));
      const bottom = Math.min(height-1,Math.ceil(y+radius));
      for (let py=top;py<=bottom;py++) for (let px=left;px<=right;px++) {
        const distance=Math.hypot(x-px,y-py);
        if (distance<=radius) paint(py*width+px,distance/radius);
      }
    });
  }

  function heap() {
    const ids = [], values = [];
    return {
      get length() { return ids.length; },
      push(id, value) {
        let index = ids.length;
        while (index) {
          const parent = (index-1) >> 1;
          if (values[parent] <= value) break;
          ids[index] = ids[parent]; values[index] = values[parent]; index = parent;
        }
        ids[index] = id; values[index] = value;
      },
      pop() {
        const id = ids[0], winner = values[0];
        const lastId = ids.pop(), lastValue = values.pop();
        if (ids.length) {
          let index = 0;
          while (index * 2 + 1 < ids.length) {
            let child = index * 2 + 1;
            if (child+1 < ids.length && values[child+1] < values[child]) child++;
            if (values[child] >= lastValue) break;
            ids[index] = ids[child]; values[index] = values[child]; index = child;
          }
          ids[index] = lastId; values[index] = lastValue;
        }
        return [id,winner];
      },
    };
  }

  function segment({data,width,height}, marks) {
    const count = width * height, seeds = new Int8Array(count);
    for (const mark of marks) {
      if (mark.kind !== "keep" && mark.kind !== "background") continue;
      paintMark(mark,width,height,index => { seeds[index] = mark.kind === "keep" ? 1 : -1; });
    }
    if (!seeds.includes(1) || !seeds.includes(-1)) return null;
    const horizontal = new Float32Array(count), vertical = new Float32Array(count);
    function edge(first, second) {
      const a = first*4, b = second*4;
      const gap = Math.abs(data[a]-data[b])*.7 + Math.abs(data[a+1]-data[b+1]) + Math.abs(data[a+2]-data[b+2])*.7;
      // Flat areas remain inexpensive to cross, so a distant mark can still
      // reach the same background without spilling over a visible edge.
      return .001 + (gap/18)**1.65 + Math.abs(data[a+3]-data[b+3])/7;
    }
    for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
      const i = y * width + x;
      if (x + 1 < width) horizontal[i] = edge(i,i+1);
      if (y + 1 < height) vertical[i] = edge(i,i+width);
    }
    function distance(label) {
      const field = new Float64Array(count).fill(Infinity), queue = heap();
      for (let i=0;i<count;i++) if (seeds[i] === label) { field[i]=0; queue.push(i,0); }
      while (queue.length) {
        const [i,value] = queue.pop();
        if (value !== field[i]) continue;
        const relax = (next,charge) => {
          const total = value + charge;
          if (total >= field[next]) return;
          field[next]=total; queue.push(next,total);
        };
        const column = i % width;
        if (column) relax(i-1,horizontal[i-1]);
        if (column+1<width) relax(i+1,horizontal[i]);
        if (i>=width) relax(i-width,vertical[i-width]);
        if (i+width<count) relax(i+width,vertical[i]);
      }
      return field;
    }
    const subject = distance(1), background = distance(-1);
    const mask = Uint8ClampedArray.from(subject,(value,index) => (value <= background[index] && data[index*4+3] > 4) ? 255 : 0);
    return {width,height,mask,seeds};
  }

  function matte(model, config) {
    const {width,height,mask,seeds} = model, radius = Math.round(config.feather);
    let result = new Uint8ClampedArray(mask);
    if (radius) {
      const row = new Float32Array(mask.length), diameter = radius*2+1;
      for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
        let total=0;
        for (let offset=-radius;offset<=radius;offset++) total += mask[y*width+limit(x+offset,0,width-1)];
        row[y*width+x] = total/diameter;
      }
      for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
        let total=0;
        for (let offset=-radius;offset<=radius;offset++) total += row[limit(y+offset,0,height-1)*width+x];
        result[y*width+x] = total/diameter;
      }
    }
    for (let index=0;index<result.length;index++) if (seeds[index]) result[index]=seeds[index] > 0 ? 255 : 0;
    for (const mark of config.marks) {
      if (mark.kind !== "restore" && mark.kind !== "erase") continue;
      const target = mark.kind === "restore" ? 255 : 0;
      paintMark(mark,width,height,(index,distance) => {
        const strength = limit((1-distance)*4,0,1);
        result[index] += (target-result[index])*strength;
      });
    }
    return result;
  }

  function measure({data,width,height}, region, radius) {
    const r = Math.max(1,radius/100*Math.min(width,height));
    const cx=region.x*(width-1), cy=region.y*(height-1), histogram = new Uint32Array(256);
    let centralRed = 0, count = 0;
    const stride = Math.max(1,Math.round(r/52));
    for (let y=Math.max(0,Math.floor(cy-r));y<=Math.min(height-1,Math.ceil(cy+r));y+=stride) {
      for (let x=Math.max(0,Math.floor(cx-r));x<=Math.min(width-1,Math.ceil(cx+r));x+=stride) {
        if ((x-cx)**2+(y-cy)**2>r*r) continue;
        const i=(y*width+x)*4;
        if (data[i+3]<120) continue;
        histogram[Math.round(luma(data[i],data[i+1],data[i+2]))]++;
        centralRed += Math.max(0,data[i]-(data[i+1]+data[i+2])*.5);
        count++;
      }
    }
    let middle=0, seen=0;
    while (middle<255 && seen+histogram[middle]<count*.5) { seen+=histogram[middle]; middle++; }
    return {middle,red: count ? centralRed/count : 0,count};
  }

  function retouch(image, config, measurements) {
    const {data,width,height} = image;
    if (!config.region || !config.strength || !measurements?.count) return data;
    const output = new Uint8ClampedArray(data), strength = config.strength/100;
    const cx=config.region.x*(width-1), cy=config.region.y*(height-1);
    const radius=Math.max(1,config.radius/100*Math.min(width,height));
    const large=Math.max(2,Math.round(Math.min(width,height)*.011));
    const small=Math.max(1,Math.round(large*.31));
    const offsets = [[1,0],[-1,0],[0,-1],[0,1],[.71,.71],[-.71,.71],[.71,-.71],[-.71,-.71]];
    const shadows = limit((168-measurements.middle)/158,0,.46);
    const warmth = limit((measurements.red-7)/48,0,.25);
    for (let y=Math.max(0,Math.floor(cy-radius));y<=Math.min(height-1,Math.ceil(cy+radius));y++) {
      for (let x=Math.max(0,Math.floor(cx-radius));x<=Math.min(width-1,Math.ceil(cx+radius));x++) {
        const q=((x-cx)**2+(y-cy)**2)/(radius*radius);
        if (q>=1) continue;
        const i=(y*width+x)*4;
        if (!data[i+3]) continue;
        const feather=limit((1-q)*1.8,0,1)*strength;
        const red=data[i],green=data[i+1],blue=data[i+2], light=luma(red,green,blue);
        if (config.effect === "light") {
          const lift = shadows * feather * (255-light) * limit(light/42,0,1);
          for (let channel=0;channel<3;channel++) output[i+channel]=data[i+channel]+lift;
        } else if (config.effect === "redness") {
          const excess=Math.max(0,red-(green+blue)*.5-9)*warmth*feather;
          output[i]=red-excess; output[i+1]=green+excess*.3;
        } else {
          let near=light*2, far=light*2, nearWeight=2, farWeight=2;
          for (const [ox,oy] of offsets) {
            const a=(limit(Math.round(y+oy*small),0,height-1)*width+limit(Math.round(x+ox*small),0,width-1))*4;
            const b=(limit(Math.round(y+oy*large),0,height-1)*width+limit(Math.round(x+ox*large),0,width-1))*4;
            const nearLight=luma(data[a],data[a+1],data[a+2]), farLight=luma(data[b],data[b+1],data[b+2]);
            const aWeight=limit(1-Math.abs(nearLight-light)/64,0,1)*data[a+3]/255;
            const bWeight=limit(1-Math.abs(farLight-light)/64,0,1)*data[b+3]/255;
            near+=nearLight*aWeight; far+=farLight*bWeight; nearWeight+=aWeight; farWeight+=bWeight;
          }
          const tonal = limit((far/farWeight-near/nearWeight)*.85,-19,19)*feather;
          for (let channel=0;channel<3;channel++) output[i+channel]=data[i+channel]+tonal;
        }
      }
    }
    return output;
  }

  function canvas(width, height) {
    const node = document.createElement("canvas");
    node.width=width; node.height=height;
    return node;
  }

  function scaled(bitmap, maximum) {
    const scale=Math.min(1,maximum/Math.max(bitmap.width,bitmap.height));
    const node=canvas(Math.round(bitmap.width*scale)||1,Math.round(bitmap.height*scale)||1);
    node.getContext("2d",{willReadFrequently:true}).drawImage(bitmap,0,0,node.width,node.height);
    return node;
  }

  const imageData = node => node.getContext("2d",{willReadFrequently:true}).getImageData(0,0,node.width,node.height);
  const encode = node => new Promise((resolve,reject) => node.toBlob(blob => blob ? resolve(blob) : reject(new Error("PNG-filen kunne ikke dannes.")),"image/png"));
  const nextPaint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));

  function cutout(target, model, config) {
    const mask = matte(model,config), layer=canvas(model.width,model.height), brush=layer.getContext("2d");
    const rgba=brush.createImageData(layer.width,layer.height);
    for (let i=0;i<mask.length;i++) rgba.data[i*4+3]=mask[i];
    brush.putImageData(rgba,0,0);
    const output=target.getContext("2d");
    output.save(); output.globalCompositeOperation="destination-in";
    output.drawImage(layer,0,0,target.width,target.height); output.restore();
  }

  const markup = `
    <div class="portrait-tabs" aria-label="Portrætværktøjer">
      <button type="button" class="button" data-p-mode="portrait">Retouchér portræt</button>
      <button type="button" class="button" data-p-mode="background">Fjern baggrund</button>
    </div>
    <div class="portrait-work">
      <div class="portrait-view">
        <div class="portrait-picture" data-p-backdrop="grid">
          <canvas data-p-canvas tabindex="0" aria-label="Portrætbillede. Brug piletaster til at flytte markøren og Enter til at markere."></canvas>
          <span data-p-original>Original</span><span data-p-edited>Redigeret</span>
        </div>
        <div class="portrait-view-controls">
          <div class="portrait-views" aria-label="Sammenligning">
            <button type="button" class="button" data-p-view="original">Original</button>
            <button type="button" class="button" data-p-view="split">Delt</button>
            <button type="button" class="button" data-p-view="edited">Redigeret</button>
          </div>
          <label class="portrait-split">Skillelinje <input id="portrait-split" type="range" min="0" max="100" value="50"></label>
          <label>Prøvebaggrund <select id="portrait-backdrop"><option value="grid">Skakbræt</option><option value="light">Lys</option><option value="dark">Mørk</option></select></label>
        </div>
        <p class="portrait-keyboard subtle">Piletaster flytter markøren. Enter eller mellemrum markerer punktet.</p>
      </div>
      <div class="portrait-inspector">
        <div data-p-panel="background">
          <h3>Redigerbar motivmaske</h3>
          <p>Mal nogle strøg på motivet med Behold og på baggrunden med Fjern. Beregn masken, og ret kanten med Gendan og Skjul.</p>
          <div class="portrait-tools" aria-label="Maskeværktøj">
            <button type="button" class="button" data-p-tool="keep">Behold</button><button type="button" class="button" data-p-tool="background">Fjern</button>
            <button type="button" class="button" data-p-tool="restore">Gendan</button><button type="button" class="button" data-p-tool="erase">Skjul</button>
          </div>
          <label class="portrait-control" for="portrait-brush">Pensel <input id="portrait-brush" type="range" min="1" max="28" step="1" value="6"><output data-p-brush-value>6 %</output></label>
          <label class="portrait-control" for="portrait-feather">Kantforfining <input id="portrait-feather" type="range" min="0" max="5" step="1" value="1"><output data-p-feather-value>1</output></label>
          <label class="portrait-toggle"><input id="portrait-marks" type="checkbox" checked> Vis markeringer</label>
          <div class="control-actions">
            <button type="button" class="button primary" data-p-action="segment">Beregn maske</button>
            <button type="button" class="button" data-p-action="undo">Fortryd strøg</button>
            <button type="button" class="button" data-p-action="clear">Nulstil</button>
          </div>
        </div>
        <div data-p-panel="portrait">
          <h3>Lokal portrætretouchering</h3>
          <p>Placér en cirkel på området, du vil justere. Målingen og effekten følger cirklen.</p>
          <label class="portrait-field">Justering <select id="portrait-effect"><option value="tone">Jævn hudtone</option><option value="light">Lysn skygger</option><option value="redness">Dæmp rødme</option></select></label>
          <label class="portrait-control" for="portrait-radius">Område <input id="portrait-radius" type="range" min="2" max="47" value="15"><output data-p-radius-value>15 %</output></label>
          <label class="portrait-control" for="portrait-strength">Styrke <input id="portrait-strength" type="range" min="0" max="100" value="40"><output data-p-strength-value>40 %</output></label>
          <p class="portrait-reading" data-p-reading>Placér cirklen for at se målingen.</p>
        </div>
        <p class="portrait-status" data-p-status role="status">Klargør det lokale billede …</p>
        <footer class="control-actions portrait-actions">
          <button type="button" class="button primary" data-p-action="apply">Gem billedkopi</button>
          <button type="button" class="button" data-p-action="cancel">Luk</button>
        </footer>
      </div>
    </div>`;

  function mount(host, adapter) {
    const controller = new AbortController();
    const surface = document.createElement("section");
    surface.className="portrait-studio"; surface.innerHTML=markup; host.replaceChildren(surface);
    const find = selector => surface.querySelector(selector);
    const findAll = selector => Array.from(surface.querySelectorAll(selector));
    const preview = find("[data-p-canvas]"), paint = preview.getContext("2d");
    const message = (text,error=false) => {const node=find("[data-p-status]");node.textContent=text;node.dataset.tone=error?"error":"";};
    const reason = (error,fallback) => adapter.errorMessage?.(error) || error?.message || fallback;
    const config=settings({},adapter.initialMode);
    let original, sample, originalPreview, editedPreview, model, name, stroke, previewTimer;
    const ui={view:"original",tool:"keep",busy:true,marks:true,cursor:[.5,.5],cursorVisible:false};
    const live=() => !controller.signal.aborted;
    const ready=() => Boolean(originalPreview);
    const hasSeed=kind => config.marks.some(mark=>mark.kind===kind);
    const hasSeeds=() => hasSeed("keep")&&hasSeed("background");
    const usable=() => config.mode==="background" ? Boolean(model) : Boolean(config.region && config.strength && editedPreview);

    function sync() {
      const selectable=ready()&&!ui.busy;
      const active=usable();
      for (const node of findAll("[data-p-mode]")) { node.setAttribute("aria-pressed",String(node.dataset.pMode===config.mode));node.disabled=!selectable; }
      for (const node of findAll("[data-p-panel]")) node.hidden=node.dataset.pPanel!==config.mode;
      for (const node of findAll("[data-p-tool]")) {
        const refinement=node.dataset.pTool==="erase"||node.dataset.pTool==="restore";
        node.setAttribute("aria-pressed",String(node.dataset.pTool===ui.tool));node.disabled=!selectable||(refinement&&!model);
      }
      for (const node of findAll("[data-p-view]")) {
        node.setAttribute("aria-pressed",String(node.dataset.pView===ui.view));node.disabled=!selectable||(node.dataset.pView!=="original"&&!active);
      }
      for (const [key,value] of Object.entries({brush:`${config.brush} %`,feather:config.feather,radius:`${config.radius} %`,strength:`${config.strength} %`})) {
        const input=find(`#portrait-${key}`);
        input.value=String(config[key]);input.disabled=!selectable;
        input.setAttribute("aria-valuetext",String(value));
        find(`[data-p-${key}-value]`).textContent=String(value);
      }
      find("#portrait-effect").value=config.effect;
      find("#portrait-effect").disabled=!selectable;
      find("#portrait-marks").checked=ui.marks;
      find("#portrait-marks").disabled=!selectable;
      find("#portrait-split").disabled=!selectable||!active||ui.view!=="split";
      find("[data-p-action=segment]").disabled=!selectable||!hasSeeds();
      for (const action of ["undo","clear"]) find(`[data-p-action=${action}]`).disabled=!selectable||!config.marks.length;
      find("[data-p-action=apply]").disabled=!selectable||!active;
      find("[data-p-action=cancel]").hidden=!adapter.onCancel;
    }

    function drawPoints(mark) {
      paint.save(); paint.strokeStyle=toolColors[mark.kind]; paint.fillStyle=toolColors[mark.kind]; paint.globalAlpha=.72;
      paint.beginPath();
      walkStroke(mark,preview.width,preview.height,(x,y,radius)=>{
        paint.moveTo(x+radius,y);
        paint.arc(x,y,radius,0,2*Math.PI);
      });
      paint.fill();
      paint.restore();
    }

    function draw() {
      if (!originalPreview) return;
      const split=preview.width*Number(find("#portrait-split").value)/100;
      const edited=Boolean(editedPreview && ui.view!=="original" && usable());
      find("[data-p-original]").hidden=ui.view==="edited"&&edited;
      find("[data-p-edited]").hidden=!edited;
      paint.clearRect(0,0,preview.width,preview.height);
      if (ui.view!=="edited"||!edited) paint.drawImage(originalPreview,0,0);
      if (edited) {
        paint.save();
        if (ui.view==="split") {
          paint.beginPath();paint.rect(split,0,preview.width-split,preview.height);paint.clip();
          paint.clearRect(split,0,preview.width-split,preview.height);
        }
        paint.drawImage(editedPreview,0,0);paint.restore();
        if (ui.view==="split") {
          paint.fillStyle="#141414";paint.fillRect(split-2,0,4,preview.height);
          paint.fillStyle="#fff";paint.fillRect(split-1,0,2,preview.height);
        }
      }
      if (config.mode==="background"&&ui.marks) {
        for (const mark of config.marks) drawPoints(mark);
        if (stroke) drawPoints(stroke);
      }
      if (config.mode==="portrait"&&config.region&&ui.view!=="edited") {
        const center = config.region, radius = config.radius/100*Math.min(preview.width,preview.height);
        paint.save(); paint.beginPath(); paint.arc(center.x*preview.width,center.y*preview.height,radius,0,Math.PI*2);
        paint.strokeStyle="#161616";paint.lineWidth=4;paint.stroke();paint.strokeStyle="#ffca8a";paint.lineWidth=2;paint.stroke();paint.restore();
      }
      if (ui.cursorVisible) {
        const [x,y]=ui.cursor; paint.save(); paint.beginPath();paint.arc(x*preview.width,y*preview.height,7,0,Math.PI*2);
        paint.strokeStyle="#111";paint.lineWidth=4;paint.stroke();paint.strokeStyle="#fff";paint.lineWidth=2;paint.stroke();paint.restore();
      }
    }

    function renderPreview(edited = false) {
      if (!ready()) return;
      editedPreview=null;
      if (config.mode==="background"&&model) {
        editedPreview=canvas(preview.width,preview.height);
        editedPreview.getContext("2d").drawImage(originalPreview,0,0);
        cutout(editedPreview,model,config);
      } else if (config.mode==="portrait"&&config.region) {
        const originalData=imageData(originalPreview), metrics=measure(sample,config.region,config.radius);
        find("[data-p-reading]").textContent=metrics.count ? `Mellemlys ${Math.round(metrics.middle/255*100)} % · Rødovervægt ${Math.round(metrics.red)} trin` : "Området har ingen dækkende pixels.";
        if (metrics.count) {
          editedPreview=canvas(preview.width,preview.height);
          const output=editedPreview.getContext("2d"), result=output.createImageData(preview.width,preview.height);
          result.data.set(retouch(originalData,config,metrics)); output.putImageData(result,0,0);
        }
      }
      if (!editedPreview) ui.view="original";
      else if (edited && ui.view==="original") ui.view="split";
      sync();draw();
    }

    function queuePreview() {
      clearTimeout(previewTimer);
      previewTimer=setTimeout(() => { if (live()) renderPreview(true); },55);
    }

    function recordMark(mark) {
      if (!mark || config.marks.length>=250) { message("Markeringerne er fulde. Fortryd et strøg eller nulstil masken.",true);return; }
      config.marks.push(mark);
      if (mark.kind==="keep"||mark.kind==="background") {
        model=null;ui.marks=true;
        if (hasSeeds()) message("Motiv og baggrund er markeret. Beregn nu masken.");
        else if (hasSeed("keep")) message("Baggrunden mangler. Vælg Fjern, og mal et strøg på baggrunden.");
        else message("Motivet mangler. Vælg Behold, og mal et strøg på motivet.");
      }
      renderPreview();
    }

    function placePortrait(x,y) {
      config.region={x,y};message("Området er valgt. Justér styrken, og sammenlign resultatet.");renderPreview(true);
    }

    const point = event => {
      const rect=preview.getBoundingClientRect();
      return [limit((event.clientX-rect.left)/rect.width,0,1),limit((event.clientY-rect.top)/rect.height,0,1)];
    };
    const on = (target,event,listener) => target.addEventListener(event,listener,{signal:controller.signal});

    function strokePoint(event) {
      const xy=point(event);
      if (event.pointerType==="pen") xy.push(window.BissePen.scale(event));
      return xy;
    }

    on(preview,"pointerdown",event => {
      if (!ready() || ui.busy || !event.isPrimary || event.button!==0) return;
      if (stroke && event.pointerType==="pen" && stroke.pointerType==="touch") stroke=null;
      if (stroke) return;
      event.preventDefault();
      const position=point(event);ui.cursor=position;ui.cursorVisible=false;
      preview.focus({preventScroll:true});
      if (config.mode==="portrait") {placePortrait(...position);return;}
      preview.setPointerCapture(event.pointerId);
      stroke={kind:ui.tool,size:config.brush/100,points:[strokePoint(event)],pointerId:event.pointerId,pointerType:event.pointerType};
      ui.marks=true;find("#portrait-marks").checked=true;draw();
    });
    on(preview,"pointermove",event => {
      if (!stroke || stroke.pointerId!==event.pointerId || stroke.points.length>=1800) return;
      const samples=event.getCoalescedEvents?.() || [];
      for (const sample of samples.length ? samples : [event]) {
        if (stroke.points.length>=1800) break;
        stroke.points.push(strokePoint(sample));
      }
      draw();
    });
    on(preview,"pointerup",event => {
      if (!stroke || stroke.pointerId!==event.pointerId) return;
      const {kind,size,points}=stroke;stroke=null;recordMark({kind,size,points});
    });
    const cancelStroke=event=>{
      if (stroke?.pointerId===event.pointerId) {stroke=null;draw();}
    };
    on(preview,"pointercancel",cancelStroke);
    on(preview,"lostpointercapture",cancelStroke);
    on(preview,"keydown",event => {
      if (!ready()||ui.busy||event.altKey||event.ctrlKey||event.metaKey) return;
      const deltas={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
      if (!Object.hasOwn(deltas,event.key)&&event.key!=="Enter"&&event.key!==" ")return;
      event.preventDefault();event.stopPropagation();ui.cursorVisible=true;
      if (Object.hasOwn(deltas,event.key)) {
        const rate=event.shiftKey ? .05 : .015;
        ui.cursor=ui.cursor.map((value,index)=>limit(value+deltas[event.key][index]*rate,0,1));draw();
      } else if (config.mode==="portrait") placePortrait(...ui.cursor);
      else recordMark({kind:ui.tool,size:config.brush/100,points:[[...ui.cursor]]});
    });
    on(preview,"blur",() => {ui.cursorVisible=false;draw();});

    async function runSegmentation() {
      if (!ready()||ui.busy||!hasSeeds()) return;
      ui.busy=true;message("Beregner farver og kanter lokalt …");sync();
      try {
        await nextPaint();if (!live())return;
        model=segment(sample,config.marks);
        if (!model) {
          message("Markér to adskilte områder med Behold og Fjern.",true);
          return;
        }
        const percent=Math.round(model.mask.reduce((sum,value)=>sum+Number(value>0),0)/model.mask.length*100);
        ui.marks=false;ui.view="split";
        message(`Beholdte ${percent} % i masken. Gendan eller skjul detaljer langs kanten.`);
        renderPreview();
      } catch (error) {if (live()) message(reason(error,"Masken kunne ikke beregnes."),true);}
      finally {if (live()) {ui.busy=false;sync();}}
    }

    async function apply() {
      if (!ready()||ui.busy||!usable()) return;
      ui.busy=true;message("Gengiver billedkopien i fuld størrelse …");sync();
      try {
        await nextPaint();if (!live())return;
        const target=canvas(original.width,original.height), context=target.getContext("2d",{willReadFrequently:true});
        context.drawImage(original,0,0);
        if (config.mode==="background") cutout(target,model,config);
        else {
          const pixels=imageData(target), metrics=measure(sample,config.region,config.radius);
          pixels.data.set(retouch(pixels,config,metrics));context.putImageData(pixels,0,0);
        }
        const blob=await encode(target);if(!live())return;
        const basename=(name || "Portræt").replace(/\.[^.]+$/,"");
        const suffix=config.mode==="background" ? "frilagt" : "retoucheret";
        await adapter.apply({blob,name:`${basename}-${suffix}.png`,kind:config.mode,config:structuredClone(config)});
        if (live()) message("Billedkopien er gemt i projektet.");
      } catch (error) {if (live()) message(reason(error,"Billedkopien kunne ikke gemmes."),true);}
      finally {if(live()) {ui.busy=false;sync();}}
    }

    on(surface,"click",event => {
      const control=event.target.closest("button");
      if (!control || control.disabled) return;
      const {pMode,pTool,pView,pAction}=control.dataset;
      if (pMode) {
        config.mode=pMode; ui.view="original";
        if (pMode==="background"&&!model) ui.tool="keep";
        message(pMode==="background" ? "Brug markeringerne til at angive motiv og baggrund." : "Placér en cirkel dér, hvor billedet skal justeres.");
        renderPreview();
      }
      if (pTool) {ui.tool=pTool;sync();}
      if (pView) {ui.view=pView;sync();draw();}
      if (pAction==="segment") runSegmentation();
      if (pAction==="apply") apply();
      if (pAction==="cancel") adapter.onCancel?.();
      if (pAction==="undo"||pAction==="clear") {
        const removed=pAction==="undo"?[config.marks.pop()]:config.marks.splice(0);
        if (removed.some(mark=>mark.kind==="keep"||mark.kind==="background")) {model=null;ui.tool="keep";ui.marks=true;}
        message("Markeringerne er opdateret.");renderPreview();
      }
    });
    on(surface,"input",event => {
      const {id,value}=event.target;
      if (id==="portrait-split") draw();
      if (id==="portrait-backdrop") find(".portrait-picture").dataset.pBackdrop=value;
      if (id==="portrait-marks") {ui.marks=event.target.checked;draw();}
      const key=id?.slice("portrait-".length);
      if (["brush","feather","radius","strength"].includes(key)) {
        config[key]=Number(value);sync();if (key!=="brush") queuePreview();
      }
      if (id==="portrait-effect"&&Object.hasOwn(effects,value)) {config.effect=value;queuePreview();}
    });

    sync();
    Promise.resolve().then(() => adapter.load()).then(async ({blob,name:filename,config:saved}) => {
      if (!live())return;
      const bitmap=await createImageBitmap(blob);
      if (!live()) {bitmap.close();return;}
      original=bitmap;name=filename;Object.assign(config,settings(saved,adapter.initialMode));
      originalPreview=scaled(original,720);sample=imageData(scaled(original,440));
      preview.width=originalPreview.width;preview.height=originalPreview.height;
      ui.busy=false;message(config.mode==="portrait"?"Placér en cirkel dér, hvor billedet skal justeres.":"Mal kort på motivet og baggrunden for at beregne masken.");
      renderPreview();
      if (config.mode==="background"&&saved&&hasSeeds()) runSegmentation();
    }).catch(error => {if(live())message(reason(error,"Portrætbilledet kunne ikke åbnes."),true);});

    return () => {controller.abort();clearTimeout(previewTimer);original?.close();surface.remove();};
  }

  const api = { mount, segment, matte, measure, retouch };
  if (typeof module !== "undefined") module.exports=api;
  if (typeof window !== "undefined") window.GlassPortrait=api;
}());
