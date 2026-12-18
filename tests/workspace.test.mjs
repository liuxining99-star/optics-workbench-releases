import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {sanitize,preferences} from '../workspace/preferences.mjs';
import {actions,entryFailed} from '../workspace/panels.mjs';

const worker=readFileSync(new URL('../workspace/isolation.js',import.meta.url),'utf8');
const scope='https://example.test/optics/workspace/';

const head=readFileSync(new URL('../workspace/index.html',import.meta.url),'utf8')
  .split('<script>')[1].split('</script>')[0].replaceAll('@@LIGHTPL@@','yes')
  .replaceAll('@@WORKSPACE@@','a'.repeat(24)).replaceAll('@@FILM@@','b'.repeat(24))
  .replaceAll('@@EDITION@@','v1');
async function prime(hash,{saveData=false,isolated=false,assets=[]}={}){
  const calls=[],scopes=[],window={};
  const navigator={connection:{saveData},serviceWorker:{register:async path=>{scopes.push(path);}}};
  const fetch=async(path,opts)=>{
    assert.equal(opts.keepalive,true);
    assert.equal(opts.credentials,'omit');
    assert.equal(opts.redirect,'error');
    assert.equal(opts.body,undefined);
    calls.push(path);
    return new Response('resource');
  };
  const code=head.replace('const filmAssets=[];', 'const filmAssets='+JSON.stringify(assets)+';');
  runInNewContext(code,{window,navigator,location:{hash},crossOriginIsolated:isolated,fetch});
  await new Promise(resolve=>setImmediate(resolve));
  return {calls,scopes,start:window.opticsStartup};
}

test('overlap only the selected static entry across the isolation navigation',async()=>{
  const pl=await prime('#pl'),rev='a'.repeat(24);
  assert.deepEqual(pl.scopes,['./isolation.js']);
  assert.deepEqual(pl.calls,['./pl-entry.html?v='+rev,'./light-workbench.js?v='+rev]);
  pl.start.prime('pl');
  assert.equal(pl.calls.length,2);
  assert.deepEqual((await prime('#pl',{isolated:true})).calls,['./light-workbench.js?v='+rev]);
  for(const hash of ['#pl','#film','#transmission']){
    const limited=await prime(hash,{saveData:true});
    assert.deepEqual(limited.calls,[]);
    assert.equal(limited.start.prime,undefined);
  }
  assert.deepEqual((await prime('#unknown')).calls,[]);
});

test('switching tabs starts the build-time entry list just once, even with repeated clicks',async()=>{
  const assets=['static/entry-A2B3C4D5.js','static/entry-0123456789abcdef.css'];
  const film=await prime('#raw-t',{assets}),root='../film/releases/'+'b'.repeat(24)+'/static/';
  assert.deepEqual(film.scopes,['./isolation.js','../film/isolation.js']);
  assert.deepEqual(film.calls,['../film/?v=v1',root+'entry-A2B3C4D5.js',root+'entry-0123456789abcdef.css']);
  assert.deepEqual((await prime('#film')).calls,['../film/?v=v1']);
  const shell=await prime('',{isolated:true,assets});
  for(const name of ['film','film','pl','pl','../stuff'])shell.start.prime(name);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual([...shell.calls].sort(),[...film.calls,'./light-workbench.js?v='+'a'.repeat(24)].sort());
});

test('startup failure is distinct from restoring a large experiment after iframe load',()=>{
  const doc=(...selectors)=>({querySelector:s=>selectors.includes(s)?{}:null});
  const bundle='script[defer][src*="workbench.js"]',hidden='#peaks-tab[hidden]';
  assert.equal(entryFailed(doc('#startup-status','header.topbar[inert]'),'film'),false);
  assert.equal(entryFailed(doc('#startup-status[data-load-error]:not([hidden])'),'film'),true);
  assert.equal(entryFailed(doc(hidden),'pl'),false);
  assert.equal(entryFailed(doc(bundle),'pl'),false);
  assert.equal(entryFailed(doc(bundle,hidden),'pl'),true);
});

