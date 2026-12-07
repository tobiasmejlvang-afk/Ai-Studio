(() => {
  'use strict';
  let lastPen = -Infinity;
  const surfaces = '#brush-surface,#local-generation-mask,canvas[data-p-canvas]';
  function record(event) {
    if (event.pointerType === 'pen' && event.target.closest(surfaces)) lastPen = performance.now();
  }
  document.addEventListener('pointerdown', event => {
    record(event);
    if (event.pointerType === 'touch' && event.target.closest(surfaces) && performance.now()-lastPen < 650) {
      event.preventDefault(); event.stopImmediatePropagation();
    }
  }, {capture:true, passive:false});
  document.addEventListener('pointermove', record, true);
  document.addEventListener('pointerup', record, true);
  window.BissePen = Object.freeze({scale(event) {
    if (event.pointerType !== 'pen' || !Number.isFinite(event.pressure) || event.pressure <= 0) return 1;
    return .35 + 1.3 * Math.min(1, Math.max(0,event.pressure));
  }});
})();
