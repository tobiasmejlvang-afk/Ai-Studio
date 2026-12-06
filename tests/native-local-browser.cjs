const assert = require("node:assert/strict");
const {createHash} = require("node:crypto");
const {mkdir, readFile, writeFile} = require("node:fs/promises");
const {basename, resolve} = require("node:path");
const {chromium} = require(process.env.GLASSLINE_PLAYWRIGHT || "playwright");

const baseURL = process.env.GLASSLINE_URL || "http://127.0.0.1:47612";
const edge = process.env.GLASSLINE_EDGE || (process.platform === "win32" ? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" : undefined);
const target = process.env.GLASSLINE_11_SCOPE || "all";
const evidence = resolve(process.env.GLASSLINE_11_OUTPUT || resolve(__dirname, "../quality/1.1"));
const TIMEOUT = Number(process.env.GLASSLINE_11_MODEL_TIMEOUT || 300_000);
const report = {checks: [], failures: []};
const sha256 = value => createHash("sha256").update(value).digest("hex");
const pass = (name, facts) => { report.checks.push({name, facts}); console.log("OK",name,facts ?? ""); };

function assertBayerDng(buffer) {
  const little = buffer.subarray(0, 2).toString() === "II";
  const by = little ? "LE" : "BE";
  const u16 = at => buffer[`readUInt16${by}`](at);
  const u32 = at => buffer[`readUInt32${by}`](at);
  assert.equal(u16(2),42);
  const directories = [u32(4)];
  const seen = new Set();
  while (directories.length) {
    const ifd = directories.shift();
    if (!ifd || seen.has(ifd)) continue;
    seen.add(ifd);
    const count = u16(ifd);
    const tags = new Map(Array.from({length:count}, (_, index) => {
      const start = ifd + 2 + index * 12;
      return [u16(start),{type:u16(start+2),count:u32(start+4),start:start+8}];
    }));
    const value = tag => {
      const field = tags.get(tag);
      if (field) return field.type === 3 ? u16(field.start) : u32(field.start);
    };
    if (value(262) === 32803 && tags.has(33421) && tags.has(33422)) {
      assert.ok(tags.has(273) || tags.has(324), "DNG skal indeholde sensorens pixeldata");
      assert.ok(!tags.has(513), "Sensorbilledet er uden indlejret JPEG-forhåndsvisning");
      return {photometric:32803, sourceBitDepth:value(258), rawWidth:value(256),rawHeight:value(257),rawOrientation:value(274)};
    }
    if (tags.has(330)) {
      const sub = tags.get(330);
      const start = sub.count === 1 ? sub.start : u32(sub.start);
      for (let i=0;i<sub.count;i++) directories.push(u32(start+i*4));
    }
    directories.push(u32(ifd+2+count*12));
  }
  assert.fail("Testfilen indeholder ingen Bayer-CFA-struktur");
}

async function openPage(browser,errors) {
  const page = await browser.newPage({viewport:{width:1440,height:950},acceptDownloads:true});
  page.on("pageerror",error=>errors.push(String(error)));
  await page.goto(baseURL);
  await page.waitForFunction(()=>document.querySelector("#asset-title")?.textContent==="Nordkysten");
  return page;
}

async function waitImage(page, title, size) {
  await page.waitForFunction(({title,size})=>{
    const edited=document.querySelector("#image-edited");
    const viewer=document.querySelector("#viewer");
    return document.querySelector("#asset-title")?.textContent===title && viewer?.getAttribute("aria-busy")!=="true" &&
      edited?.complete && edited.naturalWidth>0 &&
      (!size || (edited.naturalWidth===size[0] && edited.naturalHeight===size[1]));
  },{title,size});
}

async function stored(page, name, includeBytes = false) {
  return page.evaluate(async ({name,includeBytes})=>{
    const project=await GlassProject.localRead();
    const asset=project.assets.find(item=>item.name===name) || project.assets.find(item=>item.id===project.activeId);
    if (!asset) throw Error(`Aktiv fil mangler: ${name}`);
    const digest=async blob=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await blob.arrayBuffer())),n=>n.toString(16).padStart(2,"0")).join("");
    const {id, info, history, versions, blob, generated, generation, sourceId}=asset;
    const decoded=asset.decoded ?? asset.raster;
    return {
      id,name:asset.name,info,historyLength:history.length,versions:versions.length,type:blob.type,originalHash:await digest(blob),
      generated,generation,sourceId,decoded:Boolean(decoded),decodedType:decoded?.type,
      decodedHash:decoded instanceof Blob ? await digest(decoded) : null,
      ...(includeBytes ? {bytes:Array.from(new Uint8Array(await blob.arrayBuffer()))} : {}),
    };
  },{name,includeBytes});
}