test('the menu saves the active project without leaving raw-coordinate analysis',()=>{
  const merge={hidden:false}, raw={disabled:false}, project={}, archive={};
  const shadowRoot={getElementById:id=>({'save-unified':merge,save:raw})[id]};
  const stage={open:false,firstElementChild:{shadowRoot}};
  const doc={getElementById:id=>({'analysis-stage':stage,'save-project':project,'archive-save':archive})[id]};
  const view={id:'pl',doc};
  assert.equal(actions(view).save,project);
  stage.open=true;
  assert.equal(actions(view).save,merge);
  merge.hidden=true;
  assert.equal(actions(view).save,raw);
  assert.equal(actions(view).saveLabel,'另存分峰工程');
  raw.disabled=true;
  assert.equal(actions(view).save.disabled,true);
  stage.open=false;
  assert.equal(actions(view).save,project);
  assert.equal(actions({id:'film',doc}).save,archive);
  assert.equal(actions({...view,leaving:true}).save,undefined);
});

function observe(path,options={}){
  const handlers={},calls=[];
  const self={registration:{scope},addEventListener:(k,fn)=>{handlers[k]=fn;}};
  const request=new Request(new URL(path,scope),{method:options.method||'GET',headers:options.headers});
  if(options.navigate)Object.defineProperty(request,'mode',{value:'navigate'});
  if(options.worker)Object.defineProperty(request,'destination',{value:'worker'});
  let result;
  runInNewContext(worker,{self,URL,Headers,Request,Response,fetch:async (req,opts)=>{
    calls.push(req);
    if(options.fetch)return options.fetch(req,opts);
    const resp=new Response(req.method==='HEAD'?null:'asset',{
      status:options.status||200,headers:{'Content-Type':'application/javascript','X-Check':'retained'}
    });
    Object.defineProperty(resp,'type',{value:'basic'});
    return resp;
  }});
  handlers.fetch({request,respondWith:promise=>{result=promise;}});
  return {result,calls};
}

test('only replay a broken PL script download, never a partial request or HTTP refusal',async()=>{
  const key='pl/workbench.js?v=abc';
  const cache=[];
  function script(broken){
    const r=new Response('workbench',{headers:{'Content-Type':'application/javascript',
      'Content-Encoding':'br','Content-Length':'17'}});
    Object.defineProperty(r,'type',{value:'basic'});
    if(broken)r.arrayBuffer=async()=>{throw new TypeError('incomplete')};
    return r;
  }
  const {result}=observe(key,{fetch:(req,opts)=>{
    cache.push(opts?.cache||'default');return script(cache.length===1);
  }});
  const reply=await result;
  assert.deepEqual(cache,['default','reload']);
  assert.equal(reply.headers.get('Content-Length'),'9');
  assert.equal(reply.headers.get('Content-Encoding'),null);
  assert.equal(await reply.text(),'workbench');
  const failed=observe(key,{fetch:()=>script(true)});
  assert.equal((await failed.result).status,502);
  assert.equal(failed.calls.length,2);
  const partial=observe(key,{headers:{Range:'bytes=0-10'},fetch:()=>script(true)});
  assert.equal((await partial.result).status,200);
  assert.equal(partial.calls.length,1);
  for(const status of [403,404,429,503]){
    const denied=observe(key,{status});
    assert.equal((await denied.result).status,status);
    assert.equal(denied.calls.length,1);
  }
});

test('shared preferences cannot transfer scientific settings or project data',()=>{
  assert.deepEqual(sanitize(null),{last:'film',start:'last',view:false,panel:false,
    layout:'overview',mode:'docked',progress:true});
  assert.deepEqual(sanitize({
    start:'pl',last:'x',view:true,panel:'true',progress:false,layout:'review',mode:'floating',
    project:'a',n:2,band:[0,1],pairing:'discard',selected:[1]
  }),{start:'pl',last:'film',view:true,panel:false,progress:false,layout:'review',mode:'floating'});
  assert.equal(sanitize({start:'https://example.invalid/'}).start,'last');
  // With no storage available, changes still apply in memory.
  const warnings=[];
  const prefs=preferences(()=>{},m=>warnings.push(m));
  prefs.activate('pl');assert.equal(prefs.start,'pl');
  prefs.activate('film');assert.equal(prefs.start,'film');
  assert.equal(warnings.length,1);
});

