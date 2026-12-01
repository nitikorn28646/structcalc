// Automatic pile-cap types (engine/pileTypes.js): every column of a group passes with its type in a fresh analysis, pile load ≤ safe × limit
// (independent: Ptmax vs the safe load table), piles from the asked list, more types never dearer than one type, hand-made types and their
// columns untouched, old auto types replaced. usage: node cli/piletypes-check.mjs
import { analyzeFrame, PILE_SAFE } from "../web/engine/frame.js";
import { generatePileTypes, applyPileTypes, pileTargets, STD_PILE_TYPES } from "../web/engine/pileTypes.js";
import fs from "node:fs";

let n = 0, bad = 0;
const ok = (name, c, info = "") => { n++; if (!c) bad++; console.log(`${c ? "ok  " : "FAIL"} ${name}${info ? ` — ${info}` : ""}`); };
const load = (p) => JSON.parse(fs.readFileSync(new URL(`../web/public/projects/${p}`, import.meta.url))).frame;
const projects = ["yasothon.json", "_big.json", "_user.json"].filter((p) => fs.existsSync(new URL(`../web/public/projects/${p}`, import.meta.url)));
for (const p of projects) {
  const fr = load(p), res = analyzeFrame(fr), nT = pileTargets(fr, res).length;
  if (!nT) { ok(`${p}: no pile caps → clear message`, !!generatePileTypes(fr, res, 3).error); continue; }
  const costs = {};
  for (const k of [1, 3]) {
    const g = generatePileTypes(fr, res, k);
    ok(`${p} k=${k}: designed`, !g.error && g.ok, g.error ?? `${g.types.length} types · ${g.piles} piles · ฿${Math.round(g.cost).toLocaleString()}`);
    if (g.error) continue;
    costs[k] = g.cost;
    ok(`${p} k=${k}: ≤ k types, piles from S-18 / S-22 / S-26`, g.types.length <= k && g.types.every((t) => ["S-18", "S-22", "S-26"].includes(t.pile)));
    const fr2 = { ...fr, ...applyPileTypes(fr, g) }, r2 = analyzeFrame(fr2), util = fr.footUtil ?? 1;
    const mine = r2.footings.filter((f) => g.stacks.flat().includes(f.stack));
    ok(`${p} k=${k}: every grouped column uses its type and passes`, mine.length === nT && mine.every((f) => f.ok && fr2.footTypes[fr2.footPick[f.stack]]?.name === f.type), mine.filter((f) => !f.ok).map((f) => f.stack).join(", "));
    ok(`${p} k=${k}: pile load ≤ safe × limit (independent table)`, mine.every((f) => f.r.Ptmax <= (fr.pileLoads?.[f.pile] ?? PILE_SAFE[f.pile]) * util + 1e-6));
    // re-run on the applied frame: the old auto types are replaced, not added to
    const g2 = generatePileTypes(fr2, r2, k), fr3 = { ...fr2, ...applyPileTypes(fr2, g2) };
    ok(`${p} k=${k}: running again replaces the auto types`, fr3.footTypes.filter((t) => t.autoPile).length === g2.types.length && fr3.footTypes.length === (fr.footTypes ?? []).filter((t) => !t.autoPile).length + g2.types.length);
  }
  if (costs[1] && costs[3]) ok(`${p}: 3 types not dearer than 1`, costs[3] <= costs[1] + 1e-6, `${Math.round(costs[3])} ≤ ${Math.round(costs[1])}`);
  // standards F1–F4 first (user 2026-12-01): k 3 uses at least one, with the standard names; off → none; 1-pile caps คว่ำ by default
  { const g = generatePileTypes(fr, res, 3), g0 = generatePileTypes(fr, res, 3, undefined, { std: false }), a = applyPileTypes(fr, g), r3 = analyzeFrame({ ...fr, ...a });
    const stdT = a.footTypes.filter((t) => t.std);
    ok(`${p}: standard types tried first (names kept)`, stdT.length > 0 && stdT.every((t) => STD_PILE_TYPES.some((s) => s.name === t.name && s.pile === t.pile && s.w === t.w)) && !g0.types.some((t) => t.std), stdT.map((t) => t.name).join(", "));
    const one = r3.footings.filter((f) => f.n === 1 && f.inp);
    ok(`${p}: 1-pile caps คว่ำ by default (top bars drawn)`, one.length > 0 && one.every((f) => f.inp.capTop === true));
    const up = analyzeFrame({ ...fr, ...a, footTypes: a.footTypes.map((t) => (t.n === 1 ? { ...t, cap: "up" } : t)) });
    ok(`${p}: หงาย → no top bars, same check result`, up.footings.filter((f) => f.n === 1 && f.inp).every((f) => !f.inp.capTop) && up.footings.every((f, i) => f.ok === r3.footings[i].ok)); }
  // a hand-made type locked to one column stays, that column is left out
  const st = pileTargets(fr, res)[0].f.stack, hand = { name: "FX", n: 2, pile: "I-22", t: 0.5, Df: 1.2, k: 3, w: 0, bar: "DB 16", s: 0.15, barS: "DB 16", sS: 0.15 };
  const frH = { ...fr, footTypes: [...(fr.footTypes ?? []), hand], footPick: { ...(fr.footPick ?? {}), [st]: (fr.footTypes ?? []).length } }, rH = analyzeFrame(frH);
  const gH = generatePileTypes(frH, rH, 2), aH = applyPileTypes(frH, gH);
  ok(`${p}: hand-made type kept with its column`, aH.footTypes[aH.footPick[st]]?.name === "FX" && !gH.stacks.flat().includes(st));
}
console.log(`piletypes-check: ${n - bad}/${n}${bad ? ` · ${bad} FAILED` : " all ok"}`);
process.exit(bad ? 1 : 0);
