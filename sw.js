const prefix = "bisse-studio-app-";
const cacheName = prefix + "1.6-r1";
const app = new URL("./", self.location.href);
const files = [
  "./","index.html","styles.css","rooms.css","studio.css","graphite.css","skills.css","advanced.css","portrait.css",
  "brand.js","pixels.js","engine.js","worker.js","project.js","native.js","rooms.js","app.js",
  "local-generation.js","exposure-dial.js","skills.js","auto-analysis.js","intelligence.js","studio-tools.js",
  "portrait.js","install.js","manifest.webmanifest","assets/coast.jpg",
  "assets/bisse/appikon.svg","assets/bisse/appikon-32.png","assets/bisse/appikon-192.png","assets/bisse/appikon-512.png",
  "assets/bisse/kamera-staal.png","assets/bisse/kamera-neon.png","assets/bisse/kamera-guld.png","assets/bisse/Inter.woff2",
];
const urls = new Set(files.map(path => new URL(path,app).href));
self.addEventListener("install", event => {
  event.waitUntil(caches.open(cacheName).then(cache=>cache.addAll([...urls].map(url=>new Request(url,{cache:"reload"})))));
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith(prefix) && key!==cacheName).map(key=>caches.delete(key))))
    .then(()=>self.clients.claim()));
});
self.addEventListener("fetch", event => {
  const {request} = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  url.search = "";
  url.hash = "";
  if (!urls.has(url.href)) return;
  event.respondWith(caches.open(cacheName).then(async cache=>{
    try {
      const response = await fetch(request);
      if (response.ok && response.type === "basic") await cache.put(url.href,response.clone());
      if (response.ok) return response;
      return (await cache.match(url.href)) || response;
    } catch {
      return (await cache.match(url.href)) || Response.error();
    }
  }));
});
