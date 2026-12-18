"use strict";

// Plain graph definitions are shared by all call sites. No graph invokes a real proxy.
const Blueprint = (()=>{
  const values = text=>text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const own = (obj,key)=>Object.hasOwn(obj,key);
  const hasPath = s=>/[\\/]/.test(s);
  const path = s=>s.replaceAll('"','').replaceAll('/','\\').toLowerCase();
  const host = s=>s.toLowerCase().replace(/\.$/,'');
  function dependencies(doc,id,seen=new Set()){
    if(seen.has(id))return seen;
    seen.add(id);
    for(const r of doc[id].rules)if(r.kind==='fn')dependencies(doc,r.value,seen);
    return seen;
  }
  function dag(keys,children){
    const finished=new Set(), stack=new Set();
    function visit(k){
      if(!k||finished.has(k))return;
      if(stack.has(k)||!keys.has(k))throw Error('cycle or unknown id');
      stack.add(k);
      children(k).forEach(visit);
      stack.delete(k);
      finished.add(k);
    }
    keys.forEach(visit);
  }
  function validate(doc){
    const ids=new Set(Object.keys(doc));
    const key=s=>typeof s==='string' && /^[a-zA-Z][a-zA-Z0-9_]{0,48}$/.test(s)&&!own(Object.prototype,s);
    if(!ids.size||ids.size>128)throw Error('library');
    for(const id of ids){
      const g=doc[id],allowed=id==='main'?['proxy','direct','reject']:['hit','miss'];
      if(!key(id)||typeof g.name!=='string'||!g.name.trim()||g.name.length>80||!Array.isArray(g.rules)||!Array.isArray(g.groups))throw Error('definition');
      const nodes=new Map([['entry',[g.start]]]);
      function add(k,targets){
        if(!key(k)||nodes.has(k)||!targets.every(x=>typeof x==='string'&&x!=='entry'))throw Error('bad port');
        nodes.set(k,targets);
      }
      for(const [k,type] of Object.entries(g.ends)){
        if(!allowed.includes(type))throw Error('bad exit');
        add(k,[]);
      }
      for(const [k,next] of Object.entries(g.joints))add(k,[next]);
      for(const r of g.rules){
        if(typeof r.value!=='string'||r.value.length>8192||!['process','suffix','cidr','geo','fn'].includes(r.kind))throw Error('bad rule');
        if(r.kind==='fn'&&(!ids.has(r.value)||r.value==='main'))throw Error('bad call');
        add(r.id,[r.yes,r.no]);
      }
      if(nodes.size>512||typeof g.start!=='string')throw Error('size');
      dag(new Set(nodes.keys()),k=>nodes.get(k));
      for(const layout of [g.positions,g.portrait]){
        if(!layout||Object.keys(layout).length!==nodes.size)throw Error('layout');
        for(const k of nodes.keys()){
          const p=layout[k];
          if(p?.docks&&Object.values(p.docks).some(v=>typeof v!=="string"||!/^[TLBR](?:[012]|:0\.\d+)$/.test(v)))throw Error("dock");
          if(!p||![p.x,p.y,p.w,p.h].every(v=>Number.isFinite(v)&&Math.abs(v)<100000)||p.w<16||p.h<16||p.w>800)throw Error('position');
        }
      }
      for(const group of g.groups){
        if(group.frames)for(const k of ["positions","portrait"]){
          const p=group.frames[k];
          if(!p||![p.x,p.y,p.w,p.h].every(Number.isFinite)||p.w<1||p.h<1)throw Error('frame');
        }
        if(typeof group.name!=='string'||!/^#[\da-f]{6}$/i.test(group.color)||!Array.isArray(group.ids)||(!group.frames&&!group.ids.length)||group.ids.some(k=>!nodes.has(k)))throw Error('group');
      }
    }
    dag(ids,id=>doc[id].rules.filter(r=>r.kind==='fn').map(r=>r.value));
  }
  // Compile the original single-value predicates into one linear WASM pass.
  // Both branches continue, so every primitive produces a bit for every sample.
  function predicates(doc,samples){
    const atoms=[],tests=new Map();
    for(const g of Object.values(doc))for(const r of g.rules){
      if(r.kind==='fn')continue;
      const list=values(r.value);
      if(!list.length)throw Error('empty');
      tests.set(r,list.map(raw=>{
        let value=raw, qualify=()=>true;
        if(r.kind==='process'){
          value=raw.replace(/^"(.*)"$/,'$1');
          if(hasPath(value)){
            const full=path(value);
            value=full.split('\\').pop();
            qualify=c=>path(c.process)===full;
          }
        }
        if(r.kind==='suffix'){
          if(/^%computername%$/i.test(raw))value='=demo-pc';
          if(value.startsWith('=')){
            value=value.slice(1);
            qualify=c=>host(c.host)===host(value);
          }else if(value.startsWith('*.')){
            value=value.slice(2);
            qualify=c=>host(c.host)!==host(value);
          }
        }
        const index=atoms.length;
        atoms.push({id:'t'+index,kind:r.kind,value});
        return (steps,c)=>steps[index].hit && qualify(c);
      }));
    }
    if(!atoms.length)return ()=>false;
    const rules=atoms.map((a,i)=>({...a,yes:atoms[i+1]?.id||'direct',no:atoms[i+1]?.id||'direct'}));
    const result=traceConnections(JSON.stringify({entry:'t0',rules,connections:samples}));
    if(!result)throw Error('bad predicate');
    const rows=JSON.parse(result);
    return (r,i)=>tests.get(r).some(test=>test(rows[i].steps,samples[i]));
  }
  function evaluate(doc,trail,samples){
    validate(doc);
    const test=predicates(doc,samples);
    const tables=new Map(Object.values(doc).map(g=>[g,new Map(g.rules.map(r=>[r.id,r]))]));
    return samples.map((c,i)=>{
      const cache=new Map();
      function walk(id){
        if(cache.has(id))return cache.get(id);
        const g=doc[id],path=new Map([['entry','start']]),calls=new Map();
        let to=g.start;
        while(to&&!own(g.ends,to)){
          if(own(g.joints,to)){path.set(to,'next');to=g.joints[to];continue}
          const r=tables.get(g).get(to);
          let hit;
          if(r.kind==='fn'){
            const result=walk(r.value);
            calls.set(to,result);
            if(result.action==='reject'){to='';break}
            hit=result.action==='hit';
          }else hit=test(r,i);
          const branch=hit?'yes':'no';
          path.set(to,branch);
          to=r[branch];
        }
        const t={path,calls,terminal:to,action:g.ends[to]||'reject',open:!to};
        cache.set(id,t);
        return t;
      }
      const root=walk('main');
      let view=root,action=root.action;
      for(const loc of trail.slice(1)){
        if(loc.via)view=view?.calls.get(loc.via);
        else {
          view=walk(loc.id);
          action=({hit:'direct',miss:'proxy'})[view.action]||'reject';
        }
      }
      return {path:view?.path??new Map(),terminal:view?.terminal,open:view?.open,action,root:root.action,visited:!!view};
    });
  }
  function bounds(layout,ids=Object.keys(layout)){
    const boxes=ids.map(id=>layout[id]);
    const x=Math.min(...boxes.map(p=>p.x)),y=Math.min(...boxes.map(p=>p.y));
    return {x,y,w:Math.max(...boxes.map(p=>p.x+p.w))-x,h:Math.max(...boxes.map(p=>p.y+p.h))-y};
  }
  function free(g,prefix='n'){
    let i=1;
    while(own(g,prefix+i))i++;
    return prefix+i;
  }
  function remove(g,ids){
    const clean=target=>{
      while(ids.has(target)&&own(g.joints,target))target=g.joints[target];
      return ids.has(target)?'':target;
    };
    g.start=clean(g.start);
    g.rules=g.rules.filter(r=>!ids.has(r.id));
    for(const r of g.rules){r.yes=clean(r.yes);r.no=clean(r.no)}
    for(const id of Object.keys(g.joints))g.joints[id]=clean(g.joints[id]);
    for(const id of ids)for(const part of [g.joints,g.ends,g.positions,g.portrait])delete part[id];
    for(const group of g.groups)group.ids=group.ids.filter(id=>!ids.has(id));
    g.groups=g.groups.filter(group=>group.frames||group.ids.length);
  }

  function blank(name){
    const positions={entry:{x:0,y:106,w:132,h:68},yesEnd:{x:662,y:40,w:158,h:72},noEnd:{x:662,y:188,w:158,h:72}};
    return {name,positions,portrait:structuredClone(positions),start:'',joints:{},groups:[],ends:{yesEnd:'hit',noEnd:'miss'},rules:[]};
  }
  function extract(g,ids,ref,name){
    const rules=g.rules.filter(r=>ids.has(r.id));
    if(!rules.length||rules.length!==ids.size)return;
    const insideTargets=new Set(rules.flatMap(r=>[r.yes,r.no]));
    const roots=rules.filter(r=>!insideTargets.has(r.id));
    if(roots.length!==1)return;
    const first=roots[0].id, outs=new Map();
    const key=k=>g.ends[k]||k;
    for(const r of rules)for(const k of [r.yes,r.no])if(!ids.has(k))outs.set(key(k),k);
    if(outs.size!==2||outs.has(''))return;
    const external=[g.start,...Object.values(g.joints),...g.rules.filter(r=>!ids.has(r.id)).flatMap(r=>[r.yes,r.no])];
    if(external.some(k=>ids.has(k)&&k!==first))return;
    const pair=[...outs.values()];
    if(key(pair[0])===key(rules.at(-1).no))pair.reverse();
    const inner=blank(name);
    inner.start=first;
    const rewrite=k=>ids.has(k)?k:key(k)===key(pair[0])?'yesEnd':'noEnd';
    inner.rules=rules.map(r=>({...r,yes:rewrite(r.yes),no:rewrite(r.no)}));
    for(const layout of ['positions','portrait']){
      const p=inner[layout],b=bounds(g[layout],[...ids]);
      for(const id of ids){
        const a=g[layout][id];
        p[id]={...a,x:a.x-b.x+200,y:a.y-b.y+12};
      }
      p.entry.y=p[first].y+42;
      p.yesEnd.x=p.noEnd.x=b.w+290;
      p.yesEnd.y=15;
      p.noEnd.y=Math.max(128,b.h-62);
    }
    remove(g,new Set([...ids].filter(k=>k!==first)));
    Object.assign(g.rules.find(r=>r.id===first),{kind:'fn',value:ref,yes:pair[0],no:pair[1]});
    return inner;
  }
  function pack(doc,id){
    const graphs=Object.fromEntries([...dependencies(doc,id)].map(k=>[k,doc[k]]));
    return JSON.stringify({version:1,id,graphs},null,2);
  }
  function unpack(doc,json){
    const {version,id,graphs}=JSON.parse(json);
    if(version!==1||!graphs||own(graphs,'main')||!own(graphs,id))throw Error('format');
    validate(graphs);
    const names=new Map();
    for(const k of dependencies(graphs,id)){
      const dest=free(doc,'fn');
      doc[dest]=graphs[k];names.set(k,dest);
    }
    for(const k of names.values())for(const r of doc[k].rules)if(r.kind==='fn')r.value=names.get(r.value);
    return names.get(id);
  }
  return {values,evaluate,bounds,dependencies,free,remove,blank,extract,pack,unpack};
})();
