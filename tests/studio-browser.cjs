const assert = require("node:assert/strict");
const {mkdir, writeFile, readFile} = require("node:fs/promises");
const {resolve} = require("node:path");
const {createHash} = require("node:crypto");
const {chromium, devices} = require(process.env.GLASSLINE_PLAYWRIGHT || "playwright");
const baseURL = process.env.GLASSLINE_URL || "http://127.0.0.1:47612";
const edge = process.env.GLASSLINE_EDGE || (process.platform === "win32" ? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" : undefined);
const digest = value => createHash("sha256").update(value).digest("hex");
const report = [];
const check = message => { report.push(message); console.log("OK",message); };
const settle = async page => {
  await page.waitForFunction(()=>document.querySelector("#viewer").getAttribute("aria-busy")!=="true" &&
    document.querySelector("#image-edited").complete && document.querySelector("#image-edited").naturalWidth>0);
};
async function fixtures(page) {
  return page.evaluate(async () => {
    const source = document.createElement("canvas");
    source.width=220;source.height=150;
    const ctx=source.getContext("2d");
    ctx.fillStyle="#a5ceec";ctx.fillRect(0,0,220,75);
    ctx.fillStyle="#ffffff";ctx.fillRect(18,9,175,40);
    ctx.fillStyle="#4a4741";ctx.fillRect(0,76,220,74);
    const photo=source.toDataURL("image/jpeg",.94).split(",")[1];
    ctx.clearRect(0,0,220,150);
    ctx.fillStyle="#28496e";ctx.fillRect(40,25,132,90);
    ctx.fillStyle="rgba(210,230,240,0.5)";ctx.fillRect(1,1,16,16);
    ctx.fillStyle="#fff";ctx.font="16px sans-serif";ctx.fillText("HVID",58,70);
    return {photo,alpha:source.toDataURL("image/png").split(",")[1]};
  });
}
async function download(page,click) {
  const [delivery] = await Promise.all([page.waitForEvent("download"),click()]);
  return {name:delivery.suggestedFilename(),path:await delivery.path()};
}
async function payload(page) {
  return page.evaluate(async () => {
    const saved=await GlassProject.localRead();
    const asset=saved.assets.find(item=>item.id===saved.activeId);
    return {name:asset.name,cursor:asset.cursor,history:asset.history,versions:asset.versions,blob:Array.from(new Uint8Array(await asset.blob.arrayBuffer()))};
  });
}
async function run() {
  const browser=await chromium.launch({executablePath:edge,headless:true});
  const errors=[];
  try {
    const page=await browser.newPage({viewport:{width:1440,height:900},acceptDownloads:true});
    page.on("pageerror",error=>errors.push(String(error)));
    await page.goto(baseURL);
    await page.waitForFunction(()=>document.querySelector("#asset-title").textContent==="Nordkysten");
    await settle(page);
    const input=await fixtures(page);
    const photo=Buffer.from(input.photo,"base64"), alpha=Buffer.from(input.alpha,"base64");
    await page.locator("#import-file").setInputFiles({name:"Test Himmel.jpg",mimeType:"image/jpeg",buffer:photo});
    await page.waitForFunction(()=>document.querySelector("#asset-title").textContent==="Test Himmel");
    await settle(page);
    await page.locator('#room-nav [data-room="ai"]').click();
    assert.ok(await page.getByText("Kantskarphed").isVisible());
    await page.locator("#action-command").click();
    await page.locator("#command-entry").fill("Dæmp kun himlen");
    await page.getByRole("button",{name:/Dæmp kun himlen/}).click();
    await page.getByRole("button",{name:"Fortsæt"}).click();
    await page.getByRole("heading",{name:"Forhåndsvisning"}).waitFor();
    assert.ok(await page.getByText("Justering ved fuld styrke").isVisible());
    await page.locator("#value-suggestion").fill("56");
    await page.locator("#value-suggestion").press("Tab");
    await page.getByRole("button",{name:"Anvend",exact:true}).click();
    await page.waitForTimeout(380);
    let active=await payload(page);
    assert.equal(active.history.at(-1).state.masks[0].strength,56);
    assert.equal(digest(Buffer.from(active.blob)),digest(photo));
    check("Import → målinger → dansk kommando → redigerbar, faktisk himmelmaske → historik");
    await page.locator('#room-nav [data-room="edit"]').click();
    await page.getByRole("button",{name:"Geometri",exact:true}).click();
    await page.locator("#value-crop-w").fill("70");
    await page.locator("#value-crop-w").press("Tab");
    await page.locator("#action-compare").click();
    await page.locator("#zoom-range").evaluate(node=>{node.value="135";node.dispatchEvent(new Event("input",{bubbles:true}));});
    await page.waitForFunction(()=>document.querySelector("#image-original").naturalWidth===154 && document.querySelector("#image-edited").naturalWidth===154);
    const bbox = await page.locator("#artboard").boundingBox();
    await page.locator("#split-range").evaluate(node=>{node.value="72";node.dispatchEvent(new Event("input",{bubbles:true}));});
    assert.deepEqual(await page.locator("#artboard").boundingBox(),bbox);
    assert.equal(await page.locator("#zoom-label").textContent(),"135 %");
    assert.ok(await page.locator("#viewer-labels").isVisible());
    await page.locator("#action-undo").click();
    assert.equal(await page.locator("#value-crop-w").inputValue(),"100");
    await page.locator("#action-redo").click();
    assert.equal(await page.locator("#value-crop-w").inputValue(),"70");
    check("Før/efter deler beskæring og zoom; skillelinjen ændrer ikke billedets mål; fortryd/gentag virker");
    await page.locator('#filmstrip [data-do="name-version"]').click();
    await page.locator("#string-form input").fill("Korrigeret himmel");
    await page.locator("#string-form button").click();
    await page.locator("#action-clean").click();
    assert.ok(await page.locator(".topbar").isHidden());
    await page.keyboard.press("Escape");
    assert.ok(await page.locator(".topbar").isVisible());
    const backup=await download(page,()=>page.locator("#action-save").click());
    assert.match(backup.name,/\.bisse$/);
    const reloaded=await browser.newPage({viewport:{width:1440,height:900},acceptDownloads:true});
    reloaded.on("pageerror",error=>errors.push(String(error)));
    await reloaded.goto(baseURL);
    await reloaded.waitForFunction(()=>document.querySelector("#asset-title").textContent==="Nordkysten");
    await reloaded.waitForFunction(async()=>Boolean(await GlassProject.localRead()));
    await reloaded.locator("#project-file").setInputFiles({name:backup.name,mimeType:"application/octet-stream",buffer:await readFile(backup.path)});
    await reloaded.waitForFunction(()=>document.querySelector("#asset-title").textContent==="Test Himmel" ||
      document.querySelector('#modal[open] [data-do="open-project-confirm"]') ||
      document.querySelector('#toast[data-error="true"]:not([hidden])'));
    const confirmOpen = reloaded.locator('#modal[open] [data-do="open-project-confirm"]');
    if (await confirmOpen.isVisible()) await confirmOpen.click();
    const projectError = reloaded.locator('#toast[data-error="true"]:not([hidden])');
    if (await projectError.isVisible()) assert.fail(await projectError.textContent());
    await reloaded.waitForFunction(()=>document.querySelector("#asset-title").textContent==="Test Himmel");
    await reloaded.waitForFunction(async()=>Boolean((await GlassProject.localRead())?.assets.some(asset=>asset.name==="Test Himmel.jpg")));
    active=await payload(reloaded);
    assert.equal(active.history.at(-1).state.crop.w,.7);
    assert.equal(active.history[1].state.masks[0].strength,56);
    assert.equal(active.versions[0].name,"Korrigeret himmel");
    assert.equal(digest(Buffer.from(active.blob)),digest(photo));
    await reloaded.reload();
    await reloaded.waitForFunction(()=>document.querySelector("#asset-title").textContent==="Test Himmel");
    check("Download og genåbning i en frisk browserkontekst bevarer originalens SHA-256, maske, historik og version; autosave overlever genindlæsning");
    await reloaded.locator("#action-export").click();
    const jpeg=await download(reloaded,()=>reloaded.getByRole("button",{name:"Download billedkopi"}).click());
    assert.equal(jpeg.name,"Test Himmel-redigeret.jpg");
    const jpegBytes=await readFile(jpeg.path);
    const jpegInfo=await reloaded.evaluate(async bytes=>Optics.inspect(new Blob([new Uint8Array(bytes)],{type:"image/jpeg"})),[...jpegBytes]);
    assert.equal(jpegInfo.width,154);
    assert.ok(!jpegInfo.metadata.gps);
    assert.notEqual(digest(jpegBytes),digest(photo));
    const proof=await download(reloaded,()=>reloaded.getByRole("button",{name:"Download godkendelsesark"}).click());
    assert.equal(proof.name,"Test Himmel-godkendelse.png");
    await reloaded.getByRole("button",{name:"Luk dialog"}).click();
    await reloaded.locator("#import-file").setInputFiles({name:"Test Alfa.png",mimeType:"image/png",buffer:alpha});
    await reloaded.waitForFunction(()=>document.querySelector("#asset-title").textContent==="Test Alfa");
    await reloaded.locator("#action-export").click();
    await reloaded.locator('select[name="format"]').selectOption("image/png");
    const png=await download(reloaded,()=>reloaded.getByRole("button",{name:"Download billedkopi"}).click());
    const pngBytes=await readFile(png.path);
    const pixels=await reloaded.evaluate(async bytes=>{
      const bitmap=await createImageBitmap(new Blob([new Uint8Array(bytes)],{type:"image/png"}));
      const canvas=new OffscreenCanvas(bitmap.width,bitmap.height), ctx=canvas.getContext("2d");ctx.drawImage(bitmap,0,0);
      return [[0,0],[6,6],[54,40]].map(([x,y])=>ctx.getImageData(x,y,1,1).data[3]);
    },[...pngBytes]);
    assert.deepEqual(pixels,[0,128,255]);
    check("JPEG uden GPS, separat godkendelsesark og genåbnet transparent PNG med alfa 0/128/255");
    await mkdir(resolve(__dirname,"../quality/proofs"),{recursive:true});
    await writeFile(resolve(__dirname,"../quality/proofs/Godkendelsesark.png"),await readFile(proof.path));
    assert.deepEqual(errors,[]);
    check("Ingen uhåndterede JavaScript-fejl på arbejdsgangen");
    const tablet=await browser.newContext({...devices["Galaxy Tab S4"],viewport:{width:1000,height:1600},screen:{width:1000,height:1600},hasTouch:true,isMobile:true});
    const touch=await tablet.newPage();
    await touch.goto(baseURL);
    await touch.waitForFunction(()=>document.querySelector("#asset-title").textContent==="Nordkysten");
    await touch.locator("#action-compare").tap();
    await touch.locator("#viewer-labels").waitFor();
    await touch.locator("#action-compare").tap();
    await touch.locator("#action-mask").tap();
    await touch.locator('[data-do="add-mask"][data-value="brush"]').tap();
    await touch.locator("#brush-surface").waitFor();
    await touch.locator("#brush-surface").tap();
    await touch.waitForTimeout(450);
    const handheld=await payload(touch);
    assert.ok(handheld.history.at(-1).state.masks[0].points.length);
    await touch.setViewportSize({width:1600,height:1000});
    await touch.locator("#action-compare").tap();
    await touch.locator("#viewer-labels").waitFor();
    check("Edge-touch-emulering: maskepensel og før/efter i portræt; før/efter i landskab");
    await writeFile(resolve(__dirname,"../quality/proofs/Browserforloeb.json"),JSON.stringify({browser:browser.version(),checks:report},null,2));
  } finally { await browser.close(); }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
