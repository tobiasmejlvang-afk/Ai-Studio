(function (root) {
  "use strict";

  const formats=Object.freeze({
    a4p:{name:"A4 · stående",width:210,height:297},
    a4l:{name:"A4 · liggende",width:297,height:210},
    book:{name:"Fotobog · 240 × 180 mm",width:240,height:180},
    bookportrait:{name:"Bog · 180 × 240 mm",width:180,height:240},
    square:{name:"Kvadrat · 200 × 200 mm",width:200,height:200},
  });
  const titles={book:"Fotobog",scrapbook:"Scrapbog",poster:"Plakat"};
  const plainImageTypes=["image/jpeg","image/png","image/webp"];
  const nativeImageTypes=["application/octet-stream","image/heif","image/heic","image/x-raw"];
  const maxArchiveBytes=1_000_000_000;
  const maxManifestBytes=32_000_000;
  const maxEmbeddedBytes=160_000_000;
  const maxAssetBytes=60_000_000;
  const validPlacements=["center","top","bottom","left","right"];
  const limit=(value,min,max)=>Math.min(max,Math.max(min,value));
  const hex=(value,fallback)=>typeof value==="string"&&/^#[0-9a-f]{6}$/i.test(value)?value:fallback;
  const safeName=(value,fallback)=>typeof value==="string"&&value.trim()?value.trim().slice(0,100):fallback;
  const rasterBlob=value=>value&&typeof value.arrayBuffer==="function"&&
    Number.isSafeInteger(value.size)&&value.size>0&&plainImageTypes.includes(value.type);

  async function unpack(file) {
    const invalid=()=>new Error("Bisse-projektfilen er beskadiget eller har et ukendt format.");
    if (!file || typeof file.slice!=="function" || !Number.isSafeInteger(file.size) || file.size<13) throw invalid();
    if (file.size>maxArchiveBytes) throw Error("Bisse-projektet er for stort. Eksportér layoutet med færre billeder.");
    const header=new Uint8Array(await file.slice(0,12).arrayBuffer());
    const magic=[71,76,65,83,83,48,49,10];
    if (header.length!==12 || !magic.every((byte,index)=>header[index]===byte)) throw invalid();
    const bytes=new DataView(header.buffer).getUint32(8,true);
    if (!bytes || bytes>Math.min(file.size-12,maxManifestBytes)) throw invalid();
    let manifest;
    try {manifest=JSON.parse(await file.slice(12,12+bytes).text());} catch {throw invalid();}
    if (![1,2].includes(manifest?.schema)||typeof manifest.id!=="string"||
        !Array.isArray(manifest.assets)||manifest.assets.length>5000) throw invalid();
    let offset=12+bytes;
    function part(descriptor,types,maximum=Infinity) {
      const length=descriptor?.length;
      const type=descriptor?.type;
      if (!types.includes(type)||!Number.isSafeInteger(length)||length<1||
          length>maximum||length>file.size-offset) throw invalid();
      const result=file.slice(offset,offset+length,type);
      offset+=length;
      return result;
    }
    const ids=new Set();
    const assets=manifest.assets.map(item=>{
      if (!item || typeof item.id!=="string" || !item.id || ids.has(item.id) ||
          typeof item.name!=="string" || !Array.isArray(item.history) || !item.history.length ||
          !Number.isInteger(item.cursor) || item.cursor<0 || !item.history[item.cursor]?.state ||
          typeof item.history[item.cursor].state!=="object") throw invalid();
      ids.add(item.id);
      const native=Boolean(item.nativeFormat);
      if (native&&(manifest.schema!==2||!["raw","heif"].includes(item.nativeFormat)||!item.derivative)) throw invalid();
      if (!native&&item.derivative) throw invalid();
      const blob=part(item.original,native?nativeImageTypes:plainImageTypes);
      const decoded=native?part(item.derivative,["image/png"]):undefined;
      const objectFiles=item.objectFiles??[];
      if (!Array.isArray(objectFiles)||objectFiles.length>48) throw invalid();
      const objectIds=new Set();
      const objectSources=objectFiles.map(descriptor=>{
        const id=descriptor?.id;
        if (typeof id!=="string"||!id||id.length>90||objectIds.has(id)) throw invalid();
        objectIds.add(id);
        return {id,blob:part(descriptor,["image/png"],6_000_000)};
      });
      return {...item,blob,decoded,objectSources};
    });
    if (offset!==file.size) throw invalid();
    return {id:manifest.id,rooms:manifest.rooms??{},assets};
  }

  function geometry(layer,format,id) {
    const {x,y,w,h}=layer;
    if (![x,y,w,h].every(Number.isFinite)||w<=0||h<=0) throw Error("Et lag i Bisse-layoutet har ugyldige sidemål.");
    return {id,xMm:x*format.width,yMm:y*format.height,widthMm:w*format.width,heightMm:h*format.height,
      opacity:Number.isFinite(layer.opacity)?limit(layer.opacity,0,1):1,
      rotationDeg:Number.isFinite(layer.turn)?layer.turn%360:0};
  }

  function legacyBleedEdges(layer) {
    if (layer.turn) return [];
    return [
      [layer.x<=.001,"left"],[layer.y<=.001,"top"],[layer.x+layer.w>=.999,"right"],[layer.y+layer.h>=.999,"bottom"],
    ].filter(([extendsToTrim])=>extendsToTrim).map(([,edge])=>edge);
  }

  function expandSolid(frame,edges,profile) {
    const right=edges.includes("right")?profile.trimWidthMm+profile.bleedMm:frame.xMm+frame.widthMm;
    const bottom=edges.includes("bottom")?profile.trimHeightMm+profile.bleedMm:frame.yMm+frame.heightMm;
    const xMm=edges.includes("left")?-profile.bleedMm:frame.xMm;
    const yMm=edges.includes("top")?-profile.bleedMm:frame.yMm;
    return {...frame,xMm,yMm,widthMm:right-xMm,heightMm:bottom-yMm};
  }

  function toElement(layer,format,layout,profile,id) {
    const frame=geometry(layer,format,id);
    if (layer.type==="photo") {
      if (!layer.assetId) return null;
      const fit=(layer.fit??layout.defaultFit)==="inside"?"contain":"cover";
      const legacyPlacement=layer.placement??layout.defaultPlacement;
      const placement=validPlacements.includes(legacyPlacement)?legacyPlacement:"center";
      const bleedEdges=fit==="contain"?[]:legacyBleedEdges(layer);
      return {...frame,type:"image",sourceId:layer.assetId,fit,placement,bleedEdges};
    }
    if (layer.type==="text") {
      if (typeof layer.text!=="string"||!layer.text.trim()) return null;
      const fontSizeMm=format.height*(Number.isFinite(layer.size)&&layer.size>0?layer.size:5.2)/100;
      return {...frame,type:"text",value:layer.text,fontSizeMm,fontSizePt:fontSizeMm*72/25.4,
        fontFamily:["serif","sans","mono"].includes(layer.font)?layer.font:"serif",
        align:["left","center","right"].includes(layer.align)?layer.align:"left",
        lineHeight:1.24,color:hex(layer.color,"#282625")};
    }
    if (layer.type==="rect"||layer.type==="ellipse") {
      const edges=layer.type==="rect"?legacyBleedEdges(layer):[];
      const shape=profile.bleedMm&&edges.length?expandSolid(frame,edges,profile):frame;
      return {...shape,type:"shape",shape:layer.type,color:hex(layer.color,"#282625"),bleedEdges:edges};
    }
    throw Error("Bisse-layoutet indeholder en ukendt lagtype.");
  }

  async function dataUrl(blob) {
    if (typeof root.FileReader==="function") {
      return new Promise((resolve,reject)=>{
        const reader=new root.FileReader();
        reader.onload=()=>resolve(reader.result);
        reader.onerror=()=>reject(reader.error);
        reader.readAsDataURL(blob);
      });
    }
    if (typeof Buffer!=="undefined") {
      return `data:${blob.type};base64,${Buffer.from(await blob.arrayBuffer()).toString("base64")}`;
    }
    throw Error("Billederne kan ikke gemmes i denne browser.");
  }

  function validDimensions(width,height) {
    return Number.isInteger(width)&&Number.isInteger(height)&&width>0&&height>0;
  }

  async function dimensions(blob,reported) {
    if (typeof root.createImageBitmap==="function") {
      const image=await root.createImageBitmap(blob);
      try {return [image.width,image.height];} finally {image.close();}
    }
    if (validDimensions(reported?.width,reported?.height)) return [reported.width,reported.height];
    throw Error("Billedets pixeldimensioner kunne ikke læses.");
  }

  function edited(asset,state) {
    if (!asset.cursor||!state||!asset.history?.[0]?.state) return false;
    return JSON.stringify(state)!==JSON.stringify(asset.history[0].state);
  }

  async function convert(layout,context={}) {
    const format=layout&&Object.hasOwn(formats,layout.format)?formats[layout.format]:null;
    if (!format||!Object.hasOwn(titles,layout.mode)||!Array.isArray(layout.pages)||
        !layout.pages.length||layout.pages.length>24) {
      throw Error("Vælg et understøttet layout fra Bisse med 1–24 sider.");
    }
    const book=layout.mode!=="poster";
    const profile={id:`bisse-${layout.format}`,name:format.name,trimWidthMm:format.width,trimHeightMm:format.height,
      bleedMm:Number.isFinite(layout.bleedMm)?limit(layout.bleedMm,0,50):3,safeMm:5,gutterMm:book?10:0,
      facingPages:book,targetPpi:300,minimumPpi:200,minimumTextPt:7,colorMode:"srgb"};
    for (const key of ["bleedMm","safeMm","gutterMm","targetPpi","minimumPpi"]) {
      if (Number.isFinite(context.profile?.[key])) profile[key]=context.profile[key];
    }
    const needed=new Set();
    const warnings=[];
    let hasLegacyBleed=false;
    const pages=layout.pages.map((item,index)=>{
      if (!item||!Array.isArray(item.layers)||item.layers.length>60) throw Error("En Bisse-side skal have højst 60 lag.");
      const elements=item.layers.map((layer,position)=>{
        if (!layer) throw Error("Et lag i Bisse-layoutet er beskadiget.");
        const id=typeof layer.id==="string"&&layer.id?layer.id:`lag-${position+1}`;
        const element=toElement(layer,format,layout,profile,id);
        if (element?.type==="image") {
          needed.add(element.sourceId);
          hasLegacyBleed ||= Boolean(profile.bleedMm&&element.bleedEdges.length);
        }
        return element;
      }).filter(Boolean);
      const id=typeof item.id==="string"&&item.id?item.id:`side-${index+1}`;
      return {id,name:safeName(item.name,`Side ${index+1}`),background:hex(item.background,"#ffffff"),elements};
    });
    if (needed.size>100) throw Error("Dette layout bruger mere end 100 billedkilder.");
    if (hasLegacyBleed) {
      warnings.push("Fotos til kant bevarer udsnittet ved beskæringslinjen. Gennemgå beskæringstillægget i preflight, før bogen sendes til tryk.");
    }
    const bookAssets=new Map((context.assets??context.project?.assets??[]).filter(Boolean).map(asset=>[asset.id,asset]));
    const assets=[], originalEdits=[];
    let embeddedBytes=0, completed=0;
    for (const id of needed) {
      context.signal?.throwIfAborted();
      context.onAsset?.(++completed,needed.size);
      const asset=bookAssets.get(id);
      if (!asset || asset.deleted) {
        warnings.push(`En billedkilde mangler i layoutet${asset?.name?` (${asset.name})`:""}. Vælg et andet billede eller gendan kilden i Bisse.`);
        continue;
      }
      const state=asset.history?.[asset.cursor]?.state;
      const name=safeName(asset.name,"Billede");
      let blob=asset.decoded??asset.blob;
      let reported=asset.info;
      if (typeof context.exportAsset==="function") {
        const result=await context.exportAsset(asset,{state,format:"image/png",maxSide:null});
        context.signal?.throwIfAborted();
        blob=rasterBlob(result)?result:result?.blob;
        reported={width:result?.width??result?.widthPx,height:result?.height??result?.heightPx};
      } else if (edited(asset,state)) originalEdits.push(name);
      if (!rasterBlob(blob)) throw Error(`Billedet ${name} har ikke en understøttet JPEG-, PNG- eller WebP-kopi.`);
      embeddedBytes+=blob.size;
      if (blob.size>maxAssetBytes||embeddedBytes>maxEmbeddedBytes) {
        throw Error("De placerede billeder er for store til en samlet bogfil. Prøv et mindre layout.");
      }
      let widthPx,heightPx;
      try {
        [widthPx,heightPx]=context.embedAssets===false&&validDimensions(reported?.width,reported?.height)
          ? [reported.width,reported.height] : await dimensions(blob,reported);
      }
      catch {throw Error(`Billedet ${name} kunne ikke åbnes eller mangler pixeldimensioner.`);}
      assets.push(context.embedAssets===false?{id,name,blob,widthPx,heightPx}:{id,name,src:await dataUrl(blob),widthPx,heightPx});
    }
    if (originalEdits.length) {
      const names=originalEdits.slice(0,5).join(", ");
      const extra=originalEdits.length>5?` samt ${originalEdits.length-5} andre`:"";
      warnings.push(`Layoutet bruger originale eller dekodede billeder for ${names}${extra}. Aktive billedredigeringer kræver en gengivelse fra Bisse.`);
    }
    return {schemaVersion:1,title:safeName(layout.name,titles[layout.mode]),kind:layout.mode==="scrapbook"?"scrap":"photo",
      profile,pages,assets,warnings,origin:{projectId:context.projectId??context.project?.id??null,layoutId:layout.id??null}};
  }

  async function openArchive(file,options={}) {
    const project=await unpack(file);
    const selected=project.rooms.design;
    const saved=Array.isArray(project.rooms.savedDesigns)?project.rooms.savedDesigns:[];
    const designs=[selected,...saved].filter(layout=>layout&&Array.isArray(layout.pages)&&layout.pages.length);
    const layout=options.layoutId?designs.find(item=>item.id===options.layoutId):designs[0];
    if (!layout) {
      throw Error(options.layoutId?"Det valgte layout findes ikke i Bisse-projektet.":"Bisse-projektet indeholder intet layout. Opret først en bog, scrapbog eller plakat.");
    }
    return convert(layout,{assets:project.assets,projectId:project.id,exportAsset:options.exportAsset});
  }

  async function openInStudio(layout,context={}) {
    if (typeof root.PrintStudio?.openProject!=="function") throw Error("Print & Publishing Studio er ikke åbent.");
    const project=await convert(layout,context);
    await root.PrintStudio.openProject(project);
    return project;
  }

  const api=Object.freeze({convert,openArchive,openInStudio});
  if (typeof module!=="undefined"&&module.exports) module.exports=api;
  if (typeof window!=="undefined") root.PrintBisseAdapter=api;
}(globalThis));
