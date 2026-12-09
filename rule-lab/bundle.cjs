// Build a file:// preview. No HTTP listener, package downloads or remote scripts.
const fs = require("node:fs");
const path = require("node:path");
const [goRoot, wasm, modules] = process.argv.slice(2);
const out = path.join(__dirname, "generated");
const icons = require(path.join(modules, "lucide"));
const names = [
  "FlaskConical", "Undo2", "Redo2", "RotateCcw", "RadioTower", "Search", "Minus",
  "Plus", "Scan", "Route", "SlidersHorizontal", "Check", "AppWindow", "Globe",
  "Network", "MapPin", "ArrowRight", "ArrowUpRight", "ShieldBan", "Waypoints",
  "LogIn",
  "Gamepad2", "CodeXml", "Terminal", "MessageCircle", "Globe2", "Headphones",
  "GripVertical", "Keyboard", "X", "MousePointer2"
];
const symbols = Object.fromEntries(names.map(name => {
  if (!icons[name]) throw Error(name);
  return [name, icons[name]];
}));
fs.mkdirSync(out, {recursive:true});
const goLib = ["lib", "misc"].map(dir => path.join(goRoot, dir, "wasm", "wasm_exec.js")).find(file => fs.existsSync(file));
const runtime = fs.readFileSync(goLib,"utf8");
fs.writeFileSync(path.join(out,"runtime.js"), [
  runtime,
  "const fixtures = " + JSON.stringify(require("./fixtures.json")) + ";",
  "const symbols = " + JSON.stringify(symbols) + ";",
  "const wasmData = '" + fs.readFileSync(wasm,"base64") + "';"
].join("\n"));
fs.copyFileSync(path.join(goRoot,"LICENSE"),path.join(out,"Go-LICENSE.txt"));
fs.copyFileSync(path.join(modules,"lucide","LICENSE"),path.join(out,"Lucide-LICENSE.txt"));
