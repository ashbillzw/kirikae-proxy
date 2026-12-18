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
  proxy: ["代理", "Waypoints", "#aa98ff"],
  direct: ["直连", "ArrowUpRight", "#56dfad"]
};
const entry = ["入口", "LogIn", "#82baff"];
const {samples,initial} = fixtures;
const mock = $("mock");
let narrow = false;
let previewScale = 1;
let jointNumber = 0;
let state = structuredClone(initial);
function positions(snapshot=state) {
  return narrow ? snapshot.portrait : snapshot.positions;
}
let current = 0;
const flow = createRouteFlow();
const rates = samples.map(sample=>sample.rate);
function rateKB() {
  if (traces[current].action === "reject") return 0;
  const rate = rates[current];
  return parseFloat(rate) * (rate.includes("MB") ? 1024 : rate.includes("KB") ? 1 : 1/1024);
}
function showRate() {
  const rejected = traces[current].action === "reject";
  const rate = rejected ? "0 B/s" : rates[current];
  $("rate").disabled = rejected;
  $("rate").value = 1000*Math.log1p(rateKB())/Math.log1p(8192);
  $("rate-value").value = rate;
  const display = $("nodes").querySelector(".node.traced.end:not([data-id=entry]) small");
  if (display) display.textContent = rate;
}
$("rate").oninput = event=>{
  const kb = Math.expm1(Number(event.target.value)/1000*Math.log1p(8192));
  if (kb < 1) rates[current] = Math.round(kb*1024)+" B/s";
  else if (kb < 1024) rates[current] = Math.round(kb)+" KB/s";
  else rates[current] = (kb/1024).toFixed(1)+" MB/s";
  showRate();
  flow.setRate(rateKB());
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
  return id === "entry" ? entry : destinations[id] ?? kinds[rule(id).kind];
}
function make(tag, classes, parent, text) {
  const el = document.createElement(tag);
  el.className = classes;
  if (text !== undefined) el.textContent = text;
  parent.append(el);
  return el;
}
// Resolve layout-only reroutes before sending the graph to Go.
function follow(graph,id,visit) {
  while (Object.hasOwn(graph.joints,id)) {
    visit?.(id);
    id = graph.joints[id];
  }
  return id;
}
function evaluate(graph) {
  const {start,fallback} = graph;
  const resolve = id=>follow(graph,id) || fallback;
  const rules = graph.rules.map(r=>({...r,yes:resolve(r.yes),no:resolve(r.no)}));
  const raw = traceConnections(JSON.stringify({entry:resolve(start), rules, connections:samples}));
  if (!raw) return null;
  const result = JSON.parse(raw);
  for (const t of result) {
    t.steps ??= [];
    t.path = new Map([["entry","start"]]);
    const mark = id=>t.path.set(id,"next");
    let target = follow(graph,start,mark);
    for (const {id,hit} of t.steps) {
      const branch = hit ? "yes" : "no";
      t.path.set(id,branch);
      target = follow(graph,graph.rules.find(r=>r.id === id)[branch],mark);
    }
    t.open = !target;
  }
  return result;
}
function remember(snapshot) {
  past.push(snapshot);
  if (past.length > 80) past.shift();
  future.length = 0;
  historyButtons();
}
function historyButtons() {
  $("undo").disabled = !past.length;
  $("redo").disabled = !future.length;
}
function restore(from, to) {
  if (!from.length) return;
  to.push(state);
  state = from.pop();
  remote.save(state);
  selection = new Set([...selection].filter(id=>positions()[id]));
  traces = evaluate(state);
  render();
  fit();
}
function listConnections() {
  const query = $("search").value.trim().toLowerCase();
  const list = $("connections");
  list.replaceChildren();
  samples.forEach((c,i) => {
    const [label,,tone] = destinations[traces[i].action];
    if (![c.host,c.process,c.ip,c.country,label].some(x=>x.toLowerCase().includes(query))) return;
    const b = make("button","connection",list);
    b.setAttribute("aria-pressed",i === current);
    b.title = [c.process,c.host,c.ip,label].join(" · ");
    const app = make("span","app",b);
    app.style.setProperty("--tone",c.color);
    app.innerHTML = icon(c.glyph);
    const details = make("span","details",b);
    make("strong","",details,c.host);
    make("small","",details,c.process);
    const dot = make("span","outcome",b);
    dot.style.setProperty("--tone",tone);
    dot.title = label;
    b.onclick = () => {
      current = i;
      for (const item of list.children) item.setAttribute("aria-pressed",item === b);
      renderGraph(true);
    };
  });
  $("count").textContent = list.childElementCount;
  if (!list.childElementCount) make("div","empty",list,"没有匹配的连接");
}

