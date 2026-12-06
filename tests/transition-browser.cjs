const assert = require("node:assert/strict");
const {createHash} = require("node:crypto");
const {mkdir, readFile, writeFile} = require("node:fs/promises");
const {resolve} = require("node:path");
const {chromium} = require(process.env.GLASSLINE_PLAYWRIGHT || "playwright");
const originalScenes = require("./transition-scenes.cjs");
const originalProof = require("./transition-proof.cjs");

const baseURL=process.env.GLASSLINE_URL || "http://127.0.0.1:47612";
const edge=process.env.GLASSLINE_EDGE || (process.platform==="win32" ? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" : undefined);
const digest=bytes=>createHash("sha256").update(bytes).digest("hex");
const hashes=value=>digest(Buffer.from(value,"base64"));
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

async function observeInput() {
  const nativeFetch=window.fetch.bind(window);
  window.__transitionInputs=[];
  window.fetch=(url,options)=>{
    if(String(url).endsWith("/local-model/jobs") && options?.body instanceof FormData) {
      const fields=options.body;
      window.__transitionInputs.push({
        mode:fields.get("mode"),transition:fields.get("transition"),shadowStrength:fields.get("shadow_strength"),
        shadowSurface:fields.get("shadow_surface"),image:fields.get("input"),
        mask:fields.get("mask"),reference:fields.get("reference"),
      });
    }
    return nativeFetch(url,options);
  };
}

async function waitImage(page, title, size) {
  await page.waitForFunction(({title,size})=>{
    const img=document.querySelector("#image-edited"), viewer=document.querySelector("#viewer");
    return document.querySelector("#asset-title")?.textContent===title && viewer?.getAttribute("aria-busy")!=="true" &&
      img?.complete && img.naturalWidth>0 && (!size || img.naturalWidth===size[0] && img.naturalHeight===size[1]);
  },{title,size},{timeout:90_000});
}

async function waitStored(page, criteria) {
  const until=Date.now()+45_000;
  while (Date.now()<until) {
    const item=await page.evaluate(async ({name,id,active,sourceId,profile})=>{
      const project=await GlassProject.localRead();
      const asset=project?.assets.find(candidate=> (!active||candidate.id===project.activeId) &&
        (!name||candidate.name===name) && (!id||candidate.id===id) &&
        (!sourceId||(candidate.generated && candidate.sourceId===sourceId)) &&
        (!profile||candidate.generation?.transition===profile));
      if(!asset) return null;
      const hash=await crypto.subtle.digest("SHA-256",await asset.blob.arrayBuffer());
      const sha=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,"0")).join("");
      return {id:asset.id,sha,sourceId:asset.sourceId,generation:asset.generation};
    },criteria);
    if(item) return item;
    await sleep(175);
  }
  assert.fail(`Projektlageret opdaterede ikke ${JSON.stringify(criteria)}`);
}

