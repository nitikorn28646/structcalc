// Project text without " and : → rebuilt exactly (round trip on every project file at hand). node cli/repair-check.mjs [damaged.json …]
import fs from "node:fs"; import { parseProject } from "../web/src/repairProject.js"; import { fixPicks } from "../web/engine/steelSections.js";
let bad = 0, n = 0; const dir = new URL("../web/public/projects/", import.meta.url);
const strip = (v) => (typeof v === "string" ? v.replace(/[":]/g, "").trimEnd() : Array.isArray(v) ? v.map(strip) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k.replace(/[":]/g, ""), strip(x)])) : v);
const diff = (a, b, p = "") => { if (Object.is(a, b)) return []; if (a && b && typeof a === "object" && typeof b === "object") return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) => diff(a[k], b[k], `${p}.${k}`)); return [`${p}: ${JSON.stringify(a)} → ${JSON.stringify(b)}`]; };
const ok = (c, t) => { n++; if (!c) { bad++; console.log("FAIL", t); } };
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json"))) {
  let d; try { d = JSON.parse(fs.readFileSync(new URL(f, dir), "utf8")); } catch { continue; }
  for (const eol of ["\n", "\r\n"]) {
    const r = parseProject(JSON.stringify(d, null, 1).replace(/\\"/g, "").replace(/[":]/g, "").replace(/\n/g, eol));
    const e = diff(strip(d), strip(r.data)); ok(r.repaired && !e.length, `${f}: ${e.length} differ — ${e.slice(0, 5).join(" | ")}`);
    if (d.roof?.design) { const q = diff(fixPicks(d.roof.design), fixPicks(r.data.roof.design)); ok(!q.length, `${f} design: ${q.slice(0, 5).join(" | ")}`); }
  }
  ok(!parseProject(JSON.stringify(d)).repaired, `${f}: a good file is left alone`);
}
for (const f of process.argv.slice(2)) { const r = parseProject(fs.readFileSync(f, "utf8")); console.log(f.split("/").pop(), r.repaired, r.data.savedAt, r.data.frame.floors.map((x) => `${x.name} ${x.columns.length}/${x.beams.length}`).join(" · ")); }
let threw = false; try { parseProject('{"app":"StructCalc",'); } catch { threw = true; } ok(threw, "other damage is reported, not guessed");
console.log(`repair-check: ${n - bad}/${n}${bad ? "" : " all ok"}`); process.exit(bad ? 1 : 0);
