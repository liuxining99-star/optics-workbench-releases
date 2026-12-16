// The two workers have different scopes but the same project origin. Share only
// a build-time list of public program bytes, never projects or arbitrary GETs.
function createRuntimeCache(files) {
  const scope=new URL(self.registration.scope);
  const site=new URL('../',scope);
  const name='optics-runtime-v1:'+site.pathname;
  const pending=new Map();
  const packages=Object.keys(files).filter(key=>/\/(?:numpy|scipy)-[^/]+\.whl$/.test(key));

  function responseFor(key,bytes){
    const type=key.endsWith('.wasm')?'application/wasm':
      key.endsWith('.mjs')?'application/javascript':
      key.endsWith('.json')?'application/json':'application/octet-stream';
    // fetch() decodes compressed responses. Never copy their Content-Encoding
    // or the wire length to the new response. Modules resolve relative to the
    // URL the caller used, including the isolated PL alias.
    return new Response(bytes,{headers:{'Content-Type':type,'Content-Length':String(bytes.byteLength)}});
  }
  async function equal(bytes,[size,hash]){
    if(bytes.byteLength!==size)return false;
    const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
    return Array.from(digest,x=>x.toString(16).padStart(2,'0')).join('')===hash;
  }
  async function fetchFile(key,attempt){
    const url=new URL(key,key.startsWith('pl/')?site:scope);
    const abort=new AbortController();
    // Reset the deadline on actual progress. A slow transfer with a steady
    // stream is fine; a 200 followed by a stalled body also needs recovery.
    let timer;
    const progress=()=>{
      clearTimeout(timer);
      timer=setTimeout(()=>abort.abort(),attempt?18000:12000);
    };
    progress();
    try{
      const res=await fetch(url,{credentials:'omit',mode:'same-origin',redirect:'error',
        cache:attempt?'reload':'default',signal:abort.signal});
      if(res.status!==200){
        if(attempt<2&&[408,502,503,504].includes(res.status)&&
           ['0',null].includes(res.headers.get('Retry-After'))){
          res.body?.cancel().catch(()=>{});
          throw new Error('临时网络错误');
        }
        res.body?.cancel().catch(()=>{});
        return {status:res.status,statusText:res.statusText,headers:res.headers};
      }
      const reader=res.body.getReader(), bytes=new Uint8Array(files[key][0]);
      let written=0;
      for(;;){
        const {done,value}=await reader.read();
        if(done)break;
        if(!value.byteLength)continue;
        if(written+value.byteLength>bytes.length){
          reader.cancel().catch(()=>{});
          throw new Error('计算组件大小不符');
        }
        bytes.set(value,written);
        written+=value.byteLength;
        progress();
      }
      clearTimeout(timer);
      if(written!==bytes.length||!await equal(bytes,files[key]))throw new Error('计算组件校验失败');
      return {bytes,store:!/\b(private|no-store)\b/i.test(res.headers.get('Cache-Control')||'')};
    }finally{clearTimeout(timer);}
  }
  async function load(key,background){
    const locks=self.navigator?.locks;
    // The other scope can start the same download before cache.put finishes.
    // Use one lock per digest, not per application, so unrelated files can
    // still download in parallel. Storage restrictions must never block use.
    if(locks?.request&&typeof AbortSignal!=='undefined'&&AbortSignal.timeout){
      let acquired=false;
      try{
        return await locks.request(name+':'+files[key][1],{signal:AbortSignal.timeout(18000)},()=>{
          acquired=true;
          return readOrFetch(key,background);
        });
      }catch(error){
        if(acquired)throw error; // The download already used its retry budget.
        if(background&&error.name==='TimeoutError')return null;
      }
    }
    return readOrFetch(key,background);
  }
  async function canStore(){
    try{
      const estimate=await self.navigator?.storage?.estimate?.();
      return !estimate||estimate.quota-estimate.usage>128*1024**2;
    }catch{return false;}
  }
  async function readOrFetch(key,background){
    // One slot per resource (including one per wheel family) keeps storage
    // bounded across upgrades. Verify the bytes on every read, even after a
    // worker update or when the two releases use different versions.
    const file=key.split('/').pop().replace(/^(numpy|scipy)-.+\.whl$/,'$1.whl');
    const slot=new URL('.runtime/'+file,site).href;
    let cache;
    try{
      cache=await caches.open(name);
      const hit=await cache.match(slot);
      if(hit&&hit.status===200){
        const bytes=await hit.arrayBuffer();
        if(await equal(bytes,files[key]))return {bytes};
      }
    }catch{cache=null;}
    if(background&&(!cache||!await canStore()))return null;
    for(let attempt=0;;attempt++){
      let result;
      try{result=await fetchFile(key,attempt);}
      catch(error){
        if(attempt>=2)throw error;
        await new Promise(done=>setTimeout(done,attempt?850:250));
        continue;
      }
      if(cache&&result.store){
        try{
          if(await canStore())
            await cache.put(slot,responseFor(key,result.bytes));
        }catch{/* Disabled storage or quota pressure must not block computation. */}
      }
      return result;
    }
  }
  function get(key,background=false){
    if(!pending.has(key)){
      const task=load(key,background).finally(()=>pending.delete(key));
      pending.set(key,task);
    }
    return pending.get(key);
  }
  return (event,key)=>{
    const req=event.request;
    if(req.method!=='GET'||!Object.hasOwn(files,key)||req.headers.has('Range')||
       req.headers.has('Authorization')||!['default','force-cache'].includes(req.cache)||
       !self.crypto?.subtle)return;
    const task=get(key);
    if(key.endsWith('/pyodide.asm.wasm')&&!self.navigator?.connection?.saveData){
      // The published workers always request these packages after Pyodide
      // starts. Overlap their transfer only once the solver has been opened.
      for(const pkg of packages)
        event.waitUntil(get(pkg,true).then(()=>{},()=>{}));
    }
    return task.then(async result=>{
      // A speculative read may have opted out of storage. The real read
      // must still run if its caller arrived while that check was in flight.
      const value=result||await get(key);
      return value.status?new Response(null,value):responseFor(key,value.bytes);
    });
  };
}
