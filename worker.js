'use strict';

importScripts('pixels.js', 'engine.js');

self.onmessage = async function (event) {
  const { action, blob, state, options } = event.data;
  try {
    const result = await self.Optics.localOperations[action](blob, state, options);
    self.postMessage({ ok: true, result });
  } catch (error) {
    self.postMessage({ ok: false, error: error.message || 'Billedprocessen mislykkedes.' });
  }
};
