import assert from 'node:assert/strict';
import {createHash,webcrypto} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';

const script=readFileSync(new URL('../runtime-cache.js',import.meta.url),'utf8');
const wasm='pyodide.asm.wasm',wheel='numpy-2-temporary.whl';
const signature=body=>[body.length,createHash('sha256').update(body).digest('hex')];
function fixture({pl=false,files={[wasm]:'wasm'},slots=new Map(),storage=true,quota=Infinity,
                  write=true,saveData=false,subtle=true,replies=[],locks}={}){
  const site='https://example.test/project/';
  const scope=site+(pl?'workspace/':'film/'),prefix=pl?'pl/runtime/':'runtimes/'+'f'.repeat(24)+'/';
  const catalog=Object.fromEntries(Object.entries(files).map(([key,value])=>[prefix+key,signature(value)]));
  const calls=[],background=[],writes=[],delays=[],timers=new Map();
  let serial=0;
  const cache={
    async match(key){return slots.get(key)?.clone();},
    async put(key,response){
      writes.push(key);
      if(!write)throw Error('quota exceeded');
      slots.set(key,response);
    }
  };
  const self={registration:{scope},crypto:subtle?webcrypto:null,
    navigator:{connection:{saveData},locks,storage:{async estimate(){return {usage:0,quota};}}}};
  const handler=runInNewContext(script+'\ncreateRuntimeCache(catalog)',{
    catalog,self,URL,Response,AbortController,AbortSignal,crypto:self.crypto,
    caches:{async open(name){
      if(!storage)throw Error('blocked');
      assert.equal(name,'optics-runtime-v1:/project/');
      return cache;
    }},
    async fetch(url,options){
      calls.push([url.href,options.cache]);
      assert.equal(options.credentials,'omit');
      assert.equal(options.redirect,'error');
      const item=replies.shift();
      if(item instanceof Error)throw item;
      if(typeof item==='function')return item(options.signal,timers);
      return item??new Response(files[url.pathname.split('/').at(-1)]);
    },
    setTimeout(fn,ms){
      if(ms<2000){delays.push(ms);queueMicrotask(fn);}
      else timers.set(++serial,fn);
      return serial;
    },
    clearTimeout(id){timers.delete(id);}
  });
  function get(name=wasm,options={}){
    const key=prefix+name;
    const request=new Request(scope+key,options);
    return handler({request,waitUntil:task=>background.push(task)},key);
  }
  return {get,calls,writes,slots,delays,timers,background};
}
test('same file requests coalesce, independent scopes reuse only exact program bytes',async()=>{
  const film=fixture();
  const responses=await Promise.all([film.get(),film.get()]);
  assert.equal(film.calls.length,1);
  for(const res of responses){
    assert.equal(res.headers.get('content-type'),'application/wasm');
    assert.equal(await res.text(),'wasm');
  }
  const other=fixture({pl:true,slots:film.slots});
  assert.equal(await (await other.get()).text(),'wasm');
  assert.equal(other.calls.length,0);
  const changed=fixture({pl:true,slots:film.slots,files:{[wasm]:'next'}});
  assert.equal(await (await changed.get()).text(),'next');
  assert.equal(changed.calls.length,1);
  assert.equal(changed.slots.size,1);
  assert.equal(changed.calls[0][0],'https://example.test/project/pl/runtime/'+wasm);
  assert.equal(await (await film.get()).text(),'wasm');
  assert.equal(film.calls.length,2);
});

test('simultaneous cold starts share one transfer per digest and never reset the retry budget',async()=>{
  const slots=new Map(),tails=new Map();
  const locks={request(name,options,fn){
    assert(options.signal);const task=(tails.get(name)||Promise.resolve()).then(fn,fn);
    tails.set(name,task);return task;
  }};
  const files={[wasm]:'wasm',[wheel]:'wheel'};
  const film=fixture({slots,locks,files}),pl=fixture({slots,locks,files,pl:true});
  await Promise.all([film.get(),pl.get(),film.get(wheel),pl.get(wheel)]);
  assert.equal(film.calls.length+pl.calls.length,2);assert.equal(slots.size,2);
  const denied=fixture({locks:{request(){throw new Error('denied');}}});
  assert.equal(await (await denied.get()).text(),'wasm');
  const broken=fixture({locks,replies:[1,2,3].map(()=>new Response('bad'))});
  await assert.rejects(broken.get(),/校验/);assert.equal(broken.calls.length,3);
  const low=fixture({files,quota:1024});
  await low.get();await Promise.all(low.background);
  assert.equal(low.calls.length,1);
});

