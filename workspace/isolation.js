// Scope is /workspace/ only. The two workers can reuse identical runtime
// files. No experiment caching, uploads, helper requests or replay of writes.
const runtimeFiles=null;
const base=new URL(self.registration.scope);
const site=new URL('../',base);
// Never hand a partial PL entry to a frame. Retry a broken download once,
// without replaying application actions or overriding server instructions.
async function readEntry(target){
  for(let attempt=0; ; attempt++){
    try{
      const res=await fetch(target,attempt?{cache:'reload'}:{});
      if(res.status!==200||res.redirected||res.type!=='basic')return res;
      const bytes=await res.arrayBuffer();
      const headers=new Headers(res.headers);
      headers.delete('Content-Encoding');
      headers.set('Content-Length',String(bytes.byteLength));
      return new Response(bytes,{headers});
    }catch(error){
      if(target.signal.aborted||!['TypeError','NetworkError'].includes(error.name))throw error;
      if(attempt)return new Response(null,{status:502,headers:{'Cache-Control':'no-store'}});
    }
  }
}
self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',event=>{
  const req=event.request;
  if(!['GET','HEAD'].includes(req.method)||req.cache==='only-if-cached')return;
  const url=new URL(req.url);
  if(url.origin!==base.origin||!url.pathname.startsWith(base.pathname))return;
  const key=url.pathname.slice(base.pathname.length);
  const light=key==='pl/'&&req.mode==='navigate'&&/^[a-f0-9]{24}$/.test(url.searchParams.get('ui')||'');
  const entry=key==='light-workbench.js'||key==='pl/workbench.js';
  const program=!url.search&&runtimeFiles?.(event,key);
  if(program){event.respondWith(program);return;}
  // The PL release checks ../version.json relative to its entry. Route only
  // the known static directories, never arbitrary paths supplied by a visitor.
  const pl=/^pl\/(?:index\.html|workbench(?:\.js|-manifest\.json)|(?:app|shared|runtime|engine|licenses)\/[A-Za-z0-9._/-]+)?$/.test(key);
  const alias=pl||key==='version.json';
  const isolate=req.mode==='navigate'||req.destination==='worker'||req.destination==='sharedworker';
  if(!alias&&!entry&&!(isolate&&(key===''||key==='index.html')))return;
  event.respondWith((async()=>{
    const path=light?new URL('pl-entry.html?v='+url.searchParams.get('ui'),base):new URL(key+url.search,alias?site:base);
    const target=alias||entry?new Request(path,{
      method:req.method,cache:req.cache,credentials:'omit',redirect:'error',
      signal:req.signal,headers:req.headers
    }):req;
    if(entry&&req.method==='GET'&&!req.headers.has('Range')&&!isolate)
      return readEntry(target);
    const response=await fetch(target);
    if(!response.ok||response.redirected||response.type!=='basic')return response;
    const headers=new Headers(response.headers);
    if(isolate){
      headers.set('Cross-Origin-Opener-Policy','same-origin');
      headers.set('Cross-Origin-Embedder-Policy','require-corp');
    }
    // Keep relative URLs inside the tab's isolated scope, including workers.
    return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
  })());
});
