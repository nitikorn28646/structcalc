// depth limit of the automatic beam types (frame.beamMaxH, user 2026-12-17 "คานลึกไม่เกิน 50"): every generated type ≤ the limit in all
// three modes; spans the limit cannot carry are reported failing (never silently deeper); no limit = identical to before; habit list too.
import { analyzeFrame } from "../web/engine/frame.js";
import { generateBeamTypes, BEAM_GEN, BEAM_COST, BEAM_STEEL, widthGen, maxDepth } from "../web/engine/beamTypes.js";
import { finalizeGenerated } from "../web/engine/beamAssign.js";
import { readFileSync } from "node:fs";
const pj = JSON.parse(readFileSync(new URL("../web/public/projects/yasothon.json", import.meta.url), "utf8"));
let fail = 0, n = 0; const ok = (c, m) => { n++; if (!c) { fail++; console.log("FAIL", m); } };
// unit: section lists
ok(maxDepth({}) === null && maxDepth({ beamMaxH: 0 }) === null && maxDepth({ beamMaxH: "0.5" }) === 0.5, "maxDepth parse");
for (const [nm, g0] of [["steel", BEAM_STEEL], ["cost", BEAM_COST], ["habit", BEAM_GEN]]) {
  const g = widthGen(g0, { beamMaxH: 0.5, beamWidths: [0.2, 0.25, 0.3] });
  const hs = [...(g.depths ?? []), ...(g.bigDepths ?? []), ...(g.sections ?? []).map((x) => x[1]), ...(g.bigSections ?? []).map((x) => x[1]),
    ...(g.wideSections ?? []).map((x) => x[1]), ...(g.prefer ?? []).map((x) => x[1])];
  ok(hs.length > 0 && hs.every((h) => h <= 0.5 + 1e-9), `${nm}: lists ≤ 0.50 (${[...new Set(hs)].join(",")})`);
  const g1 = widthGen(g0, {}); ok(JSON.stringify(g1.depths ?? g1.sections) === JSON.stringify(widthGen(g0, { beamMaxH: null }).depths ?? widthGen(g0, { beamMaxH: null }).sections), `${nm}: no limit unchanged`);
}
// whole frame
const base = generateBeamTypes(pj.frame, 3), base2 = generateBeamTypes({ ...pj.frame, beamMaxH: null }, 3);
ok(JSON.stringify(base.beamTypes) === JSON.stringify(base2.beamTypes), "no limit: same types");
for (const mode of ["steel", "cost"]) for (const hm of [0.5, 0.4]) {
  const fr = { ...pj.frame, beamAutoMode: mode, beamMaxH: hm }, g = generateBeamTypes(fr, 3);
  ok(g.beamTypes.every((t) => t.h <= hm + 1e-9), `${mode} ${hm}: types ${g.beamTypes.map((t) => t.b + "x" + t.h).join(" ")}`);
  const fz = finalizeGenerated(fr, g), sp = fz.res.floors.flatMap((a) => a.spans);
  ok(sp.every((s) => s.type.h <= hm + 1e-9), `${mode} ${hm}: every span ≤ limit`);
  const r2 = analyzeFrame({ ...fr, beamTypes: fz.beamTypes, floors: fz.floors }), sp2 = r2.floors.flatMap((a) => a.spans);
  ok(sp2.filter((s) => s.ok).length === sp.filter((s) => s.ok).length, `${mode} ${hm}: fresh analysis same pass count`);
  ok(sp2.every((s) => s.ok || s.check), `${mode} ${hm}: failing spans carry their check`);
  console.log(`  ${mode} ≤${hm * 100}: ${g.beamTypes.length} types, pass ${sp2.filter((s) => s.ok).length}/${sp2.length}`);
}
console.log(`beammaxh-check ${n - fail}/${n}`); if (fail) process.exit(1);
