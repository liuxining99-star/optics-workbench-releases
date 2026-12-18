import {labels,modules} from './preferences.mjs?v=@@WORKSPACE@@';

const tabsStyle=new URL('./tabs.css?v=@@WORKSPACE@@',import.meta.url);
export function deadline(promise,ms,message){
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error(message)),ms);
    promise.then(resolve,reject).finally(()=>clearTimeout(timer));
  });
}
function isolatedStyle(root){
  const sheet=document.createElement('link');
  sheet.rel='stylesheet';sheet.href=tabsStyle.href;
  const ready=new Promise((resolve,reject)=>{
    sheet.onload=resolve;
    sheet.onerror=()=>reject(new Error('工作区导航未能加载。'));
  });
  (root.head||root).append(sheet);
  return deadline(ready,15000,'工作区样式加载超时。');
}
export function peaks(view){
  const stage=view?.id==='pl'&&view.doc?.getElementById('analysis-stage');
  return stage?.open?stage.firstElementChild?.shadowRoot:null;
}
export function actions(view){
  if(!view||view.leaving||view.failed)return {};
  const root=peaks(view)||view.doc, film=view.id==='film';
  if(!root)return {};
  // Raw-coordinate analysis has no parent project to merge into. In that
  // mode the hidden "save-unified" button actually leaves the analysis.
  const trans=film&&root.body?.classList.contains('using-transmission');
  const rawPeaks=root!==view.doc&&root.getElementById('save-unified')?.hidden;
  const counts=trans&&root.getElementById('abs-counts')?.getAttribute('aria-pressed')==='true';
  const save=root.getElementById(counts?'mt-save':trans?'tx-save':film?'archive-save':root===view.doc?'save-project':rawPeaks?'save':'save-unified');
  const settings=root.getElementById(film?'appearance-open':'interface-button');
  const saveLabel=counts?'保存三谱设置':trans?'保存透射工程':film?'导出膜厚工程':rawPeaks?'另存分峰工程':'保存退火工程';
  return {save,settings,saveLabel};
}
export function modal(view){
  return !!(view?.doc?.querySelector('dialog:modal:not(#analysis-stage)')||
    peaks(view)?.querySelector('dialog:modal'));
}
function progress(node){
  if(!node||!(node.max>1))return '';
  return Math.min(node.max,Math.max(0,node.value))+'/'+node.max;
}
function activity(view){
  const {doc,id}=view;
  if(!doc)return null;
  if(id==='film'){
    if(view.diagnostic)return doc.getElementById('run')?.disabled?
      {state:'busy',label:'自检中'}:null;
    const status=doc.getElementById('top-task-status');
    if(!status||status.hidden)return null;
    const paused=doc.getElementById('pause-fit')?.textContent.trim()==='继续';
    return {state:paused?'paused':'busy',label:paused?'已暂停':'拟合中',count:progress(doc.getElementById('progress'))};
  }
  const shown=(root,sel)=>root?.getElementById(sel)?.hidden===false;
  if(shown(peaks(view),'cancel'))return {state:'busy',label:'分峰中'};
  if(shown(doc,'cancel-origin-pack'))return {state:'busy',label:'正在打包'};
  if(shown(doc,'cancel-fit'))return {state:'busy',label:'拟合中',count:progress(doc.getElementById('fit-progress'))};
  if(doc.getElementById('save-project')?.disabled&&doc.getElementById('choose-files')?.disabled)
    return {state:'busy',label:'处理中'};
  return null;
}
export function renderBar(nav,id,lookup,showProgress,updated){
  const home=nav.querySelector('.suite-home');
  home.toggleAttribute('data-update',updated);
  home.title=updated?'工作台菜单 · 有新版可用':'工作台菜单 · 工程、设置与更新';
  for(const button of nav.querySelectorAll('[data-pick]')){
    const key=button.dataset.pick, task=lookup(key),current=key===id;
    const mark=button.querySelector('i');
    const visible=task&&!current;
    mark.hidden=!visible;
    mark.dataset.state=task?.state||'';
    mark.textContent=!visible?'':showProgress&&task.count&&task.state==='busy'?task.count:task.label;
    const caption=labels[key]+(visible?' · '+task.label+(task.count?' '+task.count:''):'');
    button.setAttribute('aria-label',caption);
    button.title=caption+' · Alt+'+(key==='film'?1:2);
    button.setAttribute('aria-pressed',String(current));
  }
}
function addSwitch(view,bar,actions){
  const nav=view.doc.importNode(document.getElementById('switcher').content,true).firstElementChild;
  bar.classList.add('suite-bar');
  bar.prepend(nav);
  nav.querySelector('.suite-home').onclick=()=>actions.menu();
  for(const b of nav.querySelectorAll('[data-pick]'))b.onclick=()=>actions.choose(b.dataset.pick);
  view.bars.push(nav);
  return nav;
}
export function shortcut(view,api,e){
  if(!view||e.isComposing||e.repeat||e.defaultPrevented||e.shiftKey||
     (!view.failed&&(view.frame.inert||modal(view))))return;
  if(e.altKey&&!e.metaKey&&!e.ctrlKey&&['1','2'].includes(e.key)){
    e.preventDefault();
    api.choose(modules[Number(e.key)-1]);
  }else if((e.ctrlKey||e.metaKey)&&!e.altKey){
    if(e.key.toLowerCase()==='o'){
      e.preventDefault();api.pick();
    }else if(e.key===','){
      const button=actions(view).settings;
      if(button){e.preventDefault();button.click();}
    }
  }
}
function bind(view,api){
  const {doc,id}=view;
  const ctl=view.controller=new AbortController();
  const signal=ctl.signal;
  let priorSave,disabled;
  const changed=()=>{
    if(signal.aborted)return;
    const button=actions(view).save;
    if(priorSave!==button||disabled!==button?.disabled){
      priorSave=button;disabled=button?.disabled;api.refresh();
    }
    const task=activity(view);
    if(!task&&!view.task)return;
    if(task&&view.task?.state===task.state&&view.task.label===task.label&&view.task.count===task.count)return;
    // A finished job may have been cancelled or flagged for review.
    // Never infer scientific success from a hidden progress bar.
    if(!task&&['busy','paused'].includes(view.task?.state)&&view.frame.inert)
      view.task={state:'ended',label:'已结束'};
    else if(task||view.task?.state!=='ended')view.task=task;
    api.refresh();
  };
  const observer=new MutationObserver(changed);
  const watch=(root,id)=>{
    const node=root?.getElementById(id);
    if(node)observer.observe(node,{attributes:true,childList:true,attributeFilter:['hidden','value','max','disabled','open']});
  };
  const fields=view.diagnostic?['run']:id==='film'?['top-task-status','pause-fit','progress','archive-save','tx-save']:
    ['cancel-fit','fit-progress','cancel-origin-pack','save-project','choose-files'];
  for(const key of fields)watch(doc,key);
  if(id==='film'&&doc.getElementById('mt-transmission')){
    observer.observe(doc.getElementById('mt-transmission'),{subtree:true,attributes:true,attributeFilter:['aria-pressed']});
  }
  if(id==='pl'){
    const stage=doc.getElementById('analysis-stage');
    if(stage){
      const mount=()=>{
        const root=peaks(view);
        const bar=root?.querySelector('header.bar');
        if(bar&&!bar.classList.contains('suite-bar')){
          addSwitch(view,bar,api);
          watch(root,'cancel');api.refresh();
          isolatedStyle(root).catch(()=>api.notice('分峰导航样式未加载，可按 Alt+1 或 Alt+2 切换。'));
        }
        changed();
      };
      const opened=new MutationObserver(mount);
      opened.observe(stage,{attributes:true,attributeFilter:['open']});
      signal.addEventListener('abort',()=>opened.disconnect(),{once:true});
      if(stage.open)mount();
    }
  }
  signal.addEventListener('abort',()=>observer.disconnect(),{once:true});
  doc.addEventListener('keydown',e=>shortcut(view,api,e),{signal});
  // An existing application can be reloaded on explicit request. It can
  // never reload the other workspace as a side effect of discovering an update.
  doc.defaultView.addEventListener('pagehide',()=>{
    if(view.doc===doc){
      view.leaving=true;
      if(id==='film'&&!view.secondary)view.project=doc.getElementById('projects')?.value||'';
    }
  },{signal});
  doc.defaultView.addEventListener('pageshow',e=>{
    if(e.persisted)api.rebind(view);
  },{signal});
  api.prefs.install(view,signal);
  changed();
}
// Called after the iframe load event. The PL bundle is a synchronous deferred
// script. Film can still be restoring a project unless its loader reports failure.
export function entryFailed(doc,id){
  if(id==='film')return !!doc.querySelector('#startup-status[data-load-error]:not([hidden])');
  return !!(doc.querySelector('script[defer][src*="workbench.js"]')&&doc.querySelector('#peaks-tab[hidden]'));
}
export async function attach(view,api){
  const {id,frame}=view;
  const doc=frame.contentDocument;
  if(!doc||!doc.body||doc.location.origin!==location.origin)throw new Error('工作区页面未能载入。');
  if(doc===view.doc&&view.bars?.some(b=>b.isConnected)){view.leaving=false;view.failed=false;return;}
  const film=id==='film';
  let bar=doc.querySelector(film?'header.topbar':'header.bar');
  // The self-test is intentionally a standalone document in the original
  // lab. Give its existing return link the current experiment context.
  const diagnostic=film&&doc.location.pathname.endsWith('/film/validation.html')&&
    !!doc.getElementById('run')&&!!doc.getElementById('output');
  if(diagnostic&&!bar){
    const home=doc.querySelector('main > a');
    if(home){
      const route=new URL('./',doc.location.href);
      if(view.project)route.searchParams.set('project',view.project);
      home.id='home';home.className='back';home.href=route.href;
      home.textContent=view.project?'返回实验':'返回膜厚分析';
      bar=doc.createElement('header');bar.className='topbar';
      bar.append(home);doc.body.prepend(bar);
    }
  }
  if(!bar)throw new Error(labels[id]+'返回了不完整的页面。');
  const secondary=film&&!!bar.querySelector('#home');
  const ready=()=>film?secondary||(!bar.inert&&doc.querySelector('#operations[data-mode]')):
    doc.querySelector('#peaks-tab:not([hidden])')&&doc.querySelector('#graphs .plot');
  const loadError=()=>new Error(labels[id]+'资源未能加载，请检查网络后重试。');
  if(entryFailed(doc,id))throw loadError();
  // The film toolbar stays inert while the local runtime and experiment
  // are restored. This can outlast the HTML load on a slow connection.
  // Load the navigation stylesheet while the experiment opens. Watch only
  // startup changes and disconnect on success, failure or a new navigation.
  let observer;
  const cleanup=new AbortController();
  const available=ready()||new Promise((resolve,reject)=>{
    const changed=()=>reject(new Error('工作区已经切换。'));
    observer=new MutationObserver(()=>{
      if(frame.contentDocument!==doc)changed();
      else if(entryFailed(doc,id))reject(loadError());
      else if(ready())resolve();
    });
    observer.observe(doc.body,{subtree:true,childList:true,attributes:true,
      attributeFilter:film?['inert','data-mode','data-load-error']:['hidden','class']});
    frame.addEventListener('load',changed,{signal:cleanup.signal,once:true});
  });
  try{
    await deadline(Promise.all([available,isolatedStyle(doc)]),film?120000:30000,labels[id]+'尚未就绪，请稍后重试。');
  }finally{observer?.disconnect();cleanup.abort();}
  if(frame.contentDocument!==doc||!frame.isConnected)throw new Error('工作区已经切换。');
  view.controller?.abort();
  view.doc=doc;view.bars=[];view.task=null;view.leaving=false;view.failed=false;view.secondary=secondary;view.diagnostic=diagnostic;
  if(film&&!diagnostic){
    view.project=(secondary?new URL(doc.location.href).searchParams.get('project'):
      doc.getElementById('projects')?.value)||'';
  }
  addSwitch(view,bar,api);
  bind(view,api);
}