async function waitProject(page, predicate, description) {
  const until=Date.now()+30_000;
  while (Date.now()<until) {
    const snapshot=await page.evaluate(async ()=>{
      const project=await GlassProject.localRead();
      return project ? {activeId:project.activeId,assets:project.assets.map(({id,name,generated,sourceId})=>({id,name,generated,sourceId}))} : null;
    });
    if (snapshot && predicate(snapshot)) return;
    await new Promise(resolve=>setTimeout(resolve,150));
  }
  assert.fail(`Projektlageret opdaterede ikke ${description}`);
}

async function waitAsset(page,name) {
  await waitProject(page,project=>project.assets.some(item=>item.name===name),name);
  return stored(page,name);
}

async function download(page,click) {
  const [delivery] = await Promise.all([page.waitForEvent("download"),click()]);
  return {name:delivery.suggestedFilename(),bytes:await readFile(await delivery.path())};
}

async function failureEvidence(page, label) {
  const reason=await page.locator('#modal[open], #toast:not([hidden]), #status-text').allTextContents().catch(()=>[]);
  if(reason.length) console.error(reason.join(" · "));
  await page.screenshot({path:resolve(evidence,`${label}-testfejl.png`)}).catch(()=>{});
}

async function pixelStats(page, bytes) {
  return page.evaluate(async bytes=>{
    const bitmap=await createImageBitmap(new Blob([new Uint8Array(bytes)]));
    const canvas=new OffscreenCanvas(bitmap.width,bitmap.height), ctx=canvas.getContext("2d",{willReadFrequently:true});
    ctx.drawImage(bitmap,0,0);
    const {width,height}=bitmap,pixels=ctx.getImageData(0,0,width,height).data;
    const distinct=new Set(), sample=[];
    let min=255,max=0,alphaMin=255,alphaMax=0;
    for (let p=0;p<pixels.length;p+=4) {
      const rgb=pixels[p]<<16 | pixels[p+1]<<8 | pixels[p+2];
      distinct.add(rgb);
      min=Math.min(min,pixels[p],pixels[p+1],pixels[p+2]);
      max=Math.max(max,pixels[p],pixels[p+1],pixels[p+2]);
      alphaMin=Math.min(alphaMin,pixels[p+3]);
      alphaMax=Math.max(alphaMax,pixels[p+3]);
    }
    for (const [x,y] of [[.25,.25],[.75,.25],[.25,.75],[.75,.75]]) {
      sample.push(Array.from(ctx.getImageData(Math.floor(width*x),Math.floor(height*y),1,1).data));
    }
    return {width,height,colors:distinct.size,dynamicRange:max-min,alphaMin,alphaMax,sample};
  },[...bytes]);
}

