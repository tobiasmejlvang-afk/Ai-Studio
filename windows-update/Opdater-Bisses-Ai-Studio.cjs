'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {execFileSync} = require('node:child_process');
const {Readable, Transform} = require('node:stream');
const {pipeline} = require('node:stream/promises');

const archiveName = 'Bisse-Ai-Studio-1.7-Windows.zip';
const archiveRoot = 'Bisse-Ai-Studio-1.7';
const archiveBytes = 98791472;
const archiveSha256 = '7125bc4fb099e5f41fce07cf336601f3d1152b13ce3770a43d62669138e94fa6';
const releaseUrl = 'https://github.com/tobiasmejlvang-afk/Ai-Studio/releases/download/v1.7/' + archiveName;
const allowedHosts = new Set(['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com']);
const requiredFiles = ['server.cjs', 'Start-Windows.cmd', 'Start-Bisses-Ai-Studio.cmd', 'index.html', 'sw.js', 'pwa-release.json'];
const stagePrefix = '.bisse-opdatering-';
const lockName = '.bisse-opdateringslaas';

function readArguments(args) {
  if (args.length === 0) return null;
  if (args.length === 2 && args[0] === '--local-zip' && args[1]) return path.resolve(args[1]);
  throw new Error('Brug opdateringen fra studiets mappe. En lokal pakke kan vælges med --local-zip "sti til Windows-pakken".');
}

function systemTool(name) {
  const windows = process.env.SystemRoot;
  if (!windows) throw new Error('Windows-mappen kan ikke findes.');
  for (const folder of ['Sysnative', 'System32']) {
    const tool = path.join(windows, folder, name);
    if (fs.existsSync(tool)) return tool;
  }
  throw new Error('Windows-værktøjet ' + name + ' mangler.');
}

function toolOutput(name, args, settings = {}) {
  return execFileSync(systemTool(name), args, {
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
    ...settings,
  });
}

function checkServerPort() {
  const connections = toolOutput('netstat.exe', ['-an']);
  const occupied = /^\s*TCP\s+\S+:47612\s+(?:0\.0\.0\.0:0|\[::\]:0|\*:\*)\s+\S+/im.test(connections);
  if (occupied) {
    throw new Error('Port 47612 er i brug. Gem en .bisse-kopi, luk alle studiets vinduer, og stop studiets server med Ctrl+C. Kør opdateringen igen.');
  }
}

function attributeInfo(target) {
  return fs.lstatSync(target, {throwIfNoEntry: false});
}

function validatePath(target, expected) {
  const info = attributeInfo(target);
  if (!info) return null;
  const matches = expected === 'directory' ? info.isDirectory() : info.isFile();
  if (info.isSymbolicLink() || !matches) {
    throw new Error('Forventede en almindelig ' + (expected === 'directory' ? 'mappe' : 'fil') + ' ved ' + target);
  }
  return info;
}

function validateDirectoryChain(directory, checked = new Set()) {
  const pending = [];
  for (let current = directory; !checked.has(current); current = path.dirname(current)) {
    const exists = validatePath(current, 'directory');
    if (exists) pending.push(current);
    if (path.dirname(current) === current) break;
  }
  for (const item of pending) checked.add(item);
}

function findInstallation() {
  const root = path.resolve(process.cwd());
  if (path.dirname(root) === root) throw new Error('Åbn opdateringen fra studiets installationsmappe.');
  validateDirectoryChain(root);
  const server = path.join(root, 'server.cjs');
  const launcher = path.join(root, 'Start-Bisses-Ai-Studio.cmd');
  if (!validatePath(server, 'file') || !validatePath(launcher, 'file') ||
      !fs.readFileSync(server, 'utf8').includes('47612') ||
      !fs.readFileSync(launcher, 'utf8').includes('server.cjs')) {
    throw new Error('Mappen indeholder ikke en genkendelig Bisse’s Ai Studio-installation. Læg opdateringens to filer i studiets mappe.');
  }
  return root;
}

async function officialResponse() {
  let url = new URL(releaseUrl);
  const signal = AbortSignal.timeout(600000);
  for (let attempt = 0; attempt < 5; attempt++) {
    if (url.protocol !== 'https:' || !allowedHosts.has(url.hostname) || url.username || url.password) {
      throw new Error('GitHub omdirigerede til en ukendt adresse.');
    }
    const response = await fetch(url, {redirect: 'manual', signal});
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (!location) throw new Error('GitHub sendte en omdirigering uden adresse.');
      url = new URL(location, url);
      continue;
    }
    const length = response.headers.get('content-length');
    if (!response.ok || !response.body || (length !== null && Number(length) !== archiveBytes)) {
      await response.body?.cancel();
      throw new Error('GitHub leverede ikke den forventede Windows-pakke (' + response.status + ').');
    }
    return response;
  }
  throw new Error('GitHub omdirigerede download for mange gange.');
}

