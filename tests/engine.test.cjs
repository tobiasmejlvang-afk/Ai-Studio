const test = require('node:test');
const assert = require('node:assert/strict');
const Pixels = require('../pixels.js');

const width = 128;
const height = 88;

function raster(pixel) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.set(pixel(x, y), (y * width + x) * 4);
  }
  return data;
}

function at(data, x, y) {
  const index = (y * width + x) * 4;
  return [...data.subarray(index, index + 4)];
}

test('sample histogram, channel clipping and sky proposal come from real pixels', () => {
  const data = raster((x, y) => y < 36 ? [150 + x / 3, 210, 254, 255] : [44, 58, 46, 255]);
  const result = Pixels.analyze(data, width, height);
  assert.equal(result.hist.reduce((sum, bin) => sum + bin), width * height);
  assert.equal(result.channelClipping.blue, width * 36);
  assert.equal(result.highlights, 36 / height);
  const sky = result.suggestions.find(suggestion => suggestion.id === 'sky');
  assert.ok(sky?.uncertain);
  const edited = Pixels.adjust(data, width, height, sky.patch);
  assert.ok(at(edited, 54, 18)[1] < at(data, 54, 18)[1]);
  assert.deepEqual(at(edited, 54, 70), at(data, 54, 70));
});

test('brush produces bit-identical pixels beyond its support', () => {
  const data = raster((x, y) => [78 + x % 9, 108 + y % 9, 138, 255]);
  const state = { masks: [{ type: 'brush', strength: 100, feather: 30, adjustment: { exposure: .85 }, points: [{ x: .6, y: .25, r: .13 }] }] };
  const edited = Pixels.adjust(data, width, height, state);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (Math.hypot(x + .5 - .6 * width, y + .5 - .25 * height) >= .13 * height) {
        assert.deepEqual(at(edited, x, y), at(data, x, y));
      }
    }
  }
  assert.ok(at(edited, 76, 22)[1] > at(data, 76, 22)[1]);
});

test('cutout tests fine strands, partial alpha, white details and sequential restore', () => {
  const data = raster((x, y) => {
    if (x > 64 && y > 24 && y < 63) return [(x % 3) ? 128 : 226, 108, 72, x > 90 ? 113 : 255];
    if (x > 45 && x < 63 && y > 34 && y < 50) return [255, 255, 255, 255];
    return y > 30 && y < 53 ? [255, 255, 255, 255] : [245, 246, 245, 255];
  });
  const mask = {
    type: 'cutout', strength: 100, feather: 45, refine: 60,
    points: [{ x: .2, y: .5, r: .44 }, { x: .285, y: .5, r: .045, erase: true, move: true }],
  };
  const edited = Pixels.adjust(data, width, height, { masks: [mask] });
  assert.equal(at(edited, 21, 43)[3], 0);
  assert.equal(at(edited, 36, 43)[3], 255);
  assert.equal(at(edited, 51, 42)[3] > 0, true);
  assert.deepEqual(at(edited, 96, 42), at(data, 96, 42));
  assert.equal(at(edited, 96, 42)[3], 113);
  assert.ok(edited.some((value, i) => i % 4 === 3 && value > 0 && value < 113));
  for (let i = 0; i < data.length; i++) if (i % 4 !== 3) assert.equal(edited[i], data[i]);
  mask.points.push({ x: .285, y: .5, r: .045, move: true });
  assert.equal(at(Pixels.adjust(data, width, height, { masks: [mask] }), 36, 43)[3], 0);
});

test('cast estimate and opacity-aware histograms react to source data', () => {
  const data = raster((x, y) => x < 25 ? [255, 255, 255, 0] : [125, 108, 74 + (y % 3), 255]);
  const metrics = Pixels.analyze(data, width, height);
  assert.equal(metrics.hist.reduce((sum, item) => sum + item), (width - 25) * height);
  assert.equal(metrics.highlights, 0);
  assert.ok(metrics.cast.warmth > 25);
  assert.ok(metrics.suggestions.find(item => item.id === 'cast')?.patch.warmth < 0);
});

test('sharpness and possible horizontal edge are computed from pixel geometry', () => {
  const edge = raster((x, y) => y < 31 + x * .14 ? [190, 195, 199, 255] : [38, 40, 39, 255]);
  const crisp = raster((x, y) => [(x + y) % 2 ? 185 : 65, 110, 82, 255]);
  const soft = raster(() => [125, 110, 82, 255]);
  const result = Pixels.analyze(edge, width, height);
  assert.ok(result.horizon);
  assert.ok(Math.abs(result.horizon.angle - 8) <= 2.25);
  assert.ok(result.suggestions.find(item => item.id === 'horizon')?.uncertain);
  assert.ok(Pixels.analyze(crisp, width, height).sharpness > Pixels.analyze(soft, width, height).sharpness);
});

test('perceptual hash compares full 64-bit patterns', () => {
  const arranged = raster((x, y) => [x * 2, y * 2, x * 2, 255]);
  const a = Pixels.analyze(arranged, width, height).hash;
  assert.equal(Pixels.hashDistance(a, a), 0);
  assert.equal(Pixels.hashDistance('0000000000000000', 'ffffffffffffffff'), 64);
  assert.equal(Pixels.hashDistance('bad', a), Infinity);
});