async function runNative(browser,errors) {
  const rawPath=process.env.GLASSLINE_RAW_FIXTURE || resolve(__dirname,"fixtures/native-sensor.dng");
  const heifPath=process.env.GLASSLINE_HEIF_FIXTURE || resolve(__dirname,"fixtures/native-portrait.heic");
  const [raw,heif]=await Promise.all([readFile(rawPath),readFile(heifPath)]);
  const mosaic=assertBayerDng(raw);
  assert.equal(heif.subarray(4,8).toString(),"ftyp");
  assert.ok(heif.includes(Buffer.from("hvc1")) || heif.includes(Buffer.from("heic")), "HEIF-testfilen bruger HEVC");
  const page=await openPage(browser,errors);
  try {
    const inputs=[
      {filename:basename(rawPath), bytes:raw, mime:"image/x-adobe-dng", codec:"raw", size:[280,420], fact:mosaic},
      {filename:basename(heifPath), bytes:heif, mime:"image/heic", codec:"heif", size:[96,144]},
    ];
    const savedAssets=new Map();
    for (const input of inputs) {
      const {filename,bytes,mime,codec,size,fact}=input, title=filename.replace(/\.[^.]+$/,"");
      const [response]=await Promise.all([
        page.waitForResponse(r=>new URL(r.url()).pathname==="/decode" && r.request().method()==="POST",{timeout:TIMEOUT}),
        page.locator("#import-file").setInputFiles({name:filename,mimeType:mime,buffer:bytes}),
      ]);
      assert.ok(response.ok(), `Native dekodning ${response.status()}: ${response.ok() ? "" : await response.text()}`);
      const raster=await response.body();
      const metadata=JSON.parse(Buffer.from(await response.headerValue("x-glassline-metadata"),"base64url").toString("utf8"));
      assert.equal(metadata.nativeFormat,codec);
      assert.equal(metadata.decoder,codec==="raw" ? "LibRaw" : "libheif");
      assert.equal(metadata.sourceOrientation,6);
      assert.deepEqual(raster.subarray(0,8),Buffer.from([137,80,78,71,13,10,26,10]));
      await waitImage(page,title,size);
      const asset=await waitAsset(page,filename);
      assert.equal(asset.originalHash,sha256(bytes));
      assert.equal(asset.decodedType,"image/png");
      assert.equal(asset.decodedHash,sha256(raster));
      savedAssets.set(filename,asset);
      assert.deepEqual([asset.info.width,asset.info.height],size);
      const pixels=await pixelStats(page,raster);
      assert.ok(pixels.dynamicRange>40 && pixels.colors>=4,"Den native afkodning gav reelle, varierede billeddata");
      if(codec==="heif") {
        assert.equal(metadata.alpha,true);
        assert.ok(pixels.alphaMin<255 && pixels.alphaMax===255,"HEIF skal bevare gennemsigtige og dækkende pixels");
      }
      await page.screenshot({path:resolve(evidence,`${codec}-import.png`)});
      await page.locator("#action-export").click();
      const exported=await download(page,()=>page.getByRole("button",{name:"Download billedkopi"}).click());
      assert.match(exported.name,/\.jpg$/i);
      const output=await pixelStats(page,exported.bytes);
      assert.deepEqual([output.width,output.height],size);
      await page.getByRole("button",{name:"Luk dialog"}).click();
      pass(codec==="raw" ? "Virkelig DNG-import fra Bayer-rådata" : "Virkelig HEVC-kodet HEIF-import",{
        filename,decodedSize:size,originalHash:asset.originalHash,rasterHash:asset.decodedHash,metadata,colors:pixels.colors,alpha:[pixels.alphaMin,pixels.alphaMax],
        ...fact,
      });
    }
    const source=await download(page,()=>page.locator("#action-save").click());
    const restored=await openPage(browser,errors);
    try {
      const network=[];
      restored.on("request",request=>{if(new URL(request.url()).pathname==="/decode") network.push(request.url());});
      await restored.locator("#project-file").setInputFiles({
        name:source.name,mimeType:"application/octet-stream",buffer:source.bytes,
      });
      await restored.waitForFunction(async title=>document.querySelector("#asset-title")?.textContent===title ||
        document.querySelector('#modal[open] [data-do="open-project-confirm"]') ||
        document.querySelector('#toast[data-error="true"]:not([hidden])'),inputs.at(-1).filename.replace(/\.[^.]+$/,""));
      const confirmOpen=restored.locator('[data-do="open-project-confirm"]');
      if(await confirmOpen.isVisible()) await confirmOpen.click();
      const error=restored.locator('#toast[data-error="true"]:not([hidden])');
      if(await error.isVisible()) assert.fail(await error.textContent());
      for (const {filename,bytes,size} of [...inputs].reverse()) {
        const asset=await waitAsset(restored,filename);
        assert.equal(asset.originalHash,sha256(bytes));
        assert.equal(asset.decodedHash,savedAssets.get(filename).decodedHash);
        if((await stored(restored)).id!==asset.id) {
          await restored.locator(`#filmstrip [data-do="choose-asset"][data-value="${asset.id}"]`).click();
        }
        await waitImage(restored,filename.replace(/\.[^.]+$/,""),size);
      }
      await restored.screenshot({path:resolve(evidence,"native-project-reopened.png")});
      assert.equal(network.length,0,"Genåbning anvender det gemte raster uden en ny afkodning");
      pass("Projektet genåbnede i en ny browserkontekst med begge originaler og de afkodede rasterdata",{archiveBytes:source.bytes.length,decoderCalls:network.length});
    } finally { await restored.close(); }
  } catch(error) {
    await failureEvidence(page,"native");
    throw error;
  } finally { await page.close(); }
}

