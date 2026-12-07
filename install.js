(() => {
  let deferred, workerState = "forbereder";
  const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const changed = () => document.dispatchEvent(new Event("studio-install"));
  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    deferred = event;
    changed();
  });
  window.addEventListener("appinstalled", () => {deferred=null;changed();});
  if ("serviceWorker" in navigator && window.isSecureContext) {
    navigator.serviceWorker.register("./sw.js").then(()=>{
      if (navigator.serviceWorker.controller) {workerState="klar";changed();}
      navigator.serviceWorker.addEventListener("controllerchange",()=>{workerState="klar";changed();});
    }).catch(()=>{workerState="utilgængelig";changed();});
  } else workerState="utilgængelig";

  window.StudioInstall = {
    status:()=>({installed:standalone(), prompt:Boolean(deferred), offline:workerState}),
    async prompt() {
      if (!deferred) return null;
      const event = deferred;
      deferred = null;
      try { await event.prompt(); return (await event.userChoice).outcome; }
      finally {changed();}
    },
  };
})();
