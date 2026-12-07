(() => {
  const rawExtensions = new Set("3fr arw cr2 cr3 crw dcr dng erf fff iiq k25 kdc mef mos mrw nef nrw orf pef raf raw rw2 rwl sr2 srf srw x3f".split(" "));
  const heifExtensions = new Set(["heic", "heif", "heics", "heifs", "hif"]);
  const heifTypes = new Set(["image/heic", "image/heif", "image/heic-sequence", "image/heif-sequence"]);
  function classify(name, mime = "") {
    const extension = name.toLowerCase().split(".").at(-1);
    if (rawExtensions.has(extension) || mime.startsWith("image/x-raw")) {
      return {format:"raw", mime:"application/octet-stream"};
    }
    if (heifExtensions.has(extension) || heifTypes.has(mime)) {
      return {format:"heif", mime:mime.startsWith("image/heic") || extension === "heic" ? "image/heic" : "image/heif"};
    }
    return null;
  }
  async function decode(blob, format, {signal} = {}) {
    if (!await window.StudioInstall.hostAvailable()) throw Error("RAW og HEIF åbnes i den lokale Windows-pakke. Du kan importere JPEG, PNG og WebP her.");
    const response = await fetch(`/decode?format=${encodeURIComponent(format)}`, {
      method:"POST", headers:{"Content-Type":"application/octet-stream","X-Glassline-Local":"1"}, body:blob, signal,
    });
    if (!response.ok) throw Error((await response.text()).slice(0,600) || "Den lokale billeddekoder kunne ikke åbne filen.");
    if (!response.headers.get("content-type")?.startsWith("image/png")) throw Error("Den lokale dekoder returnerede ikke et redigeringsbillede.");
    const header = response.headers.get("X-Glassline-Metadata");
    const metadata = header ? JSON.parse(new TextDecoder().decode(Uint8Array.from(
      atob(header.replace(/-/g,"+").replace(/_/g,"/")), code=>code.charCodeAt(0)))) : {};
    return {blob:await response.blob(),metadata};
  }
  window.GlassNative = {classify, decode};
})();