async function syntheticPhoto(page) {
  const data=await page.evaluate(()=>{
    const canvas=document.createElement("canvas");
    canvas.width=320;canvas.height=240;
    const ctx=canvas.getContext("2d");
    const background=ctx.createLinearGradient(0,0,290,240);
    background.addColorStop(0,"#adbec7");background.addColorStop(.58,"#728e9e");background.addColorStop(1,"#3d626e");
    ctx.fillStyle=background;ctx.fillRect(0,0,320,240);
    ctx.fillStyle="#647884";ctx.fillRect(0,171,320,69);
    for (let n=0;n<28;n++) {
      ctx.strokeStyle=n%4===0 ? "rgba(228,236,237,.11)" : "rgba(28,57,65,.045)";
      ctx.beginPath();ctx.moveTo(0,174+n*2.6);ctx.lineTo(320,173+n*3.1);ctx.stroke();
    }
    ctx.fillStyle="rgba(13,31,34,.21)";
    ctx.beginPath();ctx.ellipse(177,178,53,8,.07,0,Math.PI*2);ctx.fill();
    const ball=ctx.createRadialGradient(149,120,1,160,146,34);
    ball.addColorStop(0,"#ffb086");ball.addColorStop(.4,"#e85f54");ball.addColorStop(1,"#8a273a");
    ctx.fillStyle=ball;ctx.beginPath();ctx.arc(160,143,32,0,Math.PI*2);ctx.fill();
    const ref=document.createElement("canvas");ref.width=128;ref.height=128;
    const r=ref.getContext("2d");
    const gradient=r.createLinearGradient(8,16,92,118);
    gradient.addColorStop(0,"#f4ed9d");gradient.addColorStop(.5,"#72bd65");gradient.addColorStop(1,"#326c59");
    r.fillStyle=gradient;r.fillRect(0,0,128,128);
    for (let i=0;i<8;i++) {
      r.strokeStyle="rgba(255,255,255,.25)";r.beginPath();
      r.ellipse(64,64,5+i*7,22+i*4,.26,0,Math.PI*2);r.stroke();
    }
    return [canvas,ref].map(item=>item.toDataURL("image/png").split(",")[1]);
  });
  return {source:Buffer.from(data[0],"base64"),reference:Buffer.from(data[1],"base64")};
}

