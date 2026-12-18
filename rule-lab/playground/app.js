"use strict";

const $ = id => document.getElementById(id);
const kinds = {
  process: ["发起程序", "AppWindow", "#b29aff"],
  suffix: ["域名后缀", "Globe", "#65dcea"],
  cidr: ["IP 网段", "Network", "#86b5ff"],
  geo: ["GeoIP", "MapPin", "#f6ba76"]
};
const destinations = {
  reject: ["拦截", "ShieldBan", "#fb8093"],
  proxy: ["代理", "Waypoints", "#498eff"],
  hit: ["返回是","Check","#64dcb5"],
  miss: ["返回否","ArrowRight","#93b6fd"],
  direct: ["直连", "ArrowUpRight", "#56dfad"]
};
const entry = ["入口", "LogIn", "#82baff"];
const {samples} = fixtures;
const initial = demoProject();
const mock = $("mock");
let narrow = false;
let previewScale = 1;
let project=structuredClone(initial),trail=[{id:"main"}];
const viewId=()=>trail.at(-1).id;
let state=project.main, groupIndex=-1, aggregate=false;
const activeTraces=()=>aggregate?traces.filter(t=>t.visited):[traces[current]];
function navigate(next){
  if(gesture)return;
  trail=next;
  state=project[viewId()];
  selection.clear(); groupIndex=-1;
  traces=Blueprint.evaluate(project,trail,samples);
  render();
  fit();
}
function enter(id,via){
  navigate([...trail,{id,via}]);
}
function isFunction(){return viewId()!=="main"}
function showNotice(message){
  $("notice").textContent=message;
  $("notice").hidden=!message;
}
function positions(snapshot=state) {
  return narrow ? snapshot.portrait : snapshot.positions;
}
let current = 0;
const flow = createRouteFlow();
const rates = samples.map(sample=>sample.rate);
function rateKB(i=current) {
  if (traces[i].action === "reject") return 0;
  const rate = rates[i];
  return parseFloat(rate) * (rate.includes("MB") ? 1024 : rate.includes("KB") ? 1 : 1/1024);
}
function formatRate(kb){
  return kb>=1024?(kb/1024).toFixed(1)+" MB/s":kb>=1?Math.round(kb)+" KB/s":Math.round(kb*1024)+" B/s";
}
function showRate() {
  $("aggregate").setAttribute("aria-pressed",aggregate);
  const rejected = traces[current].action === "reject";
  $("rate").disabled = rejected || aggregate;
  $("rate").value = aggregate?1000:1000*Math.log1p(rateKB())/Math.log1p(8192);
  $("rate-value").value = aggregate?formatRate(traces.reduce((sum,t,i)=>sum+(t.visited?rateKB(i):0),0)):rejected?"0 B/s":rates[current];
}
$("aggregate").onclick=()=>{aggregate=!aggregate;listConnections();renderGraph(true)};
$("rate").oninput = event=>{
  const kb = Math.expm1(Number(event.target.value)/1000*Math.log1p(8192));
  rates[current]=formatRate(kb);
  renderGraph();
};
let selection = new Set();
let traces;
const past = [], future = [];
let scale = 1, offsetX = 0, offsetY = 0;
let gesture;
let fitted = true;

function icon(name, extra="") {
  const content = symbols[name].map(([tag,attrs]) => {
    const attributes = Object.entries(attrs).map(([k,v]) => k + '="' + v + '"').join(" ");
    return "<" + tag + " " + attributes + " />";
  }).join("");
  return '<svg class="icon ' + extra + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + content + '</svg>';
}
function rule(id) {
  return state.rules.find(r => r.id === id);
}
function describe(id) {
  if(id==="entry")return entry;
  if(state.ends[id])return destinations[state.ends[id]];
  const r=rule(id);
  return r.kind==="fn"?[project[r.value].name,"Route","#c8a4ff"]:kinds[r.kind];
}
function make(tag, classes, parent, text) {
  const el = document.createElement(tag);
  el.className = classes;
  if (text !== undefined) el.textContent = text;
  parent.append(el);
  return el;
}
function snapshot(doc=project,nav=trail){return {doc,nav}}
function remember(prev){
  past.push(prev);
  if(past.length>80)past.shift();
  future.length=0;
  historyButtons();
}
function historyButtons(){
  $("undo").disabled=!past.length;
  $("redo").disabled=!future.length;
}
function restore(from,to){
  if(!from.length||gesture)return;
  to.push(snapshot());
  const prev=from.pop();
  project=prev.doc;
  navigate(prev.nav);
}
function commit(doc,ids=[],nav=trail,group=-1){
  let result;
  try{result=Blueprint.evaluate(doc,nav,samples)}
  catch(err){return false}
  for(const [id,graph] of Object.entries(doc)){
    if(graph===project[id])continue;
    cardMetrics(graph);
    for(const group of graph.groups)if(!group.frames)frameGroup(graph,group);
  }
  remember(snapshot());
  project=doc;trail=nav;state=doc[viewId()];
  groupIndex=group;
  selection=new Set(ids);
  traces=result;
  render();
  return true;
}
function applyGraph(graph,changed=[],ids=selection,group=-1){
  if(!commit({...project,[viewId()]:graph},ids,trail,group)){
    $("error").hidden=false;
    $("value").setAttribute("aria-invalid","true");
    return false;
  }
  flashEdits(changed);
  return true;
}
function listConnections() {
  const query = $("search").value.trim().toLowerCase();
  const list = $("connections");
  list.replaceChildren();
  samples.forEach((c,i) => {
    const [label,,tone] = destinations[traces[i].root];
    if (![c.host,c.process,c.ip,c.country,label].some(x=>x.toLowerCase().includes(query))) return;
    const b = make("button","connection",list);
    b.setAttribute("aria-pressed",!aggregate && i === current);
    b.classList.toggle("outside",!traces[i].visited);
    b.title = [c.process,c.host,c.ip,label].join(" · ");
    const app = make("span","app",b);
    app.style.setProperty("--tone",c.color);
    app.innerHTML = icon(c.glyph);
    const details = make("span","details",b);
    make("strong","",details,c.host);
    make("small","",details,c.process.split(/[\\/]/).pop());
    const dot = make("span","outcome",b);
    dot.style.setProperty("--tone",tone);
    dot.title = label;
    b.onclick = () => {
      current = i; aggregate=false;
      for (const item of list.children) item.setAttribute("aria-pressed",item === b);
      renderGraph(true);
    };
  });
  $("count").textContent = list.childElementCount;
  if (!list.childElementCount) make("div","empty",list,"没有匹配的连接");
}

