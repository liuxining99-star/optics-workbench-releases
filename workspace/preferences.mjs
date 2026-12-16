// This store only accepts display preferences. Never copy application settings,
// a sample key, a pairing code or a normalization factor across workspaces.
const KEY='optics.workspace.ui.v1';
export const modules=['film','pl'];
export const labels={film:'膜厚分析',pl:'退火光谱'};
export function sanitize(value){
  const v=value&&typeof value==='object'?value:{};
  return {
    start:modules.includes(v.start)?v.start:'last',
    last:v.last==='pl'?'pl':'film',
    view:v.view===true, panel:v.panel===true, progress:v.progress!==false,
    layout:v.layout==='review'?'review':'overview',
    mode:v.mode==='floating'?'floating':'docked'
  };
}
function read(){
  try{return sanitize(JSON.parse(localStorage.getItem(KEY)));}
  catch{return sanitize();}
}
function layoutControls({doc,id}){
  const film=id==='film';
  const options=doc.querySelectorAll(film?'#workspace-layout button[data-layout]':'header.bar button[data-workspace]');
  const key=film?'layout':'workspace';
  return {
    current:[...options].find(b=>b.getAttribute('aria-pressed')==='true')?.dataset[key],
    mode:doc.querySelector(film?'#operations':'#operation-center')?.dataset.mode,
    pick:value=>[...options].find(b=>b.dataset[key]===value)?.click(),
    toggle:()=>doc.querySelector(film?'#float-center':'#operation-layout')?.click()
  };
}
export function preferences(onChange,onWarning){
  let value=read(), warned=false, applying=false;
  function update(patch){
    const old=JSON.stringify(value);
    value=sanitize({...value,...patch});
    const next=JSON.stringify(value);
    if(old===next)return;
    try{localStorage.setItem(KEY,next);}
    catch{
      if(!warned)onWarning('浏览器未允许保存工作台偏好。本次切换仍然有效。');
      warned=true;
    }
  }
  function remember(view){
    if(applying||view?.frame.inert||!view?.doc||(!value.view&&!value.panel))return;
    const {current,mode}=layoutControls(view);
    const patch={};
    if(value.view&&current)patch.layout=current;
    if(value.panel&&mode)patch.mode=mode;
    update(patch);
  }
  function apply(view){
    if(!view?.doc||(!value.view&&!value.panel))return;
    const controls=layoutControls(view);
    // Both toggles can emit synchronous change events. Do not capture the
    // intermediate mode after applying just one half of a saved layout.
    applying=true;
    try{
      if(value.view&&controls.current&&value.layout!==controls.current)controls.pick(value.layout);
      if(value.panel&&controls.mode&&value.mode!==controls.mode)controls.toggle();
    }finally{applying=false;}
  }
  function install(view,signal){
    const {doc,id}=view;
    const film=id==='film';
    const selector=film?'#interface-appearance':'#workspace-preferences';
    const field=doc.importNode(document.getElementById('common').content,true).firstElementChild;
    const inputs=Array.from(field.querySelectorAll('[data-suite]'));
    const draft=()=>Object.fromEntries(inputs.map(input=>[input.dataset.suite,
      input.type==='checkbox'?input.checked:input.value]));
    function fill(settings){
      for(const input of inputs){
        if(input.type==='checkbox')input.checked=settings[input.dataset.suite];
        else input.value=settings[input.dataset.suite];
      }
    }
    const bound=new WeakSet();
    function attach(dialog){
      if(!dialog.open)return;
      if(bound.has(dialog))return;
      const section=dialog.querySelector(film?'.pref-content section':'#prefs-layout');
      if(!section)return;
      bound.add(dialog);
      if(!film)dialog.addEventListener('close',()=>{if(!dialog.open)fill(value);},{signal});
      fill(value);
      if(film)section.querySelector('.pref-block')?.after(field);
      else section.querySelector('fieldset')?.after(field);
      const save=()=>{
        // Native handlers run first. An invalid input or failed native save
        // leaves the dialog open, in which case the shared draft stays private.
        if(dialog.open)return;
        update(draft());remember(view);onChange();
      };
      if(film){
        dialog.querySelector('form').addEventListener('submit',save);
        const query=dialog.querySelector('header input[type=search]');
        const filter=()=>{
          const words=query.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
          const keys=(field.textContent+' 同步 联动 跨模块 快捷键 默认 启动 通用布局').toLowerCase();
          field.hidden=!words.every(t=>keys.includes(t));
          if(words.length&&!field.hidden){
            section.hidden=false;
            const empty=dialog.querySelector('.pref-content > p:last-child');
            if(empty)empty.hidden=true;
          }
        };
        query.addEventListener('input',filter);
        query.addEventListener('keydown',e=>{if(e.key==='Escape')filter();});
        dialog.addEventListener('click',e=>{
          if(!query.value)field.hidden=false;
          const b=e.target.closest('button');
          if(!b)return;
          if((b.matches('.pref-foot .pref-link')&&!section.hidden)||b.textContent==='恢复全部默认')fill(sanitize());
        });
      }else{
        // The chart shortcuts also commit changes before leaving preferences.
        // The native dialog validates its own fields and stays open on failure.
        const figures=dialog.querySelectorAll('#workspace-options [data-figure]');
        for(const b of [dialog.querySelector('#pref-save'),...figures]){
          b.addEventListener('click',save,{signal});
        }
        // The original dialog only knows about its own fields. Preserve its
        // pending state and also show it for a change to shared controls alone.
        dialog.addEventListener('input',()=>{
          if(!Object.entries(draft()).some(([key,v])=>v!==value[key]))return;
          for(const b of figures){
            if(!b.textContent.startsWith('保存并打开'))b.prepend('保存并打开');
          }
          const status=dialog.querySelector('#pref-status');
          if(status?.textContent==='仅此浏览器')status.textContent='有未保存的调整';
        },{signal});
        for(const b of dialog.querySelectorAll('#pref-default,#prefs-layout [data-reset-page]')){
          b.addEventListener('click',()=>fill(sanitize()),{signal});
        }
      }
    }
    if(!film)doc.querySelector('#prefs-layout fieldset')?.after(field);
    doc.addEventListener('toggle',e=>{
      if(e.target.matches?.(selector)&&e.target.open)attach(e.target);
    },{capture:true,signal});
    // Older desktop browsers do not dispatch toggle on a <dialog>.
    const immediate=()=>{
      const box=doc.querySelector(selector+'[open]');
      if(!box)return;
      if(!film)fill(value);
      attach(box);
    };
    doc.addEventListener('click',e=>{
      if(e.target.closest?.('#appearance-open,#interface-button,[data-page=workspace-preferences]'))immediate();
      if(e.target.closest?.('#workspace-layout button,[data-workspace],#operation-layout,#float-center'))remember(view);
    },{signal});
    doc.addEventListener('keydown',e=>{if(e.key===','&&(e.ctrlKey||e.metaKey))immediate();},{signal});
    const targets=film?['#operations','#workspace-layout']:['#operation-center','header.bar .layout-switch'];
    const observer=new MutationObserver(()=>{if(!view.frame.inert)remember(view);});
    for(const sel of targets){
      const node=doc.querySelector(sel);
      if(node)observer.observe(node,{attributes:true,subtree:node.matches('#workspace-layout,.layout-switch'),attributeFilter:['data-mode','aria-pressed']});
    }
    signal.addEventListener('abort',()=>observer.disconnect(),{once:true});
  }
  return {
    get start(){return value.start==='last'?value.last:value.start;},
    get progress(){return value.progress;},
    remember,apply,install,
    activate(id){update({last:id});}
  };
}
