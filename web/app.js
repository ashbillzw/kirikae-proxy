'use strict';
const $ = id => document.getElementById(id);
const auth = location.hash.slice(1) || sessionStorage.getItem('session');
if (auth) sessionStorage.setItem('session', auth);
history.replaceState(null, '', location.pathname);
const phase = {idle:'未启动', running:'运行中', recovering:'恢复中', failed:'启动失败', stopped:'已停止'};
const errors = {
 key:'请检查 UCSS 链接、节点名和重复项', fetch:'无法获取可用的节点配置',
 settings:'请检查路径、端口和刷新间隔', rules:'请检查规则格式', files:'无法读取核心或数据库文件',
 node:'请先导入节点，移除最后一个节点前请停止核心', save:'无法保存本机设置',
 previous:'无法读取上次配置', restore:'恢复失败，请检查端口和文件',
 core:'无法连接 Mihomo', port:'代理或 DNS 端口已占用', check:'核心配置校验失败',
 udp:'无法启动 ProxiFyre，请检查程序和驱动', delay:'测速失败', off:'核心未启动',
 busy:'操作进行中', session:'请从托盘重新打开控制面板', offline:'无法连接本机管理程序'
};
let data, page='overview', busy=false, localError='', pendingRead=false, epoch=0;
let last, historyPoints=[], tableKey='', settingsLoaded=false;
const formatTime = v => v ? new Date(v*1000).toLocaleString('zh-CN',{hour12:false}) : '—';
const delayText = v => v>0 ? v+' ms' : v<0 ? '测速失败' : '—';
function bytes(v) {
 let i=0;
 while(v>=1024 && i<4){ i++; v/=1024; }
 return v.toFixed(i ? 1 : 0)+' '+['B','KB','MB','GB','TB'][i];
}
function message() {
 const error=localError || data?.Problem;
 const failed=data?.Failed || [];
 $('error').hidden=!error && !failed.length;
 $('error').textContent='操作失败'+(error?' · '+(errors[error]||'请检查配置'):'')+(failed.length?' · '+failed.join('、'):'');
}
async function api(path, obj) {
 const headers={Authorization:'Bearer '+auth};
 if(obj)headers['Content-Type']='application/json';
 const r=await fetch('/api/'+path,{headers,method:obj?'POST':'GET',body:obj?JSON.stringify(obj):undefined,cache:'no-store'});
 if(!r.ok)throw new Error(r.status===403?'session':'offline');
 return r.json();
}
function setPage(next) {
 page=next;tableKey='';
 for(const b of document.querySelectorAll('nav button[data-tab]')){
 const on=b.dataset.tab===next;
 $(b.dataset.tab).hidden=!on;
 if(on){ b.setAttribute('aria-current','page'); $('heading').textContent=b.lastChild.textContent; }
 else b.removeAttribute('aria-current');
 }
 if(data)render();
 read();
}
function fillSettings(){
 for(const f of $('cfg').elements){
 if(!f.name)continue;
 if(f.type==='checkbox')f.checked=data.Settings[f.name];else f.value=data.Settings[f.name];
 }
 $('ruleText').value=data.Settings.Rules;
 settingsLoaded=true;
}
function row(parent,values,actions=[],chosen=false){
 const tr=document.createElement('tr');
 if(chosen)tr.className='chosen';
 for(const v of values){const td=tr.insertCell();td.textContent=v||'—';}
 if(actions.length){
 const td=tr.insertCell();
 for(const [text,op,name,disabled] of actions){
 const b=document.createElement('button');
 b.textContent=text;b.dataset.op=op;b.dataset.name=name;b.disabled=!!disabled;
 td.append(b);
 }
 }
 parent.append(tr);
}
function renderTables(){
 const nodes=data.Nodes||[];
 const id=page==='nodes'?'nodeList':'subList';
 const key=JSON.stringify([page,nodes,data.Selected,data.Phase,data.Pending]);
 if(key===tableKey)return;
 tableKey=key;
 $(id).replaceChildren();
 $('nodeCount').textContent=nodes.length+' 个节点';
 if(!nodes.length)row($(id),['—']);
 for(const n of nodes){
 const active=n.Name===data.Selected;
 if(page==='nodes'){
 row($(id),[n.Name,delayText(n.Delay),formatTime(n.Updated)],
 [['测速','measure',n.Name,data.Phase!=='running'],[active?'当前节点':'切换','choose',n.Name,active]],active);
 }else row($(id),[n.Name,formatTime(n.Updated)],[['移除','remove',n.Name]],active);
 }
 $('pending').replaceChildren();
 for(const name of data.Pending||[]){const tag=document.createElement('span');tag.textContent=name;$('pending').append(tag);}
}
function connections(){
 const all=data.Snapshot.Connections||[],q=$('filter').value.trim().toLowerCase();
 const frag=document.createDocumentFragment();
 let count=0;
 for(const c of all){
 const m=c.Metadata;
 const values=[m.Process||'—',(m.Host||m.DestinationIP||'—')+' · '+m.DestinationPort,
 (m.Network||'').toUpperCase(),[c.Rule,c.RulePayload].filter(Boolean).join(' · '),
 (c.Chains||[]).slice().reverse().join(' → '),bytes(c.Download+c.Upload)];
 if(q&&!values.join(' ').toLowerCase().includes(q))continue;
 count++;row(frag,values);
 }
 if(!count)row(frag,['—']);
 $('connList').replaceChildren(frag);
 $('openCount').textContent=count+' / '+all.length;
}
function plot(){
 const el=$('traffic'),w=el.clientWidth,h=138;
 if(!w)return;
 const dpr=window.devicePixelRatio||1;
 el.width=w*dpr;el.height=h*dpr;
 const ctx=el.getContext('2d'),theme=getComputedStyle(document.documentElement);
 ctx.scale(dpr,dpr);ctx.lineJoin='round';
 ctx.strokeStyle=theme.getPropertyValue('--line');
 for(let n=0;n<4;n++){ctx.beginPath();ctx.moveTo(0,n*43+5);ctx.lineTo(w,n*43+5);ctx.stroke();}
 const max=Math.max(1024,...historyPoints.flat());
 for(let j=0;j<2;j++){
 ctx.strokeStyle=theme.getPropertyValue(j?'--orange':'--green');ctx.lineWidth=2;ctx.beginPath();
 historyPoints.forEach((pair,i)=>ctx.lineTo(w*(1-(historyPoints.length-1-i)/59),134-128*pair[j]/max));
 ctx.stroke();
 }
}
function sample(){
 const s=data.Snapshot;
 const now=performance.now(),d=s.DownloadTotal,u=s.UploadTotal;
 if(!last||last.d>d||last.u>u||now-last.t>12000){historyPoints=[];last=null;}
 const pair=last?[(d-last.d)*1000/(now-last.t),(u-last.u)*1000/(now-last.t)]:[0,0];
 if(!last||now-last.t>=500){
 last={d,u,t:now};historyPoints.push(pair);if(historyPoints.length>60)historyPoints.shift();
 $('down').textContent='↓ '+bytes(pair[0])+'/s';$('up').textContent='↑ '+bytes(pair[1])+'/s';
 }
 $('totals').textContent='↓ '+bytes(d)+'   ↑ '+bytes(u);
 $('count').textContent='连接 '+(s.Connections||[]).length;
 plot();
}
function render(){
 const running=data.Phase==='running', active=running||data.Phase==='recovering';
 $('state').dataset.phase=data.Phase;$('state').textContent=phase[data.Phase]||'—';
 $('run').disabled=!!busy&&(!active||busy==='stop');$('run').textContent=active?'停止':'启动';
 $('run').dataset.op=active?'stop':'start';
 $('selected').textContent=data.Selected||'—';
 $('delay').textContent=delayText((data.Nodes||[]).find(n=>n.Name===data.Selected)?.Delay);
 $('mixed').textContent=running?'127.0.0.1:'+data.Settings.Port:'未接入';
 $('dns').textContent=running?'127.0.0.1:'+data.Settings.DNSPort:'未接入';
 $('udp').textContent=data.UDP?'运行中':'未接入';
 $('rollback').disabled=!data.CanRollback;
 $('timer').textContent=data.Seconds>0?data.Seconds+' s':'';
 $('collect').textContent=data.Seconds>0?'停止收集':'开始收集';
 $('collect').dataset.op=data.Seconds>0?'stopCollect':'collect';
 $('collected').textContent='已收集 '+(data.Pending||[]).length+' 个节点';
 $('importCollected').disabled=!data.Pending?.length;
 if(!settingsLoaded)fillSettings();
 if(page==='nodes'||page==='subscriptions')renderTables();
 if(page==='connections')connections();
 message();
}
async function read(){
 if(pendingRead||document.hidden)return;
 pendingRead=true;const seq=epoch,tab=page;
 try{
 const next=await api('status?live='+(tab==='connections'||tab==='overview'?'1':'0'));
 if(seq!==epoch||tab!==page)return;
 if(data && JSON.stringify(data.Settings)!==JSON.stringify(next.Settings))settingsLoaded=false;
 data=next;
 if(localError==='offline')localError='';
 render();if(page==='overview')sample();
 }catch(e){localError=e.message==='session'?'session':'offline';message();}
 finally{pendingRead=false;}
}
async function act(Op,params={}){
 if(!data)return;
 if(busy&&['stopCollect','clear'].includes(Op)){
 try{await api('action',{Op});await read();}catch(e){localError=e.message;message();}
 return;
 }
 if(busy&&(Op!=='stop'||busy==='stop'))return;
 if(Op==='remove'&&!confirm('移除节点「'+params.Name+'」？'))return;
 const coreEdit=Op==='save'&&['Core','GeoDir','Port','DNSPort','Rules'].some(k=>params.Settings[k]!==data.Settings[k]);
 if(data.Phase==='running'&&(coreEdit||['rollback','remove','import','importCollected','refresh'].includes(Op))
 &&!confirm('应用配置将重启核心，现有连接可能断开。'))return;
 busy=Op;const seq=++epoch;localError='';$('waiting').hidden=false;render();
 try{
 const result=await api('action',{Op,...params});
 if(seq!==epoch)return;
 if(result.error)localError=result.error;
 else{
 if(Op==='quit'){sessionStorage.removeItem('session');location.replace('about:blank');return;}
 if(Op==='import'&&$('keys').value===params.Keys){
 const failed=new Set(result.failed||[]);
 const remaining=params.Keys.split('\n').filter(line=>{
 if(!failed.size)return false;
 try{return failed.has(decodeURIComponent(line.slice(line.indexOf('#')+1)).trim());}
 catch{return true;}
 });
 // If the browser and backend disagree about a name, keep the input intact.
 if(remaining.length===failed.size)$('keys').value=remaining.join('\n');
 }
 if(Op==='save'||Op==='rollback')settingsLoaded=false;
 }
 }catch(e){if(seq===epoch)localError=e.message==='session'?'session':'offline';}
 finally{
 if(seq===epoch){busy=false;epoch++;$('waiting').hidden=true;$('run').disabled=false;message();await read();}
 }
}
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b)return;
 if(b.dataset.tab){setPage(b.dataset.tab);return;}
 if(b.dataset.op)act(b.dataset.op,{Name:b.dataset.scope==='selected'?data?.Selected:b.dataset.name||''});
});
$('playground').onclick=()=>location.assign('/rule-lab/');
$('switch').onclick=()=>setPage(data?.Nodes?.length?'nodes':'subscriptions');
$('filter').oninput=()=>{if(data)connections();};
$('clearPaste').onclick=()=>{$('keys').value='';};
$('importPaste').onclick=()=>act('import',{Keys:$('keys').value});
$('saveRules').onclick=()=>act('save',{Settings:{...data.Settings,Rules:$('ruleText').value}});
$('cfg').onsubmit=e=>{
 e.preventDefault();
 if(!data)return;
 const Settings={...data.Settings};
 for(const f of $('cfg').elements){
 if(!f.name)continue;
 Settings[f.name]=f.type==='checkbox'?f.checked:f.type==='number'?f.valueAsNumber:f.value.trim();
 }
 act('save',{Settings});
};
window.addEventListener('resize',plot);
document.addEventListener('visibilitychange',read);
setInterval(read,1500);
read();
