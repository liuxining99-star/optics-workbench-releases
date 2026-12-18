import {labels,modules,preferences} from './preferences.mjs?v=@@WORKSPACE@@';
import {actions,attach,deadline,modal,peaks,renderBar,shortcut} from './panels.mjs?v=@@WORKSPACE@@';

import {installFlow} from './flow.mjs?v=@@WORKSPACE@@';
const $=selector=>document.querySelector(selector);
document.documentElement.dataset.booted='true';
const base=new URL('./',import.meta.url),site=new URL('../',base);
const release=$('meta[name=optics-release]').content,rev=$('meta[name=workspace-build]').content;
const integrated='@@FLOW@@'==='yes';
const views=new Map(),loading=new Map();
let workflow;
const prefs=preferences(refresh,notice);
const menu=$('#suite-menu');
let active='',sequence=0,wanted='',timer,updated=false,checking=false,lastCheck=0;
const api={prefs,refresh,choose,notice,menu:showMenu,rebind,pick};
const sleep=ms=>new Promise(done=>setTimeout(done,ms));
const row=id=>menu.querySelector('[data-open="'+id+'"]');

// A film navigation replaces the iframe document. Let its next page reuse
// one initialized, idle reader in this tab. Fit workers are always separate.
function filmHost(){
  const entry=new URL('film/releases/@@FILM@@/science-worker.mjs',site).href;
  let reader,owner,timeout;
  function forget(){
    clearTimeout(timeout);
    reader?.terminate();
    reader=owner=undefined;
  }
  addEventListener('pagehide',event=>{if(!event.persisted||!owner)forget();});
  function take(doc,path){
    const frame=$('#stage-film');
    if(!frame||!doc||frame.contentDocument!==doc||path!==entry||
       !doc.URL.startsWith(new URL('film/',site).href))return;
    clearTimeout(timeout);
    if(owner)forget();
    const warm=!!reader;
    if(!reader)reader=new Worker(entry,{type:'module'});
    const key=owner=Symbol();
    return {worker:reader,warm,release(ready){
      if(owner!==key)return;
      if(!ready){forget();return;}
      owner=undefined;
      reader.onerror=reader.onmessageerror=forget;
      timeout=setTimeout(forget,90000);
    }};
  }
  Object.defineProperty(window,'opticsFilmReader',{value:take});
  return forget;
}
const discardReader=filmHost();

function notice(text,callback=null,caption='重试'){
  clearTimeout(timer);
  $('#banner').hidden=!text;
  $('#banner span').textContent=text;
  $('#action').hidden=!callback;
  $('#action').textContent=caption;
  $('#action').onclick=()=>{notice('');callback?.();};
  if(text&&!callback)timer=setTimeout(()=>notice(''),5500);
  const action=$('#action').onclick;
  return ()=>{if($('#action').onclick===action)notice('');};
}
$('#dismiss').onclick=()=>notice('');

