'use strict';

const { spawn } = require('node:child_process');
const { createReadStream } = require('node:fs');
const { mkdtemp, open, rm, stat } = require('node:fs/promises');
const { delimiter, dirname, join, resolve } = require('node:path');
const { tmpdir } = require('node:os');
const { createHash } = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { nativePython } = require('./native-server.cjs');

const formats = {
  'cmyk-pdf': {name:'bog-cmyk.pdf', type:'application/pdf'},
  'cmyk-tiff': {name:'bog-cmyk-tiff.zip', type:'application/zip'},
  pdfx4: {name:'bog-pdfx4.pdf', type:'application/pdf'},
  'icc-proof': {name:'icc-farveprove.json', type:'application/json; charset=utf-8'},
};
const maxIccBytes = 8 * 1024 * 1024;
const maxZipBytes = 140 * 1024 * 1024;
const maxResultBytes = 460 * 1024 * 1024;
const maxProofZipBytes = 96 * 1024 * 1024;
const maxProofResultBytes = 104 * 1024 * 1024;
const tempParent = resolve(tmpdir());

class PressError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function sendJson(res, status, value) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end(JSON.stringify(value));
}

function createWorker(root) {
  const entry = join(root,'print-tools','press_export.py');
  const env = {...process.env,PYTHONPATH:[join(root,'press-runtime'),join(root,'native-packages'),process.env.PYTHONPATH].filter(Boolean).join(delimiter),
    PYTHONIOENCODING:'utf-8',PYTHONUTF8:'1',PYTHONDONTWRITEBYTECODE:'1'};
  return (args,{signal,timeout=240_000}={}) => new Promise((resolveWorker,reject)=>{
    if(signal?.aborted) {reject(signal.reason);return;}
    const child=spawn(nativePython(),[entry,...args],{cwd:root,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
    let output='',errors='',settled=false,stopReason;
    const complete=(error,result)=>{
      if(settled)return;
      settled=true;
      clearTimeout(timer);
      signal?.removeEventListener('abort',cancel);
      error?reject(error):resolveWorker(result);
    };
    const stop=reason=>{if(!stopReason)stopReason=reason;child.kill();};
    const cancel=()=>stop(signal.reason);
    const timer=setTimeout(()=>stop(new PressError(504,'timeout','Den lokale trykeksport overskred tidsgrænsen.')),timeout);
    signal?.addEventListener('abort',cancel,{once:true});
    if(signal?.aborted)cancel();
    child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
    child.stdout.on('data',part=>{
      output+=part;
      if(output.length>262_144)stop(new PressError(502,'worker_output','Trykværktøjet leverede et ugyldigt svar.'));
    });
    child.stderr.on('data',part=>{errors=(errors+part).slice(-4096);});
    child.once('error',()=>complete(stopReason||new PressError(503,'python','Det lokale trykværktøj kunne ikke startes.')));
    child.once('close',code=>{
      if(stopReason){complete(stopReason);return;}
      let result;
      try {result=JSON.parse(output);} catch { /* En mislykket proces kan udelade JSON. */ }
      if(code!==0){
        const detail=result?.message;
        if(errors.trim())console.error('Fejl fra det lokale trykværktøj:',errors.trim());
        complete(new PressError(422,'press_rejected',typeof detail==='string'&&detail?detail.slice(0,320):'Trykværktøjet afviste filen. Kontrollér ICC-profilen og bogsiderne.'));return;
      }
      if(!result||typeof result!=='object'){complete(new PressError(502,'worker_output','Trykværktøjet leverede et ugyldigt svar.'));return;}
      complete(null,result);
    });
  });
}

const cleanup = directory => {
  const target=resolve(directory);
  if(dirname(target)!==tempParent || !target.startsWith(join(tempParent,'bisse-press-'))) throw new Error('Ugyldig midlertidig trykmappe');
  return rm(target,{recursive:true,force:true,maxRetries:3,retryDelay:120});
};

async function receive(req, iccPath, zipPath, profileSize, zipLimit, signal) {
  const totalLimit=profileSize+zipLimit;
  const declared=Number(req.headers['content-length']);
  if(Number.isFinite(declared) && (declared<=profileSize || declared>totalLimit)){
    throw new PressError(413,'size','Trykpakken overskrider grænsen eller mangler RGB-sider.');
  }
  const icc=await open(iccPath,'wx');
  let zip, total=0;
  try{
    zip=await open(zipPath,'wx');
    for await(const part of req){
      signal.throwIfAborted();
      const remain=Math.max(0,profileSize-total);
      total+=part.length;
      if(total>totalLimit)throw new PressError(413,'size',`Trykpakken overstiger ${zipLimit / 1024 ** 2} MiB. Vælg lavere opløsning eller færre sider.`);
      const edge=Math.min(remain,part.length);
      if(edge>0)await icc.writeFile(part.subarray(0,edge));
      if(edge<part.length)await zip.writeFile(part.subarray(edge));
    }
  }finally{
    await Promise.allSettled([icc.close(),zip?.close()]);
  }
  if(total<=profileSize || (Number.isFinite(declared)&&total!==declared)) {
    throw new PressError(400,'body','Trykpakken var afkortet eller tom.');
  }
}

async function fileDigest(file) {
  const digest=createHash('sha256');
  for await(const part of createReadStream(file)) digest.update(part);
  return digest.digest('hex');
}

function pressRoutes({root,lan}) {
  const worker=createWorker(root);
  let currentProbe, probeExpires=0, busy=false;
  const unavailable = message=>({available:false,formats:[],validator:{name:'',version:'',available:false},message});
  function status() {
    if(lan || process.platform!=='win32')return Promise.resolve(unavailable('Brug den lokale Windows-app til CMYK og PDF/X-4.'));
    if(!currentProbe || Date.now()>probeExpires){
      probeExpires=Infinity;
      currentProbe=worker(['--status'],{timeout:45_000}).then(result=>{
        if(result.cmyk!==true)return unavailable(result.message||'Klargør det lokale trykværktøj.');
        const hasValidator=result.pdfx4===true && Boolean(result.engine) && Boolean(result.version);
        const supportsProof=result.iccProof===true && Number.isSafeInteger(result.proofMaxPixels) && Number.isSafeInteger(result.proofMaxPpi);
        const enabled=['cmyk-pdf','cmyk-tiff'];
        if(hasValidator)enabled.push('pdfx4');
        if(supportsProof)enabled.push('icc-proof');
        return {available:true,formats:enabled,
          ...(supportsProof?{proofMaxPixels:result.proofMaxPixels,proofMaxPpi:result.proofMaxPpi}:{}),
          validator:{name:hasValidator?result.engine:'',version:hasValidator?result.version:'',available:hasValidator},
          message:result.message||''};
      }).catch(()=>unavailable('Den lokale Python, Pillow eller trykkomponenterne mangler. Se startvejledningen.')).then(result=>{
        probeExpires=Date.now()+(result.available?25_000:3_000);
        return result;
      });
    }
    return currentProbe;
  }
  return async (req,res,url)=>{
    if(url.pathname==='/press-export/status'){
      if(req.method!=='GET'){sendJson(res,405,{code:'method',message:'Brug GET til status.'});return;}
      sendJson(res,200,await status());return;
    }
    if(url.pathname!=='/press-export'||req.method!=='POST'){
      sendJson(res,405,{code:'method',message:'Brug POST til trykeksport.'});return;
    }
    let directory,controller,stop,ownsSlot=false;
    try{
      const expectedOrigin=`http://${req.headers.host}`;
      if(lan || req.headers.origin!==expectedOrigin || req.headers['x-bisse-press']!=='1'){
        throw new PressError(403,'origin','Trykeksport kræver den lokale, åbne Windows-app.');
      }
      if(req.headers['content-type']!=='application/octet-stream')throw new PressError(415,'format','Trykpakken skal være binær.');
      const format=req.headers['x-bisse-press-format'];
      const intent=req.headers['x-bisse-press-intent'];
      const profileSize=Number(req.headers['x-bisse-press-icc-length']);
      if(!Object.hasOwn(formats,format) || !['relative','perceptual'].includes(intent) || !Number.isSafeInteger(profileSize)||profileSize<128||profileSize>maxIccBytes){
        throw new PressError(400,'settings','Vælg en gyldig CMYK-profil, gengivelsesmetode og et gyldigt eksportformat.');
      }
      const proof=format==='icc-proof';
      const tacLimit=proof?Number(req.headers['x-bisse-press-tac-limit']??300):300;
      if(proof&&(!Number.isSafeInteger(tacLimit)||tacLimit<1||tacLimit>400)){
        throw new PressError(400,'tac_limit','Vælg en samlet farvegrænse mellem 1 og 400 %.');
      }
      const ready=await status();
      if(!ready.formats.includes(format))throw new PressError(503,'unavailable',ready.message||'Den valgte trykeksport er ikke klar.');
      if(busy)throw new PressError(409,'busy','En anden lokal trykeksport er i gang.');
      busy=true;ownsSlot=true;
      controller=new AbortController();
      stop=()=>{if(!res.writableFinished)controller.abort(new Error('Trykeksporten blev stoppet.'));};
      res.once('close',stop);
      if(res.destroyed)stop();
      directory=await mkdtemp(join(tempParent,'bisse-press-'));
      const icc=join(directory,'printer.icc'),zip=join(directory,'trykgrundlag.zip'),target=formats[format],output=join(directory,target.name);
      await receive(req,icc,zip,profileSize,proof?maxProofZipBytes:maxZipBytes,controller.signal);
      const args=['--input',zip,'--icc',icc,'--format',format,'--intent',intent,'--output',output];
      if(proof)args.push('--tac-limit',String(tacLimit));
      const result=await worker(args,{signal:controller.signal,timeout:proof?120_000:240_000});
      const details=await stat(output);
      if(!details.isFile()||details.size<10||details.size>(proof?maxProofResultBytes:maxResultBytes))throw new PressError(422,'result_size','Trykfilen har en ugyldig størrelse.');
      const headers={'Content-Type':target.type,'Content-Length':details.size,'Content-Disposition':`attachment; filename="${target.name}"`,'Cache-Control':'no-store'};
      if(format==='pdfx4'){
        const receipt=result.validator;
        if(receipt?.pass!==true || receipt.name!==ready.validator.name || receipt.version!==ready.validator.version ||
          !/^[\w .+\-]{1,120}$/.test(`${receipt.name} ${receipt.version}`) || receipt.sha256!==await fileDigest(output)){
          throw new PressError(422,'x4_validation','Der kom ingen gyldig validering for den færdige PDF/X-4-fil.');
        }
        headers['x-bisse-pdfx-validator']=`${receipt.name} ${receipt.version}`;
        headers['x-bisse-pdfx-sha256']=receipt.sha256;
      }
      controller.signal.throwIfAborted();
      res.writeHead(200,headers);
      await pipeline(createReadStream(output),res,{signal:controller.signal});
    }catch(error){
      if(!res.headersSent&&!res.destroyed){
        const failure=error instanceof PressError?error:new PressError(502,'press_error','Trykfilen kunne ikke behandles lokalt.');
        sendJson(res,failure.status,{code:failure.code,message:failure.message});
      }else if(!res.destroyed)res.destroy();
    }finally{
      if(stop)res.removeListener('close',stop);
      try {if(directory)await cleanup(directory);} catch(error) {console.error('Kunne ikke rydde trykjob:',error.code||error.name);}
      if(ownsSlot)busy=false;
    }
  };
}

module.exports={pressRoutes};
