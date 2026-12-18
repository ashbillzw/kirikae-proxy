// Overlay a single selected route on the quiet, editable wires underneath.
function createRouteFlow() {
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const idleDelay = 3000, drainTime = 1100;
  let segments = [], route, startTime, previousTime, zeroSince;
  let speed = 0, target = 0, distance = 0, frame, frameTimer;

  function setRate(kb) {
    // Keep the phase continuous when the slider or a traffic sample changes.
    target = 16 + 188 * Math.log1p(Math.max(0,kb)/48) / Math.log1p(8192/48);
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
    distance = 0;
    speed = target;
  }

  function attach(key, wires, kb, replay = false) {
    for (const s of segments) {
      s.water.remove();
      s.dots.remove();
      for (const [pin] of s.ports) pin.classList.remove("flowing");
    }
    if (replay || key !== route) {
      route = key;
      restart();
    }
    let delay = 0, offset = 0;
    segments = wires.map(({path,ports})=>{
      const length = Math.max(1,path.getTotalLength());
      const duration = Math.min(240,65+length*.45);
      const overlay = className=>{
        const copy = document.createElementNS("http://www.w3.org/2000/svg","path");
        copy.setAttribute("d",path.getAttribute("d"));
        copy.setAttribute("class",className);
        path.parentNode.append(copy);
        return copy;
      };
      const segment = {length,delay,duration,offset,ports,
        water:overlay("water"),dots:overlay("flow-dots")};
      delay += duration;
      offset += length;
      return segment;
    });
    setRate(kb);
    paint(performance.now());
  }

  function paint(now) {
    const dt = Math.max(0,Math.min(.08,(now-previousTime)/1000));
    previousTime = now;
    speed += (target-speed)*(1-Math.exp(-dt/.25));
    distance = (distance+dt*speed)%46;
    const idle = zeroSince == null ? 0 : Math.max(0,now-zeroSince-idleDelay);
    const dry = motion.matches ? Number(idle>0) : Math.min(1,idle/drainTime);
    for (const s of segments) {
      const {length,water,dots} = s;
      const fill = motion.matches ? 1 : Math.max(0,Math.min(1,(now-startTime-s.delay)/s.duration));
      if (s.steady && dry===0 && fill===1 && !motion.matches) {
        dots.style.strokeDashoffset = (s.offset-distance)%46;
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
        const step = length/Math.max(3,Math.round(length/43));
        water.style.strokeDasharray = step*(1-gap)+" "+step*gap;
        water.style.strokeDashoffset = -step*gap/2;
        water.style.strokeWidth = 3*(1-.7*gap);
        water.style.opacity = 1-gap*gap;
        dots.style.opacity = Math.max(0,1-dry*4);
      } else {
        water.style.strokeDasharray = length*fill+" "+(length+1);
        water.style.strokeDashoffset = 0;
        water.style.opacity = dots.style.opacity = 1;
        water.style.strokeWidth = 3;
        // The leading white dash and the cyan fill share the exact same front.
        if (fill<1) {
          const head = Math.min(15,length*fill);
          dots.style.strokeDasharray = head+" "+(length+16);
          dots.style.strokeDashoffset = head-length*fill;
        } else {
          dots.style.strokeDasharray = "1 45";
          dots.style.strokeDashoffset = (s.offset-distance)%46;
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
  return {attach,setRate};
}