function ports(){return ["yes","no"]}
// Each layout retains its own port positions.
const directions={R:[1,0,0],B:[0,1,90],L:[-1,0,180],T:[0,-1,-90]};
const defaultAnchors={input:"L1",start:"R1",yes:"R0",no:"R2",next:"R1"};
function anchor(box,branch){
  return box.docks?.[branch||"input"]||defaultAnchors[branch||"input"];
}
// Saved locations use an edge plus a continuous fraction. Existing presets
// retain their original starting positions until the user moves them.
function socket(box,name,branch,slot=0){
  const side=name[0],across=side==="T"||side==="B";
  let distance;
  if(name[1]===":"){
    const span=across?box.w:box.h;
    distance=Math.max(15,Math.min(span-15,span*Number(name.slice(2))));
  }else{
    const step=Number(name[1])-1;
    distance=across?box.w*(.5+.25*step):branch==="yes"||branch==="no"?box.h-(step<0?54:25):box.h/2;
  }
  return across?[distance+slot,side==="B"?box.h:0]:[side==="R"?box.w:0,distance+slot];
}
function port(id,branch,slot=0){
  const box=positions()[id];
  return socket(box,anchor(box,branch),branch,slot);
}
function projectDock(box,key,x,y,previous,condition){
  let best;
  for(const side of ["L","T","R","B"]){
    const horizontal=side==="T"||side==="B";
    const span=horizontal?box.w:box.h, cursor=horizontal?x:y;
    // Remove only the space occupied by other handles, leaving continuous ranges.
    let ranges=[[15,span-15]];
    if(condition)for(const other of ["input","yes","no"]){
      const code=anchor(box,other);
      if(key===other||code[0]!==side)continue;
      const v=socket(box,code,other)[horizontal?0:1];
      ranges=ranges.flatMap(([a,b])=>[[a,Math.min(b,v-28)],[Math.max(a,v+28),b]]).filter(([a,b])=>b>=a);
    }
    for(const [a,b] of ranges){
      const value=Math.min(b,Math.max(a,cursor));
      const code=side+":"+(value/span);
      const [px,py]=socket(box,code,key);
      const score=Math.hypot(x-px,y-py)-(side===previous?3:0);
      if(!best||score<best.score)best={side,code,score,x:px,y:py};
    }
  }
  return best;
}
const reducedMotion=matchMedia("(prefers-reduced-motion: reduce)");
function findCard(id){
  return $("nodes").querySelector('[data-id="'+id+'"]');
}
function handleCenter(box,key,code){
  const [x,y]=socket(box,code,key);
  const [ux,uy]=directions[code[0]];
  return [x-ux*18,y-uy*18];
}
const gripMarks={
  input:'<circle cx="12" cy="12" r="7.5"/>',
  yes:'<path d="M4.5 12.8 9.2 19 19.5 4.5"/>',
  no:'<path d="M6 6 18 18M18 6 6 18"/>'
};
function grip(node,branch,on=false){
  const key=branch||"input",box=positions()[node.dataset.id],code=anchor(box,key);
  const label=make("span","dock-grip port-label "+key+(on?" on":""),node);
  label.dataset.dock=key;
  label.dataset.side=code[0];
  label.innerHTML='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(gripMarks[key]||gripMarks.input)+'</svg>';
  if(key==="yes"||key==="no"){
    label.title=key==="yes"?"是":"否";
    label.setAttribute("aria-label",label.title);
  }
  const [x,y]=handleCenter(box,key,code);
  Object.assign(label.style,{left:x+"px",top:y+"px"});
}
function movingGrip(g){
  return findCard(g.id)?.querySelector('[data-dock="'+g.dock+'"]');
}
// Move just the active handle, socket(s), and incident SVG paths. Layout
// and history stay untouched until pointerup.
function floatingPort(g){
  const node=findCard(g.id),badge=movingGrip(g),box=positions()[g.id];
  const incoming=g.dock==="input";
  const pins=Array.from(node.children).filter(el=>el.classList.contains("pin")&&(el.dataset.branch||"input")===g.dock);
  const lines=edges().filter(e=>incoming?e.target===g.id:e.id===g.id&&e.branch===g.dock);
  const elements=Array.from($("edges").children);
  const paths=lines.map(e=>({
    e,parts:elements.filter(p=>(p.dataset.flow||p.dataset.key||p.dataset.edge)===e.key),
    start:point(e.id,e.branch),end:point(e.target,null,e.slot)
  }));
  node.classList.add("docking");
  badge.classList.add("carried");
  const [hx,hy]=handleCenter(box,g.dock,anchor(box,g.dock));
  const [sx,sy]=port(g.id,g.dock);
  return {node,badge,pins,paths,incoming,box,hx,hy,sx,sy,link:tether(node)};
}
// The hand drives the connector. The moving connector drives a second,
// lighter spring on the wire. Pin the endpoints exactly on every frame.
function spring(values,velocities,target,dt,omega,damping){
  const steps=Math.max(1,Math.ceil(dt*240)),h=dt/steps;
  for(let j=0;j<steps;j++)for(let i=0;i<values.length;i++){
    const accel=(target[i]-values[i])*omega*omega-2*damping*omega*velocities[i];
    velocities[i]+=accel*h;
    values[i]+=velocities[i]*h;
  }
}
// The destination is computed exactly as it will be on release. Only the
// short, elastic section between that route and the hand follows the pull.
function tether(node){
  const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
  svg.setAttribute("class","tether");
  const link=document.createElementNS(svg.namespaceURI||"http://www.w3.org/2000/svg","path");
  svg.append(link);node.append(svg);
  return link;
}
// The spring can cut through a corner behind the opaque card. Walk the
// animated cubic from the moving end to the first exposed point, in card
// coordinates, so the bright wire, junction and tether meet on this frame.
function exposedPoint(xy,box,incoming){
  const step=incoming?-2:2;
  const start=incoming?xy.length-2:0;
  const end=[xy[start]-box.x,xy[start+1]-box.y];
  const visible=([x,y])=>x<=0||y<=0||x>=box.w||y>=box.h;
  if(visible(end))return end;
  for(let i=start;i+3*step>=0&&i+3*step<xy.length;i+=3*step){
    const component=(k,t)=>{
      const u=1-t;
      return u*u*u*xy[k]+3*u*u*t*xy[k+step]+3*u*t*t*xy[k+2*step]+t*t*t*xy[k+3*step];
    };
    const at=t=>[component(i,t)-box.x,component(i+1,t)-box.y];
    for(let j=1;j<=4;j++){
      let hi=j/4,lo=hi-.25;
      if(!visible(at(hi)))continue;
      for(let n=0;n<10;n++){
        const mid=(lo+hi)/2;
        if(visible(at(mid)))hi=mid;
        else lo=mid;
      }
      return at(hi);
    }
  }
  return end;
}
function softLink(body,hand,motion,dt,instant){
  const [x,y]=body,dx=hand[0]-x,dy=hand[1]-y;
  const length=Math.hypot(dx,dy);
  const sag=Math.min(14,length*.12);
  const goal=[x+dx*.36,y+dy*.36+sag,x+dx*.7,y+dy*.7+sag*.55];
  if(instant)motion.bend=goal;
  else spring(motion.bend,motion.bendSpeed,goal,dt,42,.67);
  const c=motion.bend.slice();
  // Limit slack on short pulls so the tether vanishes without a leftover loop.
  for(const k of [0,2]){
    const t=k? .7:.36;
    const u=x+t*dx,v=y+t*dy;
    const a=c[k]-u,b=c[k+1]-v;
    const factor=Math.min(1,length*.42/Math.max(.01,Math.hypot(a,b)));
    c[k]=u+a*factor;c[k+1]=v+b*factor;
  }
  return pathData([x,y,...c,...hand]);
}
function paintFloating(g,dt,finish=false){
  const {box,badge,pins,paths,incoming,hx,hy,sx,sy,link}=g.float;
  const m=g.motion,instant=finish||reducedMotion.matches;
  const goal=g.released?[sx,sy,hx,hy]:[g.free.x,g.free.y,g.free.x,g.free.y];
  const dock=g.released?{side:anchor(box,g.dock)[0],x:sx,y:sy}:g.target;
  const base=[dock.x,dock.y];
  if(instant){m.pos=goal;m.anchor=base}
  else{
    spring(m.pos,m.speed,goal,dt,g.released?39:88,g.released ? .63 : .8);
    spring(m.anchor,m.anchorSpeed,base,dt,56,.8);
  }
  const [x,y,u,v]=m.pos;
  badge.style.translate=(u-hx)+"px "+(v-hy)+"px";
  const shifts=new Map(),lanes=[];
  const horizontal=dock.side==="T"||dock.side==="B";
  const gap=inputGap(box,horizontal,dock.x,dock.y,paths.length);
  for(const [i,{e,parts,start,end}] of paths.entries()){
    const item=m.wires.get(e.key);
    const offset=incoming?(i-(paths.length-1)/2)*gap:0;
    const tip={x:box.x+dock.x+(horizontal?offset:0),y:box.y+dock.y+(horizontal?0:offset),side:dock.side};
    const route=incoming?wirePoints(e,start,tip):wirePoints(e,tip,end);
    const desired=springShape(route);
    if(instant)item.pos=desired;
    else spring(item.pos,item.speed,desired,dt,56,.8);
    const xy=item.pos, index=incoming?xy.length-2:0;
    const dx=xy[index]-box.x-m.anchor[0],dy=xy[index+1]-box.y-m.anchor[1];
    const join=exposedPoint(xy,box,incoming);
    lanes.push({join,hand:[x+dx,y+dy],motion:item});
    shifts.set(e.key,[x+dx+box.x-(incoming?end:start).x,y+dy+box.y-(incoming?end:start).y]);
    const d=finish?pathData(route):pathData(xy);
    for(const part of parts)part.setAttribute("d",d);
  }
  for(const pin of pins){
    const [px,py]=shifts.get(pin.dataset.source)||[x-sx,y-sy];
    pin.style.translate=px+"px "+py+"px";
  }
  if(!lanes.length)lanes.push({join:base,hand:[x,y],motion:m});
  link.setAttribute("d",lanes.map(lane=>softLink(lane.join,lane.hand,lane.motion,dt,instant)).join(" "));
  const span=Math.max(...lanes.map(({join,hand})=>Math.hypot(join[0]-hand[0],join[1]-hand[1])));
  link.style.opacity=g.released?Math.min(.94,span/8):.94;
  if(!g.released){
    const center=k=>lanes.reduce((sum,lane)=>sum+lane.join[k],0)/lanes.length;
    Object.assign(g.shadow.style,{left:center(0)+"px",top:center(1)+"px"});
  }
  const rotation=directions[dock.side][2]+(incoming?180:0);
  for(const pin of pins)pin.style.setProperty("--rotation",rotation+"deg");
}
function followHand(g,now){
  const dt=Math.min(.06,Math.max(0,(now-g.motion.time)/1000));
  g.motion.time=now;
  paintFloating(g,dt);
  if(now-g.motion.lastMove<360)g.frame=requestAnimationFrame(time=>followHand(g,time));
  else g.frame=null;
}
function movePort(g,dx,dy){
  const now=performance.now();
  if(!g.float){
    g.float=floatingPort(g);
    const {node,hx,hy,sx,sy,paths}=g.float;
    const wires=new Map();
    for(const {e} of paths){
      const pos=springShape(wirePoints(e));
      wires.set(e.key,{pos,speed:pos.map(()=>0),bend:[sx,sy,sx,sy],bendSpeed:[0,0,0,0]});
    }
    g.motion={pos:[sx,sy,hx,hy],speed:[0,0,0,0],time:now,wires,anchor:[sx,sy],anchorSpeed:[0,0],
      bend:[sx,sy,sx,sy],bendSpeed:[0,0,0,0]};
    g.shadow=make("span","landing",node);
    viewport.classList.add("sliding");
  }
  const {box,hx,hy}=g.float;
  const x=hx+dx+g.grabX,y=hy+dy+g.grabY;
  const target=projectDock(box,g.dock,x,y,null,!!rule(g.id));
  g.target=target;
  g.raw={x,y};
  const [nx,ny]=directions[target.side];
  const distance=(target.x-x)*nx+(target.y-y)*ny;
  const pull=reducedMotion.matches?0:distance*.31*Math.exp(-Math.abs(distance)/48);
  g.free={x:x+pull*nx,y:y+pull*ny};
  g.motion.lastMove=now;
  if(reducedMotion.matches)paintFloating(g,0);
  else if(g.frame==null){
    g.motion.time=now;
    g.frame=requestAnimationFrame(time=>followHand(g,time));
  }
}
function dropPort(g){
  const box=positions()[g.id],code=anchor(box,g.dock);
  const target=projectDock(box,g.dock,g.raw.x,g.raw.y,null,!!rule(g.id));
  const [x,y]=socket(box,code,g.dock);
  if(code[0]===target.side&&Math.hypot(x-target.x,y-target.y)<.01)return false;
  box.docks={...box.docks,[g.dock]:target.code};
  return true;
}
let landing;
function stopLanding(){
  if(!landing)return;
  cancelAnimationFrame(landing.frame);
  landing.finish();
  landing=null;
}
function settlePort(g){
  if(reducedMotion.matches)return;
  const {badge,node,link}=g.float=floatingPort(g);
  g.released=true;
  const start=performance.now();
  const finish=()=>{
    paintFloating(g,0,true);
    link.parentNode.remove();
    badge.style.scale="";
    badge.classList.remove("carried");
    node.classList.remove("docking");
  };
  landing={finish};
  function tick(now){
    const t=Math.max(0,(now-start)/270);
    if(t>=1){finish();landing=null;return}
    paintFloating(g,Math.max(0,(now-g.motion.time)/1000));
    g.motion.time=now;
    badge.style.scale=String(1+.15*Math.exp(-6.45*t)*(Math.cos(8.05*t)+.8*Math.sin(8.05*t)));
    landing.frame=requestAnimationFrame(tick);
  }
  g.motion.time=start;
  tick(start);
}
function settleCard(id){
  if(reducedMotion.matches)return;
  const card=findCard(id);
  card?.animate?.([{scale:"1.026"},{scale:".992",offset:.37},{scale:"1.004",offset:.65},{scale:"1"}],
    {duration:235,easing:"ease-out"});
}
function previewRows(r){
  return Blueprint.values(r.value).map(raw=>({
    text:r.kind==="process"?raw.replaceAll('"','').split(/[\\/]/).pop():raw,raw
  }));
}
function rowsHeight(r){
  return r.kind==="fn"?0:22*Math.max(0,Blueprint.values(r.value).length-1);
}
// Keep a column's vertical spacing when a list grows or shrinks. Other columns
// retain their positions, and a manual group keeps its padding.
function reflowValues(g,id,delta){
  if(!delta)return;
  for(const key of ["positions","portrait"]){
    const layout=g[key],box=layout[id];
    const group=g.groups.find(c=>c.ids.includes(id));
    const frame=group?.frames?.[key];
    const left=frame?.x??box.x-22, right=frame?frame.x+frame.w:box.x+box.w+246;
    const lower=box.y+box.h-1;
    for(const [node,p] of Object.entries(layout)){
      if(node===id||p.x+p.w/2<left||p.x+p.w/2>right)continue;
      if(p.y>=lower)p.y+=delta;
      else if(g.ends[node]&&p.y>=box.y+Math.max(0,-delta)&&p.y<lower)p.y+=delta;
    }
    for(const other of g.groups){
      const b=other.frames?.[key];
      if(!b)continue;
      if(other===group)b.h=Math.max(94,b.h+delta);
      else if(b.y>=lower&&b.x+b.w/2>=left&&b.x+b.w/2<=right)b.y+=delta;
    }
  }
}
function cardMetrics(g){
  for(const r of g.rules)for(const layout of [g.positions,g.portrait]){
    const box=layout[r.id];
    box.h=154+rowsHeight(r);
  }
}
function seedLayout(doc){
  for(const graph of Object.values(doc)){
    for(const layout of [graph.positions,graph.portrait]){
      const compact=layout===graph.portrait;
      if(compact){layout.entry.docks={start:"B1"};layout[graph.start].docks={input:"T1"}}
      for(const r of graph.rules){
        const to=layout[r.no];
        if(to&&to.y>layout[r.id].y+150){
          layout[r.id].docks={...layout[r.id].docks,no:"B1"};
          to.docks={...to.docks,input:"T1"};
        }
      }
    }
    for(const r of graph.rules)reflowValues(graph,r.id,rowsHeight(r));
    cardMetrics(graph);
    for(const group of graph.groups)frameGroup(graph,group);
  }
}
function activeBranch(id){return traces[current].path.get(id)}
function createPin(node,branch,on,edge) {
  const [x,y] = port(node.dataset.id,branch,edge?.slot);
  const p = make("span","pin" + (on ? " on":""),node);
  if (branch) p.dataset.branch = branch;
  if (edge) p.dataset.source = edge.key;
  const dir=directions[anchor(positions()[node.dataset.id],branch)[0]];
  p.style.setProperty("--rotation",(dir[2]+(branch?0:180))+"deg");
  p.style.left = x+"px";
  p.style.top = y + "px";
  return p;
}
function inputGap(box,horizontal,x,y,count){
  const span=horizontal?box.w:box.h,center=horizontal?x:y;
  const room=Math.max(0,Math.min(center,span-center)-9);
  return Math.min(25,room*2/Math.max(1,count-1));
}
function edges() {
  const lines = [];
  function add(id,branch,target) {
    if (target) lines.push({id,branch,target,key:id+"-"+branch});
  }
  add("entry","start",state.start);
  for (const [id,target] of Object.entries(state.joints)) add(id,"next",target);
  for (const r of state.rules) {
    for (const key of ports(r.id)) add(r.id,key,r[key]);
  }
  for (const id of new Set(lines.map(e=>e.target))) {
    const group = lines.filter(e=>e.target === id);
    const box=positions()[id];
    const [x,y]=port(id,null);
    const gap=Object.hasOwn(state.joints,id)?17:inputGap(box,"TB".includes(anchor(box,"input")[0]),x,y,group.length);
    group.forEach((e,i)=>e.slot = (i-(group.length-1)/2)*gap);
  }
  return lines;
}
function renderGraph(replay=false) {
  if(landing){cancelAnimationFrame(landing.frame);landing=null}
  const nodes = $("nodes");
  nodes.replaceChildren();
  renderGroups();
  const lines = edges();
  for (const [id,pos] of Object.entries(positions())) {
    const joint = Object.hasOwn(state.joints,id);
    const [label,glyph,tone] = joint ? ["",null,"#63dfec"] : describe(id);
    const r = rule(id);
    const branch = activeBranch(id);
    const lit=activeTraces().some(t=>t.path.has(id)||t.terminal===id);
    const n = make(r ? "button" : "div","node",nodes);
    n.classList.toggle("end",!r && !joint);
    n.classList.toggle("joint",joint);
    n.classList.toggle("traced",lit);
    n.classList.toggle("selected",selection.has(id));
    n.dataset.id = id;
    n.style.setProperty("--tone",tone);
    Object.assign(n.style,{left:pos.x+"px",top:pos.y+"px",width:pos.w+"px",height:pos.h+"px"});
    if (joint) {
      createPin(n,"next",lit).classList.toggle("open",!state.joints[id]);
    } else if (r) {
      n.setAttribute("aria-pressed",selection.has(id));
      const header = make("span","node-title",n);
      const isCall=r.kind==="fn";
      n.classList.toggle("call",isCall);
      header.innerHTML=isCall?'<b class="fn-icon">ƒ</b>':icon(glyph);
      make("span","heading",header,label).title=label;
      const rows=isCall?[{text:project[r.value].rules.map(x=>x.kind==="fn"?project[x.value].name:kinds[x.kind][0]).join(" · ")}]:previewRows(r);
      for(const row of rows){
        const line=make("span","rule-value",n);
        make("span","preview",line,row.text||"ƒ").title=row.raw||row.text;
      }
      for(const key of ports(id)){
        const on=branch===key;
        grip(n,key,on);
        const output=createPin(n,key,on);
        output.classList.toggle("open",!r[key]);
        output.title=key==="yes"?"是":"否";
      }
      n.onclick = event => {
        if (!event.detail) selectNodes([id]);
      };
    } else {
      const line = make("span","endpoint",n);
      make("span","symbol",line).innerHTML = icon(glyph);
      make("span","node-name",line,label);
      if (id === "entry") {
        createPin(n,"start",lit).classList.toggle("open",!state.start);
        grip(n,"start");
      }
    }
    if(!joint && id!=="entry")grip(n,null);
    if (id !== "entry") {
      const inputs = lines.filter(e=>e.target === id);
      if (!inputs.length) createPin(n,null,false).classList.add("open");
      for (const e of inputs) createPin(n,null,activeBranch(e.id) === e.branch,e);
    }
  }
  showRate();
  drawWires(replay);
}
function point(id,branch,slot) {
  const p = positions()[id];
  // All wires meet at the dot. Only the drag handles are spread apart.
  if (Object.hasOwn(state.joints,id))return {x:p.x+p.w/2,y:p.y+p.h/2,side:branch?"R":"L"};
  const [x,y]=port(id,branch,slot);
  return {x:p.x+x,y:p.y+y,side:anchor(p,branch)[0]};
}
// All wire shapes use cubic segments. A drag has one segment; a routed
// wire may have several straight runs and rounded corners.
function pathData(points){
  return "M"+points[0]+" "+points[1]+" C"+points.slice(2).join(" ");
}
function straight(path,x,y){
  const a=path.at(-2),b=path.at(-1);
  path.push((2*a+x)/3,(2*b+y)/3,(a+2*x)/3,(b+2*y)/3,x,y);
}
function turn(path,cx,cy,x,y){
  path.push((path.at(-2)+2*cx)/3,(path.at(-1)+2*cy)/3,(x+2*cx)/3,(y+2*cy)/3,x,y);
}
// Both the live and resting shapes are represented by 18 exact cubic pieces.
// Split each piece in place without changing its locus, even when a bend appears.
function springShape(points){
  const result=points.slice(0,2);
  const count=(points.length-2)/6;
  for(let i=0;i<count;i++){
    const start=i*6;
    const parts=Math.round((i+1)*18/count)-Math.round(i*18/count);
    const p=points.slice(start,start+8);
    for(let left=parts;left>1;left--){
      const mix=(a,b)=>a+(b-a)/left;
      for(let k=0;k<2;k++){
        const a=mix(p[k],p[k+2]),b=mix(p[k+2],p[k+4]),c=mix(p[k+4],p[k+6]);
        result.push(a);
        p[k+2]=mix(b,c);
        p[k+4]=c;
        p[k+8]=mix(a,b);
        p[k]=mix(p[k+8],p[k+2]);
      }
      result.push(p[8],p[9],p[0],p[1]);
    }
    result.push(...p.slice(2,8));
  }
  return result;
}
function curve(a,b){return pathData(freeCurve(a,b))}
function freeCurve(a,b) {
  const length=Math.hypot(b.x-a.x,b.y-a.y);
  const handle=([x,y],dx,dy)=>{
    const forward=x*dx+y*dy;
    if(forward<0)return Math.min(155,55+length*.27);
    return Math.min(180,Math.max(14,Math.min(length*.54,forward*.46+28)));
  };
  function control(p,q,fallback){
    const dir=directions[p.side||fallback];
    const d=handle(dir,q.x-p.x,q.y-p.y);
    return [p.x+dir[0]*d,p.y+dir[1]*d];
  }
  return [a.x,a.y,...control(a,b,"R"),...control(b,a,"L"),b.x,b.y];
}
// When an anchor points away from its neighbour, turn outside both cards.
function detour(a,b,source,target){
  const facesAway=(p,q)=>{
    const [u,v]=directions[p.side];
    return (q.x-p.x)*u+(q.y-p.y)*v<=0;
  };
  if(!facesAway(a,b)&&!facesAway(b,a))return;
  const extend=p=>({x:p.x+directions[p.side][0]*23,y:p.y+directions[p.side][1]*23});
  const A=extend(a),B=extend(b);
  const candidates=[[{x:A.x,y:B.y}],[{x:B.x,y:A.y}]];
  const bounds=[source,target];
  for(const r of bounds){
    for(const x of [r.x-23,r.x+r.w+23])candidates.push([{x,y:A.y},{x,y:B.y}]);
    for(const y of [r.y-23,r.y+r.h+23])candidates.push([{x:A.x,y},{x:B.x,y}]);
  }
  const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  let best=Infinity,path;
  for(const turns of candidates){
    const points=[a,A,...turns,B,b].filter((p,i,ps)=>!i||dist(p,ps[i-1])>.1);
    let score=points.length*5;
    for(let i=2;i<points.length-1;i++){
      const p=points[i-1],q=points[i];
      const intersects=r=>Math.max(p.x,q.x)>r.x-9 && Math.min(p.x,q.x)<r.x+r.w+9 &&
        Math.max(p.y,q.y)>r.y-9 && Math.min(p.y,q.y)<r.y+r.h+9;
      if(bounds.some(intersects)){score=Infinity;break}
      if(Object.values(positions()).some(intersects))score+=600;
      score+=dist(p,q);
    }
    if(score<best){best=score;path=points}
  }
  if(!path)return;
  const result=[a.x,a.y];
  for(let i=1;i<path.length-1;i++){
    const p=path[i],prev=path[i-1],next=path[i+1];
    const radius=Math.min(14,dist(p,prev)/2,dist(p,next)/2);
    const near=q=>[p.x+Math.sign(q.x-p.x)*radius,p.y+Math.sign(q.y-p.y)*radius];
    straight(result,...near(prev));
    turn(result,p.x,p.y,...near(next));
  }
  straight(result,b.x,b.y);
  return result;
}
function wirePoints(e,a=point(e.id,e.branch),b=point(e.target,null,e.slot)){
  if(a.side==="R"&&b.side==="L"&&e.branch==="no"&&b.y<a.y-250&&b.x>a.x+220){
    const right=b.x-70, low=positions()[e.id].y+positions()[e.id].h+34;
    const path=[a.x,a.y];
    turn(path,a.x+28,a.y,a.x+28,a.y+28);
    straight(path,a.x+28,low-14);
    turn(path,a.x+28,low,a.x+42,low);
    straight(path,right-18,low);
    turn(path,right,low,right,low-18);
    straight(path,right,b.y+18);
    turn(path,right,b.y,right+18,b.y);
    straight(path,b.x,b.y);
    return path;
  }
  const around=detour(a,b,positions()[e.id],positions()[e.target]);
  if(around)return around;
  if(a.side==="R"&&b.side==="L"&&b.x<a.x){
    const mid=Math.min(positions()[e.id].y,positions()[e.target].y)-32;
    const path=[a.x,a.y,a.x+72,a.y,a.x+72,mid,a.x,mid];
    straight(path,b.x,mid);
    path.push(b.x-72,mid,b.x-72,b.y,b.x,b.y);
    return path;
  }
  return freeCurve(a,b);
}
function wireCurve(e){return pathData(wirePoints(e))}
// Retain the cards and running flow overlays while dragging, changing only
// the coordinates of the selection and geometry of incident edges.
function dragSelection(g){
  if(!g.paths){
    g.paths=new Map();
    for(const child of $("edges").children){
      const key=child.dataset.edge||child.dataset.key||child.dataset.flow;
      if(!key)continue;
      if(!g.paths.has(key))g.paths.set(key,[]);
      g.paths.get(key).push(child);
    }
    g.lines=edges().filter(e=>selection.has(e.id)||selection.has(e.target));
    for(const id of selection)findCard(id).classList.add("lifted");
  }
  for(const id of selection){
    const node=findCard(id),p=positions()[id];
    node.style.left=p.x+"px";node.style.top=p.y+"px";
  }
  for(const e of g.lines){
    const d=wireCurve(e);
    for(const path of g.paths.get(e.key)||[])path.setAttribute("d",d);
  }
  const preview=memberships(g);
  for(const [i,box] of Array.from($("groups").children).entries()){
    box.classList.toggle("receiving",isReceiving(g,preview,i));
    if(g.mode==="group"&&i===g.group){
      const rect=groupBounds(state.groups[i]);
      box.style.left=rect.x+"px";box.style.top=rect.y+"px";
    }
  }
}
function drawWires(replay=false) {
  const shapes = [];
  const dragging = gesture?.tip && gesture;
  for (const e of edges()) {
    if (dragging && (e.key === dragging.edge?.key || e.key === dragging.replaced)) continue;
    const d=wireCurve(e);
    shapes.push(`<path class="wire-hit" data-key="${e.key}" d="${d}"/><path data-edge="${e.key}" class="wire" d="${d}"/>`);
  }
  if (dragging) shapes.push('<path class="wire preview" d="'+dragging.tip+'"/>');
  const svg = $("edges");
  svg.innerHTML = shapes.join("");
  const paths = new Map(Array.from(svg.querySelectorAll("[data-edge]"),p=>[p.dataset.edge,p]));
  const loads=new Map();
  traces.forEach((t,i)=>{
    if(!aggregate&&i!==current)return;
    if(aggregate&&t.action!=="reject"&&!rateKB(i))return;
    for(const [id,branch] of t.path){
      const key=id+"-"+branch;
      const w=loads.get(key)||{id,branch,proxy:0,direct:0,blocked:0};
      if(t.action==="reject")w.blocked++;
      else w[t.action]+=rateKB(i);
      loads.set(key,w);
    }
  });
  const wires=[];
  for(const [key,w] of loads){
    const {id,branch}=w;
    const node=$("nodes").querySelector('[data-id="'+id+'"]');
    const kb=w.proxy+w.direct;
    const stroke=kb?mix(w.direct/kb):w.blocked?"#ff637e":destinations[traces[current].action]?.[2]||"#498eff";
    const path=paths.get(key);
    const out=node.querySelector('[data-branch="'+branch+'"]');
    if(!path){
      if(out&&w.blocked)out.classList.add("blocked");
      continue;
    }
    const ports=[out,node.querySelector(".port-label."+branch)].filter(Boolean).map(el=>[el,false]);
    if(node.classList.contains("joint"))ports.push([node,false]);
    const input=$("nodes").querySelector('[data-source="'+key+'"]');
    if(input)ports.push([input,true]);
    for(const [p] of ports)p.style.setProperty("--active",stroke);
    wires.push({path,ports,kb,stroke,blocked:w.blocked&&!kb});
  }
  flow.attach([viewId(),aggregate?"all":current,...loads.keys(),traces[current].action].join(":"),wires,rateKB(),replay,aggregate);
}
function mix(t){
  return "rgb("+[73,142,255].map((v,i)=>{
    const w=[86,223,173][i];
    return Math.round(Math.pow((1-t)*v**2.2+t*w**2.2,1/2.2));
  }).join(",")+")";
}