async function stageArchive(localPath, stagedZip) {
  let source;
  if (localPath) {
    validateDirectoryChain(path.dirname(localPath));
    if (validatePath(localPath, 'file')?.size !== archiveBytes) {
      throw new Error('Windows-pakken har en anden størrelse end den officielle udgivelse.');
    }
    source = fs.createReadStream(localPath);
  } else {
    let response;
    try { response = await officialResponse(); }
    catch (error) {
      const details = error.cause?.code || error.message;
      throw new Error('Hent Windows-pakken via GitHub i browseren, og læg den i studiets mappe før næste forsøg. Downloadfejl: ' + details);
    }
    source = Readable.fromWeb(response.body);
  }
  let bytes = 0;
  const digest = createHash('sha256');
  const verify = new Transform({
    transform(chunk, encoding, done) {
      bytes += chunk.length;
      if (bytes > archiveBytes) {
        done(new Error('Windows-pakken overstiger den forventede størrelse.'));
        return;
      }
      digest.update(chunk);
      done(null, chunk);
    },
  });
  await pipeline(source, verify, fs.createWriteStream(stagedZip, {flags: 'wx'}));
  if (bytes !== archiveBytes || digest.digest('hex') !== archiveSha256) {
    throw new Error('Windows-pakken matcher ikke den officielle 1.7-udgivelse. Ingen programfiler er udskiftet.');
  }
}

function validPart(part) {
  return part && !/[<>:"\\|?*\x00-\x1f]/.test(part) && !/[. ]$/.test(part) &&
    !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$)(?:\.|$)/i.test(part);
}

function inspectArchive(stagedZip) {
  const listing = toolOutput('tar.exe', ['-tvf', stagedZip]);
  const entries = new Map();
  for (const line of listing.split(/\r?\n/).filter(Boolean)) {
    const starts = line.indexOf(archiveRoot + '/');
    const kind = line[0];
    if (starts < 0 || !['-', 'd'].includes(kind)) {
      throw new Error('ZIP-pakken indeholder en sti uden for udgivelsesmappen eller en linkpost.');
    }
    const relative = line.slice(starts + archiveRoot.length + 1).replace(/\/$/, '');
    if (!relative && kind === 'd') continue;
    const key = relative.toLowerCase();
    if (!relative.split('/').every(validPart) || entries.has(key) || key === lockName || key.startsWith(stagePrefix)) {
      throw new Error('ZIP-pakken indeholder et ugyldigt eller dobbelt filnavn.');
    }
    entries.set(key, kind);
  }
  if (entries.size < requiredFiles.length || entries.size > 6000 ||
      requiredFiles.some(name => entries.get(name.toLowerCase()) !== '-')) {
    throw new Error('ZIP-pakken mangler forventede programfiler.');
  }
  for (const name of entries.keys()) {
    for (let parent = path.posix.dirname(name); parent !== '.'; parent = path.posix.dirname(parent)) {
      if (entries.get(parent) === '-') throw new Error('ZIP-pakken bruger samme sti til fil og mappe.');
    }
  }
  return entries;
}

function extractedFiles(parent, entries) {
  const root = path.join(parent, archiveRoot);
  const top = fs.readdirSync(parent);
  if (top.length !== 1 || top[0] !== archiveRoot || !validatePath(root, 'directory')) {
    throw new Error('Den udpakkede programmappe har en ukendt struktur.');
  }
  const files = [];
  function walk(directory, relativeDirectory = '') {
    for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
      const full = path.join(directory, entry.name);
      const relative = relativeDirectory ? relativeDirectory + '/' + entry.name : entry.name;
      if (!validPart(entry.name)) throw new Error('Ugyldig sti fundet efter udpakning.');
      if (entry.isDirectory()) walk(full, relative);
      else {
        const info = validatePath(full, 'file');
        if (info.nlink !== 1 || entries.get(relative.toLowerCase()) !== '-') {
          throw new Error('Udpakningen indeholder en ukendt fil eller et link.');
        }
        files.push(relative);
      }
    }
  }
  walk(root);
  if (files.length !== [...entries.values()].filter(kind => kind === '-').length) {
    throw new Error('Udtrækket mangler filer fra den officielle pakke.');
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'pwa-release.json'), 'utf8'));
  if (manifest.version !== '1.7-pwa') throw new Error('ZIP-pakken indeholder ikke Bisse’s Ai Studio 1.7.');
  return {root, names: files.sort()};
}

function makeParents(directory, created) {
  const missing = [];
  for (let current = directory; !validatePath(current, 'directory'); current = path.dirname(current)) {
    missing.push(current);
  }
  for (const folder of missing.reverse()) {
    fs.mkdirSync(folder);
    created.push(folder);
  }
}

