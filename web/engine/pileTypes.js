// Automatic pile-cap types (user 2026-12-01 "ฐานรากเสาเข็มเลือกอัตโนมัติได้เหมือนคาน"; piles S-18 / S-22 / S-26 first; the engineer types the
// number of types). Columns with a pile cap (not spread / combined, not locked by the engineer to a hand-made type) are sorted by their base
// load and split into k groups of about equal count; each group gets the cheapest cap (pile size from the list, pile count, thickness,
// width / length, bars each way) that passes EVERY column of the group (frame.js capSearch: same checks as the footing design), named F…,
// marked autoPile, and every column of the group is locked to it (frame.footPick). Hand-made types and their columns stay as they are.
import { PILE_SAFE, capSearch } from "./frame.js";

export const PILE_AUTO = ["S-18", "S-22", "S-26"];

// columns the generator works on: pile caps of the analysis, minus those the engineer locked to a type of their own
export function pileTargets(frame, res) {
  const types = frame.footTypes ?? [], pick = frame.footPick ?? {};
  return (res.footings ?? []).filter((f) => f.kind !== "spread" && f.kind !== "combined" && !f.dup && f.P > 0)
    .filter((f) => { const t = types[pick[f.stack]]; return !t || t.autoPile; })
    .map((f) => ({ f, c: (res.columns ?? []).find((x) => x.floor === 0 && x.stack === f.stack) })).filter((x) => x.c);
}

// k groups → { types, stacks: [[stack…] per type], cost, piles, ok, fails, k }
export function generatePileTypes(frame, res, k, piles = PILE_AUTO) {
  const list = pileTargets(frame, res).sort((a, b) => b.f.P - a.f.P), n = list.length;
  if (!n) return { error: "ไม่มีฐานเสาเข็มให้จัด (ฐานทั้งหมดเป็นฐานแผ่ / ฐานร่วม หรือถูกล็อคด้วย type ที่สร้างเอง)" };
  const kk = Math.max(1, Math.min(Math.round(k) || 1, n)), safe = (p) => frame.pileLoads?.[p] ?? PILE_SAFE[p] ?? 18000, util = frame.footUtil ?? 1;
  const groups = Array.from({ length: kk }, (_, g) => list.slice(Math.round((g * n) / kk), Math.round(((g + 1) * n) / kk))).filter((g) => g.length);
  const Df = frame.footing?.Df ?? 1.2, out = { types: [], stacks: [], cost: 0, piles: 0, ok: true, fails: [], k: kk };
  for (const grp of groups) {
    const dems = grp.map(({ f, c }) => ({ P: f.P, Mx: f.Mx ?? 0, My: f.My ?? 0, lv: c.lv })), Pmax = Math.max(...dems.map((d) => d.P));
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
    const a = out.types[i], b = out.types[i - 1], key = (t) => JSON.stringify([t.n, t.pile, t.t, t.w, t.len, t.bar, t.s, t.barS, t.sS]);
    if (key(a) === key(b)) { out.stacks[i - 1].push(...out.stacks[i]); out.types.splice(i, 1); out.stacks.splice(i, 1); }
  }
  return out;
}

// put a generated set into the frame: drop the old auto pile types, keep every other type (indexes remapped), lock the group columns
export function applyPileTypes(frame, gen) {
  const types = frame.footTypes ?? [], pick = frame.footPick ?? {};
  const keep = types.map((t, i) => [t, i]).filter(([t]) => !t.autoPile), map = Object.fromEntries(keep.map(([, i], j) => [i, j]));
  const used = new Set(keep.map(([t]) => t.name)), names = [];
  for (let i = 1; names.length < gen.types.length; i++) if (!used.has(`F${i}`)) names.push(`F${i}`);
  const footTypes = [...keep.map(([t]) => t), ...gen.types.map((t, g) => ({ ...t, name: names[g] }))];
  const footPick = Object.fromEntries(Object.entries(pick).filter(([, v]) => map[v] != null).map(([s, v]) => [s, map[v]]));
  gen.stacks.forEach((ss, g) => ss.forEach((s) => { footPick[s] = keep.length + g; }));
  return { footTypes, footPick };
}
