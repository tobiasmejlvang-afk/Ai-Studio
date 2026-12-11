(function () {
  "use strict";

  const inchesInMm = 25.4;
  const epsilon = 0.000001;
  const displayNumber = new Intl.NumberFormat("da-DK",{maximumFractionDigits:2});
  const defaultCrop = Object.freeze({x:0,y:0,width:1,height:1});
  const baseProfile = {bleedMm:3,safeMm:5,gutterMm:0,targetPpi:300,minimumPpi:200,minimumTextPt:7,colorMode:"srgb",facingPages:false};
  const preset = (id,name,trimWidthMm,trimHeightMm,options={}) =>
    Object.freeze({...baseProfile,id,name,trimWidthMm,trimHeightMm,...options});
  const profiles = Object.freeze({
    a4:preset("a4","A4 · 210 × 297 mm",210,297),
    a5:preset("a5","A5 · 148 × 210 mm",148,210,{gutterMm:10,facingPages:true}),
    "square-200":preset("square-200","Kvadratisk bog · 200 × 200 mm",200,200,{gutterMm:12,facingPages:true}),
    "photo-10x15":preset("photo-10x15","Fotoprint · 100 × 150 mm",100,150,{bleedMm:0,safeMm:4}),
  });
  const fitModes = ["cover","contain","stretch"];
  const alignments = {center:[.5,.5],top:[.5,0],bottom:[.5,1],left:[0,.5],right:[1,.5]};
  const edgeNames = {left:"venstre kant",right:"højre kant",top:"øverste kant",bottom:"nederste kant"};
  const edgeKeys = Object.keys(edgeNames);

  function normalizeProfile(input = "a4") {
    const source = typeof input === "string" ? profiles[input] : input;
    if (!source || typeof source !== "object") throw Error("Vælg en kendt trykprofil eller indtast egne mål.");
    const defaultValues = Object.hasOwn(profiles,source.id) ? profiles[source.id] : baseProfile;
    const profile = {...defaultValues,...source};
    const limits = {
      trimWidthMm:[10,2400,"Færdig bredde","mm"],trimHeightMm:[10,2400,"Færdig højde","mm"],
      bleedMm:[0,50,"Udfald","mm"],safeMm:[0,240,"Sikkerhedsafstand","mm"],gutterMm:[0,240,"Indermargen","mm"],
      targetPpi:[36,2400,"Målopløsning","ppi"],minimumPpi:[1,2400,"Minimumsopløsning","ppi"],
      minimumTextPt:[0,99,"Mindste skriftstørrelse","pt"],
    };
    for (const [field,[minimum,maximum,label,unit]] of Object.entries(limits)) {
      if (!Number.isFinite(profile[field]) || profile[field]<minimum || profile[field]>maximum) {
        throw Error(`${label} skal ligge mellem ${displayNumber.format(minimum)} og ${displayNumber.format(maximum)} ${unit}.`);
      }
    }
    if (profile.minimumPpi>profile.targetPpi) throw Error("Minimumsopløsningen skal ligge under eller på målopløsningen.");
    if (profile.safeMm*2>=profile.trimHeightMm ||
        profile.safeMm+Math.max(profile.safeMm,profile.gutterMm)>=profile.trimWidthMm) {
      throw Error("Sideformatet er for lille til den valgte sikkerhedsafstand og indermargen.");
    }
    if (!["srgb","rgb","cmyk","grayscale"].includes(profile.colorMode)) throw Error("Vælg en kendt farvetilstand.");
    return {
      id:typeof profile.id==="string"&&profile.id?profile.id:"custom",
      name:typeof profile.name==="string"&&profile.name?profile.name:"Egen trykprofil",
      ...Object.fromEntries(Object.keys(limits).map(key=>[key,profile[key]])),
      colorMode:profile.colorMode==="rgb"?"srgb":profile.colorMode,
      facingPages:source.facingPages ?? (profile.facingPages || profile.gutterMm>0),
    };
  }

  function rectangle(x,y,width,height) {
    return {x,y,width,height};
  }

  function frameOf(element) {
    const {xMm:x,yMm:y,widthMm:width,heightMm:height}=element;
    if (![x,y,width,height].every(Number.isFinite) || width<=0 || height<=0) return null;
    return rectangle(x,y,width,height);
  }

  function rotatedCorners(rect,center,rotationDeg) {
    const angle=(Number.isFinite(rotationDeg)?rotationDeg%360:0)*Math.PI/180;
    const cosine=Math.cos(angle), sine=Math.sin(angle);
    const right=rect.x+rect.width, bottom=rect.y+rect.height;
    return [[rect.x,rect.y],[right,rect.y],[right,bottom],[rect.x,bottom]].map(([x,y])=>({
      x:center.x+(x-center.x)*cosine-(y-center.y)*sine,
      y:center.y+(x-center.x)*sine+(y-center.y)*cosine,
    }));
  }

  function cropOf(crop=defaultCrop) {
    if (!crop) return null;
    const {x,y,width,height}=crop;
    if (![x,y,width,height].every(Number.isFinite) || x<0 || y<0 || x>=1 || y>=1 || width<=0 || height<=0 ||
        x+width>1+epsilon || y+height>1+epsilon) return null;
    return rectangle(x,y,Math.min(width,1-x),Math.min(height,1-y));
  }

  function dimensionsOf(asset) {
    if (!asset || ![asset.widthPx,asset.heightPx].every(value=>Number.isFinite(value)&&value>0)) return null;
    if (asset.orientationApplied===false && [5,6,7,8].includes(asset.orientation)) {
      return {width:asset.heightPx,height:asset.widthPx};
    }
    return {width:asset.widthPx,height:asset.heightPx};
  }

  function placement(element,asset) {
    const frame=frameOf(element);
    if (!frame) return null;
    const transformOrigin={x:frame.x+frame.width/2,y:frame.y+frame.height/2};
    const fit=fitModes.includes(element.fit)?element.fit:"cover";
    let draw=frame, sourceCropPixels=null, visibleCropPixels=null, ppi=null, ppiX=null, ppiY=null;
    if (element.type==="image") {
      const source=dimensionsOf(asset);
      const crop=cropOf(element.crop);
      if (!source || !crop) return null;
      sourceCropPixels=rectangle(crop.x*source.width,crop.y*source.height,crop.width*source.width,crop.height*source.height);
      visibleCropPixels={...sourceCropPixels};
      const factorX=frame.width/sourceCropPixels.width, factorY=frame.height/sourceCropPixels.height;
      const [alignX,alignY]=Object.hasOwn(alignments,element.placement)?alignments[element.placement]:alignments.center;
      if (fit==="cover") {
        const factor=Math.max(factorX,factorY);
        const width=frame.width/factor, height=frame.height/factor;
        visibleCropPixels=rectangle(
          sourceCropPixels.x+(sourceCropPixels.width-width)*alignX,
          sourceCropPixels.y+(sourceCropPixels.height-height)*alignY,width,height,
        );
      }
      if (fit==="contain") {
        const factor=Math.min(factorX,factorY);
        const width=sourceCropPixels.width*factor, height=sourceCropPixels.height*factor;
        draw=rectangle(frame.x+(frame.width-width)*alignX,frame.y+(frame.height-height)*alignY,width,height);
      }
      ppiX=visibleCropPixels.width/draw.width*inchesInMm;
      ppiY=visibleCropPixels.height/draw.height*inchesInMm;
      ppi=Math.min(ppiX,ppiY);
    }
    return {frame,draw,sourceCropPixels,visibleCropPixels,transformOrigin,
      polygon:rotatedCorners(draw,transformOrigin,element.rotationDeg),ppi,ppiX,ppiY,fit};
  }

  function zonesFor(profile,side) {
    const {trimWidthMm:width,trimHeightMm:height,bleedMm:bleed,safeMm:safe,gutterMm:gutter}=profile;
    const spine=side==="left"?"right":side==="right"?"left":null;
    const inner=Math.max(safe,gutter);
    const left=spine==="left"?inner:safe, right=spine==="right"?inner:safe;
    return {
      trim:rectangle(0,0,width,height),bleed:rectangle(-bleed,-bleed,width+2*bleed,height+2*bleed),
      safe:rectangle(safe,safe,width-2*safe,height-2*safe),
      safeWithGutter:rectangle(left,safe,width-left-right,height-2*safe),
      gutter:spine&&gutter>0?rectangle(spine==="left"?0:width-gutter,0,gutter,height):null,
    };
  }

  function bounds(points) {
    const xs=points.map(point=>point.x), ys=points.map(point=>point.y);
    const x=Math.min(...xs), y=Math.min(...ys);
    return rectangle(x,y,Math.max(...xs)-x,Math.max(...ys)-y);
  }

  function escapes(points,rect) {
    return points.some(({x,y})=>x<rect.x-epsilon||y<rect.y-epsilon||
      x>rect.x+rect.width+epsilon||y>rect.y+rect.height+epsilon);
  }

  function intersects(points,rect) {
    const h=rect.height, w=rect.width;
    let polygon=points;
    for (const [axis,edge,direction] of [["x",rect.x,1],["x",rect.x+w,-1],["y",rect.y,1],["y",rect.y+h,-1]]) {
      const clipped=[];
      for (let index=0;index<polygon.length;index++) {
        const first=polygon[index], second=polygon[(index+1)%polygon.length];
        const firstIn=(first[axis]-edge)*direction>=-epsilon;
        const secondIn=(second[axis]-edge)*direction>=-epsilon;
        if (firstIn) clipped.push(first);
        if (firstIn!==secondIn) {
          const ratio=(edge-first[axis])/(second[axis]-first[axis]);
          clipped.push({x:first.x+(second.x-first.x)*ratio,y:first.y+(second.y-first.y)*ratio});
        }
      }
      polygon=clipped;
      if (!polygon.length) return false;
    }
    const twiceArea=polygon.reduce((sum,point,index)=>{
      const next=polygon[(index+1)%polygon.length];
      return sum+point.x*next.y-next.x*point.y;
    },0);
    return Math.abs(twiceArea)>epsilon;
  }

  function crossSection(points,axis,value,low,high) {
    const other=axis==="x"?"y":"x", hits=[];
    for (let index=0;index<points.length;index++) {
      const first=points[index],second=points[(index+1)%points.length];
      if (Math.abs(first[axis]-value)<=epsilon) hits.push(first[other]);
      if ((first[axis]<value&&second[axis]>value)||(first[axis]>value&&second[axis]<value)) {
        hits.push(first[other]+(second[other]-first[other])*(value-first[axis])/(second[axis]-first[axis]));
      }
    }
    if (!hits.length) return null;
    const start=Math.max(low,Math.min(...hits)),end=Math.min(high,Math.max(...hits));
    return end-start>epsilon?[start,end]:null;
  }

  function bleedIssues(points,element,profile) {
    const bleed=profile.bleedMm;
    if (!bleed || element.bleedEdges===false || element.bleedEdges==="none") return [];
    const explicit=Array.isArray(element.bleedEdges)?element.bleedEdges.filter(edge=>edgeKeys.includes(edge)):null;
    const full=element.bleedEdges==="all"||(!explicit&&element.role==="background");
    const sides=full?edgeKeys:explicit??edgeKeys;
    const width=profile.trimWidthMm, height=profile.trimHeightMm;
    const tests={
      left:["x",0,-1,height],right:["x",width,1,height],
      top:["y",0,-1,width],bottom:["y",height,1,width],
    };
    return [...new Set(sides)].flatMap(edge=>{
      const [axis,trim,direction,length]=tests[edge];
      const inner=crossSection(points,axis,trim,0,length);
      if (!full&&!explicit&&!inner) return [];
      const outer=crossSection(points,axis,trim+direction*bleed,-bleed,length+bleed);
      const required=full?[-bleed,length+bleed]:inner;
      if (required && outer && outer[0]<=required[0]+epsilon && outer[1]>=required[1]-epsilon) return [];
      const [start,end]=required??[0,length];
      const band=Math.min(trim,trim+direction*bleed);
      const marker=axis==="x"?rectangle(band,start,bleed,end-start):rectangle(start,band,end-start,bleed);
      return [{edge,marker}];
    });
  }

  function assetMap(assets) {
    if (assets instanceof Map) return assets;
    if (Array.isArray(assets)) return new Map(assets.filter(Boolean).map(asset=>[asset.id,asset]));
    return new Map(Object.entries(assets??{}));
  }

  function analyze({profile:input="a4",pages=[],assets=[]}={}, {textClips}={}) {
    const profile=normalizeProfile(input);
    const sources=assetMap(assets);
    const counts={error:0,warning:0,info:0};
    const allIssues=[];
    const reports=pages.map((page,offset)=>{
      const index=offset+1, id=page.id??String(index);
      const name=page.name??`Side ${index}`;
      const side=["left","right","single"].includes(page.side)?page.side:profile.facingPages?(index%2?"right":"left"):"single";
      const zones=zonesFor(profile,side),issues=[],placements=[];
      function record(code,severity,message,action,elementId=null,marker=null) {
        const issue={code,severity,message,action,pageId:id,elementId,marker};
        counts[severity]++;
        issues.push(issue);
        allIssues.push(issue);
      }
      for (const [position,element] of (page.elements??[]).entries()) {
        if (element.hidden) continue;
        const elementId=element.id??String(position+1);
        const image=element.type==="image", text=element.type==="text";
        const frame=frameOf(element);
        if (!frame) {
          record("invalid-frame","error","Et element har ugyldige sidemål.","Giv elementet en bredde og højde større end nul.",elementId);
          continue;
        }
        const source=image?sources.get(element.sourceId):null;
        const measured=placement(element,source);
        if (image&&!measured) {
          if (!dimensionsOf(source)) {
            record("missing-source","error","Billedets originale pixeldimensioner mangler.","Tilføj billedkilden igen, eller vælg en anden fil.",elementId,frame);
          } else {
            record("invalid-crop","error","Beskæringen ligger uden for billedkilden.","Nulstil beskæringen, og vælg et nyt udsnit.",elementId,frame);
          }
          continue;
        }
        placements.push({elementId,...measured});
        const {polygon,ppi}=measured, elementMarker={...bounds(polygon),polygon};
        if (!intersects(polygon,zones.trim)) {
          record("outside-page","warning","Elementet ligger uden for den færdige side.","Flyt elementet ind på siden, eller fjern det.",elementId,elementMarker);
        }
        if (image&&ppi<profile.targetPpi) {
          const low=ppi<profile.minimumPpi;
          record(low?"image-ppi-low":"image-ppi-target",low?"error":"warning",
            `Billedet giver ${Math.round(ppi)} PPI ved den valgte størrelse.`,
            `Vælg en større kilde, beskær mindre eller gør billedet mindre. Målet er ${profile.targetPpi} PPI.`,elementId,elementMarker);
        }
        if (text || element.protect===true) {
          if (escapes(polygon,zones.trim)) {
            record("trim-critical","error","Vigtigt indhold kan blive skåret af.","Flyt indholdet inden for sidens sikre område.",elementId,elementMarker);
          } else {
            if (escapes(polygon,zones.safe)) {
              record("safe-margin","warning","Vigtigt indhold ligger tæt på beskæringskanten.","Flyt indholdet ind over sikkerhedslinjen.",elementId,elementMarker);
            }
            const gutter=zones.gutter;
            if (gutter && profile.gutterMm>profile.safeMm && intersects(polygon,gutter)) {
              record("inner-margin","warning","Vigtigt indhold ligger i indermargenen ved ryggen.","Flyt teksten eller motivet væk fra ryggen.",elementId,elementMarker);
            }
          }
        }
        if (text) {
          const fontSizePt = Number.isFinite(element.fontSizeMm) ? element.fontSizeMm * 72 / inchesInMm : element.fontSizePt;
          if (Number.isFinite(fontSizePt) && fontSizePt<profile.minimumTextPt) {
            record("text-size","warning",`Teksten er ${displayNumber.format(fontSizePt)} pt.`,
              `Vælg mindst ${displayNumber.format(profile.minimumTextPt)} pt eller aftal læsbarheden med trykkeriet.`,elementId,elementMarker);
          }
          const overflow = element.overflow===true || (Number.isFinite(element.measuredHeightMm) && element.measuredHeightMm>frame.height+epsilon);
          if (overflow) {
            record("text-overflow","error","Hele teksten kan ikke være i rammen.","Gør tekstrammen større, eller forkort teksten.",elementId,elementMarker);
          } else if (textClips?.(element)===true) {
            record("text-clipped","warning","Teksten klippes ved eksport.","Gør tekstrammen større, eller forkort teksten.",elementId,elementMarker);
          }
        }
        if (!text) {
          for (const {edge,marker} of bleedIssues(polygon,element,profile)) {
            record("bleed-short","warning",`Indholdet mangler beskæringstillæg ved ${edgeNames[edge]}.`,
              `Lad indholdet nå ${profile.bleedMm} mm ud over sidens beskæringskant.`,elementId,{...marker,edge});
          }
        }
      }
      const status=issues.some(issue=>issue.severity==="error")?"error":issues.length?"warning":"pass";
      return {id,index,name,side,zones,status,issues,placements};
    });
    if (!reports.length) {
      counts.error++;
      allIssues.push({code:"no-pages",severity:"error",message:"Dokumentet har ingen sider.",
        action:"Tilføj en side, før dokumentet eksporteres.",pageId:null,elementId:null,marker:null});
    }
    const status=counts.error?"error":counts.warning?"warning":"pass";
    return {schemaVersion:1,profile,status,counts,pages:reports,issues:allIssues};
  }

  const api=Object.freeze({profiles,normalizeProfile,placement,analyze});
  if (typeof module!=="undefined"&&module.exports) module.exports=api;
  if (typeof window!=="undefined") window.PrintPreflight=api;
}());
