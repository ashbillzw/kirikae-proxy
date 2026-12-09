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
const samples = [
  ["Discord.exe", "gateway.discord.com", "192.0.2.42", "US", "MessageCircle", "#998bff", "128 KB/s"],
  ["chrome.exe", "www.bilibili.com", "203.0.113.18", "CN", "Globe", "#54d4a8", "4.6 MB/s"],
  ["Code.exe", "api.github.com", "198.51.100.16", "US", "CodeXml", "#60bafa", "82 KB/s"],
  ["steam.exe", "store.steampowered.com", "192.0.2.81", "JP", "Gamepad2", "#82a1ed", "2.1 MB/s"],
  ["Discord.exe", "example.test", "203.0.113.9", "US", "MessageCircle", "#998bff", "0 B/s"],
  ["Spotify.exe", "audio.spotify.com", "198.51.100.20", "SG", "Headphones", "#64d681", "315 KB/s"],
  ["msedge.exe", "www.zhihu.com", "203.0.113.27", "CN", "Globe2", "#58ccd8", "527 KB/s"],
  ["git.exe", "github.com", "192.0.2.128", "US", "Terminal", "#fc946d", "739 KB/s"]
].map(([process, host, ip, country, glyph, color, rate]) =>
  ({ process, host, ip, country, glyph, color, rate }));

const defaults = [
  {id:"app", kind:"process", value:"Discord.exe", yes:"host", no:"region"},
  {id:"host", kind:"suffix", value:"discord.com", yes:"proxy", no:"reject"},
  {id:"region", kind:"geo", value:"CN", yes:"direct", no:"proxy"}
];
const layout = {
  entry:  {x:22, y:244, w:146, h:72},
  app:    {x:235,y:201, w:204, h:158},
  host:   {x:533,y:64,  w:205, h:158},
  region: {x:533,y:338, w:205, h:158},
  reject: {x:831,y:49,  w:147, h:72},
  proxy:  {x:831,y:244, w:147, h:72},
  direct: {x:831,y:439, w:147, h:72}
};
const portrait = {
  entry:  {x:5,  y:41,  w:143, h:72},
  app:    {x:193,y:8,   w:217, h:138},
  host:   {x:0,  y:207, w:198, h:138},
  region: {x:222,y:207, w:198, h:138},
  reject: {x:0,  y:406, w:120, h:68},
  proxy:  {x:134,y:406, w:152, h:68},
  direct: {x:300,y:406, w:120, h:68}
};
const narrow = matchMedia("(max-width: 980px)");
const initial = {rules:defaults,positions:layout,portrait};
let state = structuredClone(initial);
function positions(snapshot=state) {
  return narrow.matches ? snapshot.portrait : snapshot.positions;
}
let current = 0;
let selected = "host";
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
function evaluate(rules) {
  const raw = traceConnections(JSON.stringify({ rules, connections:samples }));
  return raw ? JSON.parse(raw) : null;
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
  traces = evaluate(state.rules);
  render();
  edit(selected);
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
      renderGraph();
      renderTrace();
    };
  });
  $("count").textContent = list.childElementCount;
  if (!list.childElementCount) make("div","empty",list,"没有匹配的连接");
}

