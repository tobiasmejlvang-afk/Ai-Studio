'use strict';

// Brug: node tests/update-browser.cjs <udpakket 1.4.2-PWA> <udpakket 1.7-PWA>
// Installér Playwright + Chromium, eller vælg en lokal browser med CHROMIUM_PATH.
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const {once} = require('node:events');
const {spawn} = require('node:child_process');
const {createHash} = require('node:crypto');
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function portNumber() {
  const probe = net.createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe,'listening');
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  return port;
}

async function serve(dir, port) {
  const child = spawn(process.execPath, ['server.cjs', '--port', String(port)], {
    cwd:dir, stdio:['ignore','pipe','pipe']
  });
  let log = '';
  child.stdout.on('data', chunk => {log += chunk;});
  child.stderr.on('data', chunk => {log += chunk;});
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error('Server afsluttede: '+log);
    try {
      const response = await fetch('http://127.0.0.1:'+port+'/pwa-health');
      if (response.ok) {await response.text(); return child;}
    } catch {}
    await pause(40);
  }
  child.kill();
  throw new Error('Server startede ikke: '+log);
}

async function stop(server) {
  if (!server || server.exitCode !== null || server.signalCode !== null) return;
  const exited = once(server, 'exit');
  server.kill();
  await exited;
}

async function waitReady(page) {
  await page.waitForFunction(() => !!navigator.serviceWorker.controller && !!window.GlassProject);
}

async function waitForData(page, read, argument) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (await page.evaluate(read, argument)) return;
    await pause(80);
  }
  throw Error('Ventetiden udløb for ' + read);
}
async function awaitAsset(page,name) {
  await waitForData(page,async expected => {
    const p = await window.GlassProject?.localRead();
    return p?.assets.find(a => a.id === p.activeId)?.name === expected &&
      document.getElementById('asset-title')?.textContent.includes(expected.replace(/\.[^.]+$/, ''));
  }, name);
}

async function snapshot(page) {
  return page.evaluate(async () => {
    const p = await GlassProject.localRead();
    const a = p.assets.find(row => row.id === p.activeId);
    const bytes = await crypto.subtle.digest('SHA-256', await a.blob.arrayBuffer());
    return {project:p.id, active:p.activeId, name:a.name, cursor:a.cursor, history:a.history,
      hash:Array.from(new Uint8Array(bytes), v => v.toString(16).padStart(2,'0')).join('')};
  });
}

async function assertVersion(page, release) {
  // Fetch through the current worker, even when the server exposes the next version.
  const state = await page.evaluate(async () => {
    const response = await fetch('brand.js');
    const bytes = await crypto.subtle.digest('SHA-256', await response.arrayBuffer());
    return {version:window.GlassBrand.version,
      hash:Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2,'0')).join('')};
  });
  assert.equal(state.hash, release.assets['brand.js']);
  assert.ok(state.version.includes(release.version.split('-')[0]), state.version);
}