async function showGeneration(page, allowUnavailable = false) {
  await page.locator('#room-nav [data-room="ai"]').click();
  const [response]=await Promise.all([
    page.waitForResponse(res=>new URL(res.url()).pathname==="/local-model/status",{timeout:100_000}),
    page.locator('[data-do="generate"]').click(),
  ]);
  assert.ok(response.ok(),"Appens modelstatus skal kunne læses");
  const status=await response.json();
  if(status.ready===true) await page.locator("#local-generation-form").waitFor();
  else {
    await page.getByRole("heading",{name:/Lokal model (er ikke klar|kunne ikke åbnes)/}).waitFor();
    if(!allowUnavailable) assert.fail(status.detail||"Den lokale model blev utilgængelig");
  }
  return status;
}

async function observeGenerationInput(page) {
  await page.addInitScript(()=>{
    const fetch=window.fetch.bind(window);
    window.__glasslineQaGenerationInputs=[];
    window.fetch=(url,options)=>{
      if(String(url).endsWith("/local-model/jobs") && options?.body instanceof FormData) {
        const fields=options.body;
        const image=fields.get("input"), mask=fields.get("mask"), reference=fields.get("reference");
        window.__glasslineQaGenerationInputs.push({mode:fields.get("mode"),image,mask,reference});
      }
      return fetch(url,options);
    };
  });
  await page.reload();
  await waitImage(page,"Nordkysten");
}

async function generationDelta(page, locator, mode) {
  const src=await locator.getAttribute("src");
  return page.evaluate(async ({src,mode})=>{
    const payload=window.__glasslineQaGenerationInputs.findLast(entry=>entry.mode===mode);
    if(!payload) throw Error(`Browseren så ingen virkelig afsendelse for ${mode}`);
    const {image,mask,reference}=payload;
    const result=await (await fetch(src)).blob();
    const raster=async blob=>{
      const bmp=await createImageBitmap(blob);
      const {width,height}=bmp;
      const canvas=new OffscreenCanvas(width,height), ctx=canvas.getContext("2d",{willReadFrequently:true});
      ctx.drawImage(bmp,0,0);
      bmp.close();
      return {width,height,pixels:ctx.getImageData(0,0,width,height).data};
    };
    const [before,after,selection]=await Promise.all([image,result,mask].map(raster));
    if([after,selection].some(item=>item.width!==before.width || item.height!==before.height)) throw Error("Input, maske og resultat har forskellige mål");
    let unchangedProtected=0, changedProtected=0, changedSelected=0, selected=0;
    for(let i=0;i<before.pixels.length;i+=4) {
      const changed=before.pixels.subarray(i,i+4).some((value,j)=>value!==after.pixels[i+j]);
      if(selection.pixels[i]!==0) {
        selected++;
        if(changed) changedSelected++;
      } else if(changed) changedProtected++;
      else unchangedProtected++;
    }
    return {selected,changedSelected,unchangedProtected,changedProtected,referenceBytes:reference?.size||0,maskBytes:mask.size};
  },{src,mode});
}

async function generationProof(page, frames) {
  const png=await page.evaluate(async items=>{
    const contact=new OffscreenCanvas(1376,370), c=contact.getContext("2d");
    c.fillStyle="#151819";c.fillRect(0,0,contact.width,contact.height);
    c.fillStyle="#eae7e4";c.font="31px Georgia";c.fillText("Glassline · Lokal MI-GAN i Edge",26,43);
    c.fillStyle="#a5a39d";c.font="15px system-ui";c.fillText("Syntetisk testfoto og tre resultater fra samme original",26,69);
    for (const [index,{name,png,detail}] of items.entries()) {
      const bitmap=await createImageBitmap(await(await fetch(`data:image/png;base64,${png}`)).blob());
      const left=26+index*337, top=106;
      c.fillStyle="#262928";c.fillRect(left,top,313,205);
      const ratio=Math.min(313/bitmap.width,205/bitmap.height);
      const width=bitmap.width*ratio,height=bitmap.height*ratio;
      c.drawImage(bitmap,left+(313-width)/2,top+(205-height)/2,width,height);
      bitmap.close();
      c.fillStyle="#ede9e2";c.font="19px Georgia";c.fillText(name,left,336);
      c.fillStyle="#a5a39d";c.font="12px system-ui";c.fillText(detail,left,355);
    }
    return Array.from(new Uint8Array(await(await contact.convertToBlob()).arrayBuffer()));
  },frames);
  await writeFile(resolve(evidence,"lokal-migan-kontaktark.png"),Buffer.from(png));
}

