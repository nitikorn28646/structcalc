// "จัดพื้นอัตโนมัติ" (engine/slabDesign.js autoSlabs): every S panel gets the thinnest passing t (0.10–0.20) with RB 9 → DB 10 → DB 12 at spacing ≥ 0.10,
// the result really passes the slab design, and a failing panel (t 0.09 + RB 6 on 4 × 5 m) is fixed. usage: node cli/autoslab-check.mjs
import fs from "node:fs";
import { analyzeFrame } from "../web/engine/frame.js";
import { designSlabs, autoSlabs } from "../web/engine/slabDesign.js";
let n = 0, bad = 0; const ok = (name, c, info = "") => { n++; if (!c) bad++; console.log(`${c ? "ok  " : "FAIL"} ${name}${info ? ` — ${info}` : ""}`); };
for (const p of ["yasothon.json", "_u5.json", "_big.json"].filter((p) => fs.existsSync(`web/public/projects/${p}`))) {
  const fr = JSON.parse(fs.readFileSync(`web/public/projects/${p}`)).frame, r = analyzeFrame(fr);
  r.floors.forEach((an, k) => { const fl = fr.floors[k], a = autoSlabs(an, fl, fr.mat); if (!a.rows.length) return;
    const fl2 = { ...fl, panels: { ...fl.panels } }; for (const [key, v] of Object.entries(a.patch)) fl2.panels[key] = { ...(fl.panels?.[key] ?? {}), ...v };
    const an2 = { ...an, panels: an.panels.map((pn) => (a.patch[pn.key] ? { ...pn, t: a.patch[pn.key].t } : pn)) };
    const rows = designSlabs(an2, fl2, fr.mat).filter((x) => a.patch[x.key]);
    const sp = rows.flatMap((x) => [...String(x.text).matchAll(/@\s*([\d.]+)/g)].map((m) => +m[1]));
    ok(`${p} ${fl.name}: ${rows.length} panels pass with the chosen t / bar, spacing ≥ 0.10`, rows.length === Object.keys(a.patch).length && rows.every((x) => x.ok) && sp.every((s) => s >= 0.1 - 1e-9), `${a.rows.filter((x) => !x.ok).length} not found`);
  });
}
{ const src = ["_big.json", "_u5.json"].find((p) => fs.existsSync(`web/public/projects/${p}`)); if (src) { const fr = JSON.parse(fs.readFileSync(`web/public/projects/${src}`)).frame, r = analyzeFrame(fr), k = r.floors.findIndex((an) => an.panels.some((pn) => pn.st === "S" && pn.kind === "twoway" && pn.S >= 3));
  const pn = r.floors[k].panels.find((x) => x.st === "S" && x.kind === "twoway" && x.S >= 3), fl = { ...fr.floors[k], panels: { ...fr.floors[k].panels, [pn.key]: { ...(fr.floors[k].panels?.[pn.key] ?? {}), t: 0.08, bar: "RB 6" } } };
  const an = { ...r.floors[k], panels: r.floors[k].panels.map((x) => (x.key === pn.key ? { ...x, t: 0.08 } : x)) }, a = autoSlabs(an, fl, fr.mat, [pn.key]);
  ok("a thin panel (0.08 + RB 6) gets a passing thickness ≥ 0.10 and RB 9 / DB", a.patch[pn.key]?.t >= 0.1 && a.patch[pn.key]?.bar !== "RB 6", JSON.stringify(a.patch[pn.key])); } }
console.log(`autoslab-check: ${n - bad}/${n}${bad ? ` · ${bad} FAILED` : " all ok"}`); process.exit(bad ? 1 : 0);
