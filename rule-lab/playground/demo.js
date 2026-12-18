"use strict";

// Offline examples only. Each condition has its own nearby exit on the right.
function demoProject() {
  function chain(name, tests, fallback, split = 0) {
    const positions = {entry:{x:0,y:97,w:132,h:68}};
    const portrait = {entry:{x:42,y:-75,w:132,h:68}};
    const ends = {}, groups = [], rules = [];
    for (const [i,[kind,value,action="hit"]] of tests.entries()) {
      const id = "n"+(i+1), yes = "out"+i, last = i===tests.length-1;
      rules.push({id,kind,value,yes,no:last?"last":"n"+(i+2)});
      ends[yes] = action;
      const second = split && i>=split;
      function place(layout,x,y) {
        layout[id] = {x,y,w:224,h:154};
        layout[yes] = {x:x+295,y:y+25,w:148,h:70};
        if(last) layout.last = {x:x+295,y:y+120,w:148,h:70};
      }
      place(positions,second?768:206,56+222*(second?i-split:i));
      place(portrait,0,56+222*i+(second?62:0));
    }
    ends.last = fallback;
    if (split) {
      const ids = rules.flatMap(r=>[r.id,r.yes]);
      groups.push({name:"本机与局域网",color:"#52bfcb",ids:ids.slice(0,2*split)},
                  {name:"应用与网站",color:"#af91f9",ids:[...ids.slice(2*split),"last"]});
    }
    return {name,start:"n1",rules,ends,joints:{},positions,portrait,groups};
  }

  const agents = "proxy-demo.exe\nresolver-demo.exe";
  return {
    main:chain("主图",[
      ["process",agents,"direct"],
      ["fn","local","direct"],
      ["fn","lan","direct"],
      ["suffix","=example.test","reject"],
      ["fn","games","proxy"],
      ["fn","china","direct"]
    ],"proxy",3),
    local:chain("是否为本机",[
      ["suffix","=localhost\n%computername%"],
      ["cidr","127.0.0.0/8\n::1/128"]
    ],"miss"),
    lan:chain("是否为局域网",[
      ["cidr","10.0.0.0/8\n172.16.0.0/12\n192.168.0.0/16\nfc00::/7"],
      ["suffix","local"]
    ],"miss"),
    china:chain("是否为国内服务",[["geo","CN"]],"miss"),
    games:chain("是否为游戏平台",[
      ["process","steam.exe"],
      ["suffix","steampowered.com\nsteamcommunity.com"]
    ],"miss"),
    agents:chain("是否为常见代理程序",[["process",agents]],"miss")
  };
}
