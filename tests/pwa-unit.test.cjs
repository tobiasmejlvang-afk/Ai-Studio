'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const base=path.join(__dirname,'..');
const file=n=>fs.readFileSync(path.join(base,n),'utf8');
function fixture(broken=false){
 const events={},store=new Map(),names=new Map(),deleted=[];const bytes='app';const url='https://studio.test/index.html';let fetches=0;
 const hash=crypto.createHash('sha256').update(bytes).digest('hex');
 const sw=file('tools/sw.template.js').replace('__RELEASE__','"test"').replace('__ASSETS__',JSON.stringify({'index.html':hash}));
 const cache={put:async(k,v)=>store.set(k,v),match:async k=>store.get(k)?.clone()};
 const self={location:{href:'https://studio.test/sw.js'},clients:{claim:async()=>{}},addEventListener:(n,f)=>events[n]=f};
 vm.runInNewContext(sw,{self,URL,Map,Uint8Array,Response,crypto:crypto.webcrypto,caches:{open:async n=>{names.set(n,cache);return cache;},keys:async()=>[...names.keys()],delete:async n=>{deleted.push(n);names.delete(n);}},fetch:async()=>{fetches++;return new Response(broken?'tampered':bytes);}});
 function life(name){let result;events[name]({waitUntil:p=>result=p});return result;}
 function request(u,method='GET'){let result;events.fetch({request:{url:u,method},respondWith:p=>result=p});return result;}
 return {life,request,store,deleted,fetchCount:()=>fetches,url};
}
test('SHA-256 precache and offline cache-first navigation',async()=>{const f=fixture();await f.life('install');assert.equal(await (await f.request('https://studio.test/')).text(),'app');assert.equal(f.fetchCount(),1);assert.equal(await (await f.request(f.url)).text(),'app');});
test('Reject corrupt asset and remove incomplete cache',async()=>{const f=fixture(true);await assert.rejects(f.life('install'),/Integritetsfejl/);assert.deepEqual(f.deleted,['bisse-pwa-14-test']);});
test('API, POST, external and query requests bypass service worker',()=>{const f=fixture();for(const [url,method] of [['https://studio.test/local-model/jobs','GET'],['https://studio.test/decode','POST'],[f.url,'POST'],['https://other.test/index.html','GET'],[f.url+'?secret=1','GET']])assert.equal(f.request(url,method),undefined);});
test('Pressure maps S Pen and preserves mouse/touch',()=>{const window={};vm.runInNewContext(file('pen.js'),{window,document:{addEventListener(){}},performance:{now:()=>0}});const scale=window.BissePen.scale;assert.equal(scale({pointerType:'mouse',pressure:.5}),1);assert.equal(scale({pointerType:'touch',pressure:.9}),1);assert.ok(scale({pointerType:'pen',pressure:.1})<scale({pointerType:'pen',pressure:.9}));assert.equal(scale({pointerType:'pen',pressure:0}),1);});
test('Manifest points to original 192 and 512 icons',()=>{const m=JSON.parse(file('manifest.webmanifest'));assert.equal(m.display,'standalone');assert.equal(m.start_url,'./');assert.deepEqual(m.icons.map(x=>x.sizes),['192x192','512x512']);});
test('Worker waits for natural lifecycle and uses cache-specific namespace',()=>{const s=file('tools/sw.template.js');assert.doesNotMatch(s,/\.skipWaiting\s*\(/);assert.match(s,/name\.startsWith\(PREFIX\)/);});