function install(root, stage, unpacked) {
  const checked = new Set();
  const plan = unpacked.names.map(relative => {
    const target = path.join(root, relative);
    validateDirectoryChain(path.dirname(target), checked);
    return {relative, target, previous: Boolean(validatePath(target, 'file'))};
  });
  const backup = fs.mkdtempSync(path.join(path.dirname(root), 'Bisse-backup-'));
  const originals = path.join(backup, 'programfiler');
  const changed = [];
  const created = [];
  for (const row of plan) {
    if (!row.previous) continue;
    const old = path.join(originals, row.relative);
    fs.mkdirSync(path.dirname(old), {recursive: true});
    fs.copyFileSync(row.target, old, fs.constants.COPYFILE_EXCL);
  }
  fs.writeFileSync(path.join(backup, 'opdatering.json'), JSON.stringify({
    installation: root, version: '1.7', sha256: archiveSha256,
    files: plan.map(({relative, previous}) => ({relative, previous})),
  }, null, 2), {flag: 'wx'});
  checkServerPort();
  console.log('Installerer 1.7. Programmer erstattes på samme sti, og projektlageret berøres ikke.');
  try {
    for (const row of plan) {
      makeParents(path.dirname(row.target), created);
      const nowExists = Boolean(validatePath(row.target, 'file'));
      if (nowExists !== row.previous) throw new Error('En anden proces ændrede ' + row.target);
      fs.renameSync(path.join(unpacked.root, row.relative), row.target);
      changed.push(row);
    }
  } catch (error) {
    const failed = [];
    for (const row of changed.reverse()) {
      try {
        validateDirectoryChain(path.dirname(row.target));
        if (row.previous) {
          const restored = path.join(stage, 'gendan');
          fs.copyFileSync(path.join(originals, row.relative), restored);
          fs.renameSync(restored, row.target);
        } else {
          validatePath(row.target, 'file');
          fs.unlinkSync(row.target);
        }
      } catch {
        failed.push(row.relative);
      }
    }
    for (const directory of created.reverse()) {
      try { fs.rmdirSync(directory); } catch { /* Behold mapper, hvis en anden proces anvender dem. */ }
    }
    if (failed.length) {
      throw new Error('Opdatering afbrudt. Gendan følgende filer fra ' + backup + ' - ' + failed.join(', '), {cause: error});
    }
    throw new Error('Opdateringen blev rullet tilbage. Sikkerhedskopi i ' + backup + '. Årsag - ' + error.message, {cause: error});
  }
  return backup;
}

async function main() {
  if (process.platform !== 'win32' || Number(process.versions.node.split('.')[0]) < 20) {
    throw new Error('Opdateringen kræver Windows og Node.js 20 eller nyere.');
  }
  const explicitZip = readArguments(process.argv.slice(2));
  const root = findInstallation();
  const adjacentZip = path.join(root, archiveName);
  const localZip = explicitZip ?? (attributeInfo(adjacentZip) ? adjacentZip : null);
  checkServerPort();
  const lock = path.join(root, lockName);
  const descriptor = fs.openSync(lock, 'wx');
  let stage;
  try {
    stage = fs.mkdtempSync(path.join(root, stagePrefix));
    const stagedZip = path.join(stage, archiveName);
    console.log(localZip ? 'Kontrollerer den lokale Windows-pakke …' : 'Henter den officielle Windows-pakke fra GitHub …');
    await stageArchive(localZip, stagedZip);
    const entries = inspectArchive(stagedZip);
    const extracted = path.join(stage, 'filer');
    fs.mkdirSync(extracted);
    console.log('Pakker den kontrollerede 1.7-udgivelse ud …');
    toolOutput('tar.exe', ['-xf', stagedZip, '--no-same-owner', '--no-same-permissions'], {cwd: extracted});
    const unpacked = extractedFiles(extracted, entries);
    checkServerPort();
    const backup = install(root, stage, unpacked);
    console.log('Bisse’s Ai Studio 1.7 er installeret. Start med Start-Windows.cmd på samme adresse og i samme browserprofil.');
    console.log('Sikkerhedskopi af udskiftede programfiler findes i ' + backup);
  } finally {
    fs.closeSync(descriptor);
    fs.unlinkSync(lock);
    if (stage && path.dirname(stage) === root && path.basename(stage).startsWith(stagePrefix)) {
      try {
        validatePath(stage, 'directory');
        fs.rmSync(stage, {recursive: true, force: true, maxRetries: 2});
      } catch {
        console.error('Den midlertidige arbejdsmappe kunne ikke ryddes. Den ligger i ' + stage);
      }
    }
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
