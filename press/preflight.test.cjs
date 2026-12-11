"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const {profiles,normalizeProfile,placement,analyze} = require("./preflight.js");

const source = {id:"photo",widthPx:2000,heightPx:1000};
const defaultImage = {id:"image",type:"image",sourceId:"photo",xMm:15,yMm:20,widthMm:100,heightMm:100};
const text = {id:"text",type:"text",xMm:10,yMm:15,widthMm:35,heightMm:10,fontSizePt:9};
const page = (elements,options={})=>({id:"page",name:"Omslag",elements,...options});
const almost = (result,expected)=>assert.ok(Math.abs(result-expected)<1e-8,`${result} ≠ ${expected}`);

test("A4, bog og egne profiler validerer mål i mm",()=>{
  assert.equal(profiles.a4.trimWidthMm,210);
  assert.equal(profiles.a5.trimHeightMm,210);
  assert.equal(normalizeProfile("a5").facingPages,true);
  assert.equal(normalizeProfile({...profiles.a4,id:"custom",trimWidthMm:119,trimHeightMm:200,colorMode:"rgb"}).colorMode,"srgb");
  assert.throws(()=>normalizeProfile({...profiles.a4,minimumPpi:400}),/Minimumsopløsningen/);
  assert.throws(()=>normalizeProfile({...profiles.a4,safeMm:150}),/for lille/);
  assert.throws(()=>normalizeProfile("ukendt"),/kendt trykprofil/);
});

test("Trykprofilens talfejl navngiver felter og enheder på dansk",()=>{
  assert.throws(()=>normalizeProfile({...profiles.a4,trimWidthMm:5}),/Færdig bredde.*mm/);
  assert.throws(()=>normalizeProfile({...profiles.a4,targetPpi:0}),/Målopløsning.*ppi/);
  assert.throws(()=>normalizeProfile({...profiles.a4,minimumTextPt:150}),/Mindste skriftstørrelse.*pt/);
});

test("Dækkende udsnit regnes ud fra de pixler, der faktisk printes",()=>{
  const result=placement(defaultImage,source);
  assert.deepEqual(result.visibleCropPixels,{x:500,y:0,width:1000,height:1000});
  assert.deepEqual(result.draw,{x:15,y:20,width:100,height:100});
  almost(result.ppi,254);
  const cropped=placement({...defaultImage,crop:{x:.2,y:.1,width:.4,height:.5}},source);
  assert.deepEqual(cropped.sourceCropPixels,{x:400,y:100,width:800,height:500});
  assert.deepEqual(cropped.visibleCropPixels,{x:550,y:100,width:500,height:500});
  almost(cropped.ppi,127);
});

test("Indpas og stræk bruger den fysiske billedflade og respekterer akserne",()=>{
  const fit=placement({...defaultImage,fit:"contain"},source);
  assert.deepEqual(fit.draw,{x:15,y:45,width:100,height:50});
  almost(fit.ppi,508);
  const stretch=placement({...defaultImage,fit:"stretch"},source);
  almost(stretch.ppiX,508);
  almost(stretch.ppiY,254);
  almost(stretch.ppi,254);
});

test("Effektiv PPI bruger kildepixels og placering frem for filens tæthedsmærke",()=>{
  const smallImage={...source,widthPx:500,heightPx:500,dpi:1200,ppi:1200};
  almost(placement(defaultImage,smallImage).ppi,127);
  const report=analyze({assets:[smallImage],pages:[page([defaultImage])]});
  assert.equal(report.issues[0].code,"image-ppi-low");
  assert.match(report.issues[0].message,/127 PPI/);
});

test("Rotation påvirker placering ved trim uden at forringe PPI",()=>{
  const measured=placement({...defaultImage,rotationDeg:37},source);
  almost(measured.ppi,placement(defaultImage,source).ppi);
  const unrotated={...text,xMm:1,yMm:20,widthMm:20,heightMm:8};
  const first=analyze({pages:[page([unrotated])]});
  const rotated=analyze({pages:[page([{...unrotated,rotationDeg:90}])]});
  assert.equal(first.status,"warning");
  assert.equal(first.issues[0].code,"safe-margin");
  assert.equal(rotated.status,"pass");
  assert.equal(rotated.pages[0].placements[0].polygon.length,4);
});

test("EXIF-oplysning bytter kun akser, når orientering ikke er anvendt",()=>{
  const raw={...source,orientation:6,orientationApplied:false};
  const result=placement(defaultImage,raw);
  assert.deepEqual(result.sourceCropPixels,{x:0,y:0,width:1000,height:2000});
  assert.deepEqual(placement(defaultImage,{...raw,orientationApplied:true}).sourceCropPixels,
    {x:0,y:0,width:2000,height:1000});
});

test("Lave PPI, ugyldig beskæring og manglende kilde får særskilte fejl",()=>{
  const items=[
    {...defaultImage,id:"low",crop:{x:0,y:0,width:.25,height:.5}},
    {...defaultImage,id:"crop",crop:{x:1,y:0,width:1e-8,height:.5}},
    {...defaultImage,id:"missing",sourceId:"ukendt"},
    defaultImage,
  ];
  const report=analyze({assets:[source],pages:[page(items)]});
  assert.equal(report.status,"error");
  assert.deepEqual(report.counts,{error:3,warning:1,info:0});
  assert.deepEqual(report.issues.map(({code})=>code),["image-ppi-low","invalid-crop","missing-source","image-ppi-target"]);
  assert.equal(report.issues[0].marker.polygon.length,4);
});