test('reject wrong hashes and lengths, bound attempts, discard wire headers and clear timeout',async()=>{
  const f=fixture({replies:[new Response('bad!'),new Response('too big'),
    new Response('wasm',{headers:{'Content-Encoding':'gzip','Content-Length':'28'}})]});
  const response=await f.get();
  assert.deepEqual(f.calls.map(x=>x[1]),['default','reload','reload']);
  assert.deepEqual(f.delays,[250,850]);assert.equal(f.timers.size,0);
  assert.equal(response.headers.get('content-length'),'4');
  assert.equal(response.headers.has('content-encoding'),false);
  assert.equal(await response.text(),'wasm');
  const broken=fixture({replies:[new TypeError('offline'),new Response('x'),new Response('xxxx')]});
  await assert.rejects(broken.get(),/校验/);
  assert.equal(broken.slots.size,0);assert.equal(broken.calls.length,3);
  assert.equal(await (await broken.get()).text(),'wasm');
});

test('a response that never finishes is abandoned and retried without hanging callers', async()=>{
  const stall=(signal,timers)=>new Response(new ReadableStream({start(controller){
    signal.addEventListener('abort',()=>controller.error(signal.reason));
    controller.enqueue(new Uint8Array([119]));
    setImmediate(()=>{for(const fn of [...timers.values()])fn();});
  }}));
  const f=fixture({replies:[stall,new Response(null,{status:503})]});
  const response=await f.get();
  assert.equal(await response.text(),'wasm');
  assert.equal(f.timers.size,0);
  assert.equal(f.calls.length,3);
});

test('access limits and explicit retry instructions are preserved',async()=>{
  for(const status of [403,404,429,503]){
    const headers=status===503?{'Retry-After':'20'}:{};
    const f=fixture({replies:[new Response('reject',{status,headers})]});
    const response=await f.get();
    assert.equal(response.status,status);assert.equal(f.calls.length,1);assert.equal(f.slots.size,0);
    if(status===503)assert.equal(response.headers.get('Retry-After'),'20');
  }
});

test('private results, prohibited storage, and low space still return verified bytes',async()=>{
  for(const options of [{storage:false},{quota:2**20},{write:false},
      ...['private','no-store'].map(value=>({replies:[new Response('wasm',{headers:{'Cache-Control':value}})]}))]){
    const f=fixture(options);
    assert.equal(await (await f.get()).text(),'wasm');
    assert.equal(f.slots.size,0);
  }
});

test('package warming starts only for an actual solver and respects Save-Data',async()=>{
  const files={[wasm]:'wasm',[wheel]:'wheel','pyodide.mjs':'js'};
  for(const saveData of [false,true]){
    const f=fixture({files,saveData});
    assert.equal(await (await f.get('pyodide.mjs')).text(),'js');
    assert.equal(f.background.length,0);
    await f.get();await Promise.all(f.background);
    assert.equal(f.background.length,saveData?0:1);
    assert.equal(f.writes.length,saveData?2:3);
    assert.equal(await (await f.get(wheel)).text(),'wheel');
    assert.equal(f.calls.length,3);
  }
  const concurrent=fixture({files,storage:false});
  const both=await Promise.all([concurrent.get(),concurrent.get(wheel)]);
  assert.equal(await both[1].text(),'wheel');
});

test('never cache user projects, other paths, writes, partial responses or requests without verification',()=>{
  const f=fixture();
  for(const file of ['experiment.houduqt','data.plproj',wasm+'?v=1','../../api/export','__proto__'])
    assert.equal(f.get(file),undefined);
  for(const opts of [{method:'HEAD'},{method:'POST'},{cache:'reload'},{cache:'no-store'},
      {headers:{Authorization:'test'}},{headers:{Range:'bytes=1-'}}])
    assert.equal(f.get(wasm,opts),undefined);
  assert.equal(fixture({subtle:false}).get(),undefined);
  assert.equal(f.calls.length,0);assert.equal(f.writes.length,0);
});
