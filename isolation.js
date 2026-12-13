// Only film navigations and worker scripts need these response headers.
// No cache, no access to spectra, local helper traffic or other workbench paths.
self.addEventListener('fetch', event => {
  const request=event.request;
  if (request.method!=='GET' || !request.url.startsWith(self.registration.scope) ||
      (request.mode!=='navigate' && request.destination!=='worker')) return;
  event.respondWith((async()=>{
    const response = await fetch(request);
    if (!response.ok || response.redirected || response.type!=='basic') return response;
    const headers = new Headers(response.headers);
    headers.set('Cross-Origin-Opener-Policy','same-origin');
    headers.set('Cross-Origin-Embedder-Policy','require-corp');
    return new Response(response.body, {status:response.status,statusText:response.statusText,headers});
  })());
});