async function main() {
  const [oldPath, newPath] = process.argv.slice(2).map(p => path.resolve(p));
  if (!oldPath || !newPath) throw Error('Angiv to byggede appmapper, først den gamle, så den nye.');
  const old = require(path.join(oldPath,'pwa-release.json'));
  const next = require(path.join(newPath,'pwa-release.json'));
  assert.notEqual(old.release, next.release);
  const loadManifest = async root => JSON.parse(await fs.readFile(path.join(root,'manifest.webmanifest'),'utf8'));
  const [oldManifest,newManifest] = await Promise.all([loadManifest(oldPath),loadManifest(newPath)]);
  for (const key of ['id','scope','start_url']) assert.equal(oldManifest[key],newManifest[key],key);
  const oldCache = 'bisse-pwa-14-'+old.release, newCache = 'bisse-pwa-14-'+next.release;
  const temp = await fs.mkdtemp(path.join(os.tmpdir(),'bisse-update-test-'));
  const port = await portNumber(), origin = 'http://127.0.0.1:'+port+'/';
  const name = 'opdateringstest.png';
  let server, browser;
  try {
    const corrupted = path.join(temp,'corrupted');
    await fs.cp(newPath,corrupted,{recursive:true});
    await fs.appendFile(path.join(corrupted,'brand.js'),'\n// Simulerer en ufuldstændig opdatering.\n');
    server = await serve(oldPath,port);
    browser = await chromium.launch({headless:true, executablePath:process.env.CHROMIUM_PATH || undefined,
      args:['--disable-dev-shm-usage']});
    const context = await browser.newContext({acceptDownloads:true});
    const first = await context.newPage();
    await first.goto(origin);
    await waitReady(first);
    await first.waitForFunction(() => document.getElementById('asset-title').textContent.includes('Nordkysten'));
    // Create a real PNG in the browser, import it through the public file control,
    // then store one edit using the same form a photographer uses.
    const png = await first.evaluate(() => {
      const c = document.createElement('canvas');
      c.width=160; c.height=110;
      const ctx=c.getContext('2d');
      ctx.fillStyle='#2a5f75'; ctx.fillRect(0,0,160,110);
      ctx.fillStyle='#d3b489'; ctx.fillRect(40,25,75,45);
      return c.toDataURL('image/png').split(',')[1];
    });
    const file = Buffer.from(png,'base64');
    await first.locator('#import-file').setInputFiles({name,mimeType:'image/png',buffer:file});
    await awaitAsset(first,name);
    await first.locator('#value-contrast').fill('12');
    await first.locator('#value-contrast').press('Enter');
    await waitForData(first,async () => {
      const p=await GlassProject.localRead();
      const a=p.assets.find(item => item.id === p.activeId);
      return a.history[a.cursor].state.contrast === 12;
    });
    const original = await snapshot(first);
    assert.equal(original.hash,createHash('sha256').update(file).digest('hex'));
    const second = await context.newPage();
    await second.goto(origin);
    await waitReady(second);
    await awaitAsset(second,name);
    await stop(server); server=null;
    await context.setOffline(true);
    await second.reload();
    await waitReady(second);
    await awaitAsset(second,name);
    assert.deepEqual(await snapshot(second),original);
    await assertVersion(second,old);
    console.log('PASS: gammel PWA åbner offline med importeret PNG og redigering.');

    await context.setOffline(false);
    server = await serve(corrupted,port);
    await first.locator('#bisse-pwa summary').click();
    await first.locator('#pwa-check').click();
    await first.waitForFunction(() =>
      document.querySelector('#pwa-help').textContent.includes('cacheinstallation mislykkedes'));
    const remaining = await first.evaluate(() => caches.keys());
    assert.ok(remaining.includes(oldCache) && !remaining.includes(newCache));
    await assertVersion(first,old);
    console.log('PASS: fejl i en ny fils SHA-256 afviser hele den nye cache og bevarer den gamle.');

    await stop(server);
    server = await serve(newPath, port);
    await first.locator('#pwa-check').click();
    await waitForData(first,async () => !!(await navigator.serviceWorker.getRegistration()).waiting);
    await first.locator('#pwa-save').waitFor({state:'visible'});
    const downloadEvent = first.waitForEvent('download');
    await first.locator('#pwa-save').click();
    const download = await downloadEvent;
    const backup = await fs.readFile(await download.path());
    assert.equal(backup.subarray(0,8).toString(),'GLASS01\n');
    const recovered = await first.evaluate(async b64 => {
      const bytes = Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
      const p=await GlassProject.unpack(new Blob([bytes]));
      return {id:p.id, active:p.activeId,
        history:p.assets.find(a=>a.id===p.activeId).history};
    }, backup.toString('base64'));
    assert.equal(recovered.id,original.project);
    assert.equal(recovered.active,original.active);
    assert.deepEqual(recovered.history,original.history);
    for (const page of [first,second]) {await assertVersion(page,old); assert.deepEqual(await snapshot(page),original);}
    await first.close();
    await assertVersion(second,old);
    assert.ok(await second.evaluate(async () => !!(await navigator.serviceWorker.getRegistration()).waiting));
    console.log('PASS: klar opdatering venter på begge gamle vinduer, og gemt .bisse kan læses.');

    // No window may still be controlled by the old worker when the new one activates.
    await second.close();
    await stop(server); server=null;
    await context.setOffline(true);
    let reopened;
    for (let attempt=0; attempt<10; attempt++) {
      const p = await context.newPage();
      await p.goto(origin);
      await waitReady(p);
      if (await p.evaluate(expected=>GlassBrand.version.includes(expected), next.version.split('-')[0])) {
        reopened=p;
        break;
      }
      await p.close();
      await pause(80);
    }
    assert.ok(reopened,'Ny worker aktiverede ikke efter lukning af alle vinduer');
    await awaitAsset(reopened,name);
    await assertVersion(reopened,next);
    assert.deepEqual(await snapshot(reopened),original);
    const cached=await reopened.evaluate(async ({cache})=>{
      const installed=await caches.open(cache);
      const responses=await installed.keys();
      return {names:await caches.keys(), assets:responses.map(r=>new URL(r.url).pathname.slice(1)).sort()};
    },{cache:newCache});
    assert.ok(cached.names.includes(newCache) && !cached.names.includes(oldCache));
    assert.deepEqual(cached.assets,Object.keys(next.assets).sort());
    console.log('PASS: ny version åbner med slukket server, komplet offline-cache og samme projekt, billedbytes og redigering.');
    console.log('Chromium '+browser.version()+' · '+old.release+' → '+next.release);
  } finally {
    await browser?.close();
    await stop(server);
    await fs.rm(temp,{recursive:true,force:true});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
