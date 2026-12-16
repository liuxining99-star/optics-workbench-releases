// Request isolation before loading the app, never after an experiment has opened.
const entry = document.getElementById('film-entry');
const root = new URL('./', import.meta.url);
const address = new URL(location.href);
const retried = address.searchParams.has('_film_entry');
if (retried) {
  address.searchParams.delete('_film_entry');
  history.replaceState(history.state, '', address);
}
// Only at startup. A cached entry can reference a version older than the one
// retained on the site. Do not retry partial app initialization or active work.
async function recoverEntry(status, error) {
  if (!status || retried || status.hidden || !status.offsetHeight) return false;
  const old = new URL(entry.dataset.main, root);
  if (!old.href.startsWith(root.href+'releases/')) return false;
  // Browsers without a controlling worker can retry the initial module graph
  // once. Never reload after the application starts or for an execution error.
  if (!navigator.serviceWorker?.controller && error?.name === 'TypeError' &&
      /fetch dynamically imported module|loading dynamically imported module|importing a module script failed/i.test(error.message) &&
      performance.getEntriesByType('resource').some(r =>
        r.name.startsWith(root.href+'releases/') && [502,503,504].includes(r.responseStatus))) {
    address.searchParams.set('_film_entry','network');
    location.replace(address);
    return true;
  }
  const options = {cache:'no-store', credentials:'omit', redirect:'error', signal:AbortSignal.timeout(8000)};
  const missing = await fetch(old, {...options, method:'HEAD'});
  if (missing.status!==404) return false;
  const info = await fetch(new URL('release.json?check='+Date.now(),root), options);
  if (!info.ok || status.hidden) return false;
  const {id} = await info.json();
  if (!/^[a-f0-9]{24}$/.test(id) || old.pathname.includes('/'+id+'/')) return false;
  address.searchParams.set('_film_entry',id);
  location.replace(address);
  return true;
}
async function enablePause() {
  if (globalThis.crossOriginIsolated || !navigator.serviceWorker) return false;
  const key = 'film-isolation-attempt';
  try {
    if (sessionStorage.getItem(key) || navigator.serviceWorker.controller) return false;
    const register = navigator.serviceWorker.register(new URL('isolation.js', root), {scope:root.pathname})
      .then(reg => reg?.scope === root.href ? navigator.serviceWorker.ready : null)
      .then(reg => reg?.scope === root.href);
    const ready = await Promise.race([register, new Promise(done => setTimeout(()=>done(false),3000))]);
    if (ready) sessionStorage.setItem(key,'1');
    return ready;
  } catch { return false; }
}
if (await enablePause()) {
  location.reload();
} else {
  try { await import(entry.dataset.main); }
  catch (error) {
    const status = document.getElementById('startup-status');
    if (!await recoverEntry(status,error).catch(()=>false) && status && !status.hidden) {
      status.firstChild.textContent = '工作台资源未能完整加载，请刷新重试或下载 Windows 离线包。';
      status.dataset.loadError = 'entry';
    }
  }
}
