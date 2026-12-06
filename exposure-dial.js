const inspector = document.getElementById("inspector");
const dialId = "exposure-dial";
const center = { x: 120, y: 101 };
const sweep = 135;
const divisions = 30;
const scaleFormat = new Intl.NumberFormat("da-DK", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const valueFormat = new Intl.NumberFormat("da-DK", { minimumFractionDigits: 1, maximumFractionDigits: 2 });

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function signed(value, format) {
  const sign = value < 0 ? "−" : value > 0 ? "+" : "";
  return `${sign}${format.format(Math.abs(value))}`;
}

function atRadius(angle, radius) {
  const radians = angle * Math.PI / 180;
  return {
    x: center.x + Math.sin(radians) * radius,
    y: center.y - Math.cos(radians) * radius,
  };
}

function scaleMarkup(min, max) {
  return Array.from({ length: divisions + 1 }, (_, index) => {
    const fraction = index / divisions;
    const angle = -sweep + fraction * sweep * 2;
    const major = index % 5 === 0;
    const outer = atRadius(angle, major ? 82 : 77);
    const inner = atRadius(angle, 70);
    const label = atRadius(angle, index === divisions / 2 ? 92 : 98);
    const tick = `<line class="exposure-wheel__tick${major ? " exposure-wheel__tick--major" : ""}" x1="${inner.x}" y1="${inner.y}" x2="${outer.x}" y2="${outer.y}"/>`;
    return major ? `${tick}<text x="${label.x}" y="${label.y}">${signed(min + fraction * (max - min), scaleFormat)}</text>` : tick;
  }).join("");
}

function addDial(range) {
  const min = Number(range.min);
  const max = Number(range.max);
  const step = Number(range.step);
  const dial = document.createElement("div");
  dial.id = dialId;
  dial.className = "exposure-wheel";
  dial.tabIndex = 0;
  dial.setAttribute("role", "slider");
  dial.setAttribute("aria-label", "Eksponeringsskive");
  dial.setAttribute("aria-valuemin", String(min));
  dial.setAttribute("aria-valuemax", String(max));
  dial.innerHTML = `
    <span class="exposure-wheel__metal" aria-hidden="true"></span>
    <svg viewBox="0 0 240 176" aria-hidden="true" focusable="false">
      ${scaleMarkup(min, max)}
      <line class="exposure-wheel__needle" x1="${center.x}" y1="51" x2="${center.x}" y2="64"/>
    </svg>
    <span class="exposure-wheel__reading" aria-hidden="true"><strong></strong><span>EV</span></span>`;
  range.closest(".range-row").before(dial);

  const ticks = Array.from(dial.querySelectorAll(".exposure-wheel__tick"));
  const valueReadout = dial.querySelector(".exposure-wheel__reading strong");
  const scale = dial.querySelector("svg");

  function update() {
    const value = Number(range.value);
    const fraction = (value - min) / (max - min);
    const tickIndex = Math.round(fraction * divisions);
    const neutralTick = Math.round((clamp(0, min, max) - min) / (max - min) * divisions);
    ticks.forEach((tick, index) => tick.classList.toggle("is-lit", index >= Math.min(tickIndex, neutralTick) && index <= Math.max(tickIndex, neutralTick)));
    dial.style.setProperty("--dial-rotation", `${-sweep + fraction * sweep * 2}deg`);
    dial.setAttribute("aria-valuenow", range.value);
    const formattedValue = signed(value, valueFormat);
    dial.setAttribute("aria-valuetext", `${formattedValue} EV`);
    valueReadout.textContent = formattedValue;
  }

  function preview(value) {
    const next = min + Math.round((clamp(value, min, max) - min) / step) * step;
    const previous = range.value;
    range.value = Number(next.toFixed(8));
    if (range.value !== previous) range.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function commit() {
    const hadFocus = document.activeElement === dial;
    range.dispatchEvent(new Event("change", { bubbles: true }));
    if (hadFocus && !dial.isConnected) {
      enhanceInspector();
      document.getElementById(dialId)?.focus({ preventScroll: true });
    }
  }

  function fromPointer(event) {
    const matrix = scale.getScreenCTM();
    if (!matrix) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    const dx = point.x - center.x;
    const dy = center.y - point.y;
    if (Math.hypot(dx, dy) < 18) return;
    const angle = Math.atan2(dx, dy) * 180 / Math.PI;
    preview(min + (angle + sweep) / (sweep * 2) * (max - min));
  }

  let drag;
  dial.addEventListener("pointerdown", event => {
    if (drag || event.button !== 0) return;
    event.preventDefault();
    dial.focus({ preventScroll: true });
    drag = { id: event.pointerId, initial: range.value };
    dial.setPointerCapture(event.pointerId);
    fromPointer(event);
  });
  dial.addEventListener("pointermove", event => {
    if (drag?.id === event.pointerId) fromPointer(event);
  });
  function finishPointer(event) {
    if (drag?.id !== event.pointerId) return;
    const { initial } = drag;
    drag = null;
    if (event.type === "pointerup") fromPointer(event);
    else preview(Number(initial));
    if (dial.hasPointerCapture(event.pointerId)) dial.releasePointerCapture(event.pointerId);
    commit();
  }
  for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) dial.addEventListener(event, finishPointer);

  dial.addEventListener("keydown", event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const value = Number(range.value);
    const next = {
      ArrowLeft: value - step,
      ArrowDown: value - step,
      ArrowRight: value + step,
      ArrowUp: value + step,
      PageDown: value - step * 10,
      PageUp: value + step * 10,
      Home: min,
      End: max,
    }[event.key];
    if (!Number.isFinite(next)) return;
    event.preventDefault();
    event.stopPropagation();
    preview(next);
    commit();
  });

  update();
  return update;
}

