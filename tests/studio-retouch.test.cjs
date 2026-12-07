'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const tools = require('../studio-retouch.js');

function picture(width, height, pixel) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const color = pixel(x, y);
      data.set([color[0], color[1], color[2], color[3] ?? 255], 4 * (y * width + x));
    }
  }
  return {width, height, data};
}
function channels(image, x, y) {
  const i = 4 * (y * image.width + x);
  return Array.from(image.data.slice(i, i + 4));
}
function distance(a, b) { return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]); }
const base = (x, y) => {
  const texture = 4 * Math.sin(x * 1.1 + y * 0.24) + 2 * Math.cos(y * 1.3);
  return [173 + texture, 132 + texture, 83 + texture];
};
const shadowScene = picture(92, 64, (x, y) => {
  const shade = x > 17 && x < 60 && y > 11 && y < 51 ? 0.54 : 1;
  return base(x, y).map((value, c) => value * (c === 2 && shade < 1 ? 0.59 : shade));
});
const glareScene = picture(92, 64, (x, y) => {
  const veil = Math.min(0.92, Math.max(0, 1 - ((x - 48) / 22) ** 2 - ((y - 29) / 16) ** 2));
  return base(x, y).map(value => value * (1 - veil) + 255 * veil);
});

test('cast shadow on a textured substrate is lifted towards the true material color', () => {
  const plan = tools.analyze(shadowScene, {mode: 'shadow'});
  assert.ok(plan.detected && plan.confidence > 0.4 && plan.coverage < 0.55);
  const out = tools.apply(shadowScene, plan);
  const before = channels(shadowScene, 38, 29), after = channels(out, 38, 29), truth = base(38, 29);
  assert.ok(distance(after, truth) < 0.38 * distance(before, truth));
  assert.deepEqual(channels(out, 3, 3), channels(shadowScene, 3, 3));
  assert.equal(after[3], 255);
});

test('reflection fit reduces a graduated white veil on a colored surface', () => {
  const plan = tools.analyze(glareScene, {mode: 'reflection'});
  assert.ok(plan.detected && plan.coverage < 0.4);
  const out = tools.apply(glareScene, plan);
  for (const [x, y] of [[48, 29], [37, 25], [56, 32]]) {
    const truth = base(x, y);
    assert.ok(distance(channels(out, x, y), truth) < 0.52 * distance(channels(glareScene, x, y), truth));
  }
  assert.deepEqual(channels(out, 6, 6), channels(glareScene, 6, 6));
});

test('neutral highlight surrounded by a darker surface can be corrected', () => {
  const frame = picture(70, 50, (x, y) => Math.hypot(x - 30, y - 22) < 7 ? [249, 249, 249] : [156, 156, 156]);
  const plan = tools.analyze(frame, {mode:'reflection'});
  assert.ok(plan.detected);
  assert.ok(channels(tools.apply(frame, plan), 30, 22)[0] < 184);
});

