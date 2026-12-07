(() => {
  const signature = new TextEncoder().encode("GLASS01\n");
  const types = ["image/jpeg", "image/png", "image/webp"];
  const schema = 2;
  const uuid = () => crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2,"0")).join("");
  const defaults = () => ({
    schema, id: uuid(), assets: [], activeId: null,
    rooms: {}, theme: "mineral", brandLogo: "steel", styleMemory: [], aiSource: {port: 8188},
  });
  let connection;
  const open = name => new Promise((resolve, reject) => {
    const request = indexedDB.open(name,1);
    request.onupgradeneeded = () => request.result.createObjectStore("project");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const db = () => connection ||= open("glassline-studio-v2");
  function read(database) {
    return new Promise((resolve,reject)=>{
      const request=database.transaction("project").objectStore("project").get("current");
      request.onsuccess=()=>resolve(request.result||null);
      request.onerror=()=>reject(request.error);
    });
  }
  async function localRead() {
    const database = await db();
    const current=await read(database);
    if(current) return current;
    const previous=await open("glassline-studio-v1");
    try {
      const legacy=await read(previous);
      if(!legacy) return null;
      const migrated={...defaults(),...legacy,schema};
      await localWrite(migrated);
      return migrated;
    } finally {previous.close();}
  }
  async function localWrite(project) {
    const database = await db();
    return new Promise((resolve, reject) => {
      const transaction = database.transaction("project", "readwrite");
      transaction.objectStore("project").put(project, "current");
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(transaction.error);
      transaction.onerror = () => reject(transaction.error);
    });
  }
  function pack(project) {
    const data = [];
    const manifest = {
      ...project, schema,
      assets: project.assets.map(({blob, decoded, objectSources, ...asset}) => {
        const describe = part => ({length:part.size,type:part.type});
        data.push(blob);
        if (decoded) data.push(decoded);
        const objectFiles = (objectSources || []).map(({id,blob:object})=>{
          data.push(object);
          return {id,...describe(object)};
        });
        return {...asset, original:describe(blob), ...(decoded ? {derivative:describe(decoded)} : {}),
          ...(objectFiles.length ? {objectFiles} : {})};
      }),
    };
    const json = new TextEncoder().encode(JSON.stringify(manifest));
    const size = new ArrayBuffer(4);
    new DataView(size).setUint32(0, json.length, true);
    return new Blob([signature, size, json, ...data], {type: "application/octet-stream"});
  }
  async function unpack(file) {
    const invalid = () => new Error("Projektfilen er beskadiget eller har et format, som studiet ikke kan åbne.");
    const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    if (header.length !== 12 || !signature.every((byte, index) => byte === header[index])) throw invalid();
    const size = new DataView(header.buffer).getUint32(8, true);
    if (!size || size > Math.min(file.size - 12, 100_000_000)) throw invalid();
    let manifest;
    try { manifest = JSON.parse(await file.slice(12, 12 + size).text()); }
    catch { throw invalid(); }
    if (![1,schema].includes(manifest?.schema) || !Array.isArray(manifest.assets) || typeof manifest.id !== "string") throw invalid();
    let offset = 12 + size;
    function readPart(part, allowed, limit = Infinity) {
      if (!allowed.includes(part?.type) || !Number.isSafeInteger(part?.length) || part.length < 1 ||
          part.length > limit || offset + part.length > file.size) throw invalid();
      const blob = file.slice(offset,offset+part.length,part.type);
      offset += part.length;
      return blob;
    }
    const ids = new Set();
    const assets = manifest.assets.map(asset => {
      const {original, derivative, objectFiles = [], ...fields} = asset || {};
      if (typeof fields.id !== "string" || ids.has(fields.id) || typeof fields.name !== "string" ||
          !Array.isArray(fields.history) || !fields.history.length ||
          !fields.history.every(entry => entry && typeof entry.label === "string" && entry.state && typeof entry.state === "object") ||
          !Number.isInteger(fields.cursor) || fields.cursor < 0 || !fields.history[fields.cursor] ||
          !Array.isArray(fields.versions)) throw invalid();
      const native = fields.nativeFormat;
      if (native && (manifest.schema !== schema || !["raw","heif"].includes(native) || !derivative)) throw invalid();
      if (!native && derivative) throw invalid();
      ids.add(fields.id);
      const blob = readPart(original,native ? ["application/octet-stream","image/heif","image/heic","image/x-raw"] : types);
      const decoded = derivative ? readPart(derivative,["image/png"]) : undefined;
      if (!Array.isArray(objectFiles) || objectFiles.length > 48) throw invalid();
      const objectIds = new Set();
      const objectSources = objectFiles.map(descriptor=>{
        const id = descriptor?.id;
        if (typeof id !== "string" || !id || id.length > 90 || objectIds.has(id)) throw invalid();
        objectIds.add(id);
        return {id,blob:readPart(descriptor,["image/png"],6_000_000)};
      });
      return {...fields, blob, ...(decoded ? {decoded} : {}), ...(objectSources.length ? {objectSources} : {})};
    });
    if (offset !== file.size) throw invalid();
    return {...defaults(), ...manifest, schema, assets};
  }
  function state(asset) { return asset?.history[asset.cursor]?.state ?? Optics.defaults(); }
  function add(project, blob, name, info, fields = {}) {
    const asset = {
      id: uuid(), name, blob, info, folder: "", rating: 0, deleted: false,
      history: [{state: Optics.defaults(), label: "Original", at: Date.now()}],
      cursor: 0, versions: [], ...fields,
    };
    project.assets.push(asset);
    return asset;
  }
  function commit(asset, next, label, key) {
    if (!asset || (key && asset.history.some(entry => entry.key === key))) return false;
    if (!key && JSON.stringify(state(asset)) === JSON.stringify(next)) return false;
    asset.history.splice(asset.cursor + 1);
    asset.history.push({state: structuredClone(next), label, at: Date.now(), ...(key ? {key} : {})});
    asset.cursor = asset.history.length - 1;
    return true;
  }
  window.GlassProject = {defaults, localRead, localWrite, pack, unpack, state, add, commit, uuid};
})();
