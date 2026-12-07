const { spawn, spawnSync } = require("node:child_process");
const { createReadStream, existsSync, unlinkSync, rmdirSync } = require("node:fs");
const { mkdtemp, writeFile, stat, readFile, unlink, rmdir } = require("node:fs/promises");
const { randomUUID } = require("node:crypto");
const { homedir, tmpdir, networkInterfaces } = require("node:os");
const { join } = require("node:path");

const root = __dirname;
const codecs = join(root,"decode_native.py");
const model = join(root,"local-model","infer.py");
const pngSignature = Buffer.from([137,80,78,71,13,10,26,10]);
const tempNames = {
  decode: ["source","decoded.png","metadata.json"],
  model: ["input.png","mask.png","reference.png","output.png"],
};
const modes = ["remove","extend","replace"];
const tempDirectories=new Map();
const children=new Set();
process.once("exit",()=>{
  for(const child of children) child.kill();
  for(const [directory,names] of tempDirectories) {
    for(const name of names) {try {unlinkSync(join(directory,name));} catch {}}
    try {rmdirSync(directory);} catch {}
  }
});
class RequestError extends Error {
  constructor(status,message) { super(message); this.status=status; }
}
let selectedWindowsPython;
function python() {
  if (process.env.GLASSLINE_PYTHON) return process.env.GLASSLINE_PYTHON;
  const win = process.platform === "win32";
  const isolated = join(root,"native-python",win ? "Scripts" : "bin",win ? "python.exe" : "python");
  if (existsSync(isolated)) return isolated;
  if (!win) return "python3";
  if (selectedWindowsPython) return selectedWindowsPython;
  // Ask the Windows launcher for the 64-bit 3.12 interpreter matching the
  // packaged extension modules. Never interpolate interpreter paths into a shell.
  const probe = spawnSync("py.exe",["-3.12","-c",
    "import json,struct,sys; print(json.dumps(sys.executable if struct.calcsize('P')==8 and sys.version_info[:2]==(3,12) else None))"
  ],{encoding:"utf8",windowsHide:true,timeout:3000});
  if (probe.status===0) {
    try {
      const candidate=JSON.parse(probe.stdout.trim());
      if (typeof candidate==="string" && existsSync(candidate)) selectedWindowsPython=candidate;
    } catch { /* Fall back to the previous Python resolution. */ }
  }
  if (!selectedWindowsPython) {
    const managed=join(homedir(),".cache","codex-runtimes","codex-primary-runtime","dependencies","python","python.exe");
    selectedWindowsPython=existsSync(managed) ? managed : "python.exe";
  }
  return selectedWindowsPython;
}
function message(status,text) { throw new RequestError(status,text); }
function reply(response,status,payload) {
  const isJson = typeof payload !== "string";
  response.writeHead(status,{"Content-Type":isJson ? "application/json; charset=utf-8" : "text/plain; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});
  response.end(isJson ? JSON.stringify(payload) : payload);
}
async function receive(request,limit) {
  const declared = Number(request.headers["content-length"]);
  if (declared > limit) message(413,"Billedpakken overskrider størrelsesgrænsen.");
  const parts = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > limit) { request.resume(); message(413,"Billedpakken overskrider størrelsesgrænsen."); }
    parts.push(chunk);
  }
  return Buffer.concat(parts,bytes);
}
async function discard(directory,names) {
  await Promise.all(names.map(name=>unlink(join(directory,name)).catch(()=>{})));
  await rmdir(directory).catch(()=>{});
  tempDirectories.delete(directory);
}
async function temporary(kind) {
  const directory=await mkdtemp(join(tmpdir(),`glassline-${kind}-`));
  tempDirectories.set(directory,tempNames[kind]);
  return directory;
}
function start(script,args,{signal,timeout=120_000,onProgress}={}) {
  const child = spawn(python(),[script,...args],{
    cwd:root,windowsHide:true,stdio:["ignore","pipe","pipe"],
    env:{...process.env,PYTHONUTF8:"1",PYTHONIOENCODING:"utf-8",PYTHONDONTWRITEBYTECODE:"1",
      HF_HUB_OFFLINE:"1",TRANSFORMERS_OFFLINE:"1"},
  });
  children.add(child);
  let output="", errors="";
  const stop = ()=>child.kill();
  signal?.addEventListener("abort",stop,{once:true});
  if (signal?.aborted) stop();
  const timer=setTimeout(stop,timeout);
  child.stdout.on("data",chunk=>{
    output=(output+chunk.toString()).slice(-20_000);
    onProgress?.(output);
  });
  child.stderr.on("data",chunk=>{errors=(errors+chunk.toString()).slice(-20_000);});
  return new Promise(resolve=>{
    let completed = false;
    function finish(code) {
      if (completed) return;
      completed=true;
      children.delete(child);
      clearTimeout(timer);
      signal?.removeEventListener("abort",stop);
      resolve({code,output:output.trim(),errors:errors.trim()});
    }
    child.once("error",()=>finish(-1));
    child.once("close",code=>finish(code));
  });
}
function parseLast(text) {
  try { return JSON.parse(text.trim().split(/\r?\n/).at(-1)); }
  catch { return null; }
}
const checks = new Map();
async function probe(script) {
  const now=Date.now();
  const cached=checks.get(script);
  if (cached && now < cached.until) return cached.promise;
  const record={until:Infinity};
  record.promise=start(script,["--probe"],{timeout:75_000}).then(result=>{
    const status=parseLast(result.output)||parseLast(result.errors)||{
      ready:false,detail:"Den lokale Python-komponent kunne ikke startes. Se START-HER.md.",
    };
    const ready=status.ready || (status.raw?.available && status.heif?.available);
    record.until=Date.now()+(ready ? 120_000 : 3_000);
    return status;
  });
  checks.set(script,record);
  return record.promise;
}
async function stream(response,file,metadata) {
  const image = await stat(file);
  const headers={"Content-Type":"image/png","Content-Length":image.size,"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Cross-Origin-Resource-Policy":"same-origin"};
  if (metadata) headers["X-Glassline-Metadata"]=metadata;
  response.writeHead(200,headers);
  await new Promise(resolve=>{
    const readable=createReadStream(file);
    readable.once("error",()=>{response.destroy();resolve();});
    response.once("close",()=>{readable.destroy();resolve();});
    response.once("finish",resolve);
    readable.pipe(response);
  });
}
let activeDecodes=0;
async function runDecode(request,response,url) {
  if(request.method!=="POST") message(405,"Brug en filimport fra studiet.");
  const format=url.searchParams.get("format");
  if (!["raw","heif"].includes(format)) message(400,"Ukendt importformat.");
  if (activeDecodes>=2) message(429,"Der dekodes allerede to billeder. Prøv igen, når et er færdigt.");
  const abort=new AbortController();
  const disconnected=()=>{if(!response.writableEnded)abort.abort();};
  response.once("close",disconnected);
  activeDecodes++;
  let directory;
  try {
    const bytes=await receive(request,200_000_000);
    if(!bytes.length) message(400,"Filen er tom.");
    directory=await temporary("decode");
    const [source,output,meta]=tempNames.decode.map(name=>join(directory,name));
    await writeFile(source,bytes);
    const result=await start(codecs,[format,source,output,meta],{signal:abort.signal,timeout:140_000});
    if (abort.signal.aborted) return;
    if (result.code !== 0 || !existsSync(output)) {
      const error=parseLast(result.errors);
      const unavailable=result.code===-1 || result.code===69 || error?.kind==="unavailable";
      message(unavailable ? 503 : 422,error?.message ||
        (unavailable ? "Den lokale dekoder mangler. Se START-HER.md." : "Filen kunne ikke dekodes som et understøttet kamerabillede."));
    }
    const metadata=await readFile(meta).catch(()=>null);
    await stream(response,output,metadata?.toString("base64url"));
  } finally {
    activeDecodes--;
    response.removeListener("close",disconnected);
    if (directory) await discard(directory,tempNames.decode);
  }
}
async function fileField(form,name) {
  const file=form.get(name);
  if (!file || typeof file.arrayBuffer !== "function" || !file.size) message(400,"Billeddata eller maske mangler.");
  const data=Buffer.from(await file.arrayBuffer());
  if(!data.subarray(0,8).equals(pngSignature)) message(400,"Den lokale model bruger PNG-input.");
  return data;
}
const jobs=new Map();
let modelBusy=false;
function state(job) { return {status:job.status,message:job.message,engine:job.engine}; }
async function removeJob(id) {
  const job=jobs.get(id);
  if (!job) return;
  clearTimeout(job.expiry);
  jobs.delete(id);
  job.controller.abort();
  if (job.task) await job.task;
  await discard(job.directory,tempNames.model);
}
async function createJob(request,response) {
  if (modelBusy) message(409,"Den lokale model behandler allerede et billede.");
  const availability=await probe(model);
  if (!availability.ready) message(503,availability.detail||"Den lokale model er ikke installeret. Se START-HER.md.");
  const type=request.headers["content-type"]||"";
  if (!type.startsWith("multipart/form-data;")) message(400,"Forventede en billedpakke.");
  const data=await receive(request,80_000_000);
  let form;
  try { form=await new Response(data,{headers:{"Content-Type":type}}).formData(); }
  catch { message(400,"Billedpakken kunne ikke læses."); }
  const mode=form.get("mode");
  if (!modes.includes(mode) || (availability.modes && !availability.modes.includes(mode))) message(400,"Ukendt eller utilgængelig redigering.");
  const transition=form.get("transition") ?? "studio";
  if (!["studio","natural","previous"].includes(transition)) message(400,"Kantovergangen kunne ikke genkendes.");
  const shadow=form.get("shadow_strength") ?? "100";
  if (typeof shadow!=="string" || !/^\d{1,3}$/.test(shadow) || Number(shadow)>150) message(400,"Kontaktskyggen skal angives fra 0 til 150 procent.");
  const shadowSurface=form.get("shadow_surface") ?? "auto";
  if (!["auto","confirmed"].includes(shadowSurface)) message(400,"Underlaget til kontaktskyggen kunne ikke genkendes.");
  const [input,mask,reference]=await Promise.all([
    fileField(form,"input"),fileField(form,"mask"),
    mode==="replace" && availability.replacement==="reference" ? fileField(form,"reference") : null,
  ]);
  if (modelBusy) message(409,"Den lokale model behandler allerede et billede.");
  modelBusy=true;
  const id=randomUUID();
  const directory=await temporary("model").catch(error=>{modelBusy=false;throw error;});
  const [source,selection,referencePath,output]=tempNames.model.map(name=>join(directory,name));
  const job={directory,engine:availability.engine,status:"running",message:"Forbereder lokal inferens …",controller:new AbortController()};
  jobs.set(id,job);
  job.expiry=setTimeout(()=>removeJob(id),12*60_000);
  job.expiry.unref();
  job.task=(async()=>{
    try {
      await Promise.all([writeFile(source,input),writeFile(selection,mask),reference && writeFile(referencePath,reference)]);
      if(job.controller.signal.aborted) return;
      const args=["--input",source,"--mask",selection,"--output",output,"--mode",mode,"--transition",transition];
      if(mode==="replace" && transition==="studio") args.push("--contact-shadow-strength",String(Number(shadow)/100));
      if(mode==="replace" && transition==="studio" && shadowSurface==="confirmed") args.push("--contact-shadow-surface");
      if(reference) args.push("--reference",referencePath);
      if(mode==="replace" && availability.replacement==="prompt") args.push("--prompt",String(form.get("prompt")||"").slice(0,2000));
      job.message="Modellen arbejder på billedet …";
      const result=await start(model,args,{signal:job.controller.signal,timeout:8*60_000,onProgress:output=>{
        const event=parseLast(output);
        if (typeof event?.message==="string") job.message=event.message.slice(0,180);
        else if (typeof event?.progress==="number") job.message=`Beregner lokalt · ${Math.round(event.progress * (event.progress<=1 ? 100 : 1))} %`;
      }});
      if (job.controller.signal.aborted) return;
      if (result.code!==0 || !existsSync(output)) {
        const error=parseLast(result.errors)||parseLast(result.output);
        throw Error(error?.message||error?.detail||"Modellen afsluttede uden et billede. Kontrollér den lokale installation.");
      }
      job.status="done";
      job.message="Det lokale resultat er klar.";
    } catch (error) {
      job.status="error";
      job.message=error.message;
    } finally {
      modelBusy=false;
    }
  })();
  reply(response,202,{jobId:id});
}
function nativeRoutes({lan,port,secure=false}) {
  const hosts=new Set(["127.0.0.1","localhost","[::1]"]);
  if(lan) for(const entry of Object.values(networkInterfaces()).flat()) {
    if(entry.family==="IPv4") hosts.add(entry.address);
  }
  return async (request,response,url)=>{
    const path=url.pathname;
    if(path!=="/decode" && path!=="/native/status" && !path.startsWith("/local-model/")) return false;
    try {
      const hostValue=request.headers.host;
      const allowed=Array.from(hosts).some(host=>hostValue===`${host}:${port}`);
      if(!allowed || (request.headers.origin && request.headers.origin!==`${secure?"https":"http"}://${hostValue}`) ||
        request.headers["sec-fetch-site"]==="cross-site") message(403,"Behandlingen er begrænset til studiet på den lokale server.");
      if(!["GET","HEAD"].includes(request.method) && request.headers["x-glassline-local"]!=="1") message(403,"Handlingen mangler bekræftelse fra studiet.");
      if(path==="/decode") await runDecode(request,response,url);
      else if(path==="/native/status" && request.method==="GET") reply(response,200,await probe(codecs));
      else if(path==="/local-model/status" && request.method==="GET") reply(response,200,await probe(model));
      else if(path==="/local-model/jobs" && request.method==="POST") await createJob(request,response);
      else {
        const match=path.match(/^\/local-model\/jobs\/([\da-f-]{36})(\/image)?$/);
        const job=match && jobs.get(match[1]);
        if(!job) message(404,"Den lokale opgave findes ikke længere.");
        if(request.method==="DELETE" && !match[2]) {
          job.status="cancelled";
          await removeJob(match[1]);
          reply(response,200,{status:"cancelled"});
        } else if(request.method==="GET" && !match[2]) reply(response,200,state(job));
        else if(request.method==="GET" && job.status==="done") await stream(response,join(job.directory,"output.png"));
        else message(409,"Billedet er endnu ikke klar.");
      }
    } catch(error) {
      if(!response.destroyed && !response.headersSent) reply(response,error.status||500,error.status ? error.message : "Den lokale billedbehandling kunne ikke fuldføres.");
      else if(!response.writableEnded) response.destroy();
    }
    return true;
  };
}
module.exports = {nativeRoutes, nativePython:python};
