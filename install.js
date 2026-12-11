(() => {
  'use strict';
  let installEvent, registration, verified = false, waiting = false, phase = 'forbereder';
  let probe, verification = 0;
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const localAddress = () => {
    const host = location.hostname;
    if (['localhost','127.0.0.1','[::1]'].includes(host)) return true;
    if (location.protocol !== 'https:' || !/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return false;
    const [a,b,...tail] = host.split('.').map(Number);
    return [a,b,...tail].every(n => n<=255) && (a===10 || (a===192 && b===168) || (a===172 && b>=16 && b<=31));
  };
  // Public/static deployments can edit offline. Native operations require a
  // positive check on the same explicitly supported loopback/private origin.
  async function hostAvailable() {
    if (!localAddress()) return false;
    if (!probe) {
      probe = fetch('/pwa-health',{cache:'no-store',redirect:'error',credentials:'same-origin',signal:AbortSignal.timeout(3500)})
        .then(async response => {
          if (!response.ok || !response.headers.get('content-type')?.startsWith('application/json')) return false;
          const health = await response.json();
          return health.service === 'BisseStudio' && health.localAI === true;
        }).catch(()=>false).finally(()=>{probe=null;});
    }
    return probe;
  }
  const panel = document.createElement('details');
  panel.id = 'bisse-pwa';
  panel.innerHTML = `<summary>App og opdateringer</summary><div class="pwa-panel">
    <p id="pwa-status" role="status" aria-live="polite"></p><p id="pwa-ai"></p>
    <button id="pwa-install" type="button">Installér app</button>
    <button id="pwa-check" type="button">Kontrollér opdatering</button>
    <button id="pwa-save" type="button" hidden>Gem projekt før opdatering</button>
    <p id="pwa-help" aria-live="polite"></p></div>`;
  const footer = document.querySelector('.statusbar');
  if (footer) footer.before(panel);
  else document.body.append(panel);
  const el = id => document.getElementById(id);
  const status = () => ({installed:standalone(),prompt:!!installEvent,offline:verified?'klar':phase,waiting});
  function render() {
    el('pwa-install').hidden = standalone();
    el('pwa-save').hidden = !waiting;
    el('pwa-check').disabled = !registration;
    el('pwa-status').textContent = waiting ? 'Ny version er klar. Gem projektet, luk alle studiets faner og appvinduer på denne enhed, og åbn igen.'
      : verified ? 'Offline-cache klar · '+(navigator.onLine?'netværk tilgængeligt':'offline')
      : phase==='utilgængelig' ? 'Offlineinstallation er utilgængelig. Kontrollér server, lager og sikker forbindelse.'
      : 'Klargør indhold til offlinebrug …';
    el('pwa-ai').textContent = 'Automatisk motivmarkering og lyskorrektion kører på enheden. MI-GAN og RAW/HEIF kræver den lokale studioserver.';
    document.dispatchEvent(new Event('studio-install'));
  }
  async function prompt() {
    if (!installEvent) return null;
    const event = installEvent;
    installEvent = null;
    try { await event.prompt(); return (await event.userChoice).outcome; }
    finally {render();}
  }
  window.StudioInstall = Object.freeze({status,prompt,hostAvailable});
  el('pwa-install').onclick = async () => {
    try {
      if (!await prompt()) el('pwa-help').textContent='Brug browserens menu → Installér app / Føj til startskærm.';
    } catch {el('pwa-help').textContent='Åbn browserens installationsmenu for dette websted.';}
  };
  el('pwa-check').onclick = async () => {
    if (!registration) return;
    try {
      await registration.update();
      el('pwa-help').textContent = 'Kontrol gennemført. En eventuel ny version vises, når cachen er klar.';
    } catch { el('pwa-help').textContent = 'Opdateringskontrol mislykkedes. Prøv igen, når serveren er tilgængelig.'; }
  };
  el('pwa-save').onclick = () => el('action-save')?.click();
  window.addEventListener('beforeinstallprompt', event=>{event.preventDefault();installEvent=event;render();});
  window.addEventListener('appinstalled', ()=>{installEvent=null;render();});
  window.addEventListener('online', render);
  window.addEventListener('offline', render);
  function checkController() {
    const current = ++verification, worker = navigator.serviceWorker.controller;
    verified=false;
    if (!worker) {render();return;}
    const channel = new MessageChannel();
    const timer = setTimeout(()=>channel.port1.close(),3500);
    channel.port1.onmessage = ({data}) => {
      clearTimeout(timer);channel.port1.close();
      if (verification!==current) return;
      verified = typeof data?.release === 'string' && data.release.startsWith('1.10.1-pwa-');
      render();
    };
    try { worker.postMessage({type:'BISSE_OFFLINE_VERSION'},[channel.port2]); }
    catch {clearTimeout(timer);channel.port1.close();}
    render();
  }
  function observe(worker) {
    if (!worker) return;
    function changed() {
      if (worker.state==='installed' && navigator.serviceWorker.controller) {
        waiting=true;panel.open=true;
      } else if(worker.state==='redundant' && !verified) {
        phase='utilgængelig';
      }
      if (worker.state==='redundant') el('pwa-help').textContent='En cacheinstallation blev afbrudt. Prøv opdateringen igen med forbindelse til serveren.';
      render();
    }
    worker.addEventListener('statechange', changed);
    changed();
  }
  if (!window.isSecureContext || !('serviceWorker' in navigator)) {
    phase='utilgængelig';
    el('pwa-help').textContent='Brug HTTPS eller localhost til installation.';
    render();return;
  }
  navigator.serviceWorker.addEventListener('controllerchange',()=>{
    waiting=!!registration?.waiting;checkController();
  });
  navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).then(reg=>{
    registration=reg;waiting=!!reg.waiting;
    if (waiting) panel.open=true;
    observe(reg.installing);
    reg.addEventListener('updatefound',()=>observe(reg.installing));
    checkController();
  }).catch(()=>{ phase='utilgængelig';render(); });
  render();
})();