function flashEdits(keys) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  for (const key of keys) {
    const wire = $("edges").querySelector('[data-edge="'+key+'"]');
    if (!wire) continue;
    const flash = wire.cloneNode();
    flash.removeAttribute("data-edge");
    flash.setAttribute("class","flash");
    flash.setAttribute("pathLength","100");
    flash.onanimationend = ()=>flash.remove();
    $("edges").append(flash);
  }
}
function render() {
  showNotice("");
  renderPalette();
  renderTrail();
  showInspector();
  historyButtons();
  listConnections();
  renderGraph();
}
function canConnect(source,target,detached) {
  if (target === "entry") return false;
  if (source === target) return false;
  if (Object.hasOwn(state.joints,target))
    return target+"-next" === detached || canConnect(source,state.joints[target],detached);
  const r = rule(target);
  return !r || ports(target).every(k=>target+"-"+k === detached || canConnect(source,r[k],detached));
}
function selectNodes(ids) {
  if (groupIndex<0 && ids.length === selection.size && ids.every(id=>selection.has(id))) return;
  groupIndex=-1;
  renderGroups();
  selection = new Set(ids);
  for (const n of $("nodes").children) {
    const active = selection.has(n.dataset.id);
    n.classList.toggle("selected",active);
    if (n.tagName === "BUTTON") n.setAttribute("aria-pressed",active);
  }
  showInspector();
}
function showInspector() {
  const id = selection.size === 1 ? [...selection][0] : null;
  const r = groupIndex<0?rule(id):null;
  $("editor").hidden = !r;
  const group=state.groups[groupIndex];
  $("general").hidden=!!selection.size||!!group;
  $("definition").hidden=!isFunction();
  $("fn-name").value=state.name;
  $("delete-fn").disabled=Object.values(project).some(g=>g.rules.some(r=>r.kind==="fn"&&r.value===viewId()));
  $("group-editor").hidden=!group;
  if(group){
    $("group-name").value=group.name;
    $("group-color").value=group.color;
  }
  showNotice("");
  togglePalette(!selection.size&&!group&&!isFunction());
  $("edit-tools").hidden=!selection.size||!!group;
  $("duplicate").disabled=$("delete").disabled=selection.has("entry");
  $("extract").disabled=![...selection].every(id=>!!rule(id));
  $("group").disabled=selection.size<1;
  $("open-fn").hidden=r?.kind!=="fn";
  $("kind-label").hidden=$("values-label").hidden=r?.kind==="fn";
  document.querySelector(".inspector").scrollTop=0;
  const summary = $("summary");
  summary.hidden = !selection.size || !!r || !!group;
  if (!summary.hidden) {
    const [name,glyph] = !id ? ["已选中 "+selection.size+" 个节点","MousePointer2"]
      : Object.hasOwn(state.joints,id) ? ["理线节点","Waypoints"] : describe(id);
    summary.innerHTML=icon(glyph);make("span","",summary,name);
  }
  if (!r) return;
  const [name,glyph,tone] = describe(id);
  $("selection").style.setProperty("--tone",tone);
  $("selection").innerHTML='<span class="symbol">'+(r.kind==="fn"?"ƒ":icon(glyph))+'</span>';
  make("span","",$("selection"),name);
  $("kind").value = r.kind;
  $("value").value = r.value;
  for (const key of ["yes","no"]) {
    const select = $(key);
    select.replaceChildren();
    select.add(new Option("未连接",""));
    for (const target of Object.keys(positions()).filter(to=>canConnect(id,to))) {
      if (Object.hasOwn(state.joints,target)) {
        if (target === r[key]) select.add(new Option("理线节点",target));
        continue;
      }
      const other = rule(target);
      const title=describe(target)[0]+(other&&other.kind!=="fn"?" · "+Blueprint.values(other.value)[0]:state.ends[target]?" · "+(Object.keys(state.ends).filter(k=>state.ends[k]===state.ends[target]).indexOf(target)+1):"");
      select.add(new Option(title,target));
    }
    select.value = r[key];
  }
  syncForm();
}
function draft() {
  const [id] = selection;
  return {id, kind:rule(id).kind==="fn"?"fn":$("kind").value, value:$("value").value.trim(), yes:$("yes").value, no:$("no").value};
}
function syncForm() {
  const next = draft();
  $("value").rows=Math.min(10,Math.max(3,Blueprint.values(next.value).length+1));
  const unchanged = Object.keys(next).every(key=>rule(next.id)[key] === next[key]);
  $("apply").disabled = $("cancel").disabled = unchanged;
  $("error").hidden = true;
  $("value").removeAttribute("aria-invalid");
}
$("editor").oninput = syncForm;
$("cancel").onclick = showInspector;
$("editor").onsubmit = event => {
  event.preventDefault();
  if ($("apply").disabled) return;
  updateRule(draft());
};
function updateRule(next) {
  const graph = structuredClone(state);
  const changed = ports(next.id).filter(k=>next[k] !== rule(next.id)[k]);
  const growth=rowsHeight(next)-rowsHeight(rule(next.id));
  reflowValues(graph,next.id,growth);
  Object.assign(graph.rules.find(r=>r.id===next.id),next);
  if(applyGraph(graph,changed.map(k=>next.id+"-"+k))&&growth&&fitted)fit();
}
$("undo").onclick = ()=>restore(past,future);
$("redo").onclick = ()=>restore(future,past);
$("reset").onclick = ()=>{
  current=0;
  aggregate=false;
  samples.forEach((sample,i)=>rates[i]=sample.rate);
  $("search").value="";
  commit(structuredClone(initial),[],[{id:"main"}]);
  fit();
};
$("search").oninput = listConnections;

