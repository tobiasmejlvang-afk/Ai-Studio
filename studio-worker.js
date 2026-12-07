/* The preview, its lighting estimate and its selection stay on this device. */
'use strict';
importScripts('studio-selection.js', 'studio-retouch.js');

let source, plan, region;
let selectionModuleLoaded = false;
self.onmessage = async ({data: job}) => {
  const send = (result, buffers = []) => self.postMessage({id: job.id, result}, buffers);
  try {
    switch (job.type) {
      case 'init':
        source = job.image;
        plan = null;
        region = null;
        return send(true);
      case 'select': {
        if (!selectionModuleLoaded) {
          try { importScripts('studio-neural.js'); } catch {}
          selectionModuleLoaded = true;
        }
        const result = self.StudioNeural
          ? await self.StudioNeural.select(source, job.mask)
          : {...self.StudioSelection.select(source, job.mask), method: 'edges'};
        return send(result, [result.mask.buffer]);
      }
      case 'analyze':
        region = job.mask;
        plan = self.StudioRetouch.analyze(source, {mode: job.mode, mask: region});
        if (!plan.detected) return send({detected: false});
        // Use exactly the same strength and reconstruction as the final render.
        break;
      case 'preview':
        if (!plan?.detected) return send({detected: false});
        break;
      case 'repairMask': {
        if (!plan?.detected) throw Error('Analysér refleksionen igen.');
        const mask = self.StudioRetouch.repairMask(plan);
        return send({mask}, [mask.buffer]);
      }
      case 'apply': {
        if (!plan?.detected) throw Error('Analysér området igen.');
        const result = self.StudioRetouch.apply(job.image, plan, {strength: job.strength, mask: job.mask});
        return send({pixels: result.data}, [result.data.buffer]);
      }
      default:
        throw Error('Ukendt billedhandling.');
    }
    const result = self.StudioRetouch.apply(source, plan, {strength: job.strength, mask: region});
    return send({detected: true, coverage: plan.coverage, pixels: result.data}, [result.data.buffer]);
  } catch (error) {
    self.postMessage({id: job.id, error: error.message || 'Billedbehandlingen mislykkedes.'});
  }
};