async function drawObjectMask(page) {
  const mask=page.locator("#local-generation-mask");
  await mask.waitFor();
  const rect=await mask.boundingBox();
  assert.ok(rect && rect.width>0 && rect.height>0);
  for (const r of [[.40,.49,.59,.49],[.39,.56,.63,.56],[.38,.63,.68,.63],[.39,.72,.69,.72],[.40,.76,.70,.76]]) {
    await page.mouse.move(rect.x+r[0]*rect.width,rect.y+r[1]*rect.height);
    await page.mouse.down();
    await page.mouse.move(rect.x+r[2]*rect.width,rect.y+r[3]*rect.height,{steps:10});
    await page.mouse.up();
  }
}

async function runGeneration(browser,errors) {
  const page=await openPage(browser,errors);
  try {
    await observeGenerationInput(page);
    const {source,reference}=await syntheticPhoto(page);
    const originalName="Syntetisk lokal model.png";
    await page.locator("#import-file").setInputFiles({name:originalName,mimeType:"image/png",buffer:source});
    await waitImage(page,"Syntetisk lokal model",[320,240]);
    const original=await waitAsset(page,originalName);
    assert.equal(original.originalHash,sha256(source));
    const status=await showGeneration(page,true);
    report.localModel=status;
    if (status.ready!==true) {
      const modal=page.locator("#modal[open]");
      assert.match(await modal.textContent(),/mangler|utilgængelig|ikke klar|ikke installeret|opsæt|ikke åbnes/i);
      const start=page.locator('#local-generation-form button[type=submit]');
      assert.ok(await start.count()===0 || await start.isDisabled(), "Uden model må dialogen ikke lade brugeren starte");
      await page.screenshot({path:resolve(evidence,"model-ikke-tilgaengelig.png")});
      report.localModelUnavailable=true;
      return;
    }
    assert.match(status.engine,/MI.GAN/i);
    const frames=[{name:"Original",detail:"320 × 240 px",png:source.toString("base64")}];
    for (const mode of ["remove","extend","replace"]) {
      if(mode!=="remove") {
        await page.locator('#room-nav [data-room="edit"]').click();
        await page.locator(`#filmstrip [data-do="choose-asset"][data-value="${original.id}"]`).click();
        await waitImage(page,"Syntetisk lokal model",[320,240]);
        await showGeneration(page);
      }
      await page.locator('#local-generation-form select[name="mode"]').selectOption(mode);
      if (mode==="extend") {
        await page.locator('#local-generation-form input[name="margin"]').fill("25");
        await page.locator('#local-generation-form select[name="direction"]').selectOption("right");
      } else {
        await drawObjectMask(page);
      }
      if (mode==="replace") {
        const chooser=page.locator('#local-generation-form input[name="reference"]');
        const prompt=page.locator('#local-generation-form [name="prompt"]');
        if(await chooser.count()) await chooser.setInputFiles({name:"Reference.png",mimeType:"image/png",buffer:reference});
        if(await prompt.count()) await prompt.fill("A green ceramic sphere on a blue worktop");
      }
      await page.locator('#local-generation-form button[type="submit"]').click();
      await page.locator("#local-generation-review").waitFor();
      await page.screenshot({path:resolve(evidence,`model-${mode}-godkendelse.png`)});
      assert.equal(await page.evaluate(()=>window.__glasslineQaGenerationInputs.length),frames.length-1,
        "Billede og maske sendes først efter eksplicit godkendelse");
      await page.locator('[data-do="local-generation-run"]').click();
      const result=page.locator("#local-generation-result img").last();
      await result.waitFor({timeout:TIMEOUT});
      await result.evaluate(node=>node.decode());
      const byteData=await result.evaluate(async node=>Array.from(new Uint8Array(await (await fetch(node.src)).arrayBuffer())));
      const rendered=Buffer.from(byteData), stats=await pixelStats(page,rendered);
      const delta=await generationDelta(page,result,mode);
      assert.ok(stats.colors>128 && stats.dynamicRange>25,"Den lokale model skal give reelle billeddata");
      assert.notEqual(sha256(rendered),sha256(source));
      assert.deepEqual([stats.width,stats.height],mode==="extend" ? [400,240] : [320,240]);
      assert.equal(delta.changedProtected,0,"Pixeldata uden for masken skal være identiske");
      assert.ok(delta.unchangedProtected>0 && delta.changedSelected>delta.selected*.12,"Modellen skal ændre de valgte pixeldata");
      if(mode==="replace") assert.ok(delta.referenceBytes>0,"Erstatning skal sende den faktiske reference til den lokale model");
      await page.screenshot({path:resolve(evidence,`model-${mode}.png`)});
      await writeFile(resolve(evidence,`model-${mode}-resultat.png`),rendered);
      frames.push({name:{remove:"Fjern",extend:"Udvid til højre",replace:"Erstat med reference"}[mode],
        detail:`${stats.width} × ${stats.height} px · ${delta.changedSelected.toLocaleString("da-DK")} ændrede pixels i masken`,png:rendered.toString("base64")});
      await page.locator('[data-do="local-generation-accept"]').click();
      await waitProject(page,project=>project.assets.some(item=>item.id===project.activeId && item.generated && item.sourceId===original.id),
        `genereret ${mode}`);
      const generated=await stored(page);
      assert.equal(generated.originalHash,sha256(rendered));
      assert.equal(generated.sourceId,original.id);
      assert.equal(generated.generation.mode,mode);
      assert.match(generated.generation.engine,/MI.GAN/i);
      assert.equal((await stored(page,originalName)).originalHash,original.originalHash);
      pass(`Lokal model · ${mode}`,{size:[stats.width,stats.height],colors:stats.colors,source:original.id,output:generated.id,outputHash:generated.originalHash,model:generated.generation,...delta});
    }
    await generationProof(page,frames);
  } catch(error) {
    await failureEvidence(page,"generation");
    throw error;
  } finally { await page.close(); }
}