test("Bogryggens indermargen skifter mellem lige og ulige sider",()=>{
  const tinyText={...text,widthMm:3,xMm:7};
  const first=page([tinyText],{id:"right"});
  const second=page([{...tinyText,xMm:138}],{id:"left"});
  const report=analyze({profile:"a5",pages:[first,second]});
  assert.deepEqual(report.pages.map(({side})=>side),["right","left"]);
  assert.equal(report.pages[0].zones.gutter.x,0);
  assert.equal(report.pages[1].zones.gutter.x,138);
  assert.deepEqual(report.issues.map(({code})=>code),["inner-margin","inner-margin"]);
  assert.ok(report.pages.every(({zones})=>zones.safeWithGutter.width===133));
});

test("Kanter viser manglende beskæringstillæg med præcise mm-markører",()=>{
  const short={id:"fill",type:"shape",xMm:-2,yMm:8,widthMm:40,heightMm:20,bleedEdges:["left"]};
  const issue=analyze({pages:[page([short])]}).issues[0];
  assert.equal(issue.code,"bleed-short");
  assert.deepEqual(issue.marker,{x:-3,y:8,width:3,height:20,edge:"left"});
  assert.equal(analyze({pages:[page([{...short,xMm:-4}])]}).status,"pass");
  const background={...short,role:"background",bleedEdges:"all",xMm:0,yMm:0,widthMm:210,heightMm:297};
  assert.equal(analyze({pages:[page([background])]}).counts.warning,4);
  assert.equal(analyze({pages:[page([{...background,xMm:-3,yMm:-3,widthMm:216,heightMm:303}])]}).status,"pass");
});

test("En roteret form uden sidens hjørne giver ingen falsk overlapning",()=>{
  const size=Math.sqrt(50);
  const diamond={id:"shape",type:"shape",xMm:-3-size/2,yMm:-3-size/2,widthMm:size,heightMm:size,rotationDeg:45};
  const report=analyze({pages:[page([diamond])]});
  assert.ok(report.issues.some(({code})=>code==="outside-page"));
});

test("Tekstfejl er adskilt fra valide blanke sider og skjulte elementer",()=>{
  const report=analyze({pages:[page([{...text,xMm:-1,fontSizePt:4,overflow:true},{...text,id:"hidden",hidden:true}])]});
  assert.deepEqual(report.issues.map(({code})=>code),["trim-critical","text-size","text-overflow"]);
  assert.equal(report.pages[0].placements.length,1);
  assert.equal(analyze({}).issues[0].code,"no-pages");
  assert.equal(analyze({pages:[page([])]}).status,"pass");
});

test("Trykkontrollen måler skrift i mm eller ældre pt og viser decimalkomma",()=>{
  const {fontSizePt: _legacy, ...layer}=text;
  const small={...layer,fontSizeMm:1};
  const mmWarning=analyze({pages:[page([small])]}).issues[0];
  assert.equal(mmWarning.code,"text-size");
  assert.match(mmWarning.message,/2,83 pt/);
  assert.equal(analyze({pages:[page([{...small,fontSizePt:12}])]}).issues[0].code,"text-size");
  assert.equal(analyze({pages:[page([{...text,fontSizePt:4}])]}).issues[0].code,"text-size");
  assert.equal(analyze({pages:[page([{...small,fontSizeMm:4}])]}).status,"pass");
});

test("En valgfri gengivelsesmåling markerer klippet tekst uden dobbeltfund",()=>{
  const input={pages:[page([text,{...text,id:"skjult",hidden:true},{...text,id:"tidligere-fejl",overflow:true}])]};
  const measured=[];
  const result=analyze(input,{textClips(element){measured.push(element.id);return true;}});
  assert.deepEqual(measured,[text.id]);
  assert.deepEqual(result.issues.map(({code})=>code),["text-clipped","text-overflow"]);
  const warning=result.issues[0];
  assert.equal(warning.severity,"warning");
  assert.equal(warning.elementId,text.id);
  assert.equal(warning.marker.polygon.length,4);
  assert.match(warning.action,/forkort teksten/);
  assert.equal(analyze({pages:[page([text])]}).status,"pass");
  assert.equal(analyze({pages:[page([text])]},{textClips:()=>false}).status,"pass");
});

test("Browser-globalen og Node udgiver deterministiske, serialiserbare rapporter",()=>{
  const browser={window:{}};
  vm.createContext(browser);
  vm.runInContext(fs.readFileSync(path.join(__dirname,"preflight.js"),"utf8"),browser);
  const input={profile:"a4",pages:[page([defaultImage,text])],assets:{photo:source}};
  const actual=browser.window.PrintPreflight.analyze(input);
  assert.equal(JSON.stringify(actual),JSON.stringify(analyze(input)));
  assert.equal(JSON.parse(JSON.stringify(actual)).schemaVersion,1);
});
