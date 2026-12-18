// Overlay a single selected route on the quiet, editable wires underneath.
function createRouteFlow() {
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const idleDelay = 3000, drainTime = 1100;
  let segments = [], route, startTime, previousTime, zeroSince;
  let frame, frameTimer;

  function setRate(kb) {
    if (kb > 0) {
      if (zeroSince != null && performance.now()-zeroSince >= idleDelay) restart();
      zeroSince = null;
    } else {
      zeroSince ??= performance.now();
    }
    wake();
  }

  function restart() {
    startTime = previousTime = performance.now();
    zeroSince = null;

  }

  function attach(key, wires, kb, replay = false, aggregate = false) {
    const old = new Map(segments.map(s=>[s.key,s]));
    for (const s of segments) {
      s.water.remove();
      s.dots.remove();
      for (const [pin] of s.ports) pin.classList.remove("flowing");
    }
    if (replay || key !== route) {
      old.clear();
      route = key;
      restart();
    }
    let delay = 0, offset = 0;
    segments = wires.map(({path,ports,stroke,kb:load,blocked})=>{
      const length = Math.max(1,path.getTotalLength());
      const duration = Math.min(240,65+length*.45);
      const overlay = className=>{
        const copy = document.createElementNS("http://www.w3.org/2000/svg","path");
        copy.dataset.flow=path.dataset.edge;
        copy.setAttribute("d",path.getAttribute("d"));
        copy.setAttribute("class",className);
        path.parentNode.append(copy);
        return copy;
      };
      const edge=path.dataset.edge;
      const prior=old.get(edge);
      const velocity=16+188*Math.log1p(load/48)/Math.log1p(8192/48);
      const segment = {length,delay:aggregate?0:delay,duration,offset,ports,blocked,key:edge,load,
        velocity,speed:prior?.speed??velocity,travel:prior?.travel??0,
        water:overlay("water"),dots:overlay("flow-dots")};
      segment.water.setAttribute("pathLength","1");
      segment.water.style.stroke=stroke;
      segment.water.style.filter="drop-shadow(0 0 4px color-mix(in srgb,"+stroke+" 25%,transparent))";
      delay += duration;
      offset += length;
      return segment;
    });
    setRate(aggregate?Math.max(0,...segments.map(s=>s.load)):kb);
    paint(performance.now());
  }

  function paint(now) {
    const dt = Math.max(0,Math.min(.08,(now-previousTime)/1000));
    previousTime = now;
    const idle = zeroSince == null ? 0 : Math.max(0,now-zeroSince-idleDelay);
    const dry = motion.matches ? Number(idle>0) : Math.min(1,idle/drainTime);
    for (const s of segments) {
      const {length,water,dots} = s;
      s.speed+=(s.velocity-s.speed)*(1-Math.exp(-dt/.25));
      s.travel=(s.travel+dt*s.speed)%46;
      const phase=s.travel;
      if(s.blocked){
        const age=now-startTime-s.delay;
        const active=age>=0&&age<s.duration+420;
        water.style.visibility=active?"visible":"hidden";
        water.style.opacity=Math.max(0,Math.min(1,1-(age-s.duration)/420));
        dots.style.visibility="hidden";
        for(const [pin,end] of s.ports)pin.classList.toggle("flowing",active&&(!end||age>=s.duration));
        continue;
      }
      const fill = motion.matches ? 1 : Math.max(0,Math.min(1,(now-startTime-s.delay)/s.duration));
      if (s.steady && dry===0 && fill===1 && !motion.matches) {
        dots.style.strokeDashoffset = (s.offset-phase)%46;
        continue;
      }
      s.steady = dry===0 && fill===1 && !motion.matches;
      const visible = fill>0 && dry<1;
      water.style.visibility = visible ? "visible" : "hidden";
      dots.style.visibility = visible && !motion.matches ? "visible" : "hidden";
      for (const [pin,end] of s.ports) pin.classList.toggle("flowing",visible && (!end || fill===1));
      if (!visible) continue;
      if (dry>0) {
        // Open gaps from their centres. The remaining slugs taper and fade.
        const gap = dry*dry*(3-2*dry);
        const step = 1/Math.max(3,Math.round(length/43));
        water.style.strokeDasharray = step*(1-gap)+" "+step*gap;
        water.style.strokeDashoffset = -step*gap/2;
        water.style.strokeWidth = 3*(1-.7*gap);
        water.style.opacity = 1-gap*gap;
        dots.style.opacity = Math.max(0,1-dry*4);
      } else {
        // Never repeat a stale dash as a dragged path grows beyond its original length.
        water.style.strokeDasharray = fill===1?"none":fill+" 1";
        water.style.strokeDashoffset = 0;
        water.style.opacity = dots.style.opacity = 1;
        water.style.strokeWidth = 3;
        // The leading white dash and the cyan fill share the exact same front.
        if (fill<1) {
          const head = Math.min(15/length,fill);
          dots.setAttribute("pathLength","1");
          dots.style.strokeDasharray = head+" 1";
          dots.style.strokeDashoffset = head-fill;
        } else {
          dots.removeAttribute("pathLength");
          dots.style.strokeDasharray = "1 45";
          dots.style.strokeDashoffset = (s.offset-phase)%46;
        }
      }
    }
    return dry<1 && segments.length>0;
  }

  function wake() {
    cancelAnimationFrame(frame);
    clearTimeout(frameTimer);
    if (motion.matches) {
      paint(performance.now());
      if (zeroSince != null) frameTimer = setTimeout(()=>paint(performance.now()),idleDelay+10);
      return;
    }
    function tick(now) {
      if (paint(now)) frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
  }
  motion.addEventListener("change",wake);
  return {attach};
}