function runTransitionTests({
  scenes=originalScenes.scenes, fixture=originalScenes.fixture,
  comparison=originalProof.comparison, contactSheet=originalProof.contactSheet,
  evidence=resolve(process.env.GLASSLINE_12_OUTPUT || resolve(__dirname,"../quality/1.2")),
  timeout=Number(process.env.GLASSLINE_12_MODEL_TIMEOUT || 300_000),
  filter=process.env.GLASSLINE_12_SCOPE || "",
  profiles=["previous","natural"],
  resume=false,
}={}) {
  const report={motifs:[],failures:[]};
  const scope=new Set(filter.split(",").filter(Boolean));

  async function showGeneration(page) {
    await page.locator('#room-nav [data-room="ai"]').click();
    const [response]=await Promise.all([
      page.waitForResponse(res=>new URL(res.url()).pathname==="/local-model/status",{timeout:100_000}),
      page.locator('[data-do="generate"]').click(),
    ]);
    assert.equal(response.status(),200);
    const info=await response.json();
    assert.equal(info.ready,true,info.detail);
    assert.match(info.engine,/MI.GAN/i);
    report.model=info;
    await page.locator("#local-generation-form").waitFor();
  }

  async function paint(page,scene) {
    const canvas=page.locator("#local-generation-mask");
    await canvas.scrollIntoViewIfNeeded();
    const rect=await canvas.boundingBox();
    assert.ok(rect && rect.width>0 && rect.height>0);
    const strokes=scene.strokes || [[.41,.37,.62],[.396,.43,.65],[.388,.49,.665],[.38,.55,.68],
      [.38,.61,.695],[.389,.67,.697],[.4,.73,.697],[.41,.79,.686]];
    for (const [x0,y,x1] of strokes) {
      await page.mouse.move(rect.x+x0*rect.width,rect.y+y*rect.height);
      await page.mouse.down();
      await page.mouse.move(rect.x+x1*rect.width,rect.y+y*rect.height,{steps:10});
      await page.mouse.up();
    }
  }

  async function collectProfile(page,scene,profile,source,files,index) {
    await showGeneration(page);
    const form=page.locator("#local-generation-form");
    await form.locator('select[name="mode"]').selectOption(scene.mode);
    await form.locator('select[name="transition"]').selectOption(profile);
    if(scene.mode==="extend") {
      await form.locator('input[name="margin"]').fill("25");
      await form.locator('select[name="direction"]').selectOption("right");
    } else {
      await paint(page,scene);
      await form.locator('input[name="reference"]').setInputFiles({name:`${scene.id}-reference.png`,mimeType:"image/png",buffer:files.reference});
      if(profile==="studio" && scene.shadowSurface) {
        await form.locator('select[name="shadow_surface"]').selectOption(scene.shadowSurface);
      }
    }
    await form.locator('button[type="submit"]').click();
    await page.locator("#local-generation-review").waitFor();
    assert.equal(await page.evaluate(()=>window.__transitionInputs.length),index,
      "Input til modellen må først sendes efter godkendelse");
    const [job]=await Promise.all([
      page.waitForResponse(res=>new URL(res.url()).pathname==="/local-model/jobs" && res.request().method()==="POST",{timeout:100_000}),
      page.locator('[data-do="local-generation-run"]').click(),
    ]);
    if(!job.ok()) assert.fail(`Modellen afviste jobbet ${job.status()}: ${await job.text()}`);
    assert.ok((await job.json()).jobId);
    const result=page.locator("#local-generation-result img").last();
    await result.waitFor({timeout});
    await result.evaluate(node=>node.decode());
    const captured=await page.evaluate(async ({index,src})=>{
      const payload=window.__transitionInputs[index];
      if(!payload) throw Error("Browseren observerede ingen rigtig modelanmodning");
      const encode=blob=>new Promise((resolve,reject)=>{
        if(!blob){resolve("");return;}
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result.split(",")[1]);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);
      });
      const [image,mask,reference,result]=await Promise.all(
        [payload.image,payload.mask,payload.reference,await(await fetch(src)).blob()].map(encode));
      return {image,mask,reference,result,mode:payload.mode,transition:payload.transition,
        shadowStrength:payload.shadowStrength,shadowSurface:payload.shadowSurface};
    },{index,src:await result.getAttribute("src")});
    assert.equal(captured.mode,scene.mode);
    assert.equal(captured.transition,profile);
    assert.equal(Boolean(captured.reference),scene.mode==="replace");
    const bytes=Buffer.from(captured.result,"base64");
    await writeFile(resolve(evidence,`${scene.id}-${profile}.png`),bytes);
    if(profile===profiles[1]) {
      const zoom=page.locator("#local-edge-zoom");
      const zoomMode=scene.zoom || (scene.mode==="extend"?"right":"mask-center");
      await zoom.locator(`option[value="${zoomMode}"]`).waitFor({state:"attached"});
      await zoom.selectOption(zoomMode);
      const previews=page.locator("#local-generation-result canvas:visible");
      await previews.nth(1).waitFor();
      const sizes=await previews.evaluateAll(canvases=>canvases.map(canvas=>[canvas.width,canvas.height]));
      assert.equal(sizes.length,2,"Kantsammenligning viser to reelle udsnit");
      assert.deepEqual(sizes[0],sizes[1],"Kantsammenligning bruger samme geometri i begge udsnit");
      captured.zoom=sizes[0];
      await page.screenshot({path:resolve(evidence,`${scene.id}-kant-i-appen.png`)});
    }
    await page.locator('[data-do="local-generation-accept"]').click();
    const saved=await waitStored(page,{active:true,sourceId:source.id,profile});
    assert.equal(saved.sha,digest(bytes));
    assert.equal(saved.generation.mode,scene.mode);
    assert.match(saved.generation.engine,/MI.GAN/i);
    if(scene.mode==="replace" && profile==="studio") {
      assert.ok(captured.shadowStrength!==null && Number(captured.shadowStrength)>0,"Kontaktskygge skal afprøves ved positiv styrke");
      assert.equal(Number(saved.generation.shadowStrength),Number(captured.shadowStrength));
      if(scene.shadowSurface) {
        assert.equal(captured.shadowSurface,scene.shadowSurface);
        assert.equal(saved.generation.shadowSurface,scene.shadowSurface);
      }
    }
    assert.equal((await waitStored(page,{id:source.id})).sha,source.sha);
    return {...captured,saved};
  }

  async function runCase(browser,scene) {
    const page=await browser.newPage({viewport:{width:1440,height:1010},acceptDownloads:true});
    const errors=[];
    page.on("pageerror",error=>errors.push(String(error)));
    try {
      await page.addInitScript(observeInput);
      await page.goto(baseURL);
      await waitImage(page,"Nordkysten");
      const files=await fixture(page,scene.id);
      const title=`Kantprøve ${scene.id}`;
      await page.locator("#import-file").setInputFiles({name:`${title}.png`,mimeType:"image/png",buffer:files.image});
      await waitImage(page,title,[320,240]);
      const source=await waitStored(page,{name:`${title}.png`,active:true});
      assert.equal(source.sha,digest(files.image));
      await writeFile(resolve(evidence,`${scene.id}-original.png`),files.image);
      if(scene.mode==="replace") await writeFile(resolve(evidence,`${scene.id}-reference.png`),files.reference);
      const previous=await collectProfile(page,scene,profiles[0],source,files,0);
      await page.locator('#room-nav [data-room="edit"]').click();
      await page.locator(`#filmstrip [data-do="choose-asset"][data-value="${source.id}"]`).click();
      await waitImage(page,title,[320,240]);
      const natural=await collectProfile(page,scene,profiles[1],source,files,1);
      assert.equal(hashes(previous.image),hashes(natural.image),"Samme billedinput sendes i begge forløb");
      assert.equal(hashes(previous.mask),hashes(natural.mask),"Samme maske sendes i begge forløb");
      assert.equal(previous.reference,natural.reference,"Samme reference sendes i begge forløb");
      assert.notEqual(previous.saved.sha,natural.saved.sha,"Profilerne skal fremstille forskellige resultater");
      const measurements=await comparison(page,scene.mode,scene.crop,[previous,natural],scene);
      if(scene.mode==="replace" && profiles[1]==="studio") {
        assert.ok(measurements[1].contact.darker>8,"Kontaktskyggen skal kunne ses tæt ved referencens fod");
      }
      for (const run of measurements) {
        assert.deepEqual(run.size,scene.mode==="extend"?[400,240]:[320,240]);
        assert.equal(run.changedProtected,0,"Pixeldata uden for masken skal være identiske");
        assert.ok(run.protectedPixels>0);
        assert.ok(run.changedSelected>run.selectedPixels*.15,"Kørslen skal generere billedindhold i masken");
        if (scene.mode==="extend") assert.equal(run.opaqueSelected,80*240);
        assert.ok(run.cropEdge.samples>15,"Udsnittet skal vise en faktisk maskekant");
      }
      assert.deepEqual(errors,[]);
      report.motifs.push({...scene,profiles,measurements,sourceSha:source.sha,inputSha:hashes(previous.image),maskSha:hashes(previous.mask),
        previous:{sha:previous.saved.sha,generation:previous.saved.generation},natural:{sha:natural.saved.sha,generation:natural.saved.generation,zoom:natural.zoom}});
      console.log("OK",scene.id,JSON.stringify(measurements));
      const entry={...scene,measurements,original:files.image.toString("base64"),previous:previous.result,natural:natural.result};
      const png=await contactSheet(page,[entry],`Kantprøve · ${scene.name}`);
      await writeFile(resolve(evidence,`${scene.id}-kanter.png`),png);
      return entry;
    } catch (error) {
      console.error(scene.id,await page.locator("#modal[open], #toast:not([hidden]), #status-text").allTextContents().catch(()=>[]));
      await page.screenshot({path:resolve(evidence,`${scene.id}-testfejl.png`)}).catch(()=>{});
      throw error;
    } finally {await page.close();}
  }

  async function main(){
    await mkdir(evidence,{recursive:true});
    const browser=await chromium.launch({executablePath:edge,headless:true});
    report.browser=browser.version();
    const frames=[];
    const selected=scenes.filter(scene=>scope.size===0 || scope.has(scene.mode) || scope.has(scene.id));
    const reportPath=resolve(evidence,"browser-overgange.json");
    try {
      if(resume){
        const previous=JSON.parse(await readFile(reportPath,"utf8"));
        const keep=id=>!selected.some(scene=>scene.id===id);
        for(const row of previous.motifs.filter(motif=>keep(motif.id))){
          assert.deepEqual(row.profiles,profiles,"Genoptaget rapport skal bruge samme overgangsprofiler");
          const [original,older,current]=await Promise.all([`${row.id}-original.png`,`${row.id}-${profiles[0]}.png`,`${row.id}-${profiles[1]}.png`]
            .map(name=>readFile(resolve(evidence,name))));
          assert.equal(digest(original),row.sourceSha);
          assert.equal(digest(older),row.previous.sha);
          assert.equal(digest(current),row.natural.sha);
          frames.push({...row,original:original.toString("base64"),previous:older.toString("base64"),natural:current.toString("base64")});
          report.motifs.push(row);
        }
        report.failures.push(...previous.failures.filter(failure=>keep(failure.id)));
      }
      for(const scene of selected) {
        try { frames.push(await runCase(browser,scene)); }
        catch(error){report.failures.push({id:scene.id,error:String(error),stack:error.stack});console.error(error);}
        await writeFile(reportPath,JSON.stringify(report,null,2));
      }
      const blank=await browser.newPage();
      try {
        for(const [mode,label] of [["extend","Udvidelse ved billedkanten"],["replace","Referenceerstatning ved maskekanten"]]) {
          const rows=frames.filter(scene=>scene.mode===mode);
          if(rows.length) await writeFile(resolve(evidence,`${mode==="extend"?"udvidelse":"erstatning"}-naerbilleder.png`),await contactSheet(blank,rows,label));
        }
      } finally {await blank.close();}
      if(report.failures.length) process.exitCode=1;
      else assert.ok(report.motifs.length>0,"Ingen motiver blev testet");
    } finally {await browser.close();}
    return report;
  }

  return main();
}

if(require.main===module) runTransitionTests().catch(error=>{console.error(error);process.exitCode=1;});
module.exports={runTransitionTests};
