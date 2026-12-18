// Navigation is shared; data and solvers remain owned by their original frames.
// Nothing from a spectrum is sent outside this tab as part of switching tools.
const names={t:'透射率 T',r:'反射率 R',pl:'荧光 PL'};
const actionsByPage={import:'导入光谱',analysis:'本地分析',export:'Origin 与导出',more:'工作台工具'};
const hashKinds={'#transmission':'t','#film':'r','#pl':'pl','#raw-t':'t','#raw-r':'r'};
const $=id=>document.getElementById(id);
export function installFlow({choose,rememberRoute,view,notice,showMenu,pick,modal,actions,peaks}){
  const bar=$('workflow'),menu=$('flow-menu'),body=$('flow-items'),input=$('flow-file');
  const search=$('tool-query'),filter=$('flow-filter'),find=$('flow-find');
  const documents=new WeakSet();
  const revealPlots=new WeakMap();
  let current='',ticket=0,request=0,switching=0,previousButton;
  function shortcuts(e){
    if(e.key==='Escape'&&!e.defaultPrevented&&!e.isComposing&&!menu.open&&!$('suite-menu').open){
      const v=view();
      if(v?.doc.body.classList.contains('charts-wide')&&!modal(v)){
        e.preventDefault();v.doc.getElementById('wide-charts')?.click();
      }
      return;
    }
    if(e.key.toLowerCase()!=='k'||!e.ctrlKey||e.altKey||e.shiftKey||e.isComposing||e.defaultPrevented)return;
    if(menu.open||$('suite-menu').open||!view()||modal(view()))return;
    e.preventDefault();open(find,'find');
  }
  document.addEventListener('keydown',shortcuts);
  function sync(v=view(),taskFor,progress){
    if(!v?.doc)return;
    if(!documents.has(v.doc)){
      documents.add(v.doc);
      v.doc.addEventListener('keydown',shortcuts,{signal:v.controller.signal});
      if(v.id==='film'&&!v.secondary&&!v.diagnostic)welcome(v);
    }
    const kind=v.id==='pl'?'pl':v.doc.body.classList.contains('using-transmission')?'t':'r';
    if(bar.hidden)bar.hidden=false;
    if(!v.secondary&&!v.diagnostic&&!v.doc.body.classList.contains('has-workflow'))v.doc.body.classList.add('has-workflow');
    if(kind!==current){
      current=kind;bar.dataset.kind=kind;
      for(const b of bar.querySelectorAll('[data-kind]'))b.setAttribute('aria-pressed',String(b.dataset.kind===kind));
      document.title=names[kind]+' · 光谱工作台';
    }
    if(taskFor){
      for(const id of ['film','pl']){
        const button=bar.querySelector('[data-kind='+(id==='film'?'r':'pl')+']');
        const task=taskFor(id),show=task&&(id!==v.id||kind==='t'&&id==='film');
        const badge=show?(progress&&task.count?task.count:task.label):'';
        if(button.dataset.status!==badge)button.dataset.status=badge;
      }
    }
    const {save,saveLabel}=actions(v);
    $('flow-save').title=saveLabel||'保存当前工程';
    $('flow-save').disabled=!save||save.disabled;
  }
  function available(v=view()){
    if(!v||v.leaving||v.failed){notice('请等待工作台加载完成。');return false;}
    if(modal(v)){notice('请先完成或关闭当前对话框。');return false;}
    return true;
  }
  function command(action,kind=current,params={}){
    const v=view();
    if(!available(v))return Promise.resolve(false);
    if(v.secondary||v.diagnostic){notice('请先点当前页面的返回按钮，回到主工作台。');return Promise.resolve(false);}
    if(peaks(v)){notice('请先在分峰窗口中完成操作并返回。');return Promise.resolve(false);}
    if(kind==='r'&&(action==='analyze'||action==='origin'||action==='import'))revealPlots.get(v.doc)?.(action!=='import');
    if(action==='show'&&current==='r')revealPlots.get(v.doc)?.(false);
    const win=v.frame.contentWindow,requestId=++request,issued=ticket;
    const active=()=>view()===v&&!v.leaving&&!v.failed&&issued===ticket;
    return new Promise(resolve=>{
      const finish=value=>{clearTimeout(timeout);removeEventListener('message',receive);resolve(value)};
      const receive=e=>{
        const m=e.data;
        if(e.origin!==location.origin||e.source!==win||m?.type!=='optics-workflow-ack'||m.action!==action||m.kind!==kind||m.requestId!==requestId)return;
        if(!active())return finish(false);
        if(!m.ok)notice(m.message||'当前数据不适用于此操作。');
        sync();finish(!!m.ok);
      };
      const timeout=setTimeout(()=>{if(active())notice('操作尚未确认，请检查当前页面。');finish(false)},30000);
      addEventListener('message',receive);
      try{win.postMessage({type:'optics-workflow',kind,action,...params,requestId},location.origin)}
      catch(error){finish(false);notice(error.message)}
    });
  }
  function remember(kind){
    if(kind!=='pl')try{localStorage.setItem('optics.last-film-spectrum',kind)}catch{}
    rememberRoute(kind==='pl'?'pl':'film');
  }
  async function select(kind){
    if(!available())return false;
    const seq=++ticket,id=kind==='pl'?'pl':'film';
    await choose(id);
    if(seq!==ticket||view()?.id!==id||!available())return false;
    sync();
    if(view().secondary&&id==='film'){
      notice('请先返回膜厚主工作台。');return false;
    }
    if(id==='film'&&(kind!==current||switching)){
      switching=seq;
      try{if(!await command('show',kind))return false}
      finally{if(switching===seq)switching=0}
    }
    if(seq!==ticket||view()?.id!==id||current!==kind)return false;
    remember(kind);return true;
  }
  addEventListener('message',e=>{
    if(e.origin!==location.origin||e.source!==view()?.frame.contentWindow)return;
    if(e.data?.type==='optics-spectrum-state'&&!switching){sync();remember(current)}
  });
  const guarded=fn=>async()=>{try{await fn()}catch(error){notice(error.message||'无法执行此操作。')}};
  const click=selector=>{
    const root=peaks(view())||view()?.doc;
    if(current==='r')revealPlots.get(root)?.(false);
    const el=root?.querySelector(selector);
    if(!el||el.disabled||el.getAttribute('aria-disabled')==='true'||(el.tagName==='A'&&!el.hasAttribute('href'))){
      notice('请先载入对应的实验或光谱，再使用此功能。');return;
    }
    el.click();
  };
  async function save(){
    if(!available())return;
    const {save}=actions(view());
    if(!save||save.disabled){notice('暂无可保存的工程。');return;}
    save.click();
  }
  for(const b of bar.querySelectorAll('[data-kind]'))b.onclick=guarded(()=>select(b.dataset.kind));
  $('flow-home').onclick=()=>{if(available())showMenu()};
  $('flow-save').onclick=guarded(save);
  $('flow-more').onclick=e=>open(e.currentTarget,'more');
  find.onclick=()=>open(find,'find');
  for(const b of bar.querySelectorAll('[data-page]'))b.onclick=()=>open(b,b.dataset.page);
  function files(method=''){
    input.dataset.method=method;input.value='';input.multiple=current!=='t';
    input.accept=current==='pl'?'.txt,.csv,.tsv,.asc,.dat,.xls,.xlsx':'.txt,.csv,.tsv';
    input.dataset.kind=current;input.click();
  }
  function welcome(v){
    const doc=v.doc,grid=doc.querySelector('#chart-grid');
    const hint=grid?.querySelector('[data-key=spectrum] .chart-hint'),count=doc.getElementById('count');
    if(!hint||!count||doc.getElementById('reflect-start'))return;
    const start=doc.createElement('div');
    start.id='reflect-start';
    start.innerHTML=`<div class="start-body">
      <svg viewBox="0 0 112 62" width="112" height="62" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round">
        <path d="M4 6v49h104M4 13h104M4 34h104M30 6v49M57 6v49M84 6v49" stroke-width="1" opacity=".18"/>
        <path d="M6 27C10 4 16 4 20 27S31 52 36 28S50 4 55 28S70 54 77 30S94 5 105 31" stroke-width="2.6"/>
        <g fill="white"><circle cx="20" cy="27" r="3"/><circle cx="55" cy="28" r="3"/><circle cx="77" cy="30" r="3"/></g>
      </svg>
      <strong>拖入反射率谱</strong>
      <span>波长与反射率两列，支持 TXT、CSV、TSV 和多文件</span>
      <div><button type="button" class="start-primary">选择文件</button>
        <button type="button" class="start-batch">文件夹与列设置</button></div>
      <div class="start-links"><button type="button">打开工程</button><button type="button">从原始计数换算</button></div>
    </div><div class="start-methods" role="group" aria-label="反射率分析方法">
      <h2>分析方法</h2>
      <button type="button" data-start="fit"><b>单层膜拟合</b><span>拟合膜厚或折射率，查看批量趋势</span></button>
      <button type="button" data-start="fft"><b>条纹干涉</b><span>通过干涉条纹估算光学厚度</span></button>
      <button type="button" data-start="simulation"><b>膜系模拟</b><span>设置材料和层厚，计算理论光谱</span></button>
    </div>`;
    const toggle=doc.createElement('button');
    toggle.type='button';toggle.id='start-layout';toggle.setAttribute('aria-controls','chart-grid');
    const wide=doc.createElement('button');
    wide.type='button';wide.id='wide-charts';wide.setAttribute('aria-controls','chart-grid');
    function enlarge(on){
      doc.body.classList.toggle('charts-wide',on);
      wide.setAttribute('aria-pressed',String(on));
      wide.textContent=on?'还原布局 · Esc':'放大图组';
      wide.title=on?'还原结果表与操作中心':'暂时收起结果表与操作中心，放大当前图组';
    }
    wide.onclick=()=>{
      const on=!doc.body.classList.contains('charts-wide');
      enlarge(on);
      if(on)doc.defaultView.scrollTo(0,0);
    };
    enlarge(false);
    let expanded=false;
    const refresh=()=>{
      const empty=!hint.hidden&&count.textContent.trim()==='0'&&!doc.getElementById('projects')?.value;
      start.hidden=!empty||expanded;
      toggle.hidden=!empty;
      toggle.textContent=expanded?'返回导入':'显示四图与设置';
      toggle.setAttribute('aria-expanded',String(expanded));
      grid.classList.toggle('first-import',!start.hidden);
      wide.hidden=!start.hidden;
      if(!start.hidden)enlarge(false);
    };
    toggle.onclick=()=>{expanded=!expanded;refresh();};
    const reveal=(open=true)=>{
      if(open&&!start.hidden){expanded=true;refresh();}
      if(doc.body.classList.contains('charts-wide'))enlarge(false);
    };
    revealPlots.set(doc,reveal);
    const options={capture:true,signal:v.controller.signal};
    for(const button of doc.querySelectorAll('#center-settings,#workspace-layout button'))button.addEventListener('click',reveal,options);
    for(const button of start.querySelectorAll('[data-start]')){
      button.onclick=guarded(()=>command('analyze','r',{method:button.dataset.start}));
    }
    start.querySelector('.start-primary').onclick=()=>files();
    start.querySelector('.start-batch').onclick=()=>click('#import');
    start.querySelector('.start-links button').onclick=pick;
    start.querySelector('.start-links button+button').onclick=()=>command('raw','r');
    grid.before(start);
    doc.getElementById('empty-trends')?.after(toggle,wide);
    const observer=new MutationObserver(refresh);
    observer.observe(count,{childList:true,subtree:true,characterData:true});
    observer.observe(hint,{attributes:true,attributeFilter:['hidden']});
    const projects=doc.getElementById('projects');
    if(projects){
      projects.addEventListener('change',refresh,options);
      observer.observe(projects,{childList:true,subtree:true});
    }
    v.controller.signal.addEventListener('abort',()=>observer.disconnect(),{once:true});
    refresh();
  }
  input.onchange=guarded(async()=>{
    const source=input.dataset.kind, list=Array.from(input.files);input.value='';
    if(!list.length||source!==current)return;
    await command('import',source,{files:list,method:input.dataset.method});
  });
  function item(title,sub,fn){
    const el=document.createElement('button');el.type='button';
    const text=document.createElement('strong');text.textContent=title;el.append(text);
    if(sub){const hint=document.createElement('small');hint.textContent=sub;el.append(hint)}
    el.onclick=guarded(()=>{menu.close();return fn()});body.append(el);
    return el;
  }
  const section=title=>{const el=document.createElement('h3');el.textContent=title;body.append(el)};
  const method=(m)=>()=>command('analyze',current,{method:m});
  const native=selector=>()=>click(selector);
  function graphTools(){
    const v=view(),doc=v.doc;
    if(v.secondary||v.diagnostic||peaks(v))return;
    const tags='graph 图形 图表 坐标轴 横坐标 纵坐标 横轴 纵轴 横纵坐标 X轴 Y轴 轴标题 刻度 范围 网格 参考线 字体 字号 粗细 加粗 斜体 颜色 线型 曲线 图例 标注';
    if(current==='pl'){
      const el=Array.from(body.querySelectorAll('button')).find(b=>b.querySelector('strong')?.textContent==='图表设置');
      if(el)el.dataset.keywords=tags;
      return;
    }
    const root=current==='t'?'.ts-graph':'#chart-grid';
    const cards=Array.from(doc.querySelectorAll(root+' article')).filter(c=>!c.hidden&&c.querySelector('button[title*="坐标范围"]'));
    if(!cards.length)return;
    section('图形设置');
    for(const card of cards){
      const label=card.querySelector('h3')?.textContent||'当前图表';
      const el=item(label+' · 图形设置','横纵坐标、字体与字号、曲线和图例',()=>{
        if(view()!==v||!card.isConnected)return;
        if(current==='r')revealPlots.get(doc)?.();
        const q=search.value.toLowerCase();
        const axis=/纵|y\s*轴/.test(q)?'y':/横|x\s*轴/.test(q)?'x':'';
        const part=/图例/.test(q)?'legend':/曲线|线型/.test(q)?'curve':/标注/.test(q)?'point':
          /网格|参考线/.test(q)?(axis||'x')+'Grid':/刻度/.test(q)?(axis||'x')+'Ticks':
          /范围|轴线/.test(q)?(axis||'x')+'Line':axis?axis+'Title':/标题|字|斜体|粗/.test(q)?'title':'layer';
        card.querySelector('button[title*="坐标范围"]').click();
        doc.querySelector('#graph-properties[open] .ge-nav [data-part="'+part+'"]')?.click();
      });
      el.dataset.keywords=tags;
    }
  }
  function scripting(kind){
    return async()=>{
      const {originScript}=await import('./origin-plot.mjs?v=@@WORKSPACE@@');
      const a=document.createElement('a');
      a.download='Optics_'+kind.toUpperCase()+'.py';
      a.href=URL.createObjectURL(new Blob([originScript(kind)],{type:'text/plain;charset=utf-8'}));
      a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
      notice('在 Origin 的脚本窗口运行 run -pyf "脚本完整路径"，再选对应的光谱 CSV。');
    };
  }
  function origin(){
    const kind=current;
    const hasQuick=view().doc?.getElementById('origin-quick');
    if(hasQuick){
      item('Origin 快传…','预览列与点数，向本机发送光谱、结果或下载离线包',()=>command('transfer')).dataset.keywords='原生 作图 导入 工作簿 助手 配对 批量 分析 数据 残差';
      item('导出图片…','尺寸、分辨率、背景 · PNG、SVG、TIFF、JPEG、PDF',()=>command('publish')).dataset.keywords='DPI 矢量 出版 保存 格式 透明 图像';
      section('更多导出方式');
    }
    if(kind==='pl'){
      item('导出与 Origin','图片、数据、Origin 绘图包及完整工程',()=>command('origin'));
    }else if(kind==='r'){
      item('Origin 联动','连接本机助手，确认后发送实验与拟合结果',()=>command('origin'));
      item('反射率光谱 CSV','当前光谱的全部实测点，包含已设置的读数倍率',()=>command('r-save'));
      item('图表与出版导出','图片、出版质量设置及独立分析',method('charts'));
      item('实验存档和结果表','完整实验、勾选结果与其他工具',method('archive'));
    }else{
      item('透射率光谱 CSV','波长 (nm) 和透射率 (%)，供 Origin 绘图',()=>command('t-save','t',{method:'spectrum'}));
      item('当前测厚结果 CSV','吸收法或条纹干涉法的计算结果',()=>command('t-save'));
      item('透射率图 PNG','保留当前图形样式',async()=>{
        if(view().doc.getElementById('abs-t-png')?.hidden){notice('请先导入一份透射率谱。');return;}
        if(await command('analyze','t',{method:'single'}))click('#abs-t-png');
      });
    }
    section('脚本与工程');
    item('下载 '+names[kind]+' 绘图脚本','导入 CSV 到新工作簿，绘图并另存 PNG / SVG',scripting(kind));
    item('保存工程副本',kind==='t'?'单谱保存 .tspec，原始三谱模式保存设置 JSON':actions(view()).saveLabel,save);
    return (hasQuick?'快传只向本机发送所选数据。':'')+'使用绘图脚本时，在 Origin 输入 run -pyf "脚本完整路径"，选择'+(kind==='pl'?'绘图包解压后的 spectra-*.csv':'两列光谱 CSV')+'，可编辑工程另存为 .opju。';
  }
  function list(page){
    const kind=current;
    if(page==='more'&&!view().secondary&&!view().diagnostic){
      item('打开工程','透射 .tspec、膜厚 .houduqt、荧光工程',pick);
      if(actions(view()).settings)item('界面设置','工作区布局、字体与配色',()=>actions(view()).settings.click());
      if(kind==='t'){
        item('保存测厚设置','测厚参数与材料列表，仅参数 JSON',native('#mt-save'));
        item('载入测厚设置','恢复已保存的参数与材料列表',native('#mt-load'));
      }
      if(kind==='r'){
        item('查找功能与设置','Ctrl + Shift + P',native('#find-command'));
        item('反射率批量校正','多份暗谱、参考谱与样品，使用当前实验的光谱工具',native('#lab-link'));
        item('数据管理与复核','查看和复核当前实验中的原谱',native('[data-tool=records]'));
      }
      if(kind==='pl'&&!peaks(view()))item('光谱清单与时间','文件、批次与采集时间',native('[data-open=files]'));
      item(view().doc.body.classList.contains('all-commands')?'恢复精简布局':'显示原有工具栏','切换当前模块的按钮布局',()=>view().doc.body.classList.toggle('all-commands'));
      item('工作台菜单','其他工作区、工程与版本信息',showMenu);
      return '';
    }
    if(view().secondary||view().diagnostic){
      item('返回膜厚主工作台','返回后可切换光谱或导入数据',native('#home'));return '';
    }
    if(peaks(view())){
      item('分峰分析','请用分峰页上的导入、绘图及导出工具，或返回荧光主页。',()=>view().frame.focus());
      if(page==='export')item('另存工程',actions(view()).saveLabel,save);
      return '';
    }
    if(page==='export')return origin();
    if(page==='analysis'){
      if(kind==='t'){
        item('透射吸收 · 单谱','吸收系数或已知厚度标定片，免参考谱和暗谱',method('single'));
        item('条纹干涉','复用当前 T 谱，需有效折射率与可分辨的条纹',method('fft'));
        item('透射吸收 · 三谱标定','保留原始计数的逐通道标定方法',method('counts'));
      }else if(kind==='r'){
        item('单层膜拟合','膜厚或折射率，含批量任务',method('fit'));
        item('条纹干涉','高斯峰拟合、三点插值与批量追踪',method('fft'));
        item('膜系模拟','材料库、模拟和厚度搜索',method('simulation'));
        item('工作表作图','选取结果列、定位原文件和导出数据',native('#graph-sheet'));
        item('独立分析与回放','按记录分析与读取 Origin 工作表',native('[data-tool=analysis]'));
      }else{
        item('荧光峰拟合','峰位、半高宽、积分与退火趋势',()=>command('analyze'));
        item('分峰与残差','原始坐标、多峰拟合与残差图',()=>command('peaks'));
        item('图表设置','光谱和趋势图的显示方式',native('[data-open=figure]'));
      }
      return '';
    }
    item('选择'+names[kind]+' 文件',kind==='pl'?'文本、Excel，可预览并指定波长与强度列':
      kind==='t'?'一份波长与透射率文件，支持百分数或 0–1 比例':'文本或分隔表，可批量导入',files);
    if(kind==='t')item('多列文件与导入设置','预览原文，指定 X / T 列、行范围、单位和缺失值',()=>files('columns'));
    else item('批量导入与文件夹','分组、预览、列映射及导入设置',native(kind==='pl'?'header.bar [data-open=imports]':'#import'));
    if(kind!=='pl')item('原始计数换算 T / R','样品、参考和暗谱，换算后直接用于测厚',()=>command('raw'));
    item('打开已有工程','按扩展名切换到对应的分析工具',pick);
    return kind==='t'?'导入的是最终透射率时，请直接选择文件。无需再次扣除暗谱或除以参考谱。':'数据在本机处理。选择光谱类型不会自动转换数值。';
  }
  function filterTools(){
    const terms=search.value.trim().toLowerCase().split(/\s+/);
    let matches=0;
    for(const btn of body.querySelectorAll('button')){
      const caption=(btn.textContent+' '+(btn.dataset.keywords||'')).toLowerCase();
      btn.hidden=!terms.every(term=>caption.includes(term));
      if(!btn.hidden)matches++;
    }
    let visible=false;
    for(const el of [...body.children].reverse()){
      if(el.tagName==='H3'){el.hidden=!visible;visible=false;}
      else if(!el.hidden)visible=true;
    }
    $('tool-count').textContent=matches?matches+' 项':'无匹配操作';
    body.scrollTop=0;
  }
  search.oninput=filterTools;
  function open(trigger,page){
    if(!available())return;
    previousButton=trigger;
    body.replaceChildren();
    const finding=page==='find';
    filter.hidden=!finding;
    menu.classList.toggle('finding',finding);
    $('flow-title').textContent=(finding?'查找工具':actionsByPage[page])+' · '+names[current];
    if(finding){
      search.value='';
      const found=new Set();
      for(const [key,label] of Object.entries(actionsByPage)){
        section(label);list(key);
        if(key==='analysis')graphTools();
      }
      for(const btn of body.querySelectorAll('button')){
        const key=btn.querySelector('strong').textContent;
        if(found.has(key))btn.remove();else found.add(key);
      }
      filterTools();
      $('flow-tip').textContent='↑ ↓ 选择　Enter 执行　Esc 关闭';
    }else $('flow-tip').textContent=list(page);
    menu.showModal();
    const rect=trigger.getBoundingClientRect(),width=menu.offsetWidth;
    menu.style.left=Math.max(8,Math.min(innerWidth-width-10,finding?(innerWidth-width)/2:rect.left))+'px';
    menu.style.top=(finding?Math.min(innerHeight*.12,96):rect.bottom+6)+'px';
    menu.scrollTop=body.scrollTop=0;
    (finding?search:body.querySelector('button'))?.focus({preventScroll:true});
  }
  menu.querySelector('.flow-heading button').onclick=()=>menu.close();
  menu.addEventListener('click',e=>{if(e.target===menu&&!menu.matches(':hover'))menu.close()});
  menu.addEventListener('keydown',e=>{
    if(e.isComposing)return;
    if(e.key==='Escape'){e.preventDefault();menu.close();return;}
    const buttons=Array.from(body.querySelectorAll('button:not([hidden])'));
    if(e.target===search&&e.key==='Enter'){
      e.preventDefault();buttons[0]?.click();return;
    }
    if(!buttons.length||!['ArrowUp','ArrowDown'].includes(e.key))return;
    e.preventDefault();const i=buttons.indexOf(document.activeElement);
    if(i<0){(e.key==='ArrowUp'?buttons.at(-1):buttons[0]).focus();return;}
    if(!filter.hidden&&i===0&&e.key==='ArrowUp'){search.focus();return;}
    buttons[(i+buttons.length+(e.key==='ArrowUp'?-1:1))%buttons.length]?.focus();
  });
  menu.onclose=()=>{if(document.activeElement===document.body)previousButton?.focus({preventScroll:true})};
  async function follow(hash){
    const kind=hashKinds[hash];
    if(await select(kind)&&hash.startsWith('#raw-'))await command('raw',kind);
  }
  return {sync,select,project:async file=>{
    if(await select('t'))await command('t-project','t',{files:[file]});
  },start(hash){
    sync();
    if(!view()||view().id!=='film'||view().secondary)return;
    let stored;
    try{stored=localStorage.getItem('optics.last-film-spectrum')}catch{}
    if(hashKinds[hash])follow(hash);
    else if(!hash&&(stored==='t'||(!stored&&!view().doc.getElementById('projects')?.value)))select('t');
  },fromHash(hash){
    if(!hashKinds[hash])return false;
    follow(hash);return true;
  }};
}
