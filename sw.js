'use strict';
const RELEASE="1.8-pwa-5e60b8c20064f41e";
const ASSETS={"advanced.css":"1df984b43ff0daa21b71b9b55e7a2146dfe5533087684abdb1f0da4b8ef0a8fc","ai/ort-wasm-simd-threaded.mjs":"90a557d15c02bac4504d95b67f431d8594635ed2a0a62a7f2cd83d090ff91d3e","ai/ort-wasm-simd-threaded.wasm":"45eaee27761ad883742a8d4b8fce1538d60ce43b51adf1726fafccc59b8c1a15","ai/ort.wasm.min.js":"c6bc9f8e1d0ecc3983a57910e6a30b2230a512bcd2e0207cd64306459c3de7b4","ai/u2netp.onnx":"309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8","app.js":"7df2e39c56400d7cfad5c391a8a64acff6d0a194e7ba02627441bd6ed8e42dd9","assets/bisse/Inter.woff2":"d04c232dbb165c373f53ee5a997da11e27939a97b0991a3f135ed5c27778fa24","assets/bisse/appikon-192.png":"097c9dfdfff1f231f303574d4438dd08c6d13ac3a0567039cfa6bf98c8e5fbbd","assets/bisse/appikon-32.png":"ac59a951d9a22cb4a4c10f552899dc76fee58f03e433daa247ff4a5b92a151ff","assets/bisse/appikon-512.png":"cc2afd14700f6019e82980773d04fe9915276f7ba4994a1ea8735a762f29c8fe","assets/bisse/appikon.svg":"3746765cce9fcc1f0fac15039473afa91c5d305700185115ec700065dbc0e554","assets/bisse/kamera-guld.png":"8b3f7b2b97b9e4ab4e3adf8ea7f5954bba9662b8bb5e7f9d3e70979fa82a5b9a","assets/bisse/kamera-neon.png":"c3b0a0a9738cc5af6572d14af24a526545d4b9628e969e1ace9b3d97cad75b1b","assets/bisse/kamera-staal.png":"df0ec48b8303fc488efdaa95085f5f01c44eb45e971f2a2fbb722ed1306f2488","assets/coast.jpg":"5b05527e60e59f0d71e5ec22b7bb6fb1f621568a473cb0183ac56768b400f379","assets/nordkysten-demo.svg":"a56f8734ca677d7c2649b1cb81938f555c2c357a6acddfc4231f85ec044085d1","auto-analysis.js":"79ad337638f893333ab801a99f7918ef113722377addc29def411d32fc8b877d","brand.js":"69a8a95bccfedb93355d98282d424c0a635c567ffaff8cbc3d18b72bb38e6150","engine.js":"3fb20c195a32cac0b7b4d6e72466c319ef04d69f10ab182e1e9e1292ccc04a2f","exposure-dial.js":"98ab32d5f692fa4ad89ef0ccf679fa0feb588477368f0387fce64c19e3781196","graphite.css":"1065234d4b9faf2fb792b4ba4b4d4292256a90778113c5f35a417814e4be517d","index.html":"c14d6a9a441e7e6105b99a0a3f2fd061706450c797d1af1e6ca4d518a723a49f","install.js":"ac63933c9cfa99f5016cd3b0a993fad7c563f347c8e1dbc770776a5095b2087e","intelligence.js":"72b4c5676a6e435ca408f2df78c4585fd8965f9a8a17b32527d91fea4b440e9c","local-generation.js":"362c79cc58fc5547614ff49434dc95a8168dca842c8fb3e24bb8acb51fbebda3","manifest.webmanifest":"c8dac30a320ea14326e1bb069d53155ac8b25da9f04ffbe9a4ad0b339fd4251d","native.js":"39420498eafe4055f1773025caa7dd7afb2de87209ccf33ecc5c9bb4035b58ae","pen.js":"7b91e935e42a9b91ae75e66d0889d7a3f0cc271c1bae1ca09fd9cae94e4d565b","pixels.js":"a03ef7189842d175b43df1d8f18a65c94cc6b596eb6c55b121dd9373fb1a0e93","portrait.css":"7146e77bf52302fffa0e8340219330b0ad59ff65bc240e56d1a583a1fe0b1d21","portrait.js":"2b8e5d5a32994097b25980bf25e250925deeaa50b4f7848f3dce109a296d9195","press/bisse-print-adapter.js":"9b1134136d51fa2c40bd1faea837f050acfeeebbb2126c04635537398b45eae4","press/preflight.js":"0a6873e086f080ef56235010cf62a7c85a33f3c7a0792442d3048279aed24033","press/press-ui.css":"6d0dd936f2d1cfcd0f4b1596557cf9f39d5a370d0fdeb3c267f9be816aaea5fd","press/press-ui.js":"9c02285736ed9936df921d73be415920920d9328c2718c81277bc652cae5d0dd","press/print-export.js":"3d0e524086b8a3a583e0731b7e8287e6089890116e775843703f2cf2cf125e37","project.js":"120acfc4de6c2b378a5d19f9b4fabf17192a2fa66bd0bb6e51939a8579087fc9","pwa.css":"9b9cdca3d930d67380a6f3f6ae2e9d1a58c5855c593294cd973349e606d71bf8","rooms.css":"dda76e8e6e9a677d6fd2b643097720c16e61fa7504a2e08ab7ff6004e381b6e1","rooms.js":"569ce148d56a4cb068aea0fbab1312e01c5d6382f7de4b5288544f3246e821db","skills.css":"7a49e1c39e066d52cd503ec6e5a4745f4d899618e441a399fccdbcd4655f849d","skills.js":"16bb3b30db13fb65d7facd1f72b850e753d279e5b8ed8eee42aa3aaf6bc7e939","studio-advanced.js":"0b3400d03d37f869e1e0632e5cc11c70ec1829f84b48afc6082fd11dcc7a4b2f","studio-neural.js":"e94abcf5db3ac08aae79fbdfe71f9afb439121c5767fb258ccf7f82079e0957a","studio-retouch.js":"73e31babc92028fb4411d95a1be5aad8cb01941af48f76a745642bae9296226c","studio-selection.js":"6a2a037d1533b37bcb8a12fcb40225d9ef52419b0ea5df04b7c2eb0c6bb9d136","studio-tools.css":"4f0c85c8fbc9a334ee9e6b4752dc9ac64e2ea0a060f6d763fe73e89f25c09aaf","studio-tools.js":"7533315aa09f5e95f91906629c575bf023b677300c30974307c935e41408dbb9","studio-worker.js":"7c60d97ae36da71645beaa3a04e954eaf02aeeb9688781b068454cb6155884a9","studio.css":"e8e1972b589597f28fa3d7ff5709157fbe2f305b7dc1576d11678761bfe3e68f","styles.css":"06f1da4947c5b09ec61262d61fb9094a0cfdc000fc4d77134a08a169f3a8e194","worker.js":"7c0308826f0054b4d65e881cd1b3ae69084f84de8877d009dd8d66089595b165"};
const ROOT=new URL('./',self.location.href);
// Preserve the established cache name on local root installations. Distinct
// directories on a static host can each contain an independent Studio installation.
const PREFIX=ROOT.pathname==='/' ? 'bisse-pwa-14-' : 'bisse-pwa-scope-'+encodeURIComponent(ROOT.pathname)+'::';
const CACHE=PREFIX+RELEASE;
const MAP=new Map(Object.entries(ASSETS).map(([p,h])=>[new URL(p,ROOT).href,h]));
const hex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
async function verify(response,hash) {
  if(!response.ok||response.redirected||response.type==='opaque')throw Error('Ugyldig ressource');
  if(hex(await crypto.subtle.digest('SHA-256',await response.clone().arrayBuffer()))!==hash)throw Error('Integritetsfejl');
  return response;
}
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(CACHE);
  try { for(const [url,hash] of MAP) {
    const response=await fetch(url,{cache:'no-store',credentials:'same-origin',redirect:'error'});
    await cache.put(url,await verify(response,hash));
  }} catch(error){await caches.delete(CACHE);throw error;}
  // Ingen skipWaiting: åbne projekter får ikke blandede kodeversioner.
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for (const name of await caches.keys()) {
    if (name===CACHE) continue;
    const previous=name.startsWith(PREFIX) || name==='bisse-studio-app-1.6-r1' || name.startsWith('bisse-pwa-14-');
    if (!previous) continue;
    const old=await caches.open(name);
    const indexURL=new URL('index.html',ROOT).href;
    if (!await old.match(indexURL)) continue;
    const keys=await old.keys();
    // Legacy 1.6 used an origin-wide name. Other app directories may share it.
    if (keys.every(request=>request.url===ROOT.href || MAP.has(request.url))) await caches.delete(name);
    else for (const request of keys) {
      if (MAP.has(request.url) || request.url===ROOT.href) await old.delete(request);
    }
  }

  await self.clients.claim();
})()));
self.addEventListener('message',event=>{
  if(event.data?.type==='BISSE_OFFLINE_VERSION') event.ports[0]?.postMessage({release:RELEASE});
});
self.addEventListener('fetch',event=>{
  const request=event.request,url=new URL(request.url);
  if(request.method!=='GET'||url.origin!==ROOT.origin||url.search||url.hash)return;
  const key=url.href===ROOT.href?new URL('index.html',ROOT).href:url.href;
  if(!MAP.has(key))return; // aldrig AI, private data, uploads eller vilkårlige URL'er
  event.respondWith((async()=>{
    const cache=await caches.open(CACHE),hit=await cache.match(key);
    if(hit)return hit;
    try{const response=await verify(await fetch(key,{cache:'no-store',credentials:'same-origin',redirect:'error'}),MAP.get(key));await cache.put(key,response.clone());return response;}
    catch{return new Response('Offline-ressourcen mangler. Genstart med forbindelse til serveren.',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}});}
  })());
});