async function runLegacy(browser,errors) {
  const autosave=await browser.newPage({viewport:{width:1440,height:950},acceptDownloads:true});
  autosave.on("pageerror",error=>errors.push(String(error)));
  try {
    await autosave.goto(`${baseURL}/legacy-seed`);
    const {source}=await syntheticPhoto(autosave);
    const id="glassline-v1-fixture";
    const asset={
      id:"v1-photo",name:"Billedstudio 1.0.png",info:{width:320,height:240,metadata:{orientation:1}},imported:1,folder:"",rating:0,deleted:false,
      cursor:1,history:[{label:"Original",state:{},at:1},{label:"Lys",state:{exposure:.3},at:2}],
      versions:[{id:"v1-version",name:"Kopi fra 1.0",state:{exposure:.3}}],
    };
    const manifest={schema:1,id,activeId:asset.id,assets:[asset],rooms:{},theme:"mineral",styleMemory:[],aiSource:{port:8188}};
    await autosave.evaluate(async ({manifest,source})=>{
      const request=indexedDB.open("glassline-studio-v1",1);
      request.onupgradeneeded=()=>request.result.createObjectStore("project");
      const db=await new Promise((resolve,reject)=>{
        request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
      });
      try {
        const tx=db.transaction("project","readwrite");
        const item={...manifest.assets[0],blob:new Blob([new Uint8Array(source)],{type:"image/png"})};
        tx.objectStore("project").put({...manifest,assets:[item]},"current");
        await new Promise((resolve,reject)=>{
          tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
        });
      } finally {db.close();}
    },{manifest,source:[...source]});
    await autosave.goto(baseURL);
    await waitImage(autosave, "Billedstudio 1.0",[320,240]);
    const migrated=await waitAsset(autosave,asset.name);
    assert.equal(migrated.originalHash,sha256(source));
    assert.equal(migrated.historyLength,2);
    assert.equal(migrated.versions,1);
    assert.equal(await autosave.evaluate(async()=>(await GlassProject.localRead()).schema),2);
    const unchangedLegacy=await autosave.evaluate(async ()=>{
      const request=indexedDB.open("glassline-studio-v1",1);
      const db=await new Promise((resolve,reject)=>{
        request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
      });
      try {
        const item=db.transaction("project").objectStore("project").get("current");
        return await new Promise((resolve,reject)=>{
          item.onsuccess=()=>resolve(item.result?.schema);item.onerror=()=>reject(item.error);
        });
      } finally {db.close();}
    });
    assert.equal(unchangedLegacy,1);
    pass("Eksisterende v1-autosave blev migreret uden at overskrive v1-lageret",{preserved:unchangedLegacy,hash:migrated.originalHash});
    const archive=await openPage(browser,errors);
    try {
      const header=Buffer.from(JSON.stringify({...manifest,assets:[{...asset,original:{type:"image/png",length:source.length}}]}));
      const headerSize=Buffer.alloc(4);
      headerSize.writeUInt32LE(header.length);
      const file=Buffer.concat([Buffer.from("GLASS01\n"),headerSize,header,source]);
      await archive.locator("#project-file").setInputFiles({name:"V1-fixture.glassline",mimeType:"application/octet-stream",buffer:file});
      await archive.waitForFunction(()=>document.querySelector("#asset-title")?.textContent==="Billedstudio 1.0" ||
        document.querySelector('#modal[open] [data-do="open-project-confirm"]') ||
        document.querySelector('#toast[data-error="true"]:not([hidden])'));
      const confirmOpen=archive.locator('[data-do="open-project-confirm"]');
      if(await confirmOpen.isVisible()) await confirmOpen.click();
      const error=archive.locator('#toast[data-error="true"]:not([hidden])');
      if(await error.isVisible()) assert.fail(await error.textContent());
      await waitImage(archive,"Billedstudio 1.0",[320,240]);
      const reopened=await waitAsset(archive,asset.name);
      assert.equal(reopened.originalHash,sha256(source));
      assert.equal(reopened.historyLength,2);
      assert.equal(reopened.versions,1);
      pass("En schema 1-projektfil åbnede med original, version og historik bevaret",{hash:reopened.originalHash});
    } finally {await archive.close();}
  } finally {await autosave.close();}
}

async function main() {
  await mkdir(evidence,{recursive:true});
  const browser=await chromium.launch({executablePath:edge,headless:true});
  report.browser=browser.version();
  const errors=[];
  try {
    for (const [name,run] of [["native",runNative],["generation",runGeneration],["legacy",runLegacy]]) {
      if(target!=="all" && target!==name) continue;
      try { await run(browser,errors); }
      catch(error) {
        report.failures.push({name,error:String(error),stack:error.stack});
        console.error(error);
      }
    }
    if(errors.length) report.failures.push({name:"browser",errors});
    await writeFile(resolve(evidence,`browser-${target}.json`),JSON.stringify(report,null,2));
    if(report.failures.length) process.exitCode=1;
    else if(report.localModelUnavailable) process.exitCode=2;
  } finally { await browser.close(); }
}

main().catch(error=>{console.error(error);process.exitCode=1;});