function ports(id) {
  return id === "app" ? ["yes","no"] : ["no","yes"];
}
// All pins and curves share the same coordinates, even while dragging.
function port(id,branch) {
  const box = positions()[id];
  const index = ports(id).indexOf(branch);
  if (narrow.matches && id !== "entry") {
    if (!branch && id !== "app") return [box.w/2,0];
    if (branch) return [box.w*(index ? .75 : .25),box.h];
  }
  return [branch ? box.w : 0,index < 0 ? box.h/2 : 103+26*index];
}
function activeBranch(id) {
  if (id === "entry") return "start";
  const step = traces[current].steps.find(s=>s.id === id);
  return step ? (step.hit ? "yes" : "no") : null;
}
function createPin(node,branch,on) {
  const [x,y] = port(node.dataset.id,branch);
  const p = make("span","pin" + (on ? " on":""),node);
  p.style.left = x+"px";
  p.style.top = y + "px";
  return p;
}
function renderGraph() {
  const nodes = $("nodes");
  nodes.replaceChildren();
  const route = traces[current];
  for (const [id,pos] of Object.entries(positions())) {
    const [label,glyph,tone] = describe(id);
    const r = rule(id);
    const branch = activeBranch(id);
    const lit = !!branch || route.action === id;
    const n = make(r ? "button" : "div","node",nodes);
    n.classList.toggle("end",!r);
    n.classList.toggle("traced",lit);
    n.classList.toggle("selected",id === selected);
    n.dataset.id = id;
    n.style.setProperty("--tone",tone);
    Object.assign(n.style,{left:pos.x+"px",top:pos.y+"px",width:pos.w+"px",height:pos.h+"px"});
    if (r) {
      n.setAttribute("aria-pressed",id === selected);
      const header = make("span","node-title",n);
      header.innerHTML = icon(glyph) + label + icon("GripVertical","grip");
      make("span","rule-value",n,r.value).title = r.value;
      for (const key of ports(id)) {
        const on = branch === key;
        make("span","port-label" + (on ? " on" : ""),n,key === "yes" ? "命中":"未命中");
        const output = createPin(n,key,on);
        output.dataset.branch = key;
        output.title = key === "yes" ? "命中后" : "未命中时";
      }
      n.onclick = () => edit(id);
    } else {
      const line = make("span","endpoint",n);
      make("span","symbol",line).innerHTML = icon(glyph);
      const text = make("span","node-name",line,label);
      if (id === "entry") {
        make("small","",text,"TCP · 443");
        createPin(n,"start",true);
      } else if (lit) {
        make("small","",text,id === "reject" ? "0 B/s" : samples[current].rate);
      }
    }
    if (id !== "entry") createPin(n,null,lit);
  }
  drawWires();
}
function drawWires() {
  const shapes = [];
  function link(id,branch,target) {
    const preview = gesture?.id === id && gesture?.branch === branch && gesture?.tip;
    const a = positions()[id], b = positions()[target];
    const [sx,sy] = port(id,branch);
    const [dx,dy] = port(target,null);
    const x = a.x+sx, y = a.y+sy;
    const tx = preview ? preview.x : b.x+dx;
    const ty = preview ? preview.y : b.y+dy;
    const reach = Math.max(32,(tx-x)*.51);
    let d = "M"+x+" "+y;
    if (narrow.matches && id !== "entry") {
      const bend = Math.max(26, (ty-y)/2);
      d += " C"+x+" "+(y+bend)+" "+tx+" "+(ty-bend)+" "+tx+" "+ty;
    } else if (preview || tx-x >= 40) {
      d += " C"+(x+reach)+" "+y+" "+(tx-reach)+" "+ty+" "+tx+" "+ty;
    } else {
      const mid = Math.min(a.y,b.y)-32;
      d += " C"+(x+72)+" "+y+" "+(x+72)+" "+mid+" "+x+" "+mid;
      d += " L"+tx+" "+mid+" C"+(tx-72)+" "+mid+" "+(tx-72)+" "+ty+" "+tx+" "+ty;
    }
    if (preview) {
      shapes.push('<path class="wire preview" d="'+d+'"/>');
      return;
    }
    const on = activeBranch(id) === branch;
    const line = '<path class="wire' + (on ? ' lit' : '') + '" d="'+d+'"/>';
    if (on) shapes.push(line + '<path class="pulse" d="'+d+'"/>');
    else shapes.unshift(line);
  }
  link("entry","start",state.rules[0].id);
  for (const r of state.rules) {
    link(r.id,"yes",r.yes);
    link(r.id,"no",r.no);
  }
  $("edges").innerHTML = shapes.join("");
}
function renderTrace() {
  const c = samples[current];
  const t = traces[current];
  $("endpoint").textContent = c.ip + ":443 · " + c.country;
  const steps = $("steps");
  steps.replaceChildren();
  function step(desc,text,result) {
    const [,glyph,tone] = desc;
    if (steps.childElementCount) steps.insertAdjacentHTML("beforeend",icon("ArrowRight"));
    const el = make("span","step",steps);
    el.style.setProperty("--tone",tone);
    el.innerHTML = icon(glyph);
    make("span","target-text",el,text);
    if (result !== undefined) make("small",result ? "hit":"",el,result ? "命中":"未命中");
  }
  step(entry,c.host);
  for (const s of t.steps) step(describe(s.id),rule(s.id).value,s.hit);
  step(destinations[t.action],destinations[t.action][0]);
}
function render() {
  historyButtons();
  listConnections();
  renderGraph();
  renderTrace();
}
function downstream(r) {
  return [...state.rules.slice(state.rules.indexOf(r)+1).map(next=>next.id),...Object.keys(destinations)];
}
function edit(id) {
  selected = id;
  const r = rule(id);
  const [name,glyph,tone] = describe(id);
  for (const n of $("nodes").children) {
    n.classList.toggle("selected",n.dataset.id === id);
    if (n.tagName === "BUTTON") n.setAttribute("aria-pressed",n.dataset.id === id);
  }
  $("selection").style.setProperty("--tone",tone);
  $("selection").innerHTML = '<span class="symbol">'+icon(glyph)+'</span>'+name;
  $("kind").value = r.kind;
  $("value").value = r.value;
  for (const key of ["yes","no"]) {
    const select = $(key);
    select.replaceChildren();
    // Only allow downstream branches and exits, so the editor cannot introduce a loop.
    for (const target of downstream(r)) {
      const other = rule(target);
      const title = describe(target)[0] + (other ? " · " + other.value : "");
      select.add(new Option(title,target));
    }
    select.value = r[key];
  }
  syncForm();
}
function draft() {
  return {id:selected, kind:$("kind").value, value:$("value").value.trim(), yes:$("yes").value, no:$("no").value};
}
function syncForm() {
  const next = draft();
  const unchanged = Object.keys(next).every(key=>rule(selected)[key] === next[key]);
  $("apply").disabled = $("cancel").disabled = unchanged;
  $("error").hidden = true;
  $("value").removeAttribute("aria-invalid");
}
$("editor").oninput = syncForm;
$("cancel").onclick = ()=>edit(selected);
$("editor").onsubmit = event => {
  event.preventDefault();
  if ($("apply").disabled) return;
  updateRule(draft());
};
function updateRule(next) {
  const rules = state.rules.map(r=>r.id===next.id ? next : r);
  const result = evaluate(rules);
  if (!result) {
    $("error").hidden = false;
    $("value").setAttribute("aria-invalid","true");
    $("value").focus();
    return;
  }
  remember(structuredClone(state));
  state.rules = rules;
  traces = result;
  render();
  edit(next.id);
}
$("undo").onclick = ()=>restore(past,future);
$("redo").onclick = ()=>restore(future,past);
$("reset").onclick = ()=>{
  remember(state);
  state = structuredClone(initial);
  current = 0;
  $("search").value = "";
  traces = evaluate(state.rules);
  render();
  edit("host");
  fit();
};
$("search").oninput = listConnections;