function taskFor(id){
  if(loading.has(id))return {state:'loading',label:'加载中'};
  return views.get(id)?.task;
}
function refresh(){
  for(const [id,view] of views){
    for(const nav of view.bars)renderBar(nav,id,taskFor,prefs.progress,updated);
  }
  workflow?.sync(views.get(active),taskFor,prefs.progress);
  if(!menu.open)return;
  for(const id of modules){
    const task=taskFor(id);
    row(id).setAttribute('aria-current',String(active===id));
    row(id).querySelector('span').textContent=task?
      task.label+(task.count?' · '+task.count:''):!views.has(id)?'尚未打开':active===id?'当前工作区':'可切换';
  }
  const {save,settings,saveLabel}=actions(views.get(active));
  $('#settings').hidden=!settings;
  $('#save').hidden=!save;
  $('#save').textContent=saveLabel||'';
  $('#save').disabled=!save||save.disabled||['busy','paused'].includes(taskFor(active)?.state);
}
function pick(){
  if(menu.open)menu.close();
  $('#project').click();
}
$('#open-file').onclick=pick;
$('#project').onchange=async event=>{
  const input=event.target;
  const file=input.files?.[0];
  input.value='';
  if(!file)return;
  if(/[.]tspec$/i.test(file.name))return workflow?workflow.project(file):notice('请在支持透射率的新版工作台打开该工程。');
  const id=/[.]houduqt$/i.test(file.name)?'film':/[.](plproj|json|tar)$/i.test(file.name)?'pl':null;
  if(!id){notice('请选择 .tspec、.houduqt、.plproj、.json 或 .tar 工程。');return;}
  // Keep the file local and only pass it to the native picker. The owner
  // validates the format, asks about replacement, and commits the project.
  // A file chosen in the current panel supersedes a slower panel switch.
  // Leave the other document warm without letting it steal focus later.
  if(id!==active||wanted!==active){
    const token=sequence+1;
    await choose(id);
    if(sequence!==token||active!==id)return;
  }
  const view=views.get(id);
  if(!view||modal(view)||peaks(view)||view.secondary||view.leaving||view.failed){
    notice('请先返回'+labels[id]+'主界面，再打开工程。');return;
  }
  const doc=view.doc;
  if(id==='film'&&doc.body.classList.contains('using-transmission')){
    if(!await workflow.select('r'))return;
  }
  const field=doc.getElementById(id==='film'?'archive-file':'project-file');
  const open=doc.getElementById(id==='film'?'archive-open':'open-project');
  if(!field||!open||field.disabled||open.disabled||view.task?.state==='busy'||view.task?.state==='paused'){
    notice('请等待当前任务结束后再打开工程。');return;
  }
  if(id==='pl'&&!doc.getElementById('imports').open)doc.querySelector('header.bar [data-open=imports]').click();
  try{
    const first=id==='film'&&!doc.getElementById('projects')?.value;
    const transfer=new doc.defaultView.DataTransfer();
    // The importers check instanceof Blob in their own window. Reuse the
    // immutable backing data but wrap it in a File from that window.
    transfer.items.add(new doc.defaultView.File([file],file.name,{
      type:file.type,lastModified:file.lastModified
    }));
    field.files=transfer.files;
    field.dispatchEvent(new doc.defaultView.Event('change',{bubbles:true}));
    // Earlier releases can lose the import notice on a project change.
    // Only provide a fallback if the engine didn't display its own error.
    if(first&&open.disabled){
      const watcher=new MutationObserver(()=>{
        if(open.disabled)return;
        watcher.disconnect();
        if(!doc.getElementById('notice')?.textContent&&!doc.querySelector('#rows .file-open')){
          notice('膜厚工程未能读入，请检查文件是否完整。');
        }
      });
      watcher.observe(open,{attributes:true,attributeFilter:['disabled']});
      view.controller.signal.addEventListener('abort',()=>watcher.disconnect(),{once:true});
    }
  }catch{notice('请在'+labels[id]+'的导入或存档面板中选择工程。');}
};
function showMenu(){
  if(!active||menu.open)return;
  if(updated)$('#new-version').hash=currentRoute();
  menu.showModal();refresh();row(active).focus();
}
menu.querySelector('[data-close]').onclick=()=>menu.close();
menu.addEventListener('click',e=>{
  if(e.target===menu){
    const r=menu.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)menu.close();
  }
});
for(const id of modules)row(id).onclick=()=>{menu.close();choose(id);};
for(const key of ['save','settings'])$('#'+key).onclick=()=>{
  const el=actions(views.get(active))[key];
  if(!el||el.disabled){refresh();return;}
  menu.close();
  el.click();
};
$('#version span').textContent=release;
$('#version span').title='工作台构建 '+rev;
$('#flow-update').onclick=showMenu;
const updateButton=$('#check');
function currentRoute(){
  return active==='film'&&views.get(active)?.doc?.body?.classList.contains('using-transmission')?'transmission':active;
}
let prepared='';
function prepareUpdate(version){
  // Warm only the small, fixed shell URLs. Ignore any URL returned by
  // metadata and never visit an app, project or helper on the user's behalf.
  if(prepared===version||navigator.connection?.saveData||document.hidden)return;
  prepared=version;
  const parts=['','workbench.css','flow.css','app.mjs','flow.mjs','panels.mjs','preferences.mjs','tabs.css'];
  for(const name of parts)fetch(new URL(name+'?v='+version,base),{
    cache:'force-cache',credentials:'omit',redirect:'error',priority:'low',signal:AbortSignal.timeout(10000)
  }).then(r=>r.arrayBuffer()).catch(()=>{});
}
async function check(manual=false){
  if(checking||document.hidden||(!manual&&Date.now()-lastCheck<30000))return;
  lastCheck=Date.now();
  checking=true;updateButton.disabled=true;
  updateButton.textContent='检查中…';
  const line=$('#version-note');
  try{
    const response=await fetch(new URL('version.json?check='+Date.now(),site),{
      credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5500)});
    if(!response.ok)throw Error();
    const data=await response.json();
    if(!/^[a-f0-9]{24}$/.test(data.workspace_build)||!/^v[0-9][a-zA-Z0-9_.-]{0,96}$/.test(data.release))throw Error();
    updated=data.workspace_build!==rev||data.release!==release;
    line.textContent=updated?'可用版本 '+data.release+'。当前页面会保留，请先保存需要带到新版的工程。':manual?'当前已是最新版。':'';
    const link=$('#new-version');
    link.hidden=!updated;
    $('#flow-update').hidden=!updated;
    $('#flow-home').toggleAttribute('data-update',updated);
    if(updated){
      link.href=new URL('?v='+data.workspace_build+'#'+currentRoute(),base).href;
      prepareUpdate(data.workspace_build);
    }
    refresh();
  }catch{if(manual)line.textContent='暂时无法检查更新，可继续使用当前页面。';}
  finally{checking=false;updateButton.disabled=false;updateButton.textContent='检查更新';}
}
$('#check').onclick=()=>check(true);

