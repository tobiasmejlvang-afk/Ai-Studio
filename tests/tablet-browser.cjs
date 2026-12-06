const assert = require("node:assert/strict");
const {mkdir, writeFile} = require("node:fs/promises");
const {resolve} = require("node:path");
const {chromium, devices} = require(process.env.GLASSLINE_PLAYWRIGHT || "playwright");
const edge = process.env.GLASSLINE_EDGE || (process.platform === "win32" ? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" : undefined);
const baseURL = process.env.GLASSLINE_URL || "http://127.0.0.1:47612";

async function run() {
  const browser = await chromium.launch({executablePath:edge,headless:true});
  const checks = [];
  try {
    const sizes = [{width:1000,height:1600},{width:1600,height:1000}];
    const context = await browser.newContext({...devices["Galaxy Tab S4"],viewport:sizes[0],screen:sizes[0],hasTouch:true,isMobile:true});
    const page = await context.newPage();
    await page.goto(baseURL,{waitUntil:"domcontentloaded",timeout:60_000});
    await page.waitForFunction(()=>document.querySelector("#asset-title").textContent==="Nordkysten");
    const source = await page.evaluate(()=>{
      const c=document.createElement("canvas"); c.width=220;c.height=160;
      const ctx=c.getContext("2d"); ctx.fillStyle="#557296"; ctx.fillRect(20,8,180,144);
      return c.toDataURL("image/png").split(",")[1];
    });
    for (const [index,viewport] of sizes.entries()) {
      await page.setViewportSize(viewport);
      const [chooser]=await Promise.all([page.waitForEvent("filechooser"),page.locator("#action-import").tap()]);
      await chooser.setFiles({name:`Tablet ${index+1}.png`,mimeType:"image/png",buffer:Buffer.from(source,"base64")});
      await page.waitForFunction(i=>document.querySelector("#asset-title").textContent===`Tablet ${i+1}`,index);
      const compare=page.locator("#action-compare");
      await compare.tap();
      await page.locator("#viewer-labels").waitFor();
      const split=page.locator("#split-range");
      const rect=await split.boundingBox();
      await split.tap({position:{x:rect.width*.67,y:rect.height/2}});
      assert.notEqual(await split.inputValue(),"50");
      await compare.tap();
      const masks=page.locator("#action-mask");
      if (await masks.getAttribute("aria-pressed")!=="true") await masks.tap();
      await page.locator('[data-do="add-mask"][data-value="brush"]').tap();
      await page.locator("#brush-surface").tap();
      await page.waitForFunction(async()=>{
        const project=await GlassProject.localRead();
        const item=project?.assets.find(item=>item.id===project.activeId);
        return item?.history[item.cursor].state.masks.some(mask=>mask.points.length>0);
      });
      checks.push({viewport,controls:["Filvælger via touch","Før/efter og skillelinje via touch","Maskepensel via touch"]});
      console.log("OK",viewport,checks.at(-1).controls.join(" · "));
    }
    const folder=resolve(__dirname,"../quality/proofs");
    await mkdir(folder,{recursive:true});
    await writeFile(resolve(folder,"Tabletkontrol.json"),JSON.stringify({browser:browser.version(),physicalDevice:false,checks},null,2));
  } finally { await browser.close(); }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
