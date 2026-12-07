(function () {
  "use strict";

  const P = window.PrintPreflight;
  const E = window.PrintExport;
  const adapter = window.PrintBisseAdapter;
  const nativeFormats = ["cmyk-pdf", "cmyk-tiff", "pdfx4"];
  const printFormats = ["press-pdf", "zip", ...nativeFormats];
  const number = new Intl.NumberFormat("da-DK", {maximumFractionDigits: 2});
  const nativeHost = location.protocol === "http:" && ["127.0.0.1", "localhost"].includes(location.hostname);
  const kindNames = {
    "press-pdf": "RGB-tryk-PDF med sidebokse",
    pdf: "Almindelig PDF",
    proof: "Korrekturark",
    png: "PNG · valgt side",
    jpg: "JPEG · valgt side",
    zip: "RGB-trykgrundlag · ZIP",
    report: "Trykrapport · JSON",
    "cmyk-pdf": "CMYK-PDF med ICC-profil",
    "cmyk-tiff": "CMYK-TIFF-sider med ICC-profil",
    pdfx4: "Valideret PDF/X-4",
  };
  const descriptions = {
    "press-pdf": "Rasteriseret RGB-PDF ved målopløsningen med færdigformat og udfald.",
    pdf: "PDF i færdigformat til deling og almindelig udskrift.",
    proof: "Et oversigtsark med alle bogens sider.",
    png: "Den valgte side som RGB-billede ved målopløsningen.",
    jpg: "Den valgte side som RGB-billede ved målopløsningen.",
    zip: "PNG-sider, trykrapport og manifest til lokal farvekonvertering.",
    report: "Mål, billedopløsning og fund for alle sider uden billedfiler.",
    "cmyk-pdf": "CMYK-konvertering med den valgte trykprofil. PDF’en angiver færdigformat, udfald og hele sidens mål.",
    "cmyk-tiff": "Én TIFF-fil pr. side med indlejret CMYK-profil, samlet med målene i en ZIP-fil.",
    pdfx4: "CMYK-PDF med indlejret trykprofil (OutputIntent). En uafhængig lokal kontrol afgør, om filen kan hentes som PDF/X-4.",
  };
  const fields = ["bleedMm", "safeMm", "gutterMm", "targetPpi", "minimumPpi"];
  const statusNames = {error:"Fejl", warning:"Advarsel", pass:"Gennemgået"};
  const text = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;",
  })[char]);
  const slug = (name) => name.replace(/[^\p{L}\p{N}-]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "Bog";

  const dialogTemplate = `
    <header class="print-head">
      <div>
        <p class="print-kicker">BØGER</p>
        <h2 id="book-press-title">Tryk og udgivelse</h2>
        <p class="print-book-name"></p>
      </div>
      <button type="button" class="print-close" data-press="close" aria-label="Luk trykvisningen" autofocus>×</button>
    </header>
    <div class="print-main">
      <section class="print-proof" aria-labelledby="book-press-proof-title">
        <div class="print-toolbar">
          <div><h3 id="book-press-proof-title">Sidekorrektur</h3><span data-press-info="dimensions"></span></div>
          <label><input id="book-press-guides" type="checkbox" checked> Hjælpelinjer</label>
        </div>
        <div class="print-stage">
          <div class="print-artboard" hidden>
            <canvas id="book-press-preview" role="img"></canvas>
            <svg class="print-guides" preserveAspectRatio="none" aria-hidden="true"></svg>
          </div>
          <p data-press-info="preview" role="status"></p>
        </div>
        <div class="print-legend" aria-label="Hjælpelinjernes farver">
          <span><i></i> Udfald</span><span><i></i> Beskæringslinje</span><span><i></i> Sikkerhedsafstand</span>
        </div>
        <nav class="print-pages" aria-label="Vælg side til trykvisning"></nav>
      </section>
      <aside class="print-inspector" aria-label="Trykindstillinger, kontrol og eksport">
        <form id="book-press-profile" class="print-panel">
          <h3>Trykprofil</h3>
          <div class="print-fields">
            <label>Udfald, mm<input name="bleedMm" type="number" min="0" max="50" step=".1" required></label>
            <label>Sikkerhedsafstand, mm<input name="safeMm" type="number" min="0" max="50" step=".1" required></label>
            <label>Indermargen, mm<input name="gutterMm" type="number" min="0" max="50" step=".1" required></label>
            <label>Målopløsning, ppi<input name="targetPpi" type="number" min="72" max="600" step="1" required></label>
            <label>Minimum, ppi<input name="minimumPpi" type="number" min="1" max="600" step="1" required></label>
          </div>
          <button type="submit">Gem trykprofil</button>
          <p data-press-info="profile" class="print-note" role="status"></p>
        </form>
        <section class="print-panel" aria-labelledby="book-press-check">
          <h3 id="book-press-check">Trykkontrol <span class="print-summary" data-press-info="summary"></span></h3>
          <p class="print-note" data-press-info="measure"></p>
          <div class="print-findings" aria-live="polite"></div>
        </section>
        <form id="book-press-export" class="print-panel">
          <h3>Eksport</h3>
          <label>Format<select id="book-press-format" name="format"></select></label>
          <p id="book-press-description" class="print-note"></p>
          <p class="print-note" data-press-info="native"></p>
          <div class="print-icc" hidden>
            <label>CMYK-profil fra trykkeriet<input id="book-press-icc" name="icc" type="file" accept=".icc,.icm,application/vnd.iccprofile"></label>
            <label>Gengivelsesmetode<select name="intent"><option value="relative">Relativ kolorimetrisk</option><option value="perceptual">Perceptuel</option></select></label>
            <p class="print-note">Den lokale trykmotor læser profilen under eksporten.</p>
          </div>
          <label class="print-review" hidden><input name="reviewed" type="checkbox"> Jeg har gennemgået fundene til denne eksport.</label>
          <div class="print-actions">
            <button type="submit" class="print-primary">Hent fil</button>
            <button type="button" data-press="stop" hidden>Stop</button>
          </div>
          <progress id="book-press-progress" max="1" hidden></progress>
          <p id="book-press-status" class="print-note" role="status"></p>
        </form>
      </aside>
    </div>`;

  function showGuides(dialog, page, profile, pageReport) {
    const svg = dialog.querySelector(".print-guides");
    const b = profile.bleedMm;
    const {trimWidthMm:w, trimHeightMm:h} = profile;
    svg.setAttribute("viewBox", `${-b} ${-b} ${w + 2 * b} ${h + 2 * b}`);
    svg.replaceChildren();
    const rects = [
      ["outer", {x:-b, y:-b, width:w + 2 * b, height:h + 2 * b}],
      ["trim", {x:0, y:0, width:w, height:h}],
      ["safe", pageReport?.zones.safe],
    ];
    for (const [name, box] of rects) {
      if (!box || (!b && name === "outer")) continue;
      const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      for (const [key, val] of Object.entries(box)) rect.setAttribute(key, val);
      rect.setAttribute("class", `print-guide-${name}`);
      svg.append(rect);
    }
    dialog.querySelector("canvas").setAttribute("aria-label", `Trykvisning af ${page.name}`);
  }

  async function getCapabilities(signal) {
    if (!nativeHost) return {formats:[], message:"Lokale CMYK-formater findes i Windows-appen."};
    try {
      const response = await fetch("./press-export/status", {cache:"no-store", signal});
      if (!response.ok) throw Error();
      const status = await response.json();
      const formats = status.available && Array.isArray(status.formats) ? status.formats.filter(name =>
        nativeFormats.includes(name) && (name !== "pdfx4" || status.validator?.available && status.validator.name)) : [];
      return {...status, formats};
    } catch (error) {
      if (signal.aborted) throw error;
      return {formats:[],message:"Den lokale trykmotor svarer ikke. RGB-eksport er tilgængelig."};
    }
  }

  async function exportNative(project, options, report, format, icc, intent, progress, signal) {
    if (!icc || icc.size < 128 || icc.size > 8 * 1024 ** 2) throw Error("Vælg en CMYK-profil i ICC- eller ICM-format mellem 128 byte og 8 MiB.");
    const rendered = await E.exportBook(project, {...options, format:"zip", preflight:report});
    progress("Den lokale trykmotor konverterer siderne …");
    const response = await fetch("./press-export", {
      method:"POST", signal,
      headers:{"content-type":"application/octet-stream", "x-bisse-press":"1",
        "x-bisse-press-icc-length":String(icc.size), "x-bisse-press-format":format, "x-bisse-press-intent":intent},
      body:new Blob([icc, rendered.blob]),
    }).catch(error => {
      if (signal.aborted) throw error;
      throw Error("Kunne ikke oprette forbindelse til den lokale trykmotor.");
    });
    if (!response.ok) {
      const detail = await response.json().catch(() => null);
      throw Error(detail?.message || `Den lokale trykmotor svarede med HTTP-status ${response.status}.`);
    }
    const expectedType = format === "cmyk-tiff" ? "application/zip" : "application/pdf";
    if (response.headers.get("content-type")?.split(";")[0] !== expectedType) {
      throw Error("Den lokale trykmotor leverede en fil i et uventet format.");
    }
    const blob = await response.blob();
    const signature = new Uint8Array(await blob.slice(0,5).arrayBuffer());
    const expectedSignature = format === "cmyk-tiff" ? [80,75,3,4] : [37,80,68,70,45];
    if (expectedSignature.some((byte,index) => signature[index] !== byte)) {
      throw Error("Filen fra den lokale trykmotor kunne ikke genkendes.");
    }
    const title = slug(project.title);
    if (format === "pdfx4") {
      const validator = response.headers.get("x-bisse-pdfx-validator");
      const expected = response.headers.get("x-bisse-pdfx-sha256")?.toLowerCase();
      if (!validator || !/^[0-9a-f]{64}$/.test(expected || "")) {
        throw Error("Kvitteringen fra PDF/X-4-kontrollen mangler.");
      }
      const bytes = await blob.arrayBuffer();
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      const verified = [...digest].map(byte => byte.toString(16).padStart(2, "0")).join("");
      if (verified !== expected) throw Error("PDF/X-4-filen stemmer ikke med kvitteringen fra kontrollen.");
      return {blob,name:`${title}-PDF-X4.pdf`,note:`Valideret PDF/X-4 · ${validator}. Filen er hentet.`};
    }
    return {blob,name:format === "cmyk-tiff" ? `${title}-CMYK-TIFF.zip` : `${title}-CMYK.pdf`};
  }

  function open(layout, ctx, onClose) {
    if (!P || !E || !adapter) { ctx.notify("Trykvisningen kunne ikke indlæses.", true); return; }
    if (document.getElementById("book-press-dialog")) return;
    const dialog = document.createElement("dialog");
    dialog.id = "book-press-dialog";
    dialog.className = "print-studio";
    dialog.setAttribute("aria-labelledby", "book-press-title");
    dialog.innerHTML = dialogTemplate;
    document.body.append(dialog);
    const $ = (selector) => dialog.querySelector(selector);
    const info = (name,value) => { $(`[data-press-info="${name}"]`).textContent = value; };
    const profileForm = $("#book-press-profile");
    const exportForm = $("#book-press-export");
    const formatInput = $("#book-press-format");
    const submit = exportForm.querySelector('button[type="submit"]');
    const status = $("#book-press-status");
    const progress = $("#book-press-progress");
    const lifetime = new AbortController();
    const source = structuredClone(layout);
    const rasterCache = new Map();
    const trigger = document.activeElement;
    let activePageId = source.pageId || source.pages[0]?.id;
    let capabilities = {formats:[]};
    let data, report, building, paint, running;
    let saved = false;

    $(".print-book-name").textContent = source.name;
    const defaultFields = {safeMm:5, gutterMm:source.mode === "poster" ? 0 : 10,
      targetPpi:300, minimumPpi:200, ...source.printProfile, bleedMm:source.bleedMm ?? source.printProfile?.bleedMm ?? 3};
    for (const key of fields) profileForm.elements[key].value = defaultFields[key];

    function profileFields() {
      const values = Object.fromEntries(fields.map(key => [key, profileForm.elements[key].valueAsNumber]));
      if (!profileForm.checkValidity()) throw Error("Udfyld alle profilfelter med værdier i det viste interval.");
      if (values.minimumPpi > values.targetPpi) throw Error("Minimumsopløsningen må højst være målopløsningen.");
      return values;
    }

    function exportState(resetReview = false) {
      const format = formatInput.value;
      const needsIcc = nativeFormats.includes(format);
      const needsReview = Boolean(data && report?.status !== "pass" && printFormats.includes(format));
      if (resetReview) exportForm.elements.reviewed.checked = false;
      $(".print-icc").hidden = !needsIcc;
      exportForm.elements.icc.required = needsIcc;
      $(".print-review").hidden = !needsReview;
      exportForm.elements.reviewed.required = needsReview;
      submit.disabled = Boolean(!data || building || running);
      $("#book-press-description").textContent = descriptions[format] || "";
    }

    function nativeOptions() {
      const selected = formatInput.value || "press-pdf";
      const items = Object.entries(kindNames).filter(([key]) => !nativeFormats.includes(key) || nativeHost);
      formatInput.replaceChildren(...items.map(([key,label]) => {
        const unavailable = nativeFormats.includes(key) && !capabilities.formats.includes(key);
        const option = new Option(unavailable ? `${label} · utilgængelig` : label, key);
        option.disabled = unavailable;
        return option;
      }));
      formatInput.value = items.some(([key]) => key === selected) &&
        (!nativeFormats.includes(selected) || capabilities.formats.includes(selected)) ? selected : "press-pdf";
      const validator = capabilities.validator;
      const note = capabilities.formats.includes("pdfx4") ?
        `PDF/X-4-kontrol med ${validator.name}${validator.version ? ` ${validator.version}` : ""}.`
        : nativeHost && capabilities.formats.length ? "PDF/X-4 kræver et tilgængeligt, uafhængigt kontrolværktøj."
          : capabilities.message;
      info("native", note || "");
      exportState();
    }

    async function redraw() {
      if (!data) return;
      paint?.abort();
      const control = paint = new AbortController();
      const page = data.pages.find(item => item.id === activePageId) || data.pages[0];
      const pageReport = report.pages.find(item => item.id === page.id);
      const index = data.pages.indexOf(page);
      const {trimWidthMm:w, trimHeightMm:h, bleedMm:b} = data.profile;
      info("dimensions", `${number.format(w)} × ${number.format(h)} mm · ${number.format(b)} mm udfald`);
      const pages = $(".print-pages");
      const navWasFocused = pages.contains(document.activeElement);
      pages.innerHTML = data.pages.map((item, position) => {
        const indexReport = report.pages[position];
        const issues = indexReport.issues.length;
        const label = `Side ${position + 1}${issues ? ` · ${issues} fund` : ""}`;
        return `<button type="button" class="print-page-button" data-press-page="${position}" aria-label="${label}"
          aria-pressed="${page.id === item.id}">Side ${position + 1}${issues ? ` <span aria-hidden="true">${issues}</span>` : ""}</button>`;
      }).join("");
      if (navWasFocused) pages.querySelector('[aria-pressed="true"]')?.focus();
      dialog.querySelector(".print-summary").dataset.state = report.status;
      const {error, warning} = report.counts;
      info("summary", `${error} fejl · ${warning} ${warning === 1 ? "advarsel" : "advarsler"}`);
      const weakest = pageReport?.placements.map(item => item.ppi).filter(Number.isFinite) || [];
      info("measure", `Side ${index + 1} af ${data.pages.length}${weakest.length ? ` · Laveste effektive billedopløsning: ${number.format(Math.min(...weakest))} ppi` : ""}.`);
      const messages = [...data.warnings.map(message => ({message})), ...(pageReport?.issues || [])];
      $(".print-findings").innerHTML = messages.length ? `<ul>${messages.map(issue =>
        `<li data-severity="${text(issue.severity || "warning")}"><strong>${statusNames[issue.severity] || "Bemærkning"}</strong>
          <span>${text(issue.message)}${issue.action ? ` ${text(issue.action)}` : ""}</span></li>`).join("")}</ul>`
        : "<p>Ingen fund på den viste side.</p>";
      info("preview", "Tegner side …");
      try {
        const canvas = $("#book-press-preview");
        const previewPpi = Math.max(12, Math.min(96, 900 * 25.4 / Math.max(w + 2 * b, h + 2 * b)));
        await E.paint(canvas, page, data.profile, data.assets, {ppi:previewPpi, preview:true, signal:control.signal});
        if (control.signal.aborted) return;
        showGuides(dialog, page, data.profile, pageReport);
        const artboard = $(".print-artboard");
        artboard.style.setProperty("--press-ratio", String(canvas.width / canvas.height));
        artboard.hidden = false;
        info("preview","");
      } catch (error) {
        if (!control.signal.aborted) {
          $(".print-artboard").hidden = true;
          info("preview",error.message);
        }
      }
    }

    async function rebuild() {
      building?.abort();
      paint?.abort();
      const controller = building = new AbortController();
      const {signal} = controller;
      data = null;
      exportState(true);
      $(".print-artboard").hidden = true;
      info("preview","Klargør layoutets billeder …");
      info("profile","");
      try {
        const profile = profileFields();
        const next = await adapter.convert({...source,bleedMm:profile.bleedMm}, {
          profile, project:ctx.project, assets:ctx.assets, embedAssets:false, signal,
          onAsset(done,total) {
            if (!signal.aborted) info("preview", `Klargør layoutets billeder · ${done} / ${total}`);
          },
          exportAsset(asset, options) {
            if (!rasterCache.has(asset.id)) {
              const {state: _originalState, ...request} = options;
              rasterCache.set(asset.id, ctx.render(asset, structuredClone(ctx.settings(asset)), {...request,signal:lifetime.signal}));
            }
            return rasterCache.get(asset.id);
          },
        });
        if (signal.aborted || lifetime.signal.aborted) return;
        report = P.analyze(next);
        data = next;
        await redraw();
      } catch (error) {
        if (!signal.aborted && !lifetime.signal.aborted) {
          info("profile",error.message);
          info("preview","Sidekorrektur afventer en gyldig profil og læsbare billeder.");
          info("summary","");
          $(".print-findings").replaceChildren();
        }
      } finally {
        if (building === controller) { building = null; exportState(); }
      }
    }

    function close() {
      if (running) { running.abort(); return; }
      dialog.close();
    }
    const closeOnDispose = () => {
      running?.abort();
      if (dialog.open) dialog.close();
    };

    dialog.addEventListener("close", () => {
      lifetime.abort();
      running?.abort();
      building?.abort();
      paint?.abort();
      rasterCache.clear();
      dialog.remove();
      onClose?.(saved);
      if (trigger?.isConnected) trigger.focus();
    }, {once:true});
    dialog.addEventListener("cancel", (event) => {
      if (running) { event.preventDefault(); running.abort(); }
    });
    dialog.addEventListener("click", (event) => {
      const button = event.target.closest("button");
      if (!button) return;
      if (button.dataset.press === "close") close();
      if (button.dataset.press === "stop") running?.abort();
      if (button.dataset.pressPage !== undefined && data) {
        activePageId = data.pages[Number(button.dataset.pressPage)]?.id;
        redraw();
      }
    });
    $("#book-press-guides").addEventListener("change", (event) => {
      $(".print-guides").classList.toggle("print-guides-off", !event.target.checked);
    });
    profileForm.addEventListener("change", rebuild);
    profileForm.addEventListener("submit", (event) => {
      event.preventDefault();
      try {
        if (!data || building || running) return;
        layout.printProfile = profileFields();
        layout.bleedMm = layout.printProfile.bleedMm;
        ctx.save();
        saved = true;
        info("profile","Trykprofilen er gemt i boglayoutet.");
      } catch (error) { info("profile",error.message); }
    });
    formatInput.addEventListener("change", () => { exportState(true); status.textContent = ""; });
    exportForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!data || building || running || !exportForm.reportValidity()) return;
      const format = formatInput.value;
      const name = slug(data.title);
      const controller = running = new AbortController();
      const signal = controller.signal;
      const stop = $('[data-press="stop"]');
      const toggles = [...profileForm.querySelectorAll("input,button"), formatInput, exportForm.elements.icc,
        exportForm.elements.intent, exportForm.elements.reviewed];
      for (const element of toggles) element.disabled = true;
      stop.hidden = false;
      progress.hidden = false;
      progress.removeAttribute("value");
      status.textContent = "Klargør eksport …";
      exportState();
      const notice = message => { status.textContent = message; progress.removeAttribute("value"); };
      const options = {signal, pageId:activePageId, preflight:report,
        onProgress:({message,completed,total}) => {
          status.textContent = message;
          if (total) progress.value = completed / total;
        }};
      try {
        let out;
        if (format === "report") {
          const contents = JSON.stringify({title:data.title, integrationWarnings:data.warnings, ...report}, null, 2);
          out = {blob:new Blob([contents], {type:"application/json"}), name:`${name}-trykrapport.json`};
        } else if (nativeFormats.includes(format)) {
          if (!capabilities.formats.includes(format)) throw Error("Vælg et tilgængeligt format.");
          out = await exportNative(data, options, report, format, exportForm.elements.icc.files[0],
            exportForm.elements.intent.value, notice, signal);
        } else out = await E.exportBook(data, {...options, format});
        if (!signal.aborted) {
          ctx.download(out.blob, out.name);
          status.textContent = out.note || `Filen er hentet · ${out.name}.`;
        }
      } catch (error) {
        if (!signal.aborted) status.textContent = error.message || "Eksporten kunne ikke gennemføres.";
      } finally {
        running = null;
        for (const element of toggles) element.disabled = false;
        progress.hidden = true;
        stop.hidden = true;
        if (signal.aborted) status.textContent = "Eksporten blev stoppet.";
        exportState();
      }
    });

    nativeOptions();
    dialog.showModal();
    rebuild();
    getCapabilities(lifetime.signal).then(result => {
      if (!lifetime.signal.aborted) { capabilities = result; nativeOptions(); }
    }).catch(() => {});
    return closeOnDispose;
  }

  window.BissePrintStudio = Object.freeze({open});
}());
