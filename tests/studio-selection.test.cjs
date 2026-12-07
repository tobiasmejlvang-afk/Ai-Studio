'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {select} = require('../studio-selection.js');

function image(w,h,pixel) {
  const data = new Uint8ClampedArray(w*h*4);
  for (let y=0; y<h; y++) for (let x=0; x<w; x++) data.set(pixel(x,y), (y*w+x)*4);
  return {width:w,height:h,data};
}
function mask(w,h,inside) {
  return Uint8Array.from({length:w*h}, (_,i) => inside(i%w, Math.floor(i/w)) ? 255 : 0);
}
function overlap(result, truth) {
  let both=0, either=0;
  for (let i=0;i<truth.length;i++) {
    const a=result[i]>=128, b=truth[i]>0;
    both+=Number(a&&b);
    either+=Number(a||b);
  }
  return both/either;
}
function assertSubject(result, expected, minimum) {
  assert.equal(result.found,true);
  assert.equal(result.mask.length,expected.length);
  assert.ok(result.confidence > 0 && result.confidence <= 1);
  const score=overlap(result.mask,expected);
  assert.ok(score>=minimum, 'Intersection over union was '+score+' (required '+minimum+')');
}

test('Auto finds an off-centre two-colour subject over a textured gradient', () => {
  const w=182,h=115;
  const subject=(x,y) => ((x-137)/30)**2+((y-42)/24)**2<=1;
  const im=image(w,h,(x,y) => {
    if (subject(x,y)) return y<42 ? [183,72,41,255] : [114,31,32,255];
    const t=4*Math.sin(x*1.3+y*0.4);
    return [97+x*0.18+t,142+y*0.20+t,181+x*0.16+t,255];
  });
  assertSubject(select(im),mask(w,h,subject),0.97);
});

test('Auto chooses one large subject and a rough lasso can select the smaller one', () => {
  const w=140,h=90, large=(x,y) => (x-48)**2+(y-43)**2<27**2;
  const small=(x,y) => Math.abs(x-112)+Math.abs(y-57)<13;
  const im=image(w,h,(x,y)=>large(x,y)||small(x,y)?[43,128,58,255]:[181,196,192,255]);
  assertSubject(select(im),mask(w,h,large),0.98);
  const lasso=mask(w,h,(x,y)=>((x-111)/22)**2+((y-57)/19)**2<=1);
  const result=select(im,lasso);
  assertSubject(result,mask(w,h,small),0.98);
  for (let i=0;i<lasso.length;i++) if (!lasso[i]) assert.equal(result.mask[i],0);
});

test('Subject mask preserves an enclosed background hole and a thin extension', () => {
  const w=102,h=80;
  const subject=(x,y)=>{
    const r=(x-44)**2+(y-39)**2;
    return (r<27**2 && r>13**2) || (x>=69 && x<=92 && y>=38 && y<=40);
  };
  const im=image(w,h,(x,y)=>subject(x,y)?[220,131,68,255]:[63,76,90,255]);
  const r=select(im);
  assertSubject(r,mask(w,h,subject),0.99);
  assert.equal(r.mask[39*w+44],0);
  assert.equal(r.mask[39*w+92],255);
});

test('Auto respects alpha and ignores arbitrary RGB hidden in transparent pixels', () => {
  const w=80,h=75, subject=(x,y)=>x>=21 && x<55 && y>=8 && y<45;
  const im=image(w,h,(x,y)=>subject(x,y)?[0,0,0,160]:[x*23%256,y*9%256,x*y%256,0]);
  const before=Buffer.from(im.data);
  const r=select(im);
  assertSubject(r,mask(w,h,subject),0.99);
  assert.ok(Buffer.from(im.data).equals(before),'source colour and alpha were changed');
});

test('Blank, gently noisy, fully transparent and empty guides yield no subject', () => {
  const frames=[
    image(60,48,()=>[137,142,157,255]),
    image(60,48,(x,y)=>[100+(x*y)%4,109+(x+y)%3,120,255]),
    image(60,48,(x,y)=>[x+60,76,y,0])
  ];
  for (const im of frames) {
    for (const guide of [null,new Uint8Array(im.width*im.height),mask(im.width,im.height,(x,y)=>x>8&&x<34&&y>6&&y<39)]) {
      const result=select(im,guide);
      assert.equal(result.found,false);
      assert.ok(result.mask.every(a=>a===0));
    }
  }
});

test('A lasso stays a hard limit even if it crosses the detected foreground', () => {
  const w=116,h=80, subject=(x,y)=>((x-56)/38)**2+((y-40)/22)**2<1;
  const im=image(w,h,(x,y)=>subject(x,y)?[85,131,219,255]:[186,170,154,255]);
  const guide=mask(w,h,(x,y)=>x>=6&&x<86&&y>7&&y<73);
  const r=select(im,guide);
  assert.equal(r.found,true);
  assert.equal(r.mask[40*w+88],0);
  assert.equal(r.mask[40*w+55],255);
});

test('Tiny or malformed inputs are handled explicitly',()=>{
  assert.equal(select(image(1,1,()=>[0,0,0,255])).found,false);
  assert.throws(()=>select({width:10,height:2,data:[]}),RangeError);
  assert.throws(()=>select(image(10,10,()=>[0,0,0,255]),new Uint8Array(9)),RangeError);
});