async function activated(file,scope){
  const early=window.opticsStartup?.[scope.href===base.href?'worker':'film'];
  const reg=await (early||navigator.serviceWorker.register(file,{scope:scope.href,updateViaCache:'none'}));
  const start=Date.now();
  while(reg.active?.state!=='activated'){
    if(Date.now()-start>6500)throw new Error('浏览器隔离未能及时就绪。');
    await sleep(15);
  }
  return reg;
}
// Only the empty shell may reload once to establish shared-memory pause.
// In restricted browsers the normal local fitting engines still work.
async function setup(){
  if(!navigator.serviceWorker)return false;
  const key='optics.workspace.isolation';
  try{
    if(crossOriginIsolated&&navigator.serviceWorker.controller){
      sessionStorage.removeItem(key);
      return false;
    }
    await deadline(activated(new URL('isolation.js',base),base),9000,'隔离环境超时');
    if(crossOriginIsolated){sessionStorage.removeItem(key);return false;}
    if(sessionStorage.getItem(key)===rev)return false;
    if(!navigator.serviceWorker.controller)await deadline(new Promise(resolve=>{
      navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true});
    }),2000,'浏览器尚未接管工作台');
    sessionStorage.setItem(key,rev);
    // Replace the empty document once, using normal navigation caching. A
    // forced reload revalidates the shell we just received. A distinct URL
    // prevents a route such as #pl from becoming a same-document hash jump.
    const initial=location.href,transient=new URL(initial);
    transient.searchParams.append('_setup','1');
    history.replaceState(history.state,'',transient);
    location.replace(initial);
    return true;
  }catch{return false;}
}
let filmActivation;
function filmReady(){
  const scope=new URL('film/',site);
  if(!filmActivation)
    filmActivation=deadline(activated(new URL('isolation.js',scope),scope),12000,'膜厚环境启动超时。')
      .catch(error=>{filmActivation=null;throw error;});
  return filmActivation;
}
async function source(id){
  if(crossOriginIsolated)window.opticsStartup?.prime?.(id);
  if(id==='film'&&crossOriginIsolated)await filmReady();
  const alias=id==='pl'&&crossOriginIsolated&&navigator.serviceWorker?.controller;
  const url=new URL(id+'/',alias?base:site);
  url.searchParams.set('v',release);
  if(alias&&'@@LIGHTPL@@'==='yes')url.searchParams.set('ui',rev);
  return url;
}