test('a flat image, including a white sheet, has no inferred defect', () => {
  for (const rgb of [[255, 255, 255], [115, 87, 56], [20, 20, 20]]) {
    const uniform = picture(35, 26, () => rgb);
    for (const mode of ['shadow', 'reflection']) {
      const plan = tools.analyze(uniform, {mode});
      assert.equal(plan.detected, false);
      assert.deepEqual(tools.apply(uniform, plan).data, uniform.data);
    }
  }
});
test('dark lettering and surrounding white page are preserved', () => {
  const page = picture(90, 55, (x, y) => x > 32 && x < 41 && y > 12 && y < 40 ? [8, 8, 8] : [252, 252, 252]);
  for (const mode of ['shadow', 'reflection']) assert.equal(tools.analyze(page, {mode}).detected, false);
});
test('normal boundaries between differently colored materials are preserved', () => {
  const frame = picture(80, 64, (x, y) => Math.hypot(x - 39, y - 30) < 16 ? [42, 65, 105] : [209, 154, 57]);
  for (const mode of ['shadow', 'reflection']) {
    const out = tools.apply(frame, tools.analyze(frame, {mode}));
    assert.deepEqual(channels(out, 39, 30), channels(frame, 39, 30));
    assert.deepEqual(channels(out, 6, 6), channels(frame, 6, 6));
  }
});
test('a lasso constrains output exactly and can use unselected reference material', () => {
  const mask = new Uint8Array(92 * 64);
  for (let y = 23; y < 34; y++) mask.fill(255, y * 92 + 30, y * 92 + 43);
  const plan = tools.analyze(shadowScene, {mode:'shadow', mask});
  assert.ok(plan.detected && plan.coverage > 0.9);
  const out = tools.apply(shadowScene, plan, {mask});
  for (let p = 0; p < mask.length; p++) {
    if (!mask[p]) assert.deepEqual(out.data.slice(4*p, 4*p+4), shadowScene.data.slice(4*p, 4*p+4));
  }
  assert.ok(channels(out, 36, 28)[0] > channels(shadowScene, 36, 28)[0] + 40);
});
test('half strength interpolates the correction, full alpha and source bytes survive', () => {
  const copy = new Uint8ClampedArray(glareScene.data);
  const plan = tools.analyze(glareScene, {mode:'reflection'});
  const full = tools.apply(glareScene, plan), half = tools.apply(glareScene, plan, {strength:0.5});
  for (let i = 0; i < copy.length; i++) {
    assert.ok(Math.abs(half.data[i] - (full.data[i] + copy[i]) / 2) <= 1);
    if (i % 4 === 3) assert.equal(full.data[i], copy[i]);
  }
  assert.deepEqual(copy, glareScene.data);
  assert.deepEqual(tools.apply(glareScene, plan, {strength:0}).data, copy);
});
test('applying a reduced plan respects the full-resolution mask and alpha edge', () => {
  const small = tools.sample(shadowScene, undefined, 42);
  const plan = structuredClone(tools.analyze(small.image, {mode:'shadow'}));
  const frame = {width:92, height:64, data:shadowScene.data.slice()};
  frame.data[(26*92+31)*4+3] = 0;
  const mask = new Uint8Array(92 * 64);
  for (let y = 22; y < 32; y++) mask.fill(255, y * 92 + 29, y * 92 + 38);
  const target = new Uint8ClampedArray(frame.data.length);
  const out = tools.apply(frame, plan, {mask, target});
  assert.equal(out.data, target);
  assert.deepEqual(channels(out, 31, 26), channels(frame, 31, 26));
  assert.deepEqual(channels(out, 28, 27), channels(frame, 28, 27));
  assert.ok(channels(out, 32, 27)[0] > channels(frame, 32, 27)[0] + 40);
});
test('premultiplied reduction avoids hidden RGB and rejects inconsistent input', () => {
  const frame = picture(2, 2, (x, y) => x === y ? [10, 60, 200, 255] : [255, 0, 0, 0]);
  assert.deepEqual(channels(tools.sample(frame, undefined, 1).image, 0, 0), [10, 60, 200, 128]);
  assert.throws(() => tools.analyze(frame, {mode:'shadow', mask:new Uint8Array(3)}), RangeError);
  assert.throws(() => tools.analyze(frame, {mode:'unknown'}), RangeError);
  const masked = tools.analyze(frame, {mode:'reflection', mask:new Uint8Array(4)});
  assert.equal(masked.detected, false);
});
test('auto-model mask covers the actual correction and obeys selection and transparency', () => {
  const image = {...glareScene, data:glareScene.data.slice()};
  const region = new Uint8Array(92*64);
  for (let y=20; y<35; y++) region.fill(255,y*92+40,y*92+54);
  image.data[4*(29*92+46)+3] = 0;
  region[29*92+47] = 64;
  const plan=tools.analyze(image, {mode:'reflection',mask:region});
  const mask=tools.repairMask(plan);
  assert.ok(mask instanceof Uint8ClampedArray);
  assert.equal(mask.length, plan.width*plan.height);
  assert.ok(mask[29*92+48] > 200);
  assert.equal(mask[29*92+46],0);
  assert.ok(mask[29*92+47]<=64);
  for(let p=0; p<region.length; p++) if(!region[p]) assert.equal(mask[p],0);
  assert.ok(tools.repairMask({...plan,detected:false}).every(v=>v===0));
});
test('alternating high-frequency grain cannot by itself trigger shadow removal', () => {
  const grain=picture(64,64,(x,y)=>(x+y)%2 ? [147,117,87] : [98,78,58]);
  assert.equal(tools.analyze(grain,{mode:'shadow'}).detected,false);
});
test('hard white print on a saturated surface is preserved without a reflection gradient', () => {
  const printed=picture(88,60,(x,y)=>x>26 && x<45 && y>21 && y<38 ? [248,248,248] : [43,85,144]);
  const plan=tools.analyze(printed,{mode:'reflection'});
  const result=tools.apply(printed,plan);
  for(let y=23; y<37; y++) for(let x=28; x<44; x++)
    assert.deepEqual(channels(result,x,y),channels(printed,x,y));
});
test('only the unscoped reflection model mask adds a bounded fringe, retaining alpha', () => {
  const width=200,height=160, count=width*height;
  const guide=new Uint8ClampedArray(count*4).fill(255),deltas=new Int16Array(count*3);
  for(let y=75;y<=85;y++) for(let x=98;x<=110;x++) deltas[3*(y*width+x)]=-1600;
  guide[4*(80*width+114)+3]=71;
  guide[4*(80*width+115)+3]=0;
  const plan={width,height,guide,deltas,detected:true,mode:'reflection'};
  const mask=tools.repairMask(plan);
  assert.equal(mask[80*width+114],71);
  assert.equal(mask[80*width+115],0);
  assert.equal(mask[80*width+120],0);
  assert.ok(mask[80*width+116]>0);
  assert.equal(tools.repairMask({...plan,region:new Uint8Array(count).fill(255)})[80*width+114],0);
  assert.equal(tools.repairMask({...plan,mode:'shadow'})[80*width+114],0);
});
