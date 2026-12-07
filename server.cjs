'use strict';
const http=require('node:http'), https=require('node:https');
const fs=require('node:fs'), path=require('node:path');
const {timingSafeEqual,createHash}=require('node:crypto');
const {Readable}=require('node:stream');
const {spawn}=require('node:child_process');
const {networkInterfaces}=require('node:os');
const {nativeRoutes}=require('./native-server.cjs');
const {pressRoutes}=require('./press-server.cjs');
const release=require('./pwa-release.json');
const argv=process.argv.slice(2), option=(key, fallback)=>{const i=argv.indexOf(key);return i<0?fallback:argv[i+1];};
const lan=argv.includes('--lan');
const port=Number(option('--port',47612));
if(!Number.isInteger(port)||port<1024||port>65535)throw Error('Ugyldig port');
const host=lan?process.env.BISSE_LAN_IP:'127.0.0.1';
const privateIP=ip=>typeof ip==='string'&&(/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip))&&Object.values(networkInterfaces()).flat().some(x=>x.family==='IPv4'&&x.address===ip);
if(lan&&!privateIP(host))throw Error('BISSE_LAN_IP skal være en privat IPv4-adresse på denne computer.');
const password=process.env.BISSE_LAN_PASSWORD||'';
if(lan&&(password.length<20||!process.env.BISSE_CERT||!process.env.BISSE_KEY))throw Error('LAN kræver betroet TLS og adgangskode på mindst 20 tegn.');
const scheme=lan?'https':'http';
const origin=`${scheme}://${host}:${port}`;
const allowedHosts=new Set([`${host}:${port}`,...(!lan?[`localhost:${port}`]:[])]);
const native=nativeRoutes({lan,port,secure:lan});
const press=pressRoutes({root:__dirname,lan});
const authHash=createHash('sha256').update('Basic '+Buffer.from('bisse:'+password).toString('base64')).digest();
const authOK=h=>typeof h==='string'&&timingSafeEqual(authHash,createHash('sha256').update(h).digest());
const failures=new Map();
const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.wasm':'application/wasm','.onnx':'application/octet-stream','.svg':'image/svg+xml','.jpg':'image/jpeg','.png':'image/png','.webp':'image/webp','.woff2':'font/woff2','.webmanifest':'application/manifest+json; charset=utf-8'};
const allow=new Set([...Object.keys(release.assets),'sw.js']);
const comfyPort=Number(process.env.BISSE_COMFY_PORT||8188);
function headers(res,isToolWorker){
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Cross-Origin-Resource-Policy','same-origin');res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Content-Security-Policy',`default-src 'self'; script-src 'self'${isToolWorker ? " 'wasm-unsafe-eval'" : ""}; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self' blob:; worker-src 'self' blob:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`);
}
function reply(res,code,msg){res.writeHead(code,{'Content-Type':'text/plain; charset=utf-8'});res.end(msg);}
function routeOK(req,url){return (url.pathname==='/decode'&&req.method==='POST')|| (['/native/status','/local-model/status'].includes(url.pathname)&&req.method==='GET') ||(url.pathname==='/local-model/jobs'&&req.method==='POST')||(/^\/local-model\/jobs\/[a-f0-9-]{36}$/.test(url.pathname)&&['GET','DELETE'].includes(req.method))||(/^\/local-model\/jobs\/[a-f0-9-]{36}\/image$/.test(url.pathname)&&req.method==='GET');}
async function comfy(req,res,url){
  if(lan)return reply(res,403,'ComfyUI er af sikkerhedshensyn kun tilgængelig fra Windows i loopback-tilstand.');
  const match=url.pathname.match(/^\/comfy\/(\d{4,5})\/(system_stats|upload\/image|prompt|history\/[a-z\d-]+|view)$/i);
  if(!match||Number(match[1])!==comfyPort||!Number.isInteger(comfyPort)||comfyPort<1024||comfyPort>65535||req.headers['x-glassline-local']!=='1')return reply(res,403,'ComfyUI-port eller rute er ikke godkendt.');
  const route=match[2], method=['prompt','upload/image'].includes(route)?'POST':'GET';
  if(req.method!==method)return reply(res,405,'Ugyldig metode');
  const ac=new AbortController();res.once('close',()=>ac.abort());const timer=setTimeout(()=>ac.abort(),120000);
  try{
    const opts={method,redirect:'error',signal:ac.signal};
    if(method==='POST'){let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>(route==='prompt'?3000000:60000000)){reply(res,413,'For stor forespørgsel');return;}chunks.push(chunk);}opts.body=Buffer.concat(chunks);opts.headers={'Content-Type':req.headers['content-type']||'application/octet-stream'};}
    const upstream=await fetch(`http://127.0.0.1:${comfyPort}/${route}${url.search}`,opts);
    res.writeHead(upstream.status,{'Content-Type':upstream.headers.get('content-type')||'application/octet-stream','Cache-Control':'no-store'});
    if(upstream.body)await require('node:stream/promises').pipeline(Readable.fromWeb(upstream.body),res);else res.end();
  }catch{if(!res.headersSent&&!res.destroyed)reply(res,502,'ComfyUI svarer ikke.');else res.destroy();}finally{clearTimeout(timer);}
}
async function handler(req,res){
  headers(res,req.url==='/studio-worker.js');
  try{
    const hostValue=req.headers.host;
    if(!allowedHosts.has(hostValue))return reply(res,403,'Værtsnavn afvist.');
    const own=`${scheme}://${hostValue}`;
    if(req.headers.origin&&req.headers.origin!==own)return reply(res,403,'Fremmed origin afvist.');
    if(['cross-site','same-site'].includes(req.headers['sec-fetch-site']))return reply(res,403,'Fremmed site afvist.');
    if(lan&&!authOK(req.headers.authorization)){
      const ip=req.socket.remoteAddress, now=Date.now();let f=failures.get(ip);
      if(!f||now-f.time>60000){f={time:now,count:0};failures.set(ip,f);}
      if(failures.size>1024)for(const [k,v] of failures)if(now-v.time>60000)failures.delete(k);
      if(++f.count>12)return reply(res,429,'For mange loginforsøg. Prøv igen om et minut.');
      res.setHeader('WWW-Authenticate','Basic realm="Bisse Studio", charset="UTF-8"');return reply(res,401,'Log ind som bisse.');
    }
    if(typeof req.url!=='string'||!req.url.startsWith('/')||req.url.startsWith('//'))return reply(res,400,'Ugyldig URL');
    const url=new URL(req.url,own);
    if(url.pathname==='/pwa-health'&&req.method==='GET'){res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({service:'BisseStudio',version:release.version,secure:lan,localAI:true}));return;}
    if(url.pathname==='/press-export'||url.pathname==='/press-export/status'){await press(req,res,url);return;}
    if(url.pathname==='/decode'||url.pathname==='/native/status'||url.pathname.startsWith('/local-model/')){
      if(!routeOK(req,url))return reply(res,405,'API-rute eller metode afvist.');
      if(req.method!=='GET'&&(req.headers.origin!==own||req.headers['x-glassline-local']!=='1'))return reply(res,403,'Kræver bekræftet samme origin og lokal header.');
      await native(req,res,url);return;
    }
    if(url.pathname.startsWith('/comfy/')){if(req.method==='POST'&&req.headers.origin!==own)return reply(res,403,'Origin afvist.');await comfy(req,res,url);return;}
    if(!['GET','HEAD'].includes(req.method))return reply(res,405,'Ugyldig metode');
    const key=url.pathname==='/'?'index.html':decodeURIComponent(url.pathname.slice(1));
    if(!allow.has(key))return reply(res,404,'Fil ikke fundet');
    const file=path.join(__dirname,key);const stat=await fs.promises.stat(file);
    res.writeHead(200,{'Content-Type':types[path.extname(key)]||'application/octet-stream','Content-Length':stat.size});
    if(req.method==='HEAD')res.end();else fs.createReadStream(file).on('error',()=>res.destroy()).pipe(res);
  }catch{if(!res.headersSent)reply(res,500,'Lokal serverfejl');else res.destroy();}
}
const server=lan?https.createServer({cert:fs.readFileSync(process.env.BISSE_CERT),key:fs.readFileSync(process.env.BISSE_KEY),minVersion:'TLSv1.2'},handler):http.createServer(handler);
server.requestTimeout=120000;server.headersTimeout=15000;server.maxHeadersCount=60;
server.on('error',e=>{console.error(e.message);process.exitCode=1;});
server.listen(port,host,()=>{
  console.log(`Bisse’s Ai Studio ${release.version} · ${origin}/`);
  if (process.platform==='win32' && !lan && argv.includes('--open')) {
    const opener=spawn('rundll32.exe',['url.dll,FileProtocolHandler',origin+'/'],{stdio:'ignore',windowsHide:true});
    opener.on('error',()=>{});opener.unref();
  }
});
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>{server.close(()=>process.exit(0));setTimeout(()=>process.exit(0),1000).unref();});
