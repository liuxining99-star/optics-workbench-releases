// Request isolation before loading the app, never after an experiment has opened.
const entry = document.getElementById('film-entry');
const root = new URL('./', import.meta.url);
async function enablePause() {
  if (globalThis.crossOriginIsolated || !navigator.serviceWorker) return false;
  const key = 'film-isolation-attempt';
  try {
    if (sessionStorage.getItem(key) || navigator.serviceWorker.controller) return false;
    const register = navigator.serviceWorker.register(new URL('isolation.js', root), {scope:root.pathname})
      .then(() => navigator.serviceWorker.ready).then(reg => reg.scope === root.href);
    const ready = await Promise.race([register, new Promise(done => setTimeout(()=>done(false),3000))]);
    if (ready) sessionStorage.setItem(key,'1');
    return ready;
  } catch { return false; }
}
if (await enablePause()) {
  location.reload();
} else {
  try { await import(entry.dataset.main); }
  catch {
    const status = document.getElementById('startup-status');
    if (status) status.firstChild.textContent = '工作台资源未能完整加载，请刷新重试或下载 Windows 离线包。';
  }
}
