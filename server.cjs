const http = require("node:http");
const {createReadStream} = require("node:fs");
const {stat} = require("node:fs/promises");
const {resolve, sep, extname} = require("node:path");
const {Readable} = require("node:stream");
const {networkInterfaces} = require("node:os");
const {spawn} = require("node:child_process");
const {nativeRoutes} = require("./native-server.cjs");
const {name: studioName} = require("./brand.js");

const lan = process.argv.includes("--lan");
const portFlag = process.argv.indexOf("--port");
const port = portFlag > -1 ? Number(process.argv[portFlag + 1]) : 47612;
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new RangeError("Porten skal være mellem 1024 og 65535.");
const host = lan ? "0.0.0.0" : "127.0.0.1";
const root = __dirname;
const native = nativeRoutes({lan,port});
const types = {
  ".html":"text/html; charset=utf-8", ".css":"text/css; charset=utf-8", ".js":"text/javascript; charset=utf-8",
  ".svg":"image/svg+xml", ".jpg":"image/jpeg", ".png":"image/png", ".webp":"image/webp",
  ".woff2":"font/woff2", ".json":"application/json; charset=utf-8", ".webmanifest":"application/manifest+json; charset=utf-8", ".pdf":"application/pdf",
};
const text = (response,status,message) => {
  response.writeHead(status,{"Content-Type":"text/plain; charset=utf-8"});
  response.end(message);
};
async function comfy(request,response,url) {
  const expectedHost = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(request.socket.remoteAddress);
  const match = url.pathname.match(/^\/comfy\/(\d{4,5})\/(system_stats|upload\/image|prompt|history\/[a-z\d-]+|view)$/i);
  const originOK = !request.headers.origin || request.headers.origin === `http://${request.headers.host}`;
  if (!expectedHost || !match || !originOK || request.headers["x-glassline-local"] !== "1" ||
      request.headers["sec-fetch-site"] === "cross-site") {
    text(response,403,"ComfyUI kan bruges fra studiet på selve værtscomputeren.");
    return;
  }
  const [,destination,route] = match;
  const method = route === "prompt" || route === "upload/image" ? "POST" : "GET";
  if (Number(destination) < 1024 || Number(destination) > 65535 || request.method !== method) {
    text(response,400,"Ugyldig ComfyUI-anmodning.");
    return;
  }
  const controller = new AbortController();
  response.once("close",()=>controller.abort());
  const timer = setTimeout(()=>controller.abort(),30_000);
  try {
    const options = {method,redirect:"error",signal:controller.signal};
    if (method === "POST") {
      const limit = route === "prompt" ? 3_000_000 : 60_000_000;
      const parts = [];
      let size = 0;
      for await (const chunk of request) {
        size += chunk.length;
        if (size > limit) {text(response,413,"Filen overskrider størrelsesgrænsen.");return;}
        parts.push(chunk);
      }
      options.body = Buffer.concat(parts);
      options.headers = {"Content-Type":request.headers["content-type"] || "application/octet-stream"};
    }
    const upstream = await fetch(`http://127.0.0.1:${destination}/${route}${url.search}`,options);
    response.writeHead(upstream.status,{"Content-Type":upstream.headers.get("content-type") || "application/octet-stream"});
    if (upstream.body) Readable.fromWeb(upstream.body).on("error",()=>response.destroy()).pipe(response);
    else response.end();
  } catch {
    if (!response.destroyed && !response.headersSent) text(response,502,"ComfyUI på den lokale port svarer ikke. Start tjenesten, og prøv igen.");
  } finally { clearTimeout(timer); }
}
const server = http.createServer(async (request,response)=>{
  try {
    const url = new URL(request.url,"http://127.0.0.1");
    if (await native(request,response,url)) return;
    if (url.pathname.startsWith("/comfy/")) {await comfy(request,response,url);return;}
    if (!["GET","HEAD"].includes(request.method)) {text(response,405,"Ukendt metode");return;}
    const path = resolve(root,`.${decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname)}`);
    const type = types[extname(path)];
    if (!path.startsWith(root + sep) || !type) {text(response,404,"Filen blev ikke fundet");return;}
    const info = await stat(path);
    if (!info.isFile()) {text(response,404,"Filen blev ikke fundet");return;}
    response.writeHead(200,{"Content-Type":type,"Content-Length":info.size,"Cache-Control":"no-cache","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","Cross-Origin-Resource-Policy":"same-origin"});
    if (request.method === "HEAD") response.end();
    else createReadStream(path).on("error",()=>response.destroy()).pipe(response);
  } catch {
    if (!response.headersSent) text(response,404,"Filen blev ikke fundet");
    else response.destroy();
  }
});
server.on("error",error=>{console.error(error.message);process.exitCode=1;});
for(const name of ["SIGINT","SIGTERM"]) process.once(name,()=>{
  server.close(()=>process.exit(0));
  setTimeout(()=>process.exit(0),1000).unref();
});
server.listen(port,host,()=>{
  console.log(`${studioName} · http://127.0.0.1:${port}/`);
  if (process.platform === "win32" && process.argv.includes("--open")) {
    const opener = spawn("cmd.exe",["/d","/c","start","","http://127.0.0.1:" + port + "/"],{stdio:"ignore",windowsHide:true});
    opener.on("error",()=>{});
    opener.unref();
  }
  if (lan) for (const list of Object.values(networkInterfaces())) {
    for (const address of list || []) if (address.family === "IPv4" && !address.internal) console.log(`Netværk · http://${address.address}:${port}/`);
  }
});
