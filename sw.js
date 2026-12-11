'use strict';
const RELEASE="1.10.1-pwa-a51c9748dc18adbc";
const ASSETS={"advanced.css":"2b8174aa2034e9d16b1dffc61b068d31ef17d762d3839fcc245da60885312e39","ai/ort-wasm-simd-threaded.mjs":"90a557d15c02bac4504d95b67f431d8594635ed2a0a62a7f2cd83d090ff91d3e","ai/ort-wasm-simd-threaded.wasm":"45eaee27761ad883742a8d4b8fce1538d60ce43b51adf1726fafccc59b8c1a15","ai/ort.wasm.min.js":"c6bc9f8e1d0ecc3983a57910e6a30b2230a512bcd2e0207cd64306459c3de7b4","ai/u2netp.onnx":"309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8","app.js":"f589c3d4ad2ea61b0b2452c73cb45b3c804c455068defb334415d05e6dda2b90","assets/bisse/Inter.woff2":"d04c232dbb165c373f53ee5a997da11e27939a97b0991a3f135ed5c27778fa24","assets/bisse/appikon-192.png":"097c9dfdfff1f231f303574d4438dd08c6d13ac3a0567039cfa6bf98c8e5fbbd","assets/bisse/appikon-32.png":"ac59a951d9a22cb4a4c10f552899dc76fee58f03e433daa247ff4a5b92a151ff","assets/bisse/appikon-512.png":"cc2afd14700f6019e82980773d04fe9915276f7ba4994a1ea8735a762f29c8fe","assets/bisse/appikon.svg":"3746765cce9fcc1f0fac15039473afa91c5d305700185115ec700065dbc0e554","assets/bisse/kamera-guld.png":"8b3f7b2b97b9e4ab4e3adf8ea7f5954bba9662b8bb5e7f9d3e70979fa82a5b9a","assets/bisse/kamera-neon.png":"c3b0a0a9738cc5af6572d14af24a526545d4b9628e969e1ace9b3d97cad75b1b","assets/bisse/kamera-staal.png":"df0ec48b8303fc488efdaa95085f5f01c44eb45e971f2a2fbb722ed1306f2488","assets/coast.jpg":"5b05527e60e59f0d71e5ec22b7bb6fb1f621568a473cb0183ac56768b400f379","assets/nordkysten-demo.svg":"a56f8734ca677d7c2649b1cb81938f555c2c357a6acddfc4231f85ec044085d1","auto-analysis.js":"7a754026a72a72ca5b0aa062239f53ec9ca03394cd93ebea2bd2df115b35eb35","brand.js":"6f83f1a469448bc921180de4a34204fcfc4bdc7ed886317b027ed4a98a55a8d7","engine.js":"3fb20c195a32cac0b7b4d6e72466c319ef04d69f10ab182e1e9e1292ccc04a2f","exposure-dial.js":"98ab32d5f692fa4ad89ef0ccf679fa0feb588477368f0387fce64c19e3781196","graphite.css":"ec69d022f8bd63254927891970cc6a3da4e3f6b96511b6de580cc10a4eb38d42","index.html":"41fcf4c95d83ba621636f47c825d8dc4d717be382396835c5144a3d0d2bed05c","install.js":"9054e6a59eca7038b36c8f72f3a9c356f359a214ffd8360b3771e9d266b32430","intelligence.js":"72b4c5676a6e435ca408f2df78c4585fd8965f9a8a17b32527d91fea4b440e9c","local-generation.js":"0273d101a2d308da9b6ee14fae782083a165990eb0a817bcc476304fc83a7fcb","manifest.webmanifest":"3ce8724ba803eaaef0dba304d03bd329f6057764fff79ce750840fae6b1b5e50","native.js":"39420498eafe4055f1773025caa7dd7afb2de87209ccf33ecc5c9bb4035b58ae","pen.js":"7b91e935e42a9b91ae75e66d0889d7a3f0cc271c1bae1ca09fd9cae94e4d565b","pixels.js":"32bf66251b4248c6ce90a46792e14bd41036dbca25c92192136c06fb6bd8c9b8","portrait.css":"7146e77bf52302fffa0e8340219330b0ad59ff65bc240e56d1a583a1fe0b1d21","portrait.js":"bf2ae85f799f708453d700f6703019104fbb3ce9f91d7d9c08f549cbc8fe70e4","press/bisse-print-adapter.js":"c26e7d0353e879ed4328fbc6b138600231b54bbee67103a309e763b415fb5d0c","press/preflight.js":"624a1394ee7d7f7a299c49b0fb6387ba38cc4a9d6662e0d949a4de2d256ac7cd","press/press-ui.css":"98baa8467fc8dcb83a2dd6a5900399d3d00897532d524b1b3a3491421cd448a6","press/press-ui.js":"7d9c14d8e7f4eeffd3020205054c59fd41b88b68869e6cd9293c36002dcdbc3c","press/print-export.js":"4f1dfc3215a3a4842bf2f83cb13711b097bc59ff6c4aa78bda1196b4589fcbc2","project.js":"120acfc4de6c2b378a5d19f9b4fabf17192a2fa66bd0bb6e51939a8579087fc9","pwa.css":"e0eb743129e8882f687b4e9f5c802143e2a1f5f899450ab5298bdc1eb306f217","rooms.css":"dda76e8e6e9a677d6fd2b643097720c16e61fa7504a2e08ab7ff6004e381b6e1","rooms.js":"6408f614299f8ca18d33719c0c6cef6cfaae71d9427091123a768ec01f78a1c5","skills.css":"7a49e1c39e066d52cd503ec6e5a4745f4d899618e441a399fccdbcd4655f849d","skills.js":"2512ede8bfc8c98f59bd81b29c37a62c726c5206e07ea22cc0488e7528e825f8","studio-advanced.js":"3fd314fde14165ede6d1239178665adf9b79c9220fcf1b91010520203034a47a","studio-neural.js":"e94abcf5db3ac08aae79fbdfe71f9afb439121c5767fb258ccf7f82079e0957a","studio-retouch.js":"73e31babc92028fb4411d95a1be5aad8cb01941af48f76a745642bae9296226c","studio-selection.js":"6a2a037d1533b37bcb8a12fcb40225d9ef52419b0ea5df04b7c2eb0c6bb9d136","studio-tools.css":"4f0c85c8fbc9a334ee9e6b4752dc9ac64e2ea0a060f6d763fe73e89f25c09aaf","studio-tools.js":"70e5b856618bf55f0c404fd45265f5e160992b8145d2b6aee5405018dc2bab78","studio-worker.js":"7c60d97ae36da71645beaa3a04e954eaf02aeeb9688781b068454cb6155884a9","studio.css":"e8e1972b589597f28fa3d7ff5709157fbe2f305b7dc1576d11678761bfe3e68f","styles.css":"768da890c319e0e900de67850649d76f5263979578ab10bf263d5ef3f7f4bd9a","worker.js":"7c0308826f0054b4d65e881cd1b3ae69084f84de8877d009dd8d66089595b165"};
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
