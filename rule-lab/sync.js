"use strict";

function graphSync(receive) {
  if (location.pathname !== "/rule-lab/" || location.hostname !== "127.0.0.1")
    return {connected:false,save(){}};

  const auth = location.hash.slice(1) || sessionStorage.getItem("session");
  if (!auth) return {connected:false,save(){}};
  sessionStorage.setItem("session",auth);
  history.replaceState(null,"",location.pathname);
  const headers = {Authorization:"Bearer "+auth};
  const client = crypto.randomUUID();
  let revision = 0, epoch = 0, queue = Promise.resolve();
  const url = "/api/v1/graph";
  const pause = ()=>new Promise(resolve=>setTimeout(resolve,1000));

  function accept(snapshot,force=false) {
    if (snapshot.revision <= revision && !force) return;
    if (snapshot.revision < revision) return;
    revision = snapshot.revision;
    if (force || snapshot.client !== client) {
      epoch++;
      receive(snapshot.graph);
    }
  }
  async function read(wait=false) {
    const response = await fetch(url+(wait ? "?after="+revision:""),{headers,cache:"no-store"});
    if (!response.ok) throw Error("graph read "+response.status);
    if (response.status!==204) accept(await response.json(),!wait);
  }
  async function watch() {
    for (;;) {
      try { await read(true); }
      catch { await pause(); }
    }
  }
  function save(graph) {
    const generation = epoch, body = JSON.stringify(graph);
    queue = queue.then(async()=>{
      if (generation !== epoch) return;
      try {
        const response = await fetch(url,{method:"PUT",body,keepalive:body.length<15000,
          headers:{...headers,"If-Match":String(revision),"Content-Type":"application/json","X-Client-Id":client}});
        if (response.ok) { accept(await response.json()); return; }
      } catch { /* A lost response may already have committed. Read the authoritative snapshot. */ }
      while (generation === epoch) {
        try { await read(); return; }
        catch { await pause(); }
      }
    });
  }
  return {connected:true,save,flush:()=>queue,async start(){await read();watch();}};
}