function ports(id) {
  return id === "app" ? ["yes","no"] : ["no","yes"];
}
// All pins and curves share the same coordinates, even while dragging.
function port(id,branch,slot=0) {
  const box = positions()[id];
  if (Object.hasOwn(state.joints,id)) {
    const axis = branch ? box.w : 0;
    const side = box.w/2+slot;
    return narrow ? [side,axis] : [axis,side];
  }
  const index = ports(id).indexOf(branch);
  if (narrow && id !== "entry") {
    if (!branch && id !== "app") return [box.w/2+slot,0];
    if (branch) return [box.w*(index ? .75 : .25),box.h];
  }
  return [branch ? box.w : 0,index < 0 ? box.h/2+slot : 103+26*index];
}
function activeBranch(id) {
  return traces[current].path.get(id);
}
function createPin(node,branch,on,edge) {
  const [x,y] = port(node.dataset.id,branch,edge?.slot);
  const p = make("span","pin" + (on ? " on":""),node);
  if (branch) p.dataset.branch = branch;
  if (edge) p.dataset.source = edge.key;
  p.style.left = x+"px";
  p.style.top = y + "px";
  return p;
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
    const span = narrow && id !== "app" ? positions()[id].w : positions()[id].h;
    const gap = Object.hasOwn(state.joints,id) ? 17 : Math.min(25,(span-20)/Math.max(1,group.length-1));
    group.forEach((e,i)=>e.slot = (i-(group.length-1)/2)*gap);
  }
  return lines;
}
function renderGraph(replay=false) {
  const nodes = $("nodes");
  nodes.replaceChildren();
  const lines = edges();
  const route = traces[current];
  for (const [id,pos] of Object.entries(positions())) {
    const joint = Object.hasOwn(state.joints,id);
    const [label,glyph,tone] = joint ? ["",null,"#63dfec"] : describe(id);
    const r = rule(id);
    const branch = activeBranch(id);
    const lit = !!branch || (!route.open && route.action === id);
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
      header.innerHTML = icon(glyph) + label + icon("GripVertical","grip");
      make("span","rule-value",n,r.value).title = r.value;
      for (const key of ports(id)) {
        const on = branch === key;
        make("span","port-label" + (on ? " on" : ""),n,key === "yes" ? "命中":"未命中");
        const output = createPin(n,key,on);
        output.classList.toggle("open",!r[key]);
        output.title = key === "yes" ? "命中后" : "未命中时";
      }
      n.onclick = event => {
        if (!event.detail) selectNodes([id]);
      };
    } else {
      const line = make("span","endpoint",n);
      make("span","symbol",line).innerHTML = icon(glyph);
      const text = make("span","node-name",line,label);
      if (id === "entry") {
        make("small","",text,"TCP · 443");
        createPin(n,"start",true).classList.toggle("open",!state.start);
      } else if (lit) {
        make("small","",text,id === "reject" ? "0 B/s" : rates[current]);
      }
    }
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
  if (Object.hasOwn(state.joints,id)) return {x:p.x+p.w/2,y:p.y+p.h/2,vertical:narrow};
  const [x,y] = port(id,branch,slot);
  return {x:p.x+x,y:p.y+y,vertical:narrow && (branch ? id !== "entry" : id !== "app")};
}
function curve(a,b) {
  const dx = Math.max(32,Math.abs(b.x-a.x)*.51);
  const dy = Math.max(26,Math.abs(b.y-a.y)*.5);
  const out = a.vertical ? [a.x,a.y+dy] : [a.x+dx,a.y];
  const into = b.vertical ? [b.x,b.y-dy] : [b.x-dx,b.y];
  return "M"+a.x+" "+a.y+" C"+out+" "+into+" "+b.x+" "+b.y;
}
function drawWires(replay=false) {
  const shapes = [];
  const dragging = gesture?.tip && gesture;
  for (const e of edges()) {
    if (dragging && (e.key === dragging.edge?.key || e.key === dragging.replaced)) continue;
    const a = point(e.id,e.branch), b = point(e.target,null,e.slot);
    let d = curve(a,b);
    if (!a.vertical && !b.vertical && b.x < a.x) {
      const mid = Math.min(positions()[e.id].y,positions()[e.target].y)-32;
      d = "M"+a.x+" "+a.y+" c72 0 72 "+(mid-a.y)+" 0 "+(mid-a.y);
      d += " H"+b.x+" c-72 0 -72 "+(b.y-mid)+" 0 "+(b.y-mid);
    }
    shapes.push(`<path class="wire-hit" data-key="${e.key}" d="${d}"/><path data-edge="${e.key}" class="wire" d="${d}"/>`);
  }
  if (dragging) shapes.push('<path class="wire preview" d="'+dragging.tip+'"/>');
  const svg = $("edges");
  svg.innerHTML = shapes.join("");
  const paths = new Map(Array.from(svg.querySelectorAll("[data-edge]"),p=>[p.dataset.edge,p]));
  const route = traces[current];
  const wires = [];
  const keys = [];
  for (const [id,branch] of route.path) {
    const key = id+"-"+branch;
    keys.push(key);
    const path = paths.get(key);
    if (!path) continue;
    const node = $("nodes").querySelector('[data-id="'+id+'"]');
    const ports = Array.from(node.querySelectorAll(".on:not([data-source])"),el=>[el,false]);
    if (node.classList.contains("joint")) ports.push([node,false]);
    const input = $("nodes").querySelector('[data-source="'+key+'"]');
    if (input) ports.push([input,true]);
    wires.push({path,ports});
  }
  flow.attach([current,...keys,route.action,route.open].join(":"),wires,rateKB(),replay);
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
  $("fallback").value = state.fallback;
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
  if (ids.length === selection.size && ids.every(id=>selection.has(id))) return;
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
  const r = rule(id);
  $("editor").hidden = !r;
  $("general").hidden = selection.size !== 0;
  const summary = $("summary");
  summary.hidden = !selection.size || !!r;
  if (!summary.hidden) {
    const [name,glyph] = !id ? ["已选中 "+selection.size+" 个节点","MousePointer2"]
      : Object.hasOwn(state.joints,id) ? ["理线节点","Waypoints"] : describe(id);
    summary.innerHTML = icon(glyph)+name;
  }
  if (!r) return;
  const [name,glyph,tone] = describe(id);
  $("selection").style.setProperty("--tone",tone);
  $("selection").innerHTML = '<span class="symbol">'+icon(glyph)+'</span>'+name;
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
      const title = describe(target)[0] + (other ? " · " + other.value : "");
      select.add(new Option(title,target));
    }
    select.value = r[key];
  }
  syncForm();
}
function draft() {
  const [id] = selection;
  return {id, kind:$("kind").value, value:$("value").value.trim(), yes:$("yes").value, no:$("no").value};
}
function syncForm() {
  const next = draft();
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
  Object.assign(graph.rules.find(r=>r.id===next.id),next);
  applyGraph(graph,changed.map(k=>next.id+"-"+k));
}
function applyGraph(graph,changed=[],ids=selection) {
  const result = evaluate(graph);
  if (!result) {
    $("error").hidden = false;
    $("value").setAttribute("aria-invalid","true");
    $("value").focus();
    return;
  }
  remember(state);
  state = graph;
  remote.save(state);
  traces = result;
  selection = new Set(ids);
  render();
  const active = new Set(Array.from(traces[current].path,([id,k])=>id+"-"+k));
  flashEdits(changed.filter(key=>!active.has(key)));
}
$("fallback").onchange = event => {
  applyGraph({...state,fallback:event.target.value});
};
$("undo").onclick = ()=>restore(past,future);
$("redo").onclick = ()=>restore(future,past);
$("reset").onclick = ()=>{
  remember(state);
  state = structuredClone(initial);
  remote.save(state);
  selection.clear();
  current = 0;
  samples.forEach((sample,i)=>rates[i] = sample.rate);
  $("search").value = "";
  traces = evaluate(state);
  render();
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
    else if (maximized) toggleMaximize();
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
  const boxes = Object.values(positions());
  const left = Math.min(...boxes.map(n=>n.x)), right = Math.max(...boxes.map(n=>n.x+n.w));
  const top = Math.min(...boxes.map(n=>n.y)), bottom = Math.max(...boxes.map(n=>n.y+n.h));
  const w = viewport.clientWidth, h = viewport.clientHeight-54;
  scale = Math.min((w-Math.min(64,w*.07))/(right-left),(h-42)/(bottom-top),1.45);
  offsetX = (w-scale*(right+left))/2;
  offsetY = (h-scale*(bottom+top))/2+9;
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
  const hit = document.elementFromPoint(event.clientX,event.clientY)?.closest(".wire-hit");
  if (!hit) return;
  const edge = edges().find(e=>e.key === hit.dataset.key);
  const graph = structuredClone(state);
  const id = "joint"+(++jointNumber);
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
function removeJoints() {
  const removed = [...selection].filter(id=>Object.hasOwn(state.joints,id));
  if (!removed.length) return;
  const graph = structuredClone(state);
  for (const edge of edges()) {
    if (!removed.includes(edge.target)) continue;
    let target = edge.target;
    while (removed.includes(target)) target = state.joints[target];
    connect(graph,edge,target);
  }
  for (const id of removed) {
    delete graph.joints[id];
    delete graph.positions[id];
    delete graph.portrait[id];
  }
  applyGraph(graph,[],[]);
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
    if (!drop) end.vertical = narrow && id !== "entry";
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
  if (![0,2].includes(event.button) || event.target.closest(".zoom") || gesture) return;
  if (document.activeElement.matches("input,select")) document.activeElement.blur();
  const node = event.target.closest(".node");
  const pin = event.target.closest(".pin");
  const id = node?.dataset.id;
  const mode = event.button === 2 ? "pan" : pin ? "wire" : node ? "move" : "box";
  gesture = {pointer:event.pointerId,mode,id,pin,x:event.clientX,y:event.clientY,offsetX,offsetY,
    add:event.shiftKey,subtract:event.ctrlKey || event.metaKey,
    before:state,selection,fitted,moved:false};
  viewport.setPointerCapture(event.pointerId);
};
viewport.onpointermove = event => {
  const g = gesture;
  if (!g || g.pointer !== event.pointerId) return;
  const dx = (event.clientX-g.x)/previewScale, dy = (event.clientY-g.y)/previewScale;
  if (!g.moved) {
    if (Math.hypot(dx,dy)*previewScale<4) return;
    g.moved = true;
    if (g.mode === "move") {
      if (!selection.has(g.id)) selectNodes([g.id]);
      state = structuredClone(state);
    }
    if (g.mode === "wire") startWire(g);
  }
  if (g.mode === "wire") return dragWire(g,event);
  if (g.mode === "box") return boxSelect(g,event);
  fitted = false;
  viewport.classList.add("dragging");
  if (g.mode === "move") {
    for (const n of $("nodes").children) {
      const id = n.dataset.id;
      if (!selection.has(id)) continue;
      const p = positions()[id], from = positions(g.before)[id];
      p.x = Math.round(from.x+dx/scale);
      p.y = Math.round(from.y+dy/scale);
      n.style.left = p.x+"px";
      n.style.top = p.y+"px";
    }
    drawWires();
  } else {
    offsetX = g.offsetX+dx;
    offsetY = g.offsetY+dy;
    transform();
  }
};
function finishGesture(event) {
  const g = gesture;
  if (!g || g.pointer !== event.pointerId) return;
  gesture = null;
  viewport.classList.remove("dragging");
  $("marquee").hidden = true;
  if (event.type !== "pointerup") {
    state = g.before;
    selectNodes([...g.selection]);
    fitted = g.fitted;
    offsetX = g.offsetX;
    offsetY = g.offsetY;
    transform();
    renderGraph();
    return;
  }
  if (!g.moved) {
    if (g.mode === "wire" || g.mode === "pan") return;
    if (!g.id) selectNodes([]);
    else if (g.subtract && selection.has(g.id)) selectNodes([...selection].filter(id=>id !== g.id));
    else if (g.add || g.subtract) selectNodes([...selection,g.id]);
    else selectNodes([g.id]);
  } else if (g.mode === "wire") {
    finishWire(g,event);
  } else if (g.mode === "move") {
    remember(g.before);
    remote.save(state);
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
  if (gesture && event.key === "Escape") viewport.releasePointerCapture(gesture.pointer);
  if (gesture || event.target.matches("input,select")) return;
  if (event.key === "Delete") removeJoints();
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase()==="z") {
    event.preventDefault();
    $(event.shiftKey ? "redo":"undo").click();
  }
});
function acceptRemote(graph) {
  if (gesture) {
    const pointer = gesture.pointer;
    gesture = null;
    if (viewport.hasPointerCapture(pointer)) viewport.releasePointerCapture(pointer);
    viewport.classList.remove("dragging");
    $("marquee").hidden = true;
  }
  state = graph;
  jointNumber = Math.max(0,...Object.keys(state.joints).map(id=>Number(id.slice(5))));
  past.length = future.length = 0;
  selection = new Set([...selection].filter(id=>Object.hasOwn(positions(),id)));
  traces = evaluate(state);
  render();
}
const remote = graphSync(acceptRemote);
async function start() {
  setupPreview();
  narrow = mock.clientWidth <= 980;
  for (const [id,[name]] of Object.entries(destinations)) $("fallback").add(new Option(name,id));
  document.querySelectorAll("[data-icon]").forEach(el=>el.outerHTML = icon(el.dataset.icon));
  for (const [value,[label]] of Object.entries(kinds)) $("kind").add(new Option(label,value));
  const go = new Go();
  const bytes = Uint8Array.from(atob(wasmData),char=>char.charCodeAt(0));
  const {instance} = await WebAssembly.instantiate(bytes,go.importObject);
  go.run(instance);
  if (remote.connected) {
    $("panel").hidden = false;
    $("panel").onclick = async ()=>{
      await remote.flush();
      location.assign("/web/");
    };
    await remote.start();
  }
  traces = evaluate(state);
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
