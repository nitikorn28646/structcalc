// Automatic pile-cap types (user 2026-12-01 "ฐานรากเสาเข็มเลือกอัตโนมัติได้เหมือนคาน"; piles S-18 / S-22 / S-26 first; the engineer types the
// number of types). Columns with a pile cap (not spread / combined, not locked by the engineer to a hand-made type) are sorted by their base
// load and split into k groups of about equal count; each group gets the cheapest cap (pile size from the list, pile count, thickness,
// width / length, bars each way) that passes EVERY column of the group (frame.js capSearch: same checks as the footing design), named F…,
// marked autoPile, and every column of the group is locked to it (frame.footPick). Hand-made types and their columns stay as they are.
import { PILE_SAFE, capSearch, designFooting, DEFAULT_FOOTING } from "./frame.js";
import { PILES } from "./footing.js";

export const PILE_AUTO = ["S-18", "S-22", "S-26"];

// the engineer's standard pile caps (user 2026-12-01, drawing EN-13 / EN-14 of new_block.dxf): tried first by the generator, a new type only when
// none of them passes every column of a group. 1-pile caps = basket คว่ำ (top bars = bottom bars). F4: 2 × S-18 at 0.70, 6 DB16 along the length, 11 DB12 across.
export const STD_PILE_TYPES = [
  { name: "F1", n: 1, pile: "S-18", t: 0.5, Df: 1.2, k: 3, w: 0.5, bar: "DB 12", nb: 5, barS: "DB 12", nbS: 5, cap: "down", std: true },
  { name: "F2", n: 1, pile: "S-22", t: 0.5, Df: 1.2, k: 3, w: 0.5, bar: "DB 12", nb: 5, barS: "DB 12", nbS: 5, cap: "down", std: true },
  { name: "F3", n: 1, pile: "S-26", t: 0.5, Df: 1.2, k: 3, w: 0.7, bar: "DB 12", nb: 8, barS: "DB 12", nbS: 8, cap: "down", std: true },
  { name: "F4", n: 2, pile: "S-18", t: 0.5, Df: 1.2, k: 0.7 / 0.18, w: 0.7, len: 1.4, bar: "DB 16", nb: 6, barS: "DB 12", nbS: 11, std: true }, // user 2026-12-01 option ก: 6 DB16 / 11 DB12 (drawing had 5 / 9 = below minimum steel)
  // user 2026-12-02 "เพิ่มไทป์มาตรฐาน F5 คือ 2-S22 และ F6 คือ 2-S26": spacing ≈ 3.6–3.5 D (0.80 / 0.90 m), cap = F4's layout; t and bars = the lightest that
  // pass every check incl. minimum steel (bearing aside) at 90 % of the two piles' safe load, for f'c 240 / F 0.45 AND f'c 173 / F 0.375 (law mode); the same
  // search gives F4's 6 DB16 / 11 DB12 — sizes chosen here, not from a drawing
  { name: "F5", n: 2, pile: "S-22", t: 0.5, Df: 1.2, k: 0.8 / 0.22, w: 0.8, len: 1.6, bar: "DB 16", nb: 6, barS: "DB 12", nbS: 12, std: true },
  { name: "F6", n: 2, pile: "S-26", t: 0.5, Df: 1.2, k: 0.9 / 0.26, w: 0.9, len: 1.8, bar: "DB 16", nb: 7, barS: "DB 12", nbS: 14, std: true },
];

// a standard type for a group: the first (cheapest by piles, then concrete) that passes every column; bearing under the pier is reported, not a
// reason to skip it (same rule as capSearch)
function stdFor(frame, dems, piles) {
  const fo = { ...(frame.footing ?? DEFAULT_FOOTING), soil: frame.soil, utilMax: frame.footUtil, ...(frame.pileLoads ? { pileLoads: frame.pileLoads } : {}) };
  const order = STD_PILE_TYPES.filter((t) => piles.includes(t.pile));
  const passAll = (t) => { let gov = null; for (const dm of dems) { let d; try { d = designFooting(Math.max(dm.P, 1), dm.lv, frame.mat, { ...fo, fixed: t }, dm.Mx ?? 0, dm.My ?? 0); } catch { return null; }
    // every cap check except the bearing under the pier (reported, not a reason to skip); 1-pile caps: no anchorage / perimeter (as before).
    // Explicit list (2026-12-02): a filter on keys ending in "Ok" missed AsOkL / AsOkS → a standard below minimum steel could pass when bearing failed
    const R = d?.r, need = ["pileOk", "dOk", "vOk", "vpOk", "vppOk", "AsOkL", "AsOkS", "limOk", ...(d?.n === 1 ? [] : ["perimOk", "ancOk"])];
    const ok = R && !d.error && need.every((k) => R[k] !== false);
    if (!ok) return null; gov ??= d; } return gov; };
  const cost = (d) => d.n * 3000 * ((PILES[d.pile]?.b ?? 0.18) / 0.18) ** 2 + d.r.Bx * d.r.By * (d.inp?.t ?? 0.5) * 2500;
  let best = null;
  for (const t of order) { const d = passAll(t); if (d && (!best || cost(d) < best.c)) best = { t, d, c: cost(d) }; }
  return best;
}