test('isolation remains scoped to the shell and the PL frame and workers',async()=>{
  for(const [key,cfg,where] of [
    ['?v=abc',{navigate:true},'workspace/?v=abc'],
    ['index.html',{navigate:true},'workspace/index.html'],
    ['pl/?v=release',{navigate:true},'pl/?v=release'],
    ['pl/app/worker.js',{worker:true},'pl/app/worker.js']
  ]){
    const {result,calls}=observe(key,cfg);
    const reply=await result;
    assert.equal(calls.length,1);
    assert.equal(calls[0].url,'https://example.test/optics/'+where);
    assert.equal(reply.headers.get('Cross-Origin-Opener-Policy'),'same-origin');
    assert.equal(reply.headers.get('Cross-Origin-Embedder-Policy'),'require-corp');
    assert.equal(reply.headers.get('X-Check'),'retained');
    assert.equal(await reply.text(),'asset');
  }
});

test('only read-only public PL resources and the release check get aliases',async()=>{
  for(const key of ['pl/workbench.js','pl/engine/module.py','pl/runtime/module.wasm',
          'pl/shared/common.js','pl/licenses/README.txt','version.json?check=1']){
    const {result,calls}=observe(key);
    const reply=await result;
    assert.equal(calls.length,1);
    assert.equal(calls[0].url,'https://example.test/optics/'+key);
    assert.equal(calls[0].credentials,'omit');
    assert.equal(calls[0].redirect,'error');
    assert.equal(reply.headers.get('Cross-Origin-Embedder-Policy'),null);
    assert.equal(await reply.text(),'asset');
  }
  const head=observe('pl/',{method:'HEAD'});
  assert.equal(head.calls[0].method,'HEAD');
  assert.equal(await (await head.result).text(),'');
  const missing=observe('pl/',{status:503,navigate:true});
  assert.equal((await missing.result).status,503);
  assert.equal(missing.calls.length,1);
});

test('only a versioned PL navigation uses the lightweight entry',async()=>{
  const rev='a'.repeat(24),key='pl/?v=v1&ui='+rev;
  const fast=observe(key,{navigate:true});
  assert.equal((await fast.result).headers.get('Cross-Origin-Embedder-Policy'),'require-corp');
  assert.equal(fast.calls[0].url,scope+'pl-entry.html?v='+rev);
  assert.equal(fast.calls[0].credentials,'omit');
  assert.equal(fast.calls[0].redirect,'error');
  for(const [path,options] of [[key,{}],['pl/?ui=bad',{navigate:true}],['pl/?ui=..%2Fapi',{navigate:true}]]){
    const regular=observe(path,options);
    await regular.result;
    assert.equal(regular.calls[0].url,'https://example.test/optics/'+path);
  }
  const program=observe('light-workbench.js?v='+rev);
  assert.equal(await (await program.result).text(),'asset');
  assert.equal(program.calls[0].url,scope+'light-workbench.js?v='+rev);
  assert.equal(observe('light-workbench.js',{method:'POST'}).result,undefined);
  assert.equal(observe('excel-codec.txt').result,undefined);
});

test('never rewrite helper, experiment, other site or write requests',()=>{
  for(const [path,options] of [
    ['../film/'],['../pl/'],['api/save'],['pl/api/import'],['pl/private/archive'],
    ['app.mjs'],['https://example.test/elsewhere/'],['https://example.invalid/optics/workspace/pl/'],
    ['http://127.0.0.1:8765/'],['pl/app/../../private'],['pl/shared/%2e%2e%2fprivate'],
    ['pl/',{method:'POST'}],['version.json',{method:'DELETE'}],['pl/runtime/helper.js',{method:'PATCH'}]
  ]){
    const {result,calls}=observe(path,options);
    assert.equal(result,undefined);
    assert.deepEqual(calls,[]);
  }
});
