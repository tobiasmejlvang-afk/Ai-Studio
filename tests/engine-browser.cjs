const assert = require('node:assert/strict');
const { writeFile } = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require(process.env.GLASSLINE_PLAYWRIGHT || 'playwright');

const server = http.createServer((request, response) => {
  if (request.url === '/') {
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end('<!doctype html><meta charset=utf-8><title>Bisse’s Ai Studio · Pixeltest</title><script src="/pixels.js"></script><script src="/engine.js"></script>');
    return;
  }
  if (['/pixels.js', '/engine.js', '/worker.js'].includes(request.url)) {
    response.setHeader('content-type', 'text/javascript; charset=utf-8');
    createReadStream(path.join(__dirname, '..', request.url.slice(1))).pipe(response);
    return;
  }
  if (request.url === '/nordkysten-demo.svg') {
    response.setHeader('content-type', 'image/svg+xml');
    const stream = createReadStream(path.join(__dirname, '..', 'assets', 'nordkysten-demo.svg'));
    stream.on('error', () => response.end());
    stream.pipe(response);
    return;
  }
  response.writeHead(404).end();
});

async function main() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ ...(process.env.GLASSLINE_BROWSER ? { executablePath: process.env.GLASSLINE_BROWSER } : { channel: 'msedge' }), headless: true });
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const evidence = await page.evaluate(async () => {
      const observed = {};
      const make = (width, height) => {
        const canvas = new OffscreenCanvas(width, height);
        return { canvas, ctx: canvas.getContext('2d', { willReadFrequently: true }) };
      };
      const { canvas, ctx } = make(160, 96);
      for (const [x, y, color] of [[0, 0, 'red'], [80, 0, 'lime'], [0, 48, 'blue'], [80, 48, 'yellow']]) {
        ctx.fillStyle = color;
        ctx.fillRect(x, y, 80, 48);
      }
      const originalEncoded = await canvas.convertToBlob({ type: 'image/jpeg', quality: .97 });
      // EXIF orientation 6 plus capture date and deliberately artificial coordinates.
      const header = new Uint8Array(150), v = new DataView(header.buffer), base = 10;
      const text = new TextEncoder();
      const u16 = (offset, number) => v.setUint16(base + offset, number, true);
      const u32 = (offset, number) => v.setUint32(base + offset, number, true);
      const entry = (offset, tag, type, count, value) => {
        u16(offset, tag); u16(offset + 2, type); u32(offset + 4, count); u32(offset + 8, value);
      };
      header.set([255, 225], 0);
      v.setUint16(2, header.length - 2);
      header.set(text.encode('Exif\0\0II'), 4);
      u16(2, 42); u32(4, 8); u16(8, 3);
      entry(10, 274, 3, 1, 6);
      entry(22, 306, 2, 20, 50);
      entry(34, 0x8825, 4, 1, 70);
      header.set(text.encode('2026:12:06 10:11:12'), base + 50);
      u16(70, 2);
      entry(72, 1, 2, 2, 78);
      entry(84, 2, 5, 3, 104);
      [55, 1, 30, 1, 0, 1].forEach((value, i) => u32(104 + i * 4, value));
      const original = new Blob([originalEncoded.slice(0, 2), header, originalEncoded.slice(2)], { type: 'image/jpeg' });
      const info = await Optics.inspect(original);
      observed.original = { width: info.width, height: info.height, orientation: info.metadata.orientation, gps: info.metadata.hasGPS, date: info.metadata.date };
      const exported = await Optics.render(original, {}, { maxSide: 0, format: 'image/jpeg' });
      const exportedMeta = await Optics.metadata(exported.blob);
      const editedImage = await createImageBitmap(exported.blob);
      const decoded = make(editedImage.width, editedImage.height);
      decoded.ctx.drawImage(editedImage, 0, 0);
      const blue = Array.from(decoded.ctx.getImageData(10, 10, 1, 1).data);
      observed.jpeg = { width: editedImage.width, height: editedImage.height, orientation: exportedMeta.orientation, gps: exportedMeta.hasGPS, date: exportedMeta.date, blue };
      const withDate = await Optics.render(original, {}, { format: 'image/jpeg', keepMetadata: true });
      observed.withDate = await Optics.metadata(withDate.blob);
      const geometry = { crop: { x: .2, y: .1, w: .65, h: .75 }, rotate: 7, perspective: 12, exposure: .4 };
      const [before, after, proof] = await Promise.all([
        Optics.render(original, geometry, { original: true }), Optics.render(original, geometry), Optics.proof(original, geometry, { maxSide: 200 }),
      ]);
      observed.comparison = { before: [before.width, before.height], after: [after.width, after.height], proof: [proof.width, proof.height] };
      observed.point = Optics.sourcePoint(.5, .5, { crop: { x: .2, y: .2, w: .6, h: .6 }, rotate: 15 }, 100, 160);
      const profile = make(125, 86);
      profile.ctx.fillStyle = 'rgba(230,110,60,.5)';
      profile.ctx.fillRect(20, 20, 95, 55);
      profile.ctx.fillStyle = 'rgba(241,201,146,.92)';
      for (let i = 0; i < 13; i++) profile.ctx.fillRect(85 + i * 2, 12 + i, 1, 16);
      profile.ctx.fillStyle = 'white';
      profile.ctx.font = 'bold 14px sans-serif';
      profile.ctx.fillText('A', 64, 46);
      const png = await profile.canvas.convertToBlob();
      const cutoutState = { masks: [{ id: 'm1', name: 'Frilægning', type: 'cutout', feather: 30, refine: 60, points: [{ x: .438, y: .5, r: .13 }] }] };
      const result = await Optics.render(png, cutoutState, { maxSide: 0, format: 'image/png' });
      const reopened = await createImageBitmap(result.blob);
      const res = make(reopened.width, reopened.height);
      res.ctx.drawImage(reopened, 0, 0);
      const get = (x, y) => Array.from(res.ctx.getImageData(x, y, 1, 1).data);
      observed.png = { width: reopened.width, height: reopened.height, transparent: get(2, 2)[3], hole: get(54, 43)[3], partial: get(94, 63)[3], strand: get(109, 26)[3] };

      // Reconstruct a deliberately invisible white A against an identical white field.
      // The brush placement supplies the form and does not key out white pixels.
      const lettering = make(52, 52);
      lettering.ctx.fillStyle = '#fff';
      lettering.ctx.fillRect(0, 0, 52, 52);
      const stroke = (points) => points.map(([x, y], i) => ({ x: x / 52, y: y / 52, r: .045, erase: true, move: i === 0 }));
      const restoreWhite = { masks: [{ type: 'cutout', feather: 26, points: [
        ...[.25, .75].flatMap(y => [.25, .75].map(x => ({ x, y, r: .6, move: true }))),
        ...stroke([[12, 41], [26, 10], [39, 41]]),
        ...stroke([[17, 29], [34, 29]]),
      ] }] };
      const remade = await Optics.render(await lettering.canvas.convertToBlob(), restoreWhite, { maxSide: 0 });
      const letteringBitmap = await createImageBitmap(remade.blob);
      const reopenedLetter = make(52, 52);
      reopenedLetter.ctx.drawImage(letteringBitmap, 0, 0);
      observed.white = {
        sameToneOutside: reopenedLetter.ctx.getImageData(7, 18, 1, 1).data[3],
        corner: reopenedLetter.ctx.getImageData(0, 0, 1, 1).data[3],
        restored: Array.from(reopenedLetter.ctx.getImageData(25, 28, 1, 1).data),
      };

      const contact = make(936, 568);
      const c = contact.ctx;
      c.fillStyle = '#171a1b';
      c.fillRect(0, 0, 936, 568);
      c.fillStyle = '#f1efeb';
      c.font = '32px Georgia';
      c.fillText('Frilægning · genåbnet PNG', 35, 57);
      c.fillStyle = '#bab5af';
      c.font = '15px system-ui';
      c.fillText('Syntetisk testbillede · pensel og kantforfining · 3× visning', 36, 82);
      for (const [x, background, label] of [[35, '#f4f1ec', 'Lys baggrund'], [489, '#27292c', 'Mørk baggrund']]) {
        c.fillStyle = '#dad6d0';
        c.fillText(label, x, 129);
        c.fillStyle = background;
        c.fillRect(x, 146, 412, 270);
        c.imageSmoothingEnabled = false;
        c.drawImage(reopened, x + 17, 152, 375, 258);
        c.fillStyle = background;
        c.fillRect(x, 438, 98, 97);
        c.drawImage(letteringBitmap, x + 10, 448, 78, 78);
        c.fillStyle = '#dad6d0';
        c.fillText('Hvidt bogstav med manuel gendannelse', x + 117, 480);
        c.fillText('Masken afgrænser bogstavets form.', x + 117, 504);
      }
      const webp = await Optics.render(png, {}, { maxSide: 90, format: 'image/webp' });
      const readWebp = await Optics.inspect(webp.blob);
      observed.webp = { width: readWebp.width, height: readWebp.height, type: webp.blob.type };
      const paused = new AbortController();
      const promise = Optics.render(png, cutoutState, { signal: paused.signal });
      paused.abort();
      try { await promise; } catch (error) { observed.abort = error.name; }
      const downloads = [proof.blob, result.blob, await contact.canvas.convertToBlob()];
      const source = new Image();
      source.src = '/nordkysten-demo.svg';
      await source.decode();
      const demoCanvas = new OffscreenCanvas(source.naturalWidth, source.naturalHeight);
      demoCanvas.getContext('2d').drawImage(source, 0, 0);
      const coast = await demoCanvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
      const demo = await Optics.inspect(coast);
      observed.demo = { dimensions: [demo.width, demo.height], sky: demo.sky, luma: demo.luma, highlights: demo.highlights, suggestions: demo.suggestions.map(item => item.id) };
      const sky = demo.suggestions.find(suggestion => suggestion.id === 'sky');
      if (sky) downloads.push((await Optics.proof(coast, sky.patch, { maxSide: 710 })).blob);
      observed.assets = await Promise.all(downloads.map(blob => new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      })));
      return observed;
    });
    const { assets, ...findings } = evidence;
    assert.deepEqual(findings.original, { width: 96, height: 160, orientation: 6, gps: true, date: '2026:12:06 10:11:12' });
    assert.deepEqual([findings.jpeg.width, findings.jpeg.height, findings.jpeg.orientation, findings.jpeg.gps, findings.jpeg.date], [96, 160, 1, false, null]);
    assert.ok(findings.jpeg.blue[2] > 240 && findings.jpeg.blue[0] < 15);
    assert.equal(findings.withDate.date, '2026:12:06 10:11:12');
    assert.equal(findings.withDate.hasGPS, false);
    assert.deepEqual(findings.comparison.before, findings.comparison.after);
    assert.equal(findings.comparison.proof[0], findings.comparison.before[0] * 2 + 2);
    assert.deepEqual(findings.point, { x: .5, y: .5 });
    assert.equal(findings.png.transparent, 0);
    assert.equal(findings.png.hole, 0);
    assert.ok(findings.png.partial > 120 && findings.png.partial < 140);
    assert.ok(findings.png.strand > 200 && findings.png.strand < 255);
    assert.equal(findings.white.sameToneOutside, 0);
    assert.equal(findings.white.corner, 0);
    assert.deepEqual(findings.white.restored, [255, 255, 255, 255]);
    assert.deepEqual(findings.webp, { width: 90, height: 62, type: 'image/webp' });
    assert.equal(findings.abort, 'AbortError');
    assert.deepEqual(findings.demo.dimensions, [1536, 1024]);
    if (process.env.GLASSLINE_QA_OUTPUT) {
      const folder = process.env.GLASSLINE_QA_OUTPUT;
      await Promise.all([
        writeFile(path.join(folder, 'syntetisk-godkendelse.png'), Buffer.from(assets[0], 'base64')),
        writeFile(path.join(folder, 'syntetisk-frilaegning.png'), Buffer.from(assets[1], 'base64')),
        writeFile(path.join(folder, 'frilaegning-kontaktark.png'), Buffer.from(assets[2], 'base64')),
        assets[3] && writeFile(path.join(folder, 'godkendelse-kyst.png'), Buffer.from(assets[3], 'base64')),
        writeFile(path.join(folder, 'pixeltest.json'), JSON.stringify(findings, null, 2)),
      ]);
    }
    console.log(JSON.stringify(findings, null, 2));
  } finally {
    await browser?.close();
    server.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