// columns the generator works on: pile caps of the analysis, minus those the engineer locked to a type of their own
export function pileTargets(frame, res) {
  const types = frame.footTypes ?? [], pick = frame.footPick ?? {};
  return (res.footings ?? []).filter((f) => f.kind !== "spread" && f.kind !== "combined" && !f.dup && f.P > 0)
    .filter((f) => { const t = types[pick[f.stack]]; return !t || t.autoPile; })
    .map((f) => ({ f, c: (res.columns ?? []).find((x) => x.floor === 0 && x.stack === f.stack) })).filter((x) => x.c);
}

// k groups → { types, stacks: [[stack…] per type], cost, piles, ok, fails, k }
export function generatePileTypes(frame, res, k, piles = PILE_AUTO, opt = {}) {
  const list = pileTargets(frame, res).sort((a, b) => b.f.P - a.f.P), n = list.length;
  if (!n) return { error: "ไม่มีฐานเสาเข็มให้จัด (ฐานทั้งหมดเป็นฐานแผ่ / ฐานร่วม หรือถูกล็อคด้วย type ที่สร้างเอง)" };
  const kk = Math.max(1, Math.min(Math.round(k) || 1, n)), safe = (p) => frame.pileLoads?.[p] ?? PILE_SAFE[p] ?? 18000, util = frame.footUtil ?? 1;
  const groups = Array.from({ length: kk }, (_, g) => list.slice(Math.round((g * n) / kk), Math.round(((g + 1) * n) / kk))).filter((g) => g.length);
  const Df = frame.footing?.Df ?? 1.2, out = { types: [], stacks: [], cost: 0, piles: 0, ok: true, fails: [], k: kk };
  for (const grp of groups) {
    const dems = grp.map(({ f, c }) => ({ P: f.P, Mx: f.Mx ?? 0, My: f.My ?? 0, lv: c.lv })), Pmax = Math.max(...dems.map((d) => d.P));
    const st = opt.std === false ? null : stdFor(frame, dems, piles);
    if (st) { out.types.push({ ...st.t, autoPile: true }); out.stacks.push(grp.map((x) => x.f.stack)); out.cost += st.c * grp.length; out.piles += st.t.n * grp.length; out.nStd = (out.nStd ?? 0) + 1; continue; }
    let best = null;
    for (const pile of piles) {
      const n0 = Math.max(1, Math.ceil(Pmax / (safe(pile) * util) - 1e-9)); // fewer piles cannot carry the column load alone (cap weight comes on top)
      const o = capSearch(frame, dems, { pile, Df, k: 3, n: n0 });
      if (o?.type && (!best || o.cost < best.cost)) best = o;
    }
    if (!best) { out.ok = false; out.fails.push(...grp.map((x) => x.f.stack)); continue; }
    out.types.push({ ...best.type, autoPile: true, note: best.note || undefined });
    out.stacks.push(grp.map((x) => x.f.stack));
    out.cost += best.cost * grp.length; out.piles += best.type.n * grp.length;
  }
  // same cap twice (neighbouring groups landing on one design) → one type
  for (let i = out.types.length - 1; i > 0; i--) {
    const a = out.types[i], b = out.types[i - 1], key = (t) => JSON.stringify([t.name ?? null, t.n, t.pile, t.t, t.w, t.len, t.bar, t.s, t.nb, t.barS, t.sS, t.nbS]);
    if (key(a) === key(b)) { out.stacks[i - 1].push(...out.stacks[i]); out.types.splice(i, 1); out.stacks.splice(i, 1); }
  }
  return out;
}

// put a generated set into the frame: drop the old auto pile types, keep every other type (indexes remapped), lock the group columns
export function applyPileTypes(frame, gen) {
  const types = frame.footTypes ?? [], pick = frame.footPick ?? {};
  const keep = types.map((t, i) => [t, i]).filter(([t]) => !t.autoPile), map = Object.fromEntries(keep.map(([, i], j) => [i, j]));
  // generated types listed and named lightest first F1, F2 … (like the standards; names of kept types skipped);
  // a standard type remembers its own name in stdName
  const gt = [...gen.types].reverse(), gs = [...gen.stacks].reverse();
  const used = new Set(keep.map(([t]) => t.name)), names = [];
  for (let i = 1, g = 0; g < gt.length; g++) { while (used.has(`F${i}`)) i++; names[g] = `F${i}`; used.add(names[g]); }
  const footTypes = [...keep.map(([t]) => t), ...gt.map((t, g) => ({ ...t, name: names[g], ...(t.std ? { stdName: t.stdName ?? t.name } : {}) }))];
  const footPick = Object.fromEntries(Object.entries(pick).filter(([, v]) => map[v] != null).map(([s, v]) => [s, map[v]]));
  gs.forEach((ss, g) => ss.forEach((s) => { footPick[s] = keep.length + g; }));
  return { footTypes, footPick };
}
