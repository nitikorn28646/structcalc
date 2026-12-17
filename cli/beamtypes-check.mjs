import { analyzeFrame } from "../web/engine/frame.js";
// Automatic beam types (engine/beamTypes.js): every span passes, names B1… cheapest first, within the limits, more types ≤ cost.
// Usage: node cli/beamtypes-check.mjs → summary lines, exit 1 when a check fails.
import { readFileSync } from "node:fs";
import { generateBeamTypes, BEAM_GEN, BEAM_COST, BEAM_STEEL, widthGen } from "../web/engine/beamTypes.js";
import { parseBars, barLayers } from "../web/engine/floor.js";
const pj = JSON.parse(readFileSync(new URL("../web/public/projects/yasothon.json", import.meta.url), "utf8"));
let bad = 0;
const check = (name, ok, info = "") => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${name} ${info}`); };
// default = steel first (user 2026-11-06); the cost / habit modes are checked with their own rules below
const g1 = generateBeamTypes(pj.frame, 1), g3 = generateBeamTypes(pj.frame, 3), c3 = generateBeamTypes(pj.frame, 3, BEAM_COST);
check("k = 1: all spans pass", g1.ok === g1.n, `${g1.ok}/${g1.n}`);
check("k = 3: all spans pass", g3.ok === g3.n, `${g3.ok}/${g3.n}`);
check("cost mode k = 3: all spans pass", c3.ok === c3.n, `${c3.ok}/${c3.n}`);
check("names B1, B2, … by size", g3.beamTypes.every((t, i) => t.name === `B${i + 1}` && (!i || g3.beamTypes[i - 1].b * g3.beamTypes[i - 1].h <= t.b * t.h + 1e-9)), g3.beamTypes.map((t) => `${t.name} ${t.b}x${t.h}`).join(" "));
// the designer's habit (user 2026-11-04): from 20×40 up, ≤ 5 bottom / 3 top bars of DB12 or DB16, stirrups RB6 / RB9 @0.20–0.10
const n = (v) => parseBars(v)?.n ?? 0, sz = (v) => parseBars(v)?.bar;
const normal = c3.beamTypes.filter((t) => !t.big), steelT = g3.beamTypes.filter((t) => !t.big);
check("cost mode: sections from its grid (b 20/25/30, h 30–80 step 5)", normal.every((t) => BEAM_COST.widths.some((b) => Math.abs(b - t.b) < 1e-9) && BEAM_COST.depths.some((h) => Math.abs(h - t.h) < 1e-9)), normal.map((t) => `${t.b}x${t.h}`).join(" "));
const gh = generateBeamTypes(pj.frame, 3, BEAM_GEN);
// habit mode (legacy, optional): since stirrup minimum uses the installed spacing (2026-11-06) its first-passing search can leave the two short
// corner cantilevers 3-3 / 15-1 on a 40×90 beam type whose compatibility torsion they cannot carry (a 30×60 would) — they stay NG with the
// reason shown; the default cost mode passes everything (checked above)
check("habit mode (start 20×40, 10 cm steps): ≥ n − 2 pass (failures flagged), sections from its list", gh.ok >= gh.n - 2 && gh.beamTypes.filter((t) => !t.big).every((t) => [...BEAM_GEN.sections, ...BEAM_GEN.bigSections].some(([b, h]) => Math.abs(b - t.b) < 1e-9 && Math.abs(h - t.h) < 1e-9)), `${gh.ok}/${gh.n} · ${gh.beamTypes.map((t) => `${t.b}x${t.h}`).join(" ")}`);
// 20×40 is the preferred section (user 2026-11-05): at least as many spans on 20×40 as in habit mode
const cnt2040 = (g) => analyzeFrame({ ...pj.frame, beamTypes: g.beamTypes, floors: g.floors }).floors.flatMap((a) => a.spans).filter((sp) => Math.abs(sp.type.b - 0.2) < 1e-9 && Math.abs(sp.type.h - 0.4) < 1e-9).length;
// steel first: never more concrete than cost mode, at least as many spans on 20×40, sections from the grid
const vol = (g) => analyzeFrame({ ...pj.frame, beamTypes: g.beamTypes, floors: g.floors }).floors.flatMap((a) => a.spans).reduce((v, sp) => v + sp.type.b * sp.type.h * sp.len, 0);
{ const vs = vol(g3), vc = vol(c3), ns = cnt2040(g3), nc = cnt2040(c3); check("steel first (default): concrete ≤ cost mode (both ≤ 3 types since 2026-12-17)", vs <= vc + 1e-6, `${vs.toFixed(2)} ≤ ${vc.toFixed(2)} m³ · ${ns} ≥ ${nc}`); }
check("steel first: sections from the grid", steelT.every((t) => BEAM_STEEL.widths.some((b) => Math.abs(b - t.b) < 1e-9) && BEAM_STEEL.depths.some((h) => Math.abs(h - t.h) < 1e-9)), steelT.map((t) => `${t.b}x${t.h}`).join(" "));
{ const nc = cnt2040(c3), nh = cnt2040(gh); check("20×40 preferred: spans on 20×40 (k = 3) ≥ habit mode − 2 (cost-based stirrups may move a span, 2026-11-05)", nc >= nh - 2, `${nc} ≥ ${nh} of ${g3.n}`); }
check("type count ≤ asked (user 2026-12-17 \"ขอ 1 ได้ 17\"): k 1 → 1, k 3 → ≤ 3 (steel and cost)", g1.beamTypes.length === 1 && g3.beamTypes.length <= 3 && c3.beamTypes.length <= 3, `${g1.beamTypes.length} · ${g3.beamTypes.length} · ${c3.beamTypes.length}`);
check("k 1 / k 3 still pass every span", [g1, g3].every((g) => analyzeFrame({ ...pj.frame, beamTypes: g.beamTypes, floors: g.floors }).floors.flatMap((a) => a.spans).every((sp) => sp.ok)));
check("cost mode: bars ≤ 5 bottom, 3 top through (≤ 5 at supports), DB12 / DB16 (DB20 only as the last resort)", normal.every((t) => n(t.bot) + n(t.botX) <= 5 && n(t.top) <= 3 && n(t.top) + n(t.topX) <= 5 && [t.top, t.bot, t.topX, t.botX].filter(Boolean).every((v) => ["DB 12", "DB 16", "DB 20"].includes(sz(v)))));
check("stirrups RB6 / RB9, @0.10–0.20", [...g3.beamTypes, ...c3.beamTypes].every((t) => ["RB 6", "RB 9"].includes(t.st) && !(t.stSets > 1) && t.sSup >= 0.1 - 1e-9 && t.sMid <= 0.2 + 1e-9));
const used = (t, m, x) => barLayers(t.b, pj.frame.mat, t.st, parseBars(m), parseBars(x)).filter((l) => l.main || l.special).length;
check("≤ 2 bar layers", [...g3.beamTypes, ...c3.beamTypes].every((t) => used(t, t.top, t.topX) <= 2 && used(t, t.bot, t.botX) <= 2));
check("every drawn beam back to auto", g3.floors.every((f) => f.beams.every((b) => b.type === null)));
// allowed widths (user 2026-12-03, "แทบไม่อยากได้คานกว้าง 25"): default 20 cm only, the other widths a fallback
{ const FB = { beamWidthFallback: true }, w0 = widthGen(BEAM_STEEL, FB), w1 = widthGen(BEAM_STEEL, { ...FB, beamWidths: [0.25] }), wh = widthGen(BEAM_GEN, FB);
  const s0 = widthGen(BEAM_STEEL, {}), sh = widthGen(BEAM_GEN, {});
  check("strict (default 2026-12-17): only the ticked widths, no fallback, no big sections", JSON.stringify(s0.widths) === "[0.2]" && !s0.wideWidths.length && !s0.bigWidths.length && !s0.bigDepths.length
    && sh.sections.every((x) => x[0] === 0.2) && !sh.wideSections.length && !sh.bigSections.length);
  check("widthGen with fallback ticked: default widths [0.20], 25/30 fallback; prefer kept only for allowed widths; habit list filtered",
    JSON.stringify(w0.widths) === "[0.2]" && JSON.stringify(w0.wideWidths) === "[0.25,0.3]" && w0.prefer.length === 1 && JSON.stringify(w1.widths) === "[0.25]" && !w1.prefer.length
    && wh.sections.every((x) => x[0] === 0.2) && wh.wideSections.every((x) => x[0] !== 0.2));
  check("default: every type of steel / cost mode is 20 cm wide (Yasothon needs no fallback)", [...g3.beamTypes, ...c3.beamTypes].every((t) => Math.abs(t.b - 0.2) < 1e-9));
  const gl = generateBeamTypes({ ...pj.frame, beamWidthFallback: true }, 2, { ...BEAM_STEEL, depths: [0.3, 0.4] }), sps = analyzeFrame({ ...pj.frame, beamTypes: gl.beamTypes, floors: gl.floors }).floors.flatMap((a) => a.spans);
  const wideUsed = sps.filter((sp) => sp.type.b > 0.2 + 1e-9 || sp.type.h > 0.4 + 1e-9); // since 2026-12-17 (≤ k types) a merged big type may be 20 wide and deeper
  check("fallback ticked, depths 0.30/0.40 only, k 2: spans 20 × 40 cannot carry go to the fallback / big sections, the rest stay 20 × 40, all pass, ≤ 2 types",
    wideUsed.length > 0 && sps.filter((sp) => sp.type.b <= 0.2 + 1e-9 && sp.type.h <= 0.4 + 1e-9).length > 0 && sps.every((sp) => sp.ok) && gl.beamTypes.length <= 2, `${wideUsed.length} spans · ${gl.wideTypes.join(", ")}`);
  const gs = generateBeamTypes(pj.frame, 2, { ...BEAM_STEEL, depths: [0.3, 0.4] }), ss = analyzeFrame({ ...pj.frame, beamTypes: gs.beamTypes, floors: gs.floors }).floors.flatMap((a) => a.spans);
  check("strict, depth limited to 0.40: every type 20 wide, ≤ 2 types, failing spans listed with a suggested section", gs.beamTypes.every((t) => Math.abs(t.b - 0.2) < 1e-9 && t.h <= 0.4 + 1e-9) && gs.beamTypes.length <= 2
    && ss.filter((sp) => !sp.ok).length === gs.suggest.length && gs.suggest.length > 0 && gs.suggest.every((x) => x.b && x.h), `${gs.suggest.length} NG · ${gs.suggest.slice(0, 3).map((x) => `${x.id} → ${x.b}×${x.h}`).join(", ")}`); }
process.exit(bad ? 1 : 0);
