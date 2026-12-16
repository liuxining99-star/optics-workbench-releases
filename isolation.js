// Retry only immutable program files. Never replay imports, fits or helper traffic.
const runtimeFiles=null;
const transient = new Set([408, 502, 503, 504]);
async function readAsset(request, script) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(request, attempt ? {cache:'reload'} : {});
      // Only the small release scripts need to finish before respondWith.
      // A broken stream after HTTP 200 otherwise bypasses the retry limit
      // and can leave WebKit unable to load this module in the next frame.
      if (script && response.status===200 && !response.redirected && response.type==='basic') {
        const bytes = await response.arrayBuffer();
        const headers = new Headers(response.headers);
        headers.delete('Content-Encoding');
        headers.set('Content-Length',String(bytes.byteLength));
        return new Response(bytes,{headers});
      }
      if (!transient.has(response.status) || attempt >= 2 || request.signal.aborted) return response;
      const wait = response.headers.get('Retry-After');
      if (wait && wait !== '0') return response;
      response.body?.cancel().catch(()=>{});
    } catch (error) {
      if (request.signal.aborted || !['TypeError','NetworkError'].includes(error.name)) throw error;
      if (attempt >= 2) {
        if (script) return new Response(null,{status:502,headers:{'Cache-Control':'no-store'}});
        throw error;
      }
    }
    await new Promise(done => setTimeout(done, attempt ? 950 : 250));
    request.signal.throwIfAborted();
  }
}

self.addEventListener('fetch', event => {
  const request=event.request;
  const scope=self.registration.scope;
  if (request.method!=='GET' || !request.url.startsWith(scope)) return;
  const program=runtimeFiles?.(event,request.url.slice(scope.length));
  if(program){event.respondWith(program);return;}
  const asset = /^(releases|runtimes)\/[a-f0-9]{24}\//.test(request.url.slice(scope.length))
      && !request.headers.has('Range') && request.cache !== 'only-if-cached';
  const isolate = request.mode==='navigate' || request.destination==='worker';
  if (!asset && !isolate) return;
  event.respondWith((async()=>{
    const script = request.destination==='script' && request.url.startsWith(scope+'releases/');
    const response = await (asset ? readAsset(request,script) : fetch(request));
    if (!isolate || !response.ok || response.redirected || response.type!=='basic') return response;
    const headers = new Headers(response.headers);
    headers.set('Cross-Origin-Opener-Policy','same-origin');
    headers.set('Cross-Origin-Embedder-Policy','require-corp');
    return new Response(response.body, {status:response.status,statusText:response.statusText,headers});
  })());
});