function updateRange(range) {
  const min = Number(range.min || 0);
  const max = Number(range.max || 100);
  const fraction = max > min ? (Number(range.value) - min) / (max - min) : 0;
  range.style.setProperty("--range-progress", `${clamp(fraction, 0, 1) * 100}%`);
  if (min < 0 && max > 0) range.style.setProperty("--range-neutral", `${-min / (max - min) * 100}%`);
}

let updateDial;
function enhanceInspector() {
  for (const range of inspector.querySelectorAll('input[type="range"]')) updateRange(range);
  const exposure = document.getElementById("slider-exposure");
  if (exposure && !document.getElementById(dialId)) updateDial = addDial(exposure);
  if (!exposure) updateDial = null;
}

if (inspector) {
  enhanceInspector();
  const inspectorObserver = new MutationObserver(records => {
    if (records.some(record => record.target === inspector)) enhanceInspector();
  });
  inspectorObserver.observe(inspector, { childList: true });

  const zoom = document.getElementById("zoom-range");
  if (zoom) {
    updateRange(zoom);
    const zoomLabel = document.getElementById("zoom-label");
    if (zoomLabel) new MutationObserver(() => updateRange(zoom)).observe(zoomLabel, { childList: true });
  }

  const modalContent = document.getElementById("modal-content");
  if (modalContent) {
    new MutationObserver(() => {
      for (const range of modalContent.querySelectorAll('input[type="range"]')) updateRange(range);
    }).observe(modalContent, { childList: true });
  }

  function syncAfterEdit(event) {
    const input = event.target;
    const numberKey = input.dataset?.number;
    const range = numberKey ? document.getElementById(`slider-${numberKey}`) : input;
    if (!range?.matches?.('input[type="range"]:not(#split-range)')) return;
    // The existing editor copies number values to their sliders in its input handler.
    queueMicrotask(() => {
      if (!range.isConnected) return;
      updateRange(range);
      if (range.id === "slider-exposure") updateDial?.();
    });
  }

  document.addEventListener("input", syncAfterEdit);
  document.addEventListener("change", syncAfterEdit);
}
