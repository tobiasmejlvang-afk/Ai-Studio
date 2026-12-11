(function () {
  "use strict";

  const P = window.PrintPreflight;
  const E = window.PrintExport;
  const adapter = window.PrintBisseAdapter;
  const nativeOutputFormats = ["cmyk-pdf", "cmyk-tiff", "pdfx4"];
  const nativeFormats = [...nativeOutputFormats, "icc-proof"];
  const printFormats = ["press-pdf", "zip", ...nativeOutputFormats];
  const number = new Intl.NumberFormat("da-DK", {maximumFractionDigits: 2});
  const proofMaxPixels = 24_000_000;
  const proofMaxPpi = 300;
  const expectedTypes = {"cmyk-pdf":"application/pdf", "cmyk-tiff":"application/zip", "pdfx4":"application/pdf", "icc-proof":"application/json"};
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
    "icc-proof": "ICC-farveprøve · valgt side",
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
    "icc-proof": "Sammenlign den valgte side med trykprofilens sRGB-simulering. Studiet måler den samlede CMYK-farvedækning i alle sidens billedpunkter ved den valgte opløsning.",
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
            <svg class="print-finding-marker" preserveAspectRatio="none" aria-hidden="true"></svg>
          </div>
          <section id="book-press-icc-proof" class="print-icc-proof" aria-labelledby="book-press-icc-title" hidden>
            <header><h3 id="book-press-icc-title" tabindex="-1">ICC-farveprøve</h3>
              <button type="button" data-press="back-to-page">Vis sidekorrektur</button></header>
            <div class="print-icc-pair">
              <figure><figcaption>RGB-korrektur</figcaption><img id="book-press-icc-before" alt="RGB-korrektur af siden"></figure>
              <figure><figcaption>Med CMYK-trykprofil</figcaption><img id="book-press-icc-after" alt="Simulering med den valgte CMYK-trykprofil"></figure>
            </div>
            <p id="book-press-icc-metrics"></p>
            <p class="print-note">Farveprøven simulerer trykprofilen på skærmen. Trykkeriets grænse for farvedækning og et fysisk prøvetryk afgør, hvad der kan leveres.</p>
          </section>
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
          <p class="print-note" data-press-info="native" role="status"></p>
          <button type="button" data-press="retry-native" hidden>Kontrollér trykmotor igen</button>
          <div class="print-icc" hidden>
            <label>CMYK-profil fra trykkeriet<input id="book-press-icc" name="icc" type="file" accept=".icc,.icm,application/vnd.iccprofile"></label>
            <label>Gengivelsesmetode<select name="intent"><option value="relative">Relativ kolorimetrisk</option><option value="perceptual">Perceptuel</option></select></label>
            <p class="print-note">Trykmotoren læser profilen lokalt på computeren.</p>
            <div class="print-fields" data-press="icc-settings" hidden>
              <label>Farveprøve, ppi<input id="book-press-proof-ppi" name="proofPpi" type="number" min="36" max="300" step="1" value="300"></label>
              <label>Grænse for farvedækning, %<input id="book-press-tac-limit" name="tacLimit" type="number" min="1" max="400" step="1" value="300"></label>
            </div>
            <p class="print-note" data-press-info="icc-settings"></p>
          </div>
          <label class="print-review" hidden><input name="reviewed" type="checkbox"> Jeg har gennemgået fundene til denne eksport.</label>
          <div class="print-actions">
            <button type="submit" class="print-primary">Hent fil</button>
            <button type="button" data-press="stop" hidden>Stop</button>
            <button type="button" data-press="receipt" hidden>Hent kontrolkvittering</button>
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
    const viewBox = `${-b} ${-b} ${w + 2 * b} ${h + 2 * b}`;
    svg.setAttribute("viewBox", viewBox);
    dialog.querySelector(".print-finding-marker").setAttribute("viewBox", viewBox);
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

  function drawFindingMarker(svg, issue) {
    svg.replaceChildren();
    const box = issue?.marker;
    if (!box || ![box.x, box.y, box.width, box.height].every(Number.isFinite)) return;
    const ns = "http://www.w3.org/2000/svg";
    const outline = document.createElementNS(ns, box.polygon?.length ? "polygon" : "rect");
    if (box.polygon?.length) outline.setAttribute("points", box.polygon.map(point => `${point.x},${point.y}`).join(" "));
    else for (const key of ["x", "y", "width", "height"]) outline.setAttribute(key, box[key]);
    outline.dataset.severity = issue.severity;
    svg.append(outline);
  }

  async function getCapabilities(signal) {
    if (!nativeHost) return {formats:[], message:"ICC-farveprøve og CMYK-formater findes i den lokale Windows-app."};
    try {
      const response = await fetch("./press-export/status", {cache:"no-store", signal:AbortSignal.any([signal, AbortSignal.timeout(55_000)])});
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

  async function sha256(blob) {
    const bytes = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
    return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
  }

  async function readIccProof(response, rendered, icc, geometry, threshold) {
    const value = await response.json();
    const stats = value?.stats;
    const matchesDimensions = value?.width === geometry.widthPx && value.height === geometry.heightPx && value.dpi === geometry.ppi;
    if (!matchesDimensions || value.profileSha256 !== await sha256(icc) || value.previewColorSpace !== "sRGB" ||
      typeof value.profile !== "string" || typeof value.pngBase64 !== "string" ||
      !value.pngBase64.startsWith("iVBORw0KGgo") || value.pngBase64.length > 104 * 1024 ** 2 || !rendered.pagePng ||
      stats?.limit !== threshold || stats.sampleCount !== value.width * value.height ||
      ![stats.mean, stats.maximum].every(item => Number.isFinite(item) && item >= 0 && item <= 400) || stats.mean > stats.maximum ||
      !Number.isFinite(stats.overLimitFraction) || stats.overLimitFraction < 0 || stats.overLimitFraction > 1) {
      throw Error("Farveprøvens profil, opløsning eller målinger kunne ikke bekræftes.");
    }
    const parts = [];
    for (let offset = 0; offset < value.pngBase64.length; offset += 32768) {
      const bytes = atob(value.pngBase64.slice(offset, offset + 32768));
      parts.push(Uint8Array.from(bytes, char => char.charCodeAt(0)));
    }
    return {before: rendered.pagePng, after: new Blob(parts, {type:"image/png"}),
      width:value.width, height:value.height, dpi:value.dpi, stats, profile:value.profile};
  }

  async function exportNative(project, options, report, {format, icc, intent, proofSettings}, progress, signal) {
    if (!icc || icc.size < 128 || icc.size > 8 * 1024 ** 2) throw Error("Vælg en CMYK-profil i ICC- eller ICM-format mellem 128 byte og 8 MiB.");
    const isProof = format === "icc-proof";
    const proofOptions = isProof ? {pageIds:[options.pageId], ppi:proofSettings.geometry.ppi} : {};
    const rendered = await E.exportBook(project, {...options, ...proofOptions, format:"zip", preflight:report});
    progress(isProof ? "Den lokale trykmotor beregner farveprøven …" : "Den lokale trykmotor konverterer siderne …");
    const headers = {"content-type":"application/octet-stream", "x-bisse-press":"1",
      "x-bisse-press-icc-length":String(icc.size), "x-bisse-press-format":format, "x-bisse-press-intent":intent};
    if (isProof) headers["x-bisse-press-tac-limit"] = String(proofSettings.threshold);
    const response = await fetch("./press-export", {
      method:"POST", signal, headers,
      body:new Blob([icc, rendered.blob]),
    }).catch(error => {
      if (signal.aborted) throw error;
      throw Error("Kunne ikke oprette forbindelse til den lokale trykmotor.");
    });
    if (!response.ok) {
      const detail = await response.json().catch(() => null);
      throw Error(detail?.message || `Den lokale trykmotor svarede med HTTP-status ${response.status}.`);
    }
    if (response.headers.get("content-type")?.split(";")[0] !== expectedTypes[format]) {
      throw Error("Den lokale trykmotor leverede en fil i et uventet format.");
    }
    if (isProof) return {proof:await readIccProof(response, rendered, icc, proofSettings.geometry, proofSettings.threshold)};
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
      if (await sha256(blob) !== expected) throw Error("PDF/X-4-filen stemmer ikke med kvitteringen fra kontrollen.");
      const receipt = {format:"PDF/X-4", bestået:true, validator, sha256:expected, profil:icc.name,
        profilSha256:await sha256(icc), gengivelsesmetode:intent, ppi:project.profile.targetPpi};
      return {blob,name:`${title}-PDF-X4.pdf`,note:`Valideret PDF/X-4 · ${validator}. Filen er hentet.`,receipt};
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
    const proofView = $("#book-press-icc-proof");
    const proofImages = [$("#book-press-icc-before"), $("#book-press-icc-after")];
    const receiptButton = $('[data-press="receipt"]');
    const retryButton = $('[data-press="retry-native"]');
    const textContext = document.createElement("canvas").getContext("2d");
    const lifetime = new AbortController();
    const source = structuredClone(layout);
    const rasterCache = new Map();
    const trigger = document.activeElement;
    let activePageId = source.pageId || source.pages[0]?.id;
    let capabilities = {formats:[]};
    let data, report, building, paint, running, receipt;
    let proofUrls = [], checkingNative = false;
    let findings = [], selectedFinding = -1;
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

    function proofSettings() {
      const ppi = exportForm.elements.proofPpi.valueAsNumber;
      const threshold = exportForm.elements.tacLimit.valueAsNumber;
      if (!Number.isInteger(ppi) || ppi < 36 || ppi > Math.min(capabilities.proofMaxPpi || proofMaxPpi, proofMaxPpi)) {
        throw Error("Vælg en farveprøve på 36–300 ppi.");
      }
      if (!Number.isInteger(threshold) || threshold < 1 || threshold > 400) throw Error("Indtast en grænse for farvedækning mellem 1 og 400 %.");
      const geometry = E.geometry(data.profile, {ppi});
      const limit = Math.min(capabilities.proofMaxPixels || proofMaxPixels, proofMaxPixels);
      if (geometry.widthPx * geometry.heightPx > limit) {
        throw Error(`Siden er for stor til en ICC-farveprøve ved ${ppi} ppi. Vælg en lavere opløsning.`);
      }
      return {geometry, threshold};
    }

    function clearProof() {
      if (!proofView.hidden) {
        if (data) $(".print-artboard").hidden = false;
        status.textContent = "";
      }
      proofView.hidden = true;
      proofView.removeAttribute("data-ppi");
      proofView.removeAttribute("data-sample-count");
      for (const image of proofImages) image.removeAttribute("src");
      proofUrls.forEach(url => URL.revokeObjectURL(url));
      proofUrls = [];
    }

    function clearReceipt() {
      receipt = undefined;
      receiptButton.hidden = true;
    }

    async function showIccProof(proof, signal) {
      const {width, height, dpi, stats, profile} = proof;
      proofUrls = [proof.before, proof.after].map(blob => URL.createObjectURL(blob));
      for (const [index, image] of proofImages.entries()) image.src = proofUrls[index];
      try {
        await Promise.all(proofImages.map(image => image.decode()));
        signal.throwIfAborted();
        if (proofImages.some(image => image.naturalWidth !== width || image.naturalHeight !== height)) {
          throw Error("Farveprøvens og RGB-sidens billedmål stemmer ikke overens.");
        }
      } catch (error) {
        clearProof();
        throw error;
      }
      const percentage = stats.overLimitFraction * 100;
      const above = percentage > 0 && percentage < .01 ? "under 0,01" : number.format(percentage);
      $("#book-press-icc-metrics").textContent = `${profile} · ${dpi} ppi · ${number.format(width)} × ${number.format(height)} px · ` +
        `Farvedækning: maksimum ${number.format(stats.maximum)} %, gennemsnit ${number.format(stats.mean)} %, ` +
        `${above} % af billedpunkterne over grænsen på ${stats.limit} %.`;
      proofView.dataset.ppi = String(dpi);
      proofView.dataset.sampleCount = String(stats.sampleCount);
      $(".print-artboard").hidden = true;
      proofView.hidden = false;
      $("#book-press-icc-title").focus();
    }

    function exportState(resetReview = false) {
      const format = formatInput.value;
      const needsIcc = nativeFormats.includes(format);
      const isProof = format === "icc-proof";
      const needsReview = Boolean(data && report?.status !== "pass" && printFormats.includes(format));
      if (resetReview) exportForm.elements.reviewed.checked = false;
      $(".print-icc").hidden = !needsIcc;
      exportForm.elements.icc.required = needsIcc;
      $('[data-press="icc-settings"]').hidden = !isProof;
      exportForm.elements.proofPpi.required = isProof;
      exportForm.elements.tacLimit.required = isProof;
      exportForm.elements.proofPpi.disabled = !isProof || Boolean(running);
      exportForm.elements.tacLimit.disabled = !isProof || Boolean(running);
      $(".print-review").hidden = !needsReview;
      exportForm.elements.reviewed.required = needsReview;
      let geometryNote = "";
      let proofValid = true;
      if (isProof && data) {
        try {
          const {geometry} = proofSettings();
          geometryNote = `${number.format(geometry.widthPx)} × ${number.format(geometry.heightPx)} px med udfald.`;
        } catch (error) { geometryNote = error.message; proofValid = false; }
      }
      info("icc-settings", geometryNote);
      submit.disabled = Boolean(!data || building || running || !proofValid);
      submit.textContent = isProof ? "Vis farveprøve" : "Hent fil";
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
      const note = checkingNative ? "Kontrollerer den lokale trykmotor …" : capabilities.formats.includes("pdfx4") ?
        `PDF/X-4-kontrol med ${validator.name}${validator.version ? ` ${validator.version}` : ""}.`
        : nativeHost && capabilities.formats.length ? "PDF/X-4 kræver et tilgængeligt, uafhængigt kontrolværktøj."
          : capabilities.message;
      info("native", note || "");
      retryButton.hidden = !nativeHost || checkingNative || capabilities.formats.length > 0;
      exportState();
    }

    async function checkNative() {
      if (checkingNative || running) return;
      checkingNative = true;
      nativeOptions();
      try { capabilities = await getCapabilities(lifetime.signal); }
      finally {
        checkingNative = false;
        if (!lifetime.signal.aborted) nativeOptions();
      }
    }

    async function redraw() {
      if (!data) return;
      paint?.abort();
      const control = paint = new AbortController();
      const page = data.pages.find(item => item.id === activePageId) || data.pages[0];
      activePageId = page.id;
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
          aria-pressed="${page.id === item.id}" ${running ? "disabled" : ""}>Side ${position + 1}${issues ? ` <span aria-hidden="true">${issues}</span>` : ""}</button>`;
      }).join("");
      if (navWasFocused) pages.querySelector('[aria-pressed="true"]')?.focus();
      dialog.querySelector(".print-summary").dataset.state = report.status;
      const {error, warning} = report.counts;
      info("summary", `${error} fejl · ${warning} ${warning === 1 ? "advarsel" : "advarsler"}`);
      const weakest = pageReport?.placements.map(item => item.ppi).filter(Number.isFinite) || [];
      info("measure", `Side ${index + 1} af ${data.pages.length}${weakest.length ? ` · Laveste effektive billedopløsning: ${number.format(Math.min(...weakest))} ppi` : ""}.`);
      findings = [...data.warnings.map(message => ({message})), ...(pageReport?.issues || [])];
      selectedFinding = -1;
      drawFindingMarker($(".print-finding-marker"));
      $(".print-findings").innerHTML = findings.length ? `<ul>${findings.map((issue, itemIndex) => {
        const content = `<strong>${statusNames[issue.severity] || "Bemærkning"}</strong>
          <span>${text(issue.message)}${issue.action ? ` ${text(issue.action)}` : ""}</span>`;
        const value = issue.marker ? `<button type="button" class="print-finding-button" data-press-finding="${itemIndex}" aria-pressed="false">${content}</button>` : content;
        return `<li data-severity="${text(issue.severity || "warning")}">${value}</li>`;
      }).join("")}</ul>`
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
      clearProof();
      clearReceipt();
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
        report = P.analyze(next, {textClips(element) {
          try { return Boolean(textContext && E.textClips(element, textContext)); }
          catch { return false; }
        }});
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
      clearProof();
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
      if (button.dataset.press === "retry-native") checkNative().catch(() => {});
      if (button.dataset.press === "receipt" && receipt && !running) {
        const blob = new Blob([JSON.stringify(receipt, null, 2) + "\n"], {type:"application/json"});
        ctx.download(blob, `${slug(data.title)}-PDF-X4-kontrol.json`);
      }
      if (button.dataset.press === "back-to-page") {
        clearProof();
        formatInput.focus();
      }
      if (button.dataset.pressFinding !== undefined && data && !running) {
        clearProof();
        const index = Number(button.dataset.pressFinding);
        selectedFinding = selectedFinding === index ? -1 : index;
        for (const option of dialog.querySelectorAll(".print-finding-button")) {
          option.setAttribute("aria-pressed", String(Number(option.dataset.pressFinding) === selectedFinding));
        }
        drawFindingMarker($(".print-finding-marker"), findings[selectedFinding]);
      }
      if (button.dataset.pressPage !== undefined && data && !running) {
        clearProof();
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
    function exportSelectionChanged(resetReview = false) {
      clearProof();
      clearReceipt();
      exportState(resetReview);
      status.textContent = "";
    }
    formatInput.addEventListener("change", () => exportSelectionChanged(true));
    for (const key of ["icc", "intent"]) exportForm.elements[key].addEventListener("change", () => exportSelectionChanged());
    for (const key of ["proofPpi", "tacLimit"]) exportForm.elements[key].addEventListener("input", () => exportSelectionChanged());
    exportForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!data || building || running || !exportForm.reportValidity()) return;
      const format = formatInput.value;
      const name = slug(data.title);
      const isProof = format === "icc-proof";
      clearProof();
      clearReceipt();
      const controller = running = new AbortController();
      const signal = controller.signal;
      const stop = $('[data-press="stop"]');
      const toggles = [...profileForm.querySelectorAll("input,button"), formatInput, exportForm.elements.icc,
        exportForm.elements.intent, exportForm.elements.reviewed, exportForm.elements.proofPpi, exportForm.elements.tacLimit,
        ...dialog.querySelectorAll(".print-page-button")];
      for (const element of toggles) element.disabled = true;
      stop.hidden = false;
      progress.hidden = false;
      progress.removeAttribute("value");
      status.textContent = isProof ? "Klargør farveprøve …" : "Klargør eksport …";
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
          out = await exportNative(data, options, report, {format, icc:exportForm.elements.icc.files[0],
            intent:exportForm.elements.intent.value, proofSettings:isProof ? proofSettings() : undefined}, notice, signal);
        } else out = await E.exportBook(data, {...options, format});
        if (!signal.aborted) {
          if (out.proof) {
            await showIccProof(out.proof, signal);
            status.textContent = `Farveprøven er klar ved ${out.proof.dpi} ppi.`;
          } else {
            ctx.download(out.blob, out.name);
            receipt = out.receipt;
            receiptButton.hidden = !receipt;
            status.textContent = out.note || `Filen er hentet · ${out.name}.`;
          }
        }
      } catch (error) {
        if (!signal.aborted) status.textContent = error.message || "Eksporten kunne ikke gennemføres.";
      } finally {
        running = null;
        for (const element of toggles) element.disabled = false;
        progress.hidden = true;
        stop.hidden = true;
        if (signal.aborted) status.textContent = isProof ? "Farveprøven blev stoppet." : "Eksporten blev stoppet.";
        exportState();
      }
    });

    nativeOptions();
    dialog.showModal();
    rebuild();
    checkNative().catch(() => {});
    return closeOnDispose;
  }

  window.BissePrintStudio = Object.freeze({open});
}());