// A failed subpage has no toolbar. Offer a route back without replacing
// this top-level tab, the other document or the user's stored experiment.
function recovery(view){
  const panel=$('#recovery');
  panel.hidden=!view.failed;
  if(!view.failed)return;
  const id=view.id,other=id==='film'?'pl':'film';
  const resume=$('#resume');
  $('#failed-detail').textContent='请检查网络后重新打开'+labels[id]+'。可随时切换到'+labels[other]+'。';
  resume.textContent='回到'+labels[id];resume.disabled=false;
  resume.onclick=async()=>{
    if(resume.disabled)return;
    resume.disabled=true;
    try{
      const dest=await source(id);
      if(id==='film'&&view.project)dest.searchParams.set('project',view.project);
      view.frame.src=dest.href;
      // Give the user a retry even if a navigation itself never settles.
      clearTimeout(view.retryTimer);
      view.retryTimer=setTimeout(()=>{
        if(view.failed&&active===id)resume.disabled=false;
      },15000);
    }catch{resume.disabled=false;notice('暂时无法恢复，请检查网络。');}
  };
  $('#alternate').textContent='切到'+labels[other];
  $('#alternate').onclick=()=>choose(other);
  resume.focus();
}
async function rebind(view){
  if(views.get(view.id)!==view)return;
  const ticket=view.attachment=Symbol();
  clearTimeout(view.retryTimer);
  let clearPending;
  const pending=setTimeout(()=>{
    if(view.attachment===ticket&&active==='film'&&view.id===active&&!view.failed&&$('#banner').hidden)
      clearPending=notice('正在恢复膜厚实验，可先使用退火光谱。',()=>choose('pl'),'切到退火光谱');
  },2500);
  try{
    await attach(view,api);
    if(view.attachment!==ticket)return;
    if(view.id===active){
      view.frame.inert=false;
      prefs.apply(view);recovery(view);
    }
  }catch{
    if(view.attachment!==ticket)return;
    view.controller?.abort();
    view.bars=[];view.leaving=false;view.failed=true;
    view.task={state:'failed',label:'加载异常'};
    view.frame.inert=true;
    if(view.id===active)recovery(view);
  }finally{
    clearTimeout(pending);
    clearPending?.();
  }
  refresh();
}
async function open(id){
  const frame=document.createElement('iframe');
  frame.id='stage-'+id;
  frame.inert=true;
  frame.title=labels[id];
  const view={id,frame};
  frame.src=(await source(id)).href;
  const loaded=new Promise(resolve=>frame.addEventListener('load',resolve,{once:true}));
  if(id==='pl'&&active==='film'&&!views.get('film')?.frame.inert)frame.classList.add('preparing');
  $('#workspace').append(frame);
  try{
    await deadline(loaded,45000,labels[id]+'打开超时。');
    await attach(view,api);
    frame.addEventListener('load',()=>rebind(view));
    frame.classList.remove('preparing');
    views.set(id,view);
    return view;
  }catch(err){
    if(id==='film')discardReader();
    view.controller?.abort();frame.remove();throw err;
  }
}
function getOrOpen(id){
  if(views.has(id))return Promise.resolve(views.get(id));
  if(!loading.has(id)){
    loading.set(id,open(id).finally(()=>{loading.delete(id);refresh();}));
    refresh();
  }
  return loading.get(id);
}
function rememberRoute(id){
  const route=new URL(location.href);
  route.hash=id===active?currentRoute():id;
  route.searchParams.delete('reload');
  route.searchParams.delete('v');
  if(route.href!==location.href)history.replaceState(null,'',route);
}
async function choose(id){
  if(!modules.includes(id))return;
  const previous=views.get(active);
  if(previous&&!previous.failed&&modal(previous)){rememberRoute(active);return;}
  // T and R share one frame and one cold load. Only the latest request may
  // activate it, even when both requests target the same loading module.
  const ticket=++sequence;
  wanted=id;
  if(active===id){notice('');rememberRoute(id);return;}
  if(!previous){
    $('#status').textContent='正在打开'+labels[id]+'…';
    $('#retry').hidden=$('#other').hidden=true;
  }
  const pending=setTimeout(()=>{
    if(ticket!==sequence)return;
    if(previous)notice('正在加载'+labels[id]+'。当前工作可继续。',()=>choose(active),'留在当前页');
    else{
      $('#other').textContent='先打开'+labels[id==='film'?'pl':'film'];
      $('#other').hidden=false;
    }
  },1250);
  try{
    const current=await getOrOpen(id);
    if(ticket!==sequence)return;
    if(previous&&(menu.open||$('#flow-menu').open||(!previous.failed&&modal(previous)))){
      rememberRoute(active);notice(labels[id]+'已就绪。关闭当前弹窗后即可切换。');return;
    }
    if(previous)prefs.remember(previous);
    if(!current.leaving&&!current.failed)prefs.apply(current);
    if(previous)previous.frame.inert=true;
    current.frame.inert=!!current.failed;
    active=id;
    if(current.task?.state==='ended')current.task=null;
    prefs.activate(id);rememberRoute(id);
    document.title=labels[id]+' · 光谱分析工作台';
    $('#loading').hidden=true;
    notice('');refresh();
    recovery(current);
    if(current.failed||current.leaving)return;
    if(id==='film'&&!current.frame.contentWindow.crossOriginIsolated)
      notice('当前浏览器不支持暂停，仍可运行和取消拟合。');
    if(previous)current.frame.focus({preventScroll:true});
    // Keep hidden panels laid out at their actual viewport size. Unhiding
    // requires no synthetic resize and no second render of large charts.
  }catch(error){
    if(ticket!==sequence)return;
    const message=error.message?.startsWith(labels[id])?error.message:labels[id]+'未能打开，请检查网络后重试。';
    if(previous){
      rememberRoute(active);notice(message+' 已保留原工作区。',()=>choose(id));
    }else{
      $('#status').textContent=message;
      $('#retry').hidden=$('#other').hidden=false;
      $('#other').textContent='先打开'+labels[id==='film'?'pl':'film'];
    }
  }finally{clearTimeout(pending);}
}
$('#retry').onclick=()=>choose(wanted);
$('#other').onclick=()=>choose(wanted==='film'?'pl':'film');
// On first entry or after closing a menu the keyboard may still belong to
// the outer document. Native dialogs retain their ordinary shortcuts.
addEventListener('keydown',e=>{
  if(!menu.open&&!$('#flow-menu').open)shortcut(views.get(active),api,e);
});
function route(){
  if(['#transmission','#raw-t','#raw-r'].includes(location.hash))return 'film';
  return modules.includes(location.hash.slice(1))?location.hash.slice(1):prefs.start;
}
async function boot(){
  const requested=new URL(location.href);
  if(rev!=='@@WORKSPACE@@'&&!requested.searchParams.has('reload')){
    requested.searchParams.set('reload',Date.now());
    location.replace(requested);return;
  }
  // Register the two scopes in parallel only on a film launch. Starting
  // with PL still doesn't touch the film program or either solver.
  if(route()==='film'&&navigator.serviceWorker)filmReady().catch(()=>{});
  if(await setup())return;
  addEventListener('hashchange',()=>{if(menu.open)menu.close();workflow?.fromHash(location.hash)||choose(route());});
  const initial=location.hash;
  if(integrated)workflow=installFlow({choose,rememberRoute,view:()=>views.get(active),notice,showMenu,pick,modal,actions,peaks});
  await choose(route());
  workflow?.start(initial);
  void check();
  document.addEventListener('visibilitychange',()=>check());
  addEventListener('online',()=>check(true));
  setInterval(()=>check(),45000);
}
boot();