const viewport = $("viewport");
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
  const rect = viewport.getBoundingClientRect();
  zoom(Math.exp(-.0015*event.deltaY),event.clientX-rect.left,event.clientY-rect.top);
},{passive:false});
viewport.onpointerdown = event => {
  if (event.button !== 0 || event.target.closest(".zoom") || gesture) return;
  const node = event.target.closest(".node");
  const id = node?.dataset.id;
  const branch = event.target.dataset.branch;
  if (branch) {
    const targets = downstream(rule(id));
    for (const n of $("nodes").children) n.classList.toggle("available",targets.includes(n.dataset.id));
  }
  gesture = {pointer:event.pointerId,node,id,branch,x:event.clientX,y:event.clientY,offsetX,offsetY,
    before: id ? structuredClone(state):null, moved:false};
  (node || viewport).setPointerCapture(event.pointerId);
};
viewport.onpointermove = event => {
  if (!gesture || gesture.pointer !== event.pointerId) return;
  const dx = event.clientX-gesture.x, dy = event.clientY-gesture.y;
  if (!gesture.moved && Math.hypot(dx,dy)<4) return;
  gesture.moved = true;
  if (gesture.branch) {
    const bounds = $("board").getBoundingClientRect();
    gesture.tip = {x:(event.clientX-bounds.left)/scale,y:(event.clientY-bounds.top)/scale,h:0};
    const target = document.elementFromPoint(event.clientX,event.clientY)?.closest(".available");
    for (const n of $("nodes").children) n.classList.toggle("drop-target",n === target);
    drawWires();
    return;
  }
  fitted = false;
  viewport.classList.add("dragging");
  if (gesture.node) {
    const p = positions()[gesture.id];
    const from = positions(gesture.before)[gesture.id];
    p.x = Math.round(from.x+dx/scale);
    p.y = Math.round(from.y+dy/scale);
    gesture.node.style.left = p.x+"px";
    gesture.node.style.top = p.y+"px";
    drawWires();
  } else {
    offsetX = gesture.offsetX+dx;
    offsetY = gesture.offsetY+dy;
    transform();
  }
};
function finishGesture(event) {
  if (!gesture || gesture.pointer !== event.pointerId) return;
  const {node,id,branch,moved,before} = gesture;
  gesture = null;
  viewport.classList.remove("dragging");
  if (branch) {
    const target = document.elementFromPoint(event.clientX,event.clientY)?.closest(".available");
    for (const n of $("nodes").children) n.classList.remove("available","drop-target");
    if (event.type === "pointerup" && moved && target && rule(id)[branch] !== target.dataset.id) {
      updateRule({...rule(id),[branch]:target.dataset.id});
    } else {
      drawWires();
    }
  } else if (moved && node) {
    remember(before);
  }
}
viewport.onpointerup = finishGesture;
viewport.onpointercancel = finishGesture;
viewport.onlostpointercapture = finishGesture;
document.addEventListener("keydown",event=>{
  if (gesture || event.target.matches("input,select")) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase()==="z") {
    event.preventDefault();
    $(event.shiftKey ? "redo":"undo").click();
  }
});
async function start() {
  document.querySelectorAll("[data-icon]").forEach(el=>el.outerHTML = icon(el.dataset.icon));
  for (const [value,[label]] of Object.entries(kinds)) $("kind").add(new Option(label,value));
  const go = new Go();
  const bytes = Uint8Array.from(atob(wasmData),char=>char.charCodeAt(0));
  const {instance} = await WebAssembly.instantiate(bytes,go.importObject);
  go.run(instance);
  traces = evaluate(state.rules);
  render();
  edit(selected);
  fit();
  narrow.addEventListener("change",()=>{renderGraph(); fit()});
  new ResizeObserver(()=>{if (fitted) fit()}).observe(viewport);
}
start();