// The preview is scaled as one surface. The graph has its own independent zoom.
function setupPreview() {
  const stage = $("stage"), desktop = $("desktop"), frame = $("frame");
  const width = $("window-width"), height = $("window-height");
  const titlebar = $("titlebar"), maximize = $("maximize");
  const labBar = document.querySelector(".lab-bar");
  const sources = document.querySelector(".sources");
  let fixedScale = null, position = null, drag = null;
  let maximized = false;
  const clamp = (value,min,max) => Math.min(max,Math.max(min,value));

  function layout() {
    const availableW = stage.clientWidth, availableH = stage.clientHeight;
    if (!availableW || !availableH) return;
    const w = maximized ? availableW : Number(width.value || width.defaultValue);
    const h = maximized ? availableH : Number(height.value || height.defaultValue);
    const margin = maximized ? 0 : Math.min(24,availableW*.035,availableH*.035);
    const fitScale = Math.min(1,(availableW-2*margin)/w,(availableH-2*margin)/h);
    previewScale = maximized ? 1 : fixedScale ?? fitScale;
    const frameW = w*previewScale, frameH = h*previewScale;
    const spaceW = Math.max(availableW,Math.round(frameW+2*margin));
    const spaceH = Math.max(availableH,Math.round(frameH+2*margin));
    desktop.style.width = spaceW+"px";
    desktop.style.height = spaceH+"px";
    const left = clamp(position?.left ?? (spaceW-frameW)/2,0,spaceW-frameW);
    const top = clamp(position?.top ?? (spaceH-frameH)/2,0,spaceH-frameH);
    Object.assign(frame.style,{left:left+"px",top:top+"px",width:frameW+"px",height:frameH+"px"});
    Object.assign(mock.style,{width:w+"px",height:h+"px",transform:"scale("+previewScale+")"});
    $("preview-scale").querySelector("span").textContent = Math.round(previewScale*100)+"%";
    $("shrink").disabled = previewScale <= .1;
    $("enlarge").disabled = previewScale >= 2;
  }
  function setScale(value) {
    fixedScale = value;
    position = null;
    layout();
    stage.scrollLeft = (desktop.offsetWidth-stage.clientWidth)/2;
    stage.scrollTop = (desktop.offsetHeight-stage.clientHeight)/2;
  }
  $("shrink").onclick = ()=>setScale(Math.max(.1,previewScale/1.2));
  $("enlarge").onclick = ()=>setScale(Math.min(2,previewScale*1.2));
  $("preview-scale").onclick = ()=>setScale(null);

  function size(input,value) {
    input.value = clamp(Math.round(value),Number(input.min),Number(input.max));
  }
  for (const input of [width,height]) {
    input.onchange = ()=>{
      size(input,input.value || input.defaultValue);
      setScale(null);
    };
    input.onkeydown = event=>{
      if (event.key === "Enter") input.blur();
    };
  }

  let scroll;
  function toggleMaximize() {
    if (drag || gesture) return;
    if (!maximized) scroll = [stage.scrollLeft,stage.scrollTop];
    maximized = !maximized;
    stage.classList.toggle("maximized",maximized);
    maximize.setAttribute("aria-pressed",maximized);
    labBar.inert = sources.inert = maximized;
    layout();
    if (!maximized) stage.scrollTo(...scroll);
  }
  maximize.onclick = toggleMaximize;
  titlebar.ondblclick = event=>{
    if (!event.target.closest("button")) toggleMaximize();
  };

  function beginDrag(event) {
    if (maximized || drag || gesture || guide.open || event.button !== 0 || event.target.closest("button")) return;
    const resize = event.currentTarget === $("resize-grip");
    drag = {resize,pointer:event.pointerId,x:event.clientX,y:event.clientY,
      left:frame.offsetLeft,top:frame.offsetTop,w:Number(width.value),h:Number(height.value),
      scale:previewScale,position,fixedScale};
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  for (const handle of [titlebar,$("resize-grip")]) {
    handle.onpointerdown = beginDrag;
    handle.onpointermove = event=>{
      if (event.pointerId !== drag?.pointer) return;
      const dx = event.clientX-drag.x, dy = event.clientY-drag.y;
      if (drag.resize) {
        fixedScale = drag.scale;
        size(width,drag.w+dx/drag.scale);
        size(height,drag.h+dy/drag.scale);
        position = {left:drag.left,top:drag.top};
      } else {
        position = {left:drag.left+dx,top:drag.top+dy};
      }
      layout();
    };
    handle.onpointerup = event=>{
      if (event.pointerId === drag?.pointer) drag = null;
    };
    handle.onlostpointercapture = event=>{
      if (event.pointerId !== drag?.pointer) return;
      width.value = drag.w;
      height.value = drag.h;
      position = drag.position;
      fixedScale = drag.fixedScale;
      drag = null;
      layout();
    };
  }
  document.addEventListener("keydown",event=>{
    if (event.key !== "Escape" || event.defaultPrevented || gesture || guide.open) return;
    if (drag) (drag.resize ? $("resize-grip") : titlebar).releasePointerCapture(drag.pointer);
    else if (maximized&&!isFunction()) toggleMaximize();
  });
  layout();
  new ResizeObserver(layout).observe(stage);
}

const viewport = $("viewport");
const guide = $("guide");
$("help").onclick = ()=>{
  mock.querySelector(".app-layout").inert = true;
  guide.show();
};
$("close-guide").onclick = ()=>guide.close();
guide.onclose = ()=>{
  mock.querySelector(".app-layout").inert = false;
  $("help").focus();
};
viewport.oncontextmenu = event=>event.preventDefault();
function transform() {
  $("board").style.transform = "translate("+offsetX+"px,"+offsetY+"px) scale("+scale+")";
  $("percent").textContent = Math.round(scale*100)+"%";
  viewport.style.backgroundPosition = offsetX+"px "+offsetY+"px, center";
}
function fit() {
  const boxes = [...Object.values(positions()),...state.groups.map(groupBounds)];
  const left = Math.min(...boxes.map(n=>n.x)), right = Math.max(...boxes.map(n=>n.x+n.w));
  const top = Math.min(...boxes.map(n=>n.y)), bottom = Math.max(...boxes.map(n=>n.y+n.h));
  const w = Math.max(100,viewport.clientWidth), h = Math.max(100,viewport.clientHeight-(isFunction()?104:54));
  scale = Math.min((w-Math.min(64,w*.07))/(right-left),(h-42)/(bottom-top),1.45);
  offsetX = (w-scale*(right+left))/2;
  offsetY = (h-scale*(bottom+top))/2+(isFunction()?58:9);
  fitted = true;
  transform();
}
function zoom(factor,x=viewport.clientWidth/2,y=viewport.clientHeight/2) {
  const next = Math.max(.18,Math.min(2.6,scale*factor));
  offsetX = x-(x-offsetX)*next/scale;
  offsetY = y-(y-offsetY)*next/scale;
  scale = next;
  fitted = false;
  transform();
}
$("fit").onclick = $("percent").onclick = fit;
$("plus").onclick = ()=>zoom(1.2);
$("minus").onclick = ()=>zoom(1/1.2);
viewport.addEventListener("wheel",event=>{
  event.preventDefault();
  if (gesture) return;
  const rect = viewport.getBoundingClientRect();
  zoom(Math.exp(-.0015*event.deltaY),(event.clientX-rect.left)/previewScale,(event.clientY-rect.top)/previewScale);
},{passive:false});
function connect(graph,source,target) {
  if (source.id === "entry") graph.start = target;
  else if (source.branch === "next") graph.joints[source.id] = target;
  else graph.rules.find(r=>r.id === source.id)[source.branch] = target;
}
viewport.ondblclick = event => {
  const el=document.elementFromPoint(event.clientX,event.clientY);
  const node=el?.closest(".node");
  if(el?.closest(".dock-grip,.pin"))return;
  const r=rule(node?.dataset.id);
  if(r?.kind==="fn"){enter(r.value,r.id);return}
  const hit=el?.closest(".wire-hit");
  if (!hit) return;
  const edge = edges().find(e=>e.key === hit.dataset.key);
  const graph = structuredClone(state);
  const id = Blueprint.free(graph.positions,"joint");
  const bounds = $("board").getBoundingClientRect();
  for (const layout of [graph.positions,graph.portrait]) {
    const a = layout[edge.id], b = layout[edge.target];
    const here = layout === positions(graph);
    const x = here ? (event.clientX-bounds.left)/(scale*previewScale) : (a.x+a.w/2+b.x+b.w/2)/2;
    const y = here ? (event.clientY-bounds.top)/(scale*previewScale) : (a.y+a.h/2+b.y+b.h/2)/2;
    layout[id] = {x:x-16,y:y-16,w:32,h:32};
  }
  graph.joints[id] = edge.target;
  connect(graph,edge,id);
  applyGraph(graph,[edge.key,id+"-next"],[id]);
};
function deleteNodes(){
  if(groupIndex>=0)return ungroup();
  if(!selection.size||selection.has("entry"))return;
  const g=structuredClone(state);
  Blueprint.remove(g,selection);
  applyGraph(g,[],[]);
}
function startWire(g) {
  const branch = g.pin.dataset.branch;
  const key = branch ? g.id+"-"+branch : g.pin.dataset.source;
  g.edge = edges().find(e=>e.key === key);
  g.source = branch ? {id:g.id,branch} : g.edge;
  g.target = branch ? g.edge?.target : g.id;
  g.pin.classList.add("drag-origin");
  for (const n of $("nodes").children) {
    const id = n.dataset.id;
    if (g.source && canConnect(g.source.id,id)) n.classList.add("available");
    for (const p of n.querySelectorAll("[data-branch]")) {
      if (g.target && canConnect(id,g.target,key)) p.classList.add("available");
    }
  }
}
function wireDrop(event) {
  const el = document.elementFromPoint(event.clientX,event.clientY);
  const pin = el?.closest(".pin[data-branch]");
  if (pin) return pin.classList.contains("available") ? pin : null;
  return el?.closest(".node.available");
}
function dragWire(g,event) {
  const bounds = $("board").getBoundingClientRect();
  const tip = {x:(event.clientX-bounds.left)/(scale*previewScale),y:(event.clientY-bounds.top)/(scale*previewScale)};
  const drop = wireDrop(event);
  viewport.querySelector(".drop-target")?.classList.remove("drop-target");
  drop?.classList.add("drop-target");
  g.replaced = null;
  if (drop?.dataset.branch || (!g.source && !drop)) {
    const id = drop?.closest(".node").dataset.id;
    const branch = drop?.dataset.branch;
    if (drop) g.replaced = id+"-"+branch;
    g.tip = curve(drop ? point(id,branch) : tip,point(g.target,null,g.edge?.slot));
  } else {
    const {id,branch} = g.source;
    const end = drop ? point(drop.dataset.id,null) : tip;

    g.tip = curve(point(id,branch),end);
  }
  drawWires();
}
function finishWire(g,event) {
  const drop = wireDrop(event);
  const hit = document.elementFromPoint(event.clientX,event.clientY);
  const empty = hit?.closest("#viewport") && !hit.closest(".node,.zoom");
  if (!drop && (!empty || !g.edge)) return renderGraph();
  const graph = structuredClone(state);
  if (g.edge) connect(graph,g.edge,"");
  let source = g.source;
  if (drop?.dataset.branch) {
    source = {id:drop.closest(".node").dataset.id,branch:drop.dataset.branch};
    connect(graph,source,g.target);
  } else if (drop) connect(graph,source,drop.dataset.id);
  if (g.edge && source.id === g.edge.id && source.branch === g.edge.branch &&
      (drop?.dataset.branch || drop?.dataset.id === g.edge.target))
    return renderGraph();
  applyGraph(graph,[source.id+"-"+source.branch]);
}
function boxSelect(g,event) {
  const left = Math.min(g.x,event.clientX), top = Math.min(g.y,event.clientY);
  const right = Math.max(g.x,event.clientX), bottom = Math.max(g.y,event.clientY);
  const view = viewport.getBoundingClientRect();
  $("marquee").hidden = false;
  Object.assign($("marquee").style,{
    left:(left-view.left)/previewScale+"px", top:(top-view.top)/previewScale+"px",
    width:(right-left)/previewScale+"px", height:(bottom-top)/previewScale+"px"
  });
  const ids = new Set(g.add || g.subtract ? g.selection : []);
  for (const node of $("nodes").children) {
    const rect = node.getBoundingClientRect();
    if (rect.right < left || rect.left > right || rect.bottom < top || rect.top > bottom) continue;
    if (g.subtract) ids.delete(node.dataset.id);
    else ids.add(node.dataset.id);
  }
  selectNodes([...ids]);
}
viewport.onpointerdown = event => {
  stopLanding();
  if (![0,2].includes(event.button) || event.target.closest(".zoom,#crumbs") || gesture) return;
  if (document.activeElement.matches("input,select,textarea")) document.activeElement.blur();
  const node = event.target.closest(".node");
  const pin = event.target.closest(".pin");
  const id = node?.dataset.id;
  const edge=event.target.closest(".frame-edge");
  const dock=event.target.closest(".dock-grip");
  const group=edge||event.target.closest(".group-title");
  const mode = event.button === 2 ? "pan" : dock ? "dock" : edge ? "resize" : group ? "group" : pin ? "wire" : node ? "move" : "box";
  gesture = {pointer:event.pointerId,mode,id,pin,dock:dock?.dataset.dock,edgeName:edge?.dataset.edgeName,oldGroup:groupIndex,group:group?Number(group.dataset.index):-1,x:event.clientX,y:event.clientY,offsetX,offsetY,
    add:event.shiftKey,subtract:event.ctrlKey || event.metaKey,
    before:state,selection,fitted,moved:false};
  if(dock){
    const rect=dock.getBoundingClientRect?.();
    gesture.grabX=rect?.width?(event.clientX-rect.left-rect.width/2)/(scale*previewScale):0;
    gesture.grabY=rect?.height?(event.clientY-rect.top-rect.height/2)/(scale*previewScale):0;
  }
  viewport.setPointerCapture(event.pointerId);
};
viewport.onpointermove = event => {
  const g = gesture;
  if (!g || g.pointer !== event.pointerId) return;
  const dx = (event.clientX-g.x)/previewScale, dy = (event.clientY-g.y)/previewScale;
  if (!g.moved) {
    if (Math.hypot(dx,dy)*previewScale<(g.mode==="dock"?1:3)) return;
    g.moved = true;
    if (["move","group","resize","dock"].includes(g.mode)) {
      if(g.mode==="group"||g.mode==="resize")selectGroup(g.group);
      else if (g.mode==="move"&&(groupIndex!==-1||!selection.has(g.id)))selectNodes([g.id]);
      state = structuredClone(state);
    }
    if (g.mode === "wire") startWire(g);
  }
  if (g.mode === "wire") return dragWire(g,event);
  if (g.mode==="dock")return movePort(g,dx/scale,dy/scale);
  if (g.mode==="group"||g.mode==="resize")moveFrame(g,dx/scale,dy/scale);
  if (g.mode==="resize"){renderGroups();return}
  if (g.mode === "box") return boxSelect(g,event);
  fitted = false;
  viewport.classList.add("dragging");
  if (g.mode === "move"||g.mode==="group") {
    for (const id of selection) {
      const p = positions()[id], from = positions(g.before)[id];
      p.x = Math.round(from.x+dx/scale);
      p.y = Math.round(from.y+dy/scale);
    }
    dragSelection(g);
  } else {
    offsetX = g.offsetX+dx;
    offsetY = g.offsetY+dy;
    transform();
  }
};
function finishGesture(event) {
  const g = gesture;
  if (!g || g.pointer !== event.pointerId) return;
  if(g.moved&&g.mode==="dock"&&event.type==="pointerup"&&Number.isFinite(event.clientX)){
    movePort(g,(event.clientX-g.x)/(scale*previewScale),(event.clientY-g.y)/(scale*previewScale));
  }
  if(g.frame!=null)cancelAnimationFrame(g.frame);
  gesture = null;
  viewport.classList.remove("sliding");
  viewport.classList.remove("dragging");
  $("marquee").hidden = true;
  if (event.type !== "pointerup") {
    state = g.before;
    if(g.oldGroup>=0)selectGroup(g.oldGroup);else selectNodes([...g.selection]);
    fitted = g.fitted;
    offsetX = g.offsetX;
    offsetY = g.offsetY;
    transform();
    renderGraph();
    return;
  }
  if (!g.moved) {
    if (g.mode==="dock")return selectNodes([g.id]);
    if (g.mode === "wire" || g.mode === "pan") return;
    if(g.mode==="group"||g.mode==="resize")return selectGroup(g.group);
    if (!g.id) selectNodes([]);
    else if (g.subtract && selection.has(g.id)) selectNodes([...selection].filter(id=>id !== g.id));
    else if (g.add || g.subtract) selectNodes([...selection,g.id]);
    else selectNodes([g.id]);
  } else if (g.mode === "wire") {
    finishWire(g,event);
  } else if (["move","group","resize","dock"].includes(g.mode)) {
    if(g.mode==="dock"){
      if(!dropPort(g)){
        state=g.before;renderGraph();settlePort(g);return;
      }
    }else updateMembers(g);
    if(g.mode==="resize"||g.mode==="group")selection=new Set(state.groups[g.group].ids);
    remember(snapshot());
    project={...project,[viewId()]:state};
    renderGraph();
    showInspector();
    if(g.mode==="dock")settlePort(g);
    if(g.mode==="move")for(const id of selection)settleCard(id);
  }
}
viewport.onpointerup = finishGesture;
viewport.onpointercancel = finishGesture;
viewport.onlostpointercapture = finishGesture;
document.addEventListener("keydown",event=>{
  if (guide.open) {
    if (event.key === "Escape") {
      event.preventDefault();
      guide.close();
    }
    return;
  }
  if (gesture && event.key === "Escape") {
    const pointerId=gesture.pointer;
    finishGesture({pointerId,type:"pointercancel"});
    viewport.releasePointerCapture(pointerId);
    event.preventDefault();return;
  }
  if (gesture || event.target.matches("input,select,textarea")) return;
  if(event.key==="Delete")deleteNodes();
  if(event.key==="Escape"&&isFunction()){event.preventDefault();navigate(trail.slice(0,-1))}
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="d"){event.preventDefault();duplicate()}
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase()==="z") {
    event.preventDefault();
    $(event.shiftKey ? "redo":"undo").click();
  }
});
function frameGroup(graph,group){
  group.frames={};
  for(const key of ["positions","portrait"]){
    const b=Blueprint.bounds(graph[key],group.ids);
    group.frames[key]={x:b.x-23,y:b.y-57,w:b.w+46,h:b.h+82};
  }
}
function viewLayout(){return narrow?"portrait":"positions"}
function groupBounds(group){
  return group.frames[viewLayout()];
}
function covers(rect,p){
  const x=p.x+p.w/2,y=p.y+p.h/2;
  return x>=rect.x && x<=rect.x+rect.w && y>=rect.y+37 && y<=rect.y+rect.h;
}
function memberships(g){
  const boxes=state.groups.map(groupBounds);
  const next=boxes.map(()=>[]);
  for(const [id,p] of Object.entries(positions())){
    let dest=state.groups.findIndex(group=>group.ids.includes(id));
    if(g.mode==="move"&&selection.has(id)){
      dest=boxes.findLastIndex(b=>covers(b,p));
    }else if(g.mode==="resize"||g.mode==="group"){
      if(covers(boxes[g.group],p))dest=g.group;
      else if(dest===g.group)dest=boxes.findLastIndex(b=>covers(b,p));
    }
    if(dest!==-1)next[dest].push(id);
  }
  return next;
}
function updateMembers(g){
  const next=memberships(g);
  state.groups.forEach((group,i)=>{
    if(next[i].length===group.ids.length&&next[i].every(id=>group.ids.includes(id)))return;
    group.ids=next[i];
    if(group.ids.length){
      const rect=groupBounds(group);
      frameGroup(state,group);
      group.frames[viewLayout()]=rect;
    }
  });
}
function moveFrame(g,dx,dy){
  const frame=groupBounds(state.groups[g.group]),start=groupBounds(g.before.groups[g.group]);
  if(g.mode==="group"){
    frame.x=Math.round(start.x+dx);
    frame.y=Math.round(start.y+dy);
    return;
  }
  const e=g.edgeName;
  if(e.includes("w")){
    frame.x=Math.min(start.x+start.w-148,Math.round(start.x+dx));
    frame.w=start.x+start.w-frame.x;
  }
  if(e.includes("e"))frame.w=Math.max(148,Math.round(start.w+dx));
  if(e.includes("n")){
    frame.y=Math.min(start.y+start.h-94,Math.round(start.y+dy));
    frame.h=start.y+start.h-frame.y;
  }
  if(e.includes("s"))frame.h=Math.max(94,Math.round(start.h+dy));
}
function isReceiving(g,preview,i){
  if(g.mode==="move")return preview[i].some(id=>selection.has(id));
  return preview[i].some(id=>!state.groups[i].ids.includes(id));
}
function renderGroups(){
  const layer=$("groups");
  layer.replaceChildren();
  const preview=gesture?.moved&&["move","resize","group"].includes(gesture.mode)?memberships(gesture):null;
  state.groups.forEach((group,i)=>{
    const rect=groupBounds(group);
    const box=make("div","comment",layer);
    box.classList.toggle("chosen",groupIndex===i);
    if(preview)box.classList.toggle("receiving",isReceiving(gesture,preview,i));
    box.style.setProperty("--color",group.color);
    Object.assign(box.style,{left:rect.x+"px",top:rect.y+"px",width:rect.w+"px",height:rect.h+"px"});
    const label=make("button","group-title",box);
    label.dataset.index=i;
    make("span","",label,group.name);
    for(const edge of ["n","e","s","w","ne","nw","se","sw"]){
      const handle=make("span","frame-edge "+edge,box);
      handle.dataset.index=i;
      handle.dataset.edgeName=edge;
    }
  });
}
function selectGroup(index){
  selectNodes(state.groups[index].ids);
  groupIndex=index;
  renderGroups();showInspector();
}
function ungroup(){
  const g=structuredClone(state);
  g.groups.splice(groupIndex,1);
  applyGraph(g,[],[]);
}
$("group").onclick=()=>{
  const g=structuredClone(state);
  for(const group of g.groups)group.ids=group.ids.filter(id=>!selection.has(id));
  g.groups=g.groups.filter(group=>group.ids.length);
  g.groups.push({name:"分组 "+(g.groups.length+1),ids:[...selection],color:"#76a7ff"});
  applyGraph(g,[],selection,g.groups.length-1);fit();
  $("group-name").select();
};
$("ungroup").onclick=ungroup;
$("group-name").onchange=$("group-color").onchange=()=>{
  const g=structuredClone(state),group=g.groups[groupIndex];
  if(!group)return;
  group.name=$("group-name").value.trim()||group.name;
  group.color=$("group-color").value;
  applyGraph(g,[],selection,groupIndex);
};
function togglePalette(on){
  $("palette").hidden=!on;
  $("palette-toggle").setAttribute("aria-expanded",String(on));
}
$("palette-toggle").onclick=()=>togglePalette($("palette").hidden);
function renderTrail(){
  const c=$("crumbs");
  c.hidden=!isFunction();
  c.replaceChildren();
  trail.forEach(({id},i)=>{
    if(i)make("span","divider",c,"›");
    const btn=make("button","",c,project[id].name);
    btn.disabled=i===trail.length-1;
    btn.onclick=()=>navigate(trail.slice(0,i+1));
  });
}
function renderPalette(){
  for(const id of ["basics","outlets","library"])$(id).replaceChildren();
  function item(parent,key,[name,glyph,tone]){
    const btn=make("button","item",$(parent));
    btn.style.setProperty("--tone",tone);
    btn.innerHTML=icon(glyph);
    make("span","",btn,name);
    btn.onclick=()=>insert(key);
  }
  for(const [key,value] of Object.entries(kinds))item("basics",key,value);
  for(const type of isFunction()?["hit","miss"]:["direct","proxy","reject"])item("outlets",type,destinations[type]);
  for(const [id,g] of Object.entries(project)){
    if(id==="main"||Blueprint.dependencies(project,id).has(viewId()))continue;
    const row=make("div","lib-row",$("library"));
    const add=make("button","item",row);
    add.innerHTML='<b class="fn-icon">ƒ</b>';
    make("span","",add,g.name);
    add.title="添加节点 · "+g.name;
    add.onclick=()=>insert("fn",id);
    const open=make("button","browse",row,"↗");
    open.title="打开函数";
    open.onclick=()=>enter(id,state.rules.find(r=>r.kind==="fn"&&r.value===id)?.id);
  }
}
function findSpace(layout,w,h){
  const children=Object.values(layout);
  const b=Blueprint.bounds(layout);
  const fits=(x,y)=>children.every(p=>x+w+26<p.x||p.x+p.w+26<x||y+h+26<p.y||p.y+p.h+26<y);
  for(let y=b.y;y<=b.y+b.h+60;y+=50)for(let x=b.x+185;x<=b.x+b.w+50;x+=45){
    if(fits(x,y))return {x,y,w,h};
  }
  return {x:b.x+b.w+65,y:b.y,w,h};
}
function insert(kind,ref,doc=structuredClone(project)){
  const g=doc[viewId()],id=Blueprint.free(g.positions),end=Object.hasOwn(destinations,kind);
  if(end)g.ends[id]=kind;
  else g.rules.push({id,kind,value:ref||({process:"chrome.exe",cidr:"10.0.0.0/8",geo:"CN",suffix:"example.com"})[kind],yes:"",no:""});
  for(const layout of [g.positions,g.portrait])layout[id]=findSpace(layout,end?148:224,end?70:154);
  if(commit(doc,[id]))fit();
}
function duplicate(){
  if(!selection.size||selection.has("entry"))return;
  const g=structuredClone(state),map=new Map();
  const offsets=[g.positions,g.portrait].map(l=>Blueprint.bounds(l).y+Blueprint.bounds(l).h+58-Blueprint.bounds(l,[...selection]).y);
  for(const id of selection){
    const copy=Blueprint.free(g.positions);
    map.set(id,copy);
    [g.positions,g.portrait].forEach((l,i)=>l[copy]={...l[id],y:l[id].y+offsets[i]});
  }
  for(const [id,copy] of map){
    const r=rule(id);
    if(r)g.rules.push({...r,id:copy,yes:map.get(r.yes)||"",no:map.get(r.no)||""});
    else if(id in g.ends)g.ends[copy]=g.ends[id];
    else g.joints[copy]=map.get(g.joints[id])||"";
  }
  applyGraph(g,[],[...map.values()]);fit();
}
$("delete").onclick=deleteNodes;
$("duplicate").onclick=duplicate;
$("new-function").onclick=()=>{
  const doc=structuredClone(project),id=Blueprint.free(doc,"fn");
  doc[id]=Blueprint.blank("新建函数 "+id.slice(2));
  insert("fn",id,doc);
};
$("open-fn").onclick=()=>{
  const r=rule([...selection][0]);
  enter(r.value,r.id);
};
$("fn-name").onchange=()=>{
  const g={...state,name:$("fn-name").value.trim()||state.name};
  applyGraph(g);
};
$("extract").onclick=()=>{
  const doc=structuredClone(project),id=Blueprint.free(doc,"fn");
  const inner=Blueprint.extract(doc[viewId()],selection,id,"新建函数 "+id.slice(2));
  if(inner){
    doc[id]=inner;
    if(commit(doc,[inner.start])){fit();return}
  }
  showNotice("请选择单入口、两个出口的条件节点");
};
$("duplicate-fn").onclick=()=>{
  const doc=structuredClone(project),id=Blueprint.free(doc,"fn");
  doc[id]=structuredClone(state);
  doc[id].name=state.name.slice(0,55)+" · "+id.slice(2);
  commit(doc,[],[{id:"main"},{id}]);fit();
};
$("delete-fn").onclick=()=>{
  if(!isFunction()||$("delete-fn").disabled)return;
  const doc={...project};
  delete doc[viewId()];
  commit(doc,[],[{id:"main"}]);fit();
};
$("export").onclick=()=>{
  const data=Blueprint.pack(project,viewId());
  const link=document.createElement("a");
  link.href=URL.createObjectURL(new Blob([data],{type:"application/json"}));
  link.download=state.name.replace(/[\\/:*?"<>|]/g,"_")+".json";
  link.click();setTimeout(()=>URL.revokeObjectURL(link.href),15000);
};
$("import").onclick=()=>$("file").click();
$("file").onchange=async event=>{
  const file=event.target.files[0];event.target.value="";
  if(!file)return;
  try{
    if(file.size>500000)throw Error('size');
    const json=await file.text();
    const doc=structuredClone(project),id=Blueprint.unpack(doc,json);
    if(!commit(doc,[],[{id:"main"},{id}]))throw Error('bad data');
    fit();
  }catch{showNotice("请检查函数文件")}
};
async function start() {
  seedLayout(initial);
  project=structuredClone(initial);
  state=project.main;
  setupPreview();
  narrow = mock.clientWidth <= 980;

  document.querySelectorAll("[data-icon]").forEach(el=>el.outerHTML = icon(el.dataset.icon));
  for (const [value,[label]] of Object.entries(kinds)) $("kind").add(new Option(label,value));
  const go = new Go();
  const bytes = Uint8Array.from(atob(wasmData),char=>char.charCodeAt(0));
  const {instance} = await WebAssembly.instantiate(bytes,go.importObject);
  go.run(instance);
  traces=Blueprint.evaluate(project,trail,samples);
  render();
  fit();
  new ResizeObserver(()=>{
    const portrait = mock.clientWidth <= 980;
    if (portrait !== narrow) {
      narrow = portrait;
      renderGraph();
      fit();
    } else if (fitted) fit();
  }).observe(viewport);
}
start();
