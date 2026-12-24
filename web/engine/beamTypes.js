// Automatic beam types, one more per press (user 2026-11-03: "like the spread-footing auto types", economy first):
// every span gets the cheapest section that passes all its checks with its design forces; spans are sorted by that cost and
// split into k groups of about equal count; each group's type = the cheapest section passing every span of the group.
// Names B1, B2, … by size (b × h, then steel); types no span uses are dropped. Cantilever spans are not a group of their own: they use the type whose support bars suffice,
// shown as <name>A (B1A = B1 with its top bars run the whole cantilever — floor.js span.detail).
// Limits (user): b ≥ 0.20 m, h ≤ 0.80 m, sizes in whole 10 cm, at most 2 bar layers. Cost per metre: concrete 2,500 ฿/m³, steel 28 ฿/kg,
// formwork 350 ฿/m² (b + 2h) — only the ranking matters.
import { BARS } from "./tables.js";
import { barLayers, parseBars, robustSpan } from "./floor.js";
import { checkEnv } from "./frame.js";

// the designer's habit (user 2026-11-04): start at 20×40 (easy to build), add DB12 bars up to 5 bottom / 3 top, then DB16 up to
// 5 bottom / 3 top, only then a bigger section — and so on. Stirrups RB6 @0.20 → @0.15 → @0.10, then RB9 @0.20 → @0.15 → @0.10; when
// shear is still too high, a bigger section. The first section in this order that passes is taken (not the cheapest of all).
export const BEAM_GEN = { sections: [[0.2, 0.4], [0.2, 0.5], [0.2, 0.6], [0.3, 0.6], [0.3, 0.7], [0.3, 0.8]],
  bigSections: [[0.4, 0.8], [0.4, 0.9], [0.4, 1.0]], // only for spans nothing above carries (flagged "ใหญ่พิเศษ")
  bars: ["DB 12", "DB 16"], maxBot: 5, maxTop: 3,
  stirrups: [["RB 6", 1], ["RB 9", 1]],
  sMax: 0.2, sMin: 0.1, ds: 0.05, maxLayers: 2, price: { conc: 2500, steel: 28, form: 350 } };

const kgm = (s) => { const x = parseBars(s); return x ? (x.n * BARS[x.bar].A * 7850) / 1e4 : 0; }; // kg per metre of bars
// rough steel per metre of beam: through bars full length, extra top bars ~ L/2 (two quarters), extra bottom bars 3/5,
// stirrups (perimeter × area) at the mean spacing
export function beamCost(t, g = BEAM_GEN) {
  const stA = (BARS[t.st]?.A ?? (t.st === "RB 6" ? 0.28 : t.st === "DB 10" ? 0.79 : 0.64)) * (t.stSets ?? 1), per = 2 * (t.b + t.h) - 0.16;
  const st = ((stA * 7850) / 1e4) * per * (1 / t.sSup + 1 / t.sMid) / 2;
  const steel = kgm(t.top) + kgm(t.bot) + 0.5 * kgm(t.topX) + 0.6 * kgm(t.botX) + st;
  return t.b * t.h * g.price.conc + steel * g.price.steel + (t.b + 2 * t.h) * g.price.form;
}
const bars = (n, bar) => (n > 0 ? `${n}-${bar.replace(" ", "")}` : "");
const fitsLayers = (t, mat, g) => {
  const lay = (m, x) => barLayers(t.b, mat, t.st, parseBars(m), parseBars(x)), used = (L) => L.filter((l) => l.main || l.special).length;
  const T = lay(t.top, t.topX), B = lay(t.bot, t.botX), Tm = lay(t.top), Bm = lay(t.bot, t.botX ? null : undefined);
  // never a single bar alone in an upper layer (cannot be tied): such a bar count is skipped (user 2026-11-04)
  return used(T) <= g.maxLayers && used(B) <= g.maxLayers && !T.odd && !B.odd && !Tm.odd && !lay(t.bot).odd;
};

// cheapest type of one b × h × bar size that passes every span in `sps` (null if none): bars and stirrups grown from the minimum
// start: grow an existing type instead of the minimum (repair after a re-analysis)
export function designBH(sps, b, h, bar, mat, g, start = null) {
  const t = { name: "", b, h, top: bars(2, bar), bot: bars(2, bar), topX: "", botX: "", st: g.stirrups[0][0], stSets: g.stirrups[0][1], sSup: g.sMax, sMid: g.sMax };
  const cnt = (x) => parseBars(x)?.n ?? 0;
  let nT = 2, nB = 2, xT = 0, xB = 0, si = 0;
  if (start) {
    nT = Math.max(2, cnt(start.top)); nB = Math.max(2, cnt(start.bot)); xT = cnt(start.topX); xB = cnt(start.botX);
    si = Math.max(0, g.stirrups.findIndex(([st, n]) => st === start.st && n === (start.stSets ?? 1)));
    Object.assign(t, { sSup: start.sSup, sMid: start.sMid });
  }
  for (let it = 0; it < 40; it++) {
    // ACI 318-11 12.11.1: at least 1/3 of the bottom bars run into the support → extras beyond twice the through bars become through bars
    while (3 * nB < nB + xB) { nB++; xB--; }
    Object.assign(t, { top: bars(nT, bar), bot: bars(nB, bar), topX: bars(xT, bar), botX: bars(xB, bar), st: g.stirrups[si][0], stSets: g.stirrups[si][1] });
    // bar count limits of this size (user: bottom 5, top 3): bottom bars in all; top = the bars running through, extra top bars at the
    // supports may bring the top up to the bottom limit — then the next bar size, then the next section
    if (nB + xB > (g.maxBot ?? 99) || nT > (g.maxTop ?? 99) || nT + xT > (g.maxBot ?? 99)) return null;
    if (!fitsLayers(t, mat, g)) {
      // steel first (user 2026-12-17): a bar left alone in an upper layer (e.g. 3 through + 1 extra in b 0.20) — one more extra bar of
      // the same size on that face makes it a pair (steel only grows) before giving up on this section
      // [extra top, extra bottom, through top, through bottom]: one more extra bar, or — when the THROUGH bars themselves leave one bar
      // alone (3 through in b 0.20 with 2 per layer, e.g. after a torsion step) — one more through bar (2 + 2) (user 2026-12-24: a porch
      // beam went 20×50 → 20×60 although 20×50 with RB9 @0.10 passes; more steel before a deeper section)
      const FIX = [[1, 0, 0, 0], [0, 1, 0, 0], [1, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1], [0, 0, 1, 1], [1, 0, 0, 1], [0, 1, 1, 0]];
      const fix = g.mode === "steel" ? FIX.find(([a, c, d, e]) => fitsLayers({ ...t, top: bars(nT + d, bar), bot: bars(nB + e, bar), topX: bars(xT + a, bar), botX: bars(xB + c, bar) }, mat, g)) : null;
      if (!fix) return null;
      xT += fix[0]; xB += fix[1]; nT += fix[2]; nB += fix[3]; Object.assign(t, { top: bars(nT, bar), bot: bars(nB, bar), topX: bars(xT, bar), botX: bars(xB, bar) });
      if (nB + xB > (g.maxBot ?? 99) || nT + xT > (g.maxBot ?? 99)) return null;
    }
    const cs = sps.map((sp) => checkEnv(t, robustSpan(sp), mat));
    if (cs.every((c) => c.ok)) return { ...t };
    let grew = false; const n0 = [nT, nB, xT, xB];
    for (const c of cs.filter((x) => !x.ok)) {
      if (c.defl?.ok === false && g.mode === "steel" && !c.error) { xB++; if (c.sup) xT++; grew = true; continue; } // steel first: more bars stiffen the cracked section (Branson)
      if (c.error || c.defl?.ok === false || c.mid?.minDepthOk === false || c.sup?.minDepthOk === false) return null; // needs another b × h
      const m = c.mid, s = c.sup;
      // a bar running through serves both sections (user 2026-12-17, span 9-2: mid-span needed bottom tension AND the support needed
      // bottom compression → one more THROUGH bar, not an extra that stops before the support): when both faces ask, grow the through bars
      const midBot = m && (m.botOk === false || m.doublyCheck !== "OK" || m.AsMinOk === false), supBot = s && s.topOk === false;
      const supTop = s && (s.botOk === false || (s.doublyCheck && s.doublyCheck !== "OK") || s.AsMinOk === false), midTop = m && m.topOk === false;
      if (g.mode === "steel" && midBot && supBot) { nB++; grew = true; } else { if (midBot) { xB++; grew = true; } if (supBot) { nB++; grew = true; } } // As,min too: more bars, not a bigger size
      if (g.mode === "steel" && midTop && supTop) { nT++; grew = true; } else { if (midTop) { nT++; grew = true; } if (supTop) { xT++; grew = true; } }
      if ([m, s].some((r) => r && (r.compBarsOk === false || r.barsFit === false))) return null; // needs another b × h (audit F1 / F5)
      for (const r of [m, s]) if (r?.torsionAciOk === false && r.torsionAci.extraFace > 0 && (typeof r.reqBot !== "number" || r.provBot < r.reqBot + r.torsionAci.extraFace || r.provTop < r.reqTop + r.torsionAci.extraFace)) { if (r === m) { xB++; nT++; } else { xT++; nB++; } grew = true; } // torsion longitudinal bars
      if (m?.stressOk === false) { xB++; if (g.mode === "steel") nT++; grew = true; } // steel first: compression bars lower the concrete stress
      if (s?.stressOk === false) { xT++; if (g.mode === "steel") nB++; grew = true; }
      if (g.mode === "steel" && [m, s].some((r) => r && r.doublyCheck && r.doublyCheck !== "OK")) { if (m && m.doublyCheck && m.doublyCheck !== "OK") nT++; if (s && s.doublyCheck && s.doublyCheck !== "OK") nB++; }
      for (const [r, k] of [[s, "sSup"], [m, "sMid"]]) if (r && (r.stirrup === "CHECK_SPACING" || r.AminOk === false || r.vOk === false || r.minShearOk === false || (r.torsionAciOk === false && t[k] > Math.min(r.torsionAci.sReq, r.torsionAci.sTor) + 1e-9))) {
        if (r.vOk === false || r.VpOk === false) return null; // shear / torsion stress beyond the section: deeper or wider
        if (t[k] - g.ds >= g.sMin - 1e-9) t[k] = +(t[k] - g.ds).toFixed(3); else if (si + 1 < g.stirrups.length) { si++; t.sSup = t.sMid = g.sMax; } else return null;
        grew = true;
      }
      if (c.mid && c.mid.VpOk === false || c.sup?.VpOk === false) return null;
    }
    if (!grew) return null;
    if (g.mode === "steel") [nT, nB, xT, xB] = [nT, nB, xT, xB].map((v, i) => Math.min(v, n0[i] + 1)); // one bar per face and step: the layers fill up gradually
    if (g.mode !== "steel" && Math.max(nT, nB) > 4) { nT = Math.min(nT, 4); nB = Math.min(nB, 4); } // through bars: keep them few, extras do the rest
  }
  return null;
}
// the cheapest version of type t that still passes `sps`: stirrups from RB6 up with the widest spacing that passes (support and
// mid-span apart), then extra / through bars removed one at a time while everything passes
function trimType(t, sps, mat, g) {
  const ok = (x) => sps.every((sp) => checkEnv(x, robustSpan(sp), mat).ok);
  const steps = []; for (let v = g.sMax; v >= g.sMin - 1e-9; v = +(v - g.ds).toFixed(3)) steps.push(v);
  let best = { ...t };
  for (const [st, n] of g.stirrups) {
    const x = { ...best, st, stSets: n };
    const sSup = steps.find((v) => ok({ ...x, sSup: v, sMid: g.sMin })), sMid = sSup !== undefined ? steps.find((v) => ok({ ...x, sSup, sMid: v })) : undefined;
    if (sSup === undefined || sMid === undefined) continue;
    const cand = { ...x, sSup: Math.min(sSup, sMid), sMid }; // support stirrups never wider than mid-span (both are checked with the support V; user 2026-12-04 B7 @0.20 / @0.15)
    if (beamCost(cand, g) < beamCost(best, g) - 1e-6 || !ok(best)) best = cand;
    break; // the first (smallest) stirrup that works: RB6 before RB9 before two sets (user)
  }
  const cnt = (v) => parseBars(v)?.n ?? 0, bar = (v) => parseBars(v)?.bar;
  for (const k of ["topX", "botX", "top", "bot"]) {
    for (;;) {
      const n = cnt(best[k]), min = k === "top" || k === "bot" ? 2 : 0;
      if (n <= min) break;
      const cand = { ...best, [k]: n - 1 > 0 ? `${n - 1}-${bar(best[k]).replace(" ", "")}` : "" };
      if (!ok(cand)) break;
      best = cand;
    }
  }
  if (best.stSets === 1) delete best.stSets;
  return best;
}

// cost mode (audit 2026-11-05, user: "Minimize Total Beam Cost"): every b × h of widths × depths (5 cm steps) is tried with its cheapest
// bar arrangement and the cheapest passing one is kept; sections are tried in order of their concrete + formwork cost and the search
// stops when that alone exceeds the best total found. "habit" = the designer's order, first passing (BEAM_GEN.sections, user 2026-11-04).
export const BEAM_COST = { ...BEAM_GEN, mode: "cost", prefer: [[0.2, 0.4]], widths: [0.2, 0.25, 0.3], depths: [0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8],
  bigWidths: [0.4], bigDepths: [0.85, 0.9, 0.95, 1.0] };
const costSections = (g) => g.widths.flatMap((b) => g.depths.map((h) => [b, h])).sort((x, y) => (x[0] * x[1] * g.price.conc + (x[0] + 2 * x[1]) * g.price.form) - (y[0] * y[1] * g.price.conc + (y[0] + 2 * y[1]) * g.price.form));
// steel first (default, user 2026-11-06: "between more steel and a bigger beam I choose more steel"): sections from the smallest
// (20×40 first, then by b·h, depths in whole 10 cm, 5 cm only when none passes), bars DB12 → DB16 → DB20 up to 2 layers (no 5-bar cap),
// deflection answered with bars too; the first section that passes is kept (its cheapest bars), never a bigger one for less steel
export const BEAM_STEEL = { ...BEAM_COST, mode: "steel", bars: ["DB 12", "DB 16", "DB 20"], maxBot: null, maxTop: null }; // bar counts limited by the 2 layers only
const optMode = (g) => g.mode === "cost" || g.mode === "steel";
// allowed beam widths (user 2026-12-03: "ผมแทบจะไม่อยากได้คานกว้าง 25"): frame.beamWidths (default [0.20]); the other widths of the
// list are a FALLBACK only — tried for spans no allowed width carries up to the normal depth limit (then the big sections), flagged wide
export const ALL_WIDTHS = [0.2, 0.25, 0.3];
export const allowedWidths = (frame) => { const w = (frame?.beamWidths ?? []).filter((x) => x > 0); return w.length ? [...new Set(w)].sort((a, b) => a - b) : [0.2]; };
// depth limit (user 2026-12-17: "ไม่อยากให้คานลึกเกิน 50"): frame.beamMaxH (m, null = no limit) — every section list of the generator
// (normal, fallback widths, big sections) keeps only depths ≤ the limit; spans nothing within it carries stay failing (shown as such)
export const maxDepth = (frame) => { const v = Number(frame?.beamMaxH); return v > 0 ? v : null; };
function depthCap(g, hm) {
  if (!hm) return g;
  const okH = (h) => h <= hm + 1e-9, okS = (x) => okH(x[1]);
  const depths = g.depths ? g.depths.filter(okH) : g.depths;
  return { ...g, maxH: hm, ...(g.depths ? { depths: depths.length ? depths : [hm] } : {}), ...(g.bigDepths ? { bigDepths: g.bigDepths.filter(okH) } : {}),
    ...(g.prefer ? { prefer: g.prefer.filter(okS) } : {}), ...(g.sections ? { sections: g.sections.filter(okS) } : {}), ...(g.bigSections ? { bigSections: g.bigSections.filter(okS) } : {}) };
}
export function widthGen(g0, frame) {
  const g = depthCap(g0, maxDepth(frame));
  const allow = allowedWidths(frame), inA = (b) => allow.some((x) => Math.abs(x - b) < 1e-9);
  // strict (user 2026-12-17 "ไม่ได้ติ๊ก 30 ทำไมได้ 30×50, 40×50"): only the ticked widths, never the big sections, unless the engineer
  // ticks "ใช้กว้างอื่นได้ถ้าไม่ผ่าน" (frame.beamWidthFallback) — spans nothing within the limits carries stay NG with a suggestion
  if (frame?.beamWidthFallback !== true) {
    if (optMode(g)) return { ...g, widths: [...new Set([...g.widths, ...ALL_WIDTHS])].sort((a, b) => a - b).filter(inA), wideWidths: [], bigWidths: [], bigDepths: [], strict: true,
      prefer: (g.prefer ?? []).filter((p) => inA(p[0])) };
    return { ...g, sections: g.sections.filter((x) => inA(x[0])), wideSections: [], bigSections: [], strict: true };
  }
  if (optMode(g)) { const ws = [...new Set([...g.widths, ...ALL_WIDTHS])].sort((a, b) => a - b);
    return { ...g, widths: ws.filter(inA), wideWidths: ws.filter((b) => !inA(b)), prefer: (g.prefer ?? []).filter((p) => inA(p[0])) }; }
  return { ...g, sections: g.sections.filter((x) => inA(x[0])), wideSections: g.sections.filter((x) => !inA(x[0])) };
}
export const wideGen = (g) => (optMode(g) ? { ...g, widths: [...g.widths, ...(g.wideWidths ?? [])].sort((a, b) => a - b), wideWidths: [] } : { ...g, sections: [...g.sections, ...(g.wideSections ?? [])], wideSections: [] });
const hasWide = (g) => (optMode(g) ? g.wideWidths?.length : g.wideSections?.length) > 0;
export const bigGen = (g) => (optMode(g) ? { ...g, widths: [...g.widths, ...(g.wideWidths ?? []), ...(g.bigWidths ?? [])], depths: [...g.depths, ...(g.bigDepths ?? [])] } : { ...g, sections: [...g.sections, ...(g.wideSections ?? []), ...(g.bigSections ?? [])] });
// the first section × bar size in the designer's order that passes every span in sps (BEAM_GEN.sections, then bars DB12 → DB16)
export function designGroup(sps, mat, g = BEAM_GEN) {
  if (g.mode === "steel") {
    const area = (x) => x[0] * x[1], first = (secs) => { for (const [b, h] of secs) { let best = null;
        for (const bar of g.bars) { const t = designBH(sps, b, h, bar, mat, g); if (t) { const c = beamCost(t, g); if (!best || c < best.cost - 1e-6) best = { t, cost: c }; } }
        if (best) return best; } return null; };
    const all = g.widths.flatMap((b) => g.depths.map((h) => [b, h])).sort((x, y) => area(x) - area(y) || y[1] - x[1]);
    const pref = g.prefer ?? [], p = first(pref); if (p) return p;
    const a0 = pref.length ? Math.max(...pref.map(area)) : 0, rest = all.filter((x) => area(x) >= a0 - 1e-9 && !pref.some((q) => q[0] === x[0] && q[1] === x[1]));
    const whole = (h) => Math.abs(Math.round(h * 10) - h * 10) < 1e-9;
    return first(rest.filter((x) => whole(x[1]))) ?? first(rest.filter((x) => !whole(x[1]))) ?? first(all.filter((x) => area(x) < a0));
  }
  if (g.mode === "cost") {
    const cheapest = (gg) => { let best = null;
      for (const [b, h] of costSections(gg)) {
        if (best && b * h * gg.price.conc + (b + 2 * h) * gg.price.form >= best.cost) break; // concrete + formwork alone already dearer
        for (const bar of gg.bars) { const t = designBH(sps, b, h, bar, mat, gg); if (t) { const c = beamCost(t, gg); if (!best || c < best.cost - 1e-6) best = { t, cost: c }; } }
      }
      return best; };
    // user 2026-11-05: 20×40 first (cheapest bars that pass); if it does not carry the spans, the cheapest section with depths in whole
    // 10 cm (30, 40, … 80); 5 cm depths only when none of those passes
    for (const [b, h] of g.prefer ?? []) { const p = cheapest({ ...g, widths: [b], depths: [h] }); if (p) return p; }
    return cheapest({ ...g, depths: g.depths.filter((h) => Math.abs(Math.round(h * 10) - h * 10) < 1e-9) }) ?? cheapest(g);
  }
  for (const [b, h] of g.sections) for (const bar of g.bars) {
    const t = designBH(sps, b, h, bar, mat, g);
    if (t) return { t, cost: beamCost(t, g) };
  }
  return null;
}

// res = analyzeFrame result (span design forces in place); k = number of types wanted → { types, groups, unmatched }
export function autoBeamTypes(res, mat, k, g = BEAM_GEN, env = null) {
  // env: Map "floor|span" → largest design forces seen in earlier passes (the forces move with the types: keep the largest)
  const spans = res.floors.flatMap((an, f) => an.spans.map((sp) => {
    const e = env?.get(`${f}|${sp.id}`), x = { ...sp, vDone: true };
    if (e) for (const k2 of ["Mpos", "Mneg", "V", "Mt"]) x[k2] = Math.max(x[k2] ?? 0, e[k2] ?? 0);
    env?.set(`${f}|${sp.id}`, { Mpos: x.Mpos, Mneg: x.Mneg, V: x.V, Mt: x.Mt ?? 0 });
    return x;
  }));
  // the cheapest own section of each span (sort key); a span that nothing within the limits can carry stays unmatched
  const own = spans.map((sp) => ({ sp, d: designGroup([sp], mat, g) }));
  // spans that nothing within the limits carries (e.g. a transfer girder): extended limits for those spans only (user 2026-11-03:
  // b up to 0.40, h up to 1.00 m), one type for all of them if one passes, else one each — flagged big ("คานใหญ่พิเศษ")
  const gBig = bigGen(g); // same rules, larger sections only
  const over = own.filter((o) => !o.d), bigTypes = [], bigIds = [];
  const wideIds = [];
  // allowed widths first; a span none of them carries up to the normal depths tries the other widths (fallback, flagged wide), then the big sections
  for (const [gx, flag] of [...(hasWide(g) ? [[wideGen(g), "wide"]] : []), ...(g.strict ? [] : [[gBig, "big"]])]) {
    const left = over.filter((o) => !bigIds.includes(o.sp.id)); if (!left.length) break;
    const all = designGroup(left.map((o) => o.sp), mat, gx);
    const ds = all ? [{ d: all, ids: left.map((o) => o.sp.id) }] : left.map((o) => ({ d: designGroup([o.sp], mat, gx), ids: [o.sp.id] }));
    for (const x of ds) if (x.d) { bigTypes.push({ ...x.d.t, cost: x.d.cost, [flag]: true }); bigIds.push(...x.ids); if (flag === "wide") wideIds.push(...x.ids); }
  }
  const unmatched = over.map((o) => o.sp.id).filter((id) => !bigIds.includes(id));
  const list = own.filter((o) => o.d).sort((a, b) => a.d.cost - b.d.cost);
  const n = Math.max(1, Math.min(k, list.length)), types = [];
  // group boundaries: equal counts (habit) or, in cost mode, the partition of the cost-sorted list into n contiguous groups that minimises
  // Σ (cost per metre of the group's heaviest own design × the group's length) — dynamic programming (audit 2026-11-05: equal counts put
  // spans needing 20×50 into the 20×70 of the worst span of their third)
  let cuts = Array.from({ length: n + 1 }, (_, i) => Math.round((i * list.length) / n));
  if (optMode(g) && n > 1) {
    const N = list.length, len = list.map((o) => o.sp.len), pre = [0]; len.forEach((v) => pre.push(pre[pre.length - 1] + v));
    const c = (i, j) => list[j - 1].d.cost * (pre[j] - pre[i]); // items i..j−1, the last is the dearest
    const F = Array.from({ length: n + 1 }, () => new Array(N + 1).fill(Infinity)), P = Array.from({ length: n + 1 }, () => new Array(N + 1).fill(0)); F[0][0] = 0;
    for (let m = 1; m <= n; m++) for (let j = m; j <= N; j++) for (let i = m - 1; i < j; i++) { const v = F[m - 1][i] + c(i, j); if (v < F[m][j]) { F[m][j] = v; P[m][j] = i; } }
    cuts = [N]; for (let m = n, j = N; m > 0; m--) { j = P[m][j]; cuts.unshift(j); }
  }
  for (let i = 0; i < n; i++) {
    const grp = list.slice(cuts[i], cuts[i + 1]);
    if (!grp.length) continue;
    // no common type for the whole group → split it in two (cost order) until every part has one (was: the dearest span's own design for
    // all of them, which failed for many spans and made the repair add types — 12 types for k = 1, audit 2026-11-05)
    const split = (gr) => { const d = designGroup(gr.map((o) => o.sp), mat, g); if (d) return [{ d, n: gr.length }]; if (gr.length === 1) return [{ d: gr[0].d, n: 1 }];
      const m = Math.ceil(gr.length / 2); return [...split(gr.slice(0, m)), ...split(gr.slice(m))]; };
    const parts = optMode(g) ? split(grp) : [{ d: designGroup(grp.map((o) => o.sp), mat, g) ?? grp[grp.length - 1].d, n: grp.length }]; // habit: as before
    for (const { d, n: cnt } of parts) types.push({ ...d.t, cost: d.cost, count: cnt });
  }
  types.push(...bigTypes);
  // identical types merged, cheapest first, named B1, B2, …
  const uniq = [...new Map(types.map((t) => [`${t.b}|${t.h}|${t.top}|${t.bot}|${t.topX}|${t.botX}|${t.st}|${t.stSets}|${t.sSup}|${t.sMid}`, t])).values()].sort((a, b) => a.cost - b.cost);
  return { types: uniq.map((t, i) => ({ name: `B${i + 1}`, b: t.b, h: t.h, top: t.top, bot: t.bot, topX: t.topX, botX: t.botX, st: t.st, ...(t.stSets > 1 ? { stSets: t.stSets } : {}), sSup: Math.min(t.sSup, t.sMid), sMid: t.sMid, auto: true, ...(t.big ? { big: true } : {}), ...(t.wide ? { wide: true } : {}) })), unmatched, big: bigIds.filter((id) => !wideIds.includes(id)), wide: wideIds };
}

// One press of the button: k types for the whole project. The design forces depend on the types (self weight, stiffness of the
// 3D frame), so the types are re-derived from a fresh analysis up to 4 times; the set with the most passing spans, then the
// lowest cost, is kept. All drawn beams go back to "auto" (the analysis then takes the cheapest passing type per beam).
import { analyzeFrame } from "./frame.js";
export function generateBeamTypes(frame, k, g0 = null) {
  const g = widthGen(g0 ?? (frame.beamAutoMode === "habit" ? BEAM_GEN : frame.beamAutoMode === "cost" ? BEAM_COST : BEAM_STEEL), frame); // default: steel first; widths = frame.beamWidths
  let f = { ...frame, floors: frame.floors.map((fl) => ({ ...fl, beams: (fl.beams ?? []).map((b) => ({ ...b, type: null })) })) };
  let r = analyzeFrame(f), best = null;
  const env = new Map();
  const score = (rr) => { const sp = rr.floors.flatMap((a) => a.spans); return { ok: sp.filter((s) => s.ok).length, n: sp.length, cost: sp.reduce((s, x) => s + beamCost(x.type, g) * x.len, 0) }; };
  for (let pass = 0; pass < 5; pass++) {
    const out = autoBeamTypes(r, f.mat, k, g, env);
    if (!out.types.length) break;
    f = { ...f, beamTypes: out.types }; r = analyzeFrame(f);
    const s = score(r);
    if (!best || s.ok > best.s.ok || (s.ok === best.s.ok && s.cost < best.s.cost)) best = { types: out.types, s, unmatched: out.unmatched, big: out.big, wide: out.wide };
    if (s.ok === s.n) break;
  }
  // repair: the spans still failing get their own type grown in place (stirrups closer / RB6 → RB9 → 2 sets, more bars) — the
  // types hardly change the stiffness then, so this settles in a pass or two
  if (best && best.s.ok < best.s.n) {
    let types = best.types.map((t) => ({ ...t }));
    for (let pass = 0; pass < 3; pass++) {
      f = { ...f, beamTypes: types }; r = analyzeFrame(f);
      const fail = r.floors.flatMap((a) => a.spans).filter((sp) => !sp.ok);
      if (!fail.length) break;
      for (const [ti, sps] of [...new Set(fail.map((sp) => sp.typeIdx))].map((ti) => [ti, fail.filter((sp) => sp.typeIdx === ti)])) {
        const t = types[ti], bar = parseBars(t.top)?.bar ?? "DB 12", grown = designBH(sps.map((sp) => ({ ...sp, vDone: true })), t.b, t.h, bar, f.mat, g, t);
        if (grown) types[ti] = { ...t, ...grown, name: t.name };
        else { const gR = { ...bigGen(g), bars: [...new Set([...g.bars, "DB 20"])] }; // last resort only: DB20 (user habit DB12 → DB16 → DB20) and the big sections
          if (types.length >= k + 2) { // enough types already (user: few sections in a building): this type grows for all the spans using it
            const mine = r.floors.flatMap((a) => a.spans).filter((sp) => sp.typeIdx === ti).map((sp) => ({ ...sp, vDone: true }));
            const dm = designGroup(mine, f.mat, { ...g, bars: gR.bars }) ?? (hasWide(g) ? designGroup(mine, f.mat, { ...wideGen(g), bars: gR.bars }) : null) ?? designGroup(mine, f.mat, gR);
            if (dm) types[ti] = { ...dm.t, name: t.name, auto: true }; continue; }
          // allowed widths first (with DB20), then the fallback widths, then the big sections (user 2026-12-03: no 25 wide while 20 can do it)
          const tiers = [{ ...g, bars: gR.bars }, ...(hasWide(g) ? [{ ...wideGen(g), bars: gR.bars }] : []), gR], xs = sps.map((sp) => ({ ...sp, vDone: true }));
          let ds = null; for (const gt of tiers) { const dg = designGroup(xs, f.mat, gt); if (dg) { ds = [dg]; break; } }
          if (!ds) ds = xs.map((x) => { for (const gt of tiers) { const d = designGroup([x], f.mat, gt); if (d) return d; } return null; });
          for (const d of ds.filter(Boolean))
            if (!types.some((x) => JSON.stringify({ ...x, name: "", auto: true }) === JSON.stringify({ ...d.t, name: "", auto: true }))) types.push({ ...d.t, name: `B${types.length + 1}`, auto: true }); } // nothing in this b × h: an own type for these spans (auto beams take it)
      }
    }
    f = { ...f, beamTypes: types }; r = analyzeFrame(f);
    const s = score(r);
    if (s.ok > best.s.ok || (s.ok === best.s.ok && s.cost < best.s.cost)) best = { ...best, types, s };
  }
  // trim (user 2026-11-03: "B3 got RB9 but RB6 passes"): a type was sized for its whole group and for the largest forces of all
  // passes, but in the end only some spans use it — take each type down to what the spans really using it need (stirrups RB6
  // first and the widest spacing, then fewer bars), confirm with a fresh analysis, undo a type whose spans no longer pass
  if (best) {
    let types = best.types.map((t) => ({ ...t }));
    for (let pass = 0; pass < 2; pass++) {
      f = { ...f, beamTypes: types }; r = analyzeFrame(f);
      const sps = r.floors.flatMap((a) => a.spans).map((sp) => ({ ...sp, vDone: true }));
      const trimmed = types.map((t, ti) => { const mine = sps.filter((sp) => sp.typeIdx === ti); return mine.length && mine.every((sp) => sp.ok) ? trimType(t, mine, f.mat, g) : t; });
      f = { ...f, beamTypes: trimmed }; const r2 = analyzeFrame(f);
      const bad = new Set(r2.floors.flatMap((a) => a.spans).filter((sp) => !sp.ok).map((sp) => sp.typeIdx));
      const okNow = r.floors.flatMap((a) => a.spans).filter((sp) => sp.ok).length;
      types = trimmed.map((t, ti) => (bad.has(ti) ? types[ti] : t));
      if (!bad.size && okNow === best.s.ok) { r = r2; break; }
    }
    f = { ...f, beamTypes: types }; r = analyzeFrame(f);
    const s = score(r);
    if (s.ok >= best.s.ok) best = { ...best, types, s };
  }
  if (!best) return null;
  // types no span uses are dropped; the rest named by size (user 2026-11-03): b × h, then depth, then steel → B1, B2, …
  // (all beams are "auto": the analysis picks by section and steel, so the order and the names do not change the result)
  f = { ...f, beamTypes: best.types }; r = analyzeFrame(f);
  const used = new Set(r.floors.flatMap((a) => a.spans).map((sp) => sp.typeIdx));
  const area = (x) => { const b = parseBars(x); return b ? b.n * BARS[b.bar].A : 0; }, steel = (t) => area(t.top) + area(t.bot) + area(t.topX) + area(t.botX);
  const types = best.types.filter((_, i) => used.has(i)).sort((a, b) => a.b * a.h - b.b * b.h || a.h - b.h || steel(a) - steel(b) || beamCost(a, g) - beamCost(b, g))
    .map((t, i) => ({ ...t, name: `B${i + 1}` }));
  let pr = pruneUnusedTypes({ ...f, beamTypes: types });
  // final repair (2026-11-06): the last re-analysis (types renamed / pruned, self weight settled) can tip a span over — grow the type of every
  // span still failing in place (stirrups closer / RB6 → RB9 → 2 sets, more bars), then prune again; at most 2 rounds
  for (let pass = 0; pass < 2; pass++) {
    const rr = pr.res ?? analyzeFrame({ ...f, beamTypes: pr.beamTypes, floors: pr.floors }), fail = rr.floors.flatMap((a) => a.spans).filter((sp) => !sp.ok);
    if (!fail.length) break;
    const tt = pr.beamTypes.map((t) => ({ ...t })); let grew = false;
    for (const ti of new Set(fail.map((sp) => sp.typeIdx))) {
      const t = tt[ti]; if (!t) continue;
      const mine = rr.floors.flatMap((a) => a.spans).filter((sp) => sp.typeIdx === ti).map((sp) => ({ ...sp, vDone: true }));
      const grown = designBH(mine, t.b, t.h, parseBars(t.top)?.bar ?? "DB 12", f.mat, g, t);
      if (grown) { tt[ti] = { ...t, ...grown, name: t.name }; grew = true; }
    }
    if (!grew) break;
    pr = pruneUnusedTypes({ ...f, beamTypes: tt, floors: pr.floors });
  }
  // steel first (user 2026-11-06): a span left on a bigger section than its own smallest passing one (the group's type was sized for a
  // heavier span) gets a type at that smaller section — one per b × h for all such spans when one passes them all; kept only if every
  // span still passes after a fresh analysis
  if (g.mode === "steel") for (let pass = 0; pass < 2; pass++) {
    const rr = pr.res ?? analyzeFrame({ ...f, beamTypes: pr.beamTypes, floors: pr.floors }), sps = rr.floors.flatMap((a) => a.spans);
    const by = new Map();
    for (const sp of sps) { const x = { ...sp, vDone: true }, own = designGroup([x], f.mat, g); if (!own || own.t.b * own.t.h >= sp.type.b * sp.type.h - 1e-9) continue;
      const key = `${own.t.b}|${own.t.h}`; if (!by.has(key)) by.set(key, { b: own.t.b, h: own.t.h, sps: [], own: [] }); by.get(key).sps.push(x); by.get(key).own.push(own.t); }
    if (!by.size) break;
    const add = [];
    for (const { b, h, sps: xs, own } of by.values()) { let t = null;
      for (const bar of g.bars) { const c = designBH(xs, b, h, bar, f.mat, g); if (c && (!t || beamCost(c, g) < beamCost(t, g))) t = c; }
      add.push(...(t ? [t] : own)); }
    const uniq = [...new Map([...pr.beamTypes, ...add.map((t) => ({ ...t, auto: true }))].map((t) => [JSON.stringify({ ...t, name: "" }), t])).values()];
    const tt = uniq.sort((a, b) => a.b * a.h - b.b * b.h || a.h - b.h || beamCost(a, g) - beamCost(b, g)).map((t, i) => ({ ...t, name: `B${i + 1}` }));
    const cand = pruneUnusedTypes({ ...f, beamTypes: tt, floors: pr.floors }), rc = cand.res ?? analyzeFrame({ ...f, beamTypes: cand.beamTypes, floors: cand.floors });
    if (rc.floors.flatMap((a) => a.spans).filter((sp) => sp.ok).length < sps.filter((sp) => sp.ok).length) break;
    pr = cand;
  }
  // the number of types asked is a LIMIT (user 2026-12-17 "ขอ 1 ได้ 17"): merge types until ≤ k, then grow in place what still fails
  pr = capTypes(f, pr, k, g);
  let suggest = [];
  { const rr = pr.res ?? analyzeFrame({ ...f, beamTypes: pr.beamTypes, floors: pr.floors }); const s = score(rr); Object.assign(best.s, s);
    // spans that fail: the smallest section outside the limits that would carry them (told, never applied)
    const gx = bigGen(wideGen(widthGen(g0 ?? (frame.beamAutoMode === "habit" ? BEAM_GEN : frame.beamAutoMode === "cost" ? BEAM_COST : BEAM_STEEL), { ...frame, beamWidthFallback: true, beamMaxH: null })));
    gx.bars = [...new Set([...gx.bars, "DB 20"])];
    rr.floors.forEach((a, fi) => a.spans.filter((sp) => !sp.ok).forEach((sp) => { const d = designGroup([{ ...sp, vDone: true }], f.mat, gx);
      suggest.push({ floor: fi, id: sp.id, len: sp.len, b: d?.t.b ?? null, h: d?.t.h ?? null }); })); }
  return { beamTypes: pr.beamTypes, floors: pr.floors, ...best.s, suggest, unmatched: best.unmatched, big: best.big ?? [], asked: k,
    allowed: allowedWidths(frame), wideTypes: pr.beamTypes.filter((t) => !allowedWidths(frame).some((x) => Math.abs(x - t.b) < 1e-9)).map((t) => `${t.name} ${Math.round(t.b * 100)}×${Math.round(t.h * 100)}`) };
}

// at most k types: merge the two neighbouring types (cost order) whose merger adds the least cost (merged type = designed for the
// spans of both with their current forces; none passes → the larger of the two for both), re-analyse, repeat; then grow in place
// (stirrups, bars — never a new type) the types of spans still failing
// the same bars with closer / bigger stirrups (RB6 → RB9 → 2 sets, widest spacing first) — e.g. a short span with torsion
function stirrupGrow(sps, t, mat, g) {
  const si0 = Math.max(0, g.stirrups.findIndex(([st, n]) => st === t.st && n === (t.stSets ?? 1)));
  for (let si = si0; si < g.stirrups.length; si++)
    for (let sv = g.sMax; sv >= g.sMin - 1e-9; sv = +(sv - g.ds).toFixed(3)) {
      if (si === si0 && sv > Math.min(t.sSup, t.sMid) + 1e-9) continue;
      const c = { ...t, st: g.stirrups[si][0], stSets: g.stirrups[si][1], sSup: sv, sMid: sv };
      if (sps.every((sp) => checkEnv(c, robustSpan(sp), mat).ok)) return c;
    }
  return null;
}
function capTypes(f, pr, k, g) {
  // merges may use whatever the generator may use: with the fallback ticked the other widths and the big sections too
  const gM0 = g.strict ? g : bigGen(wideGen(g)), gM = { ...gM0, bars: [...new Set([...gM0.bars, "DB 20"])] };
  const K = Math.max(1, Math.round(k) || 1), pos = new Map();
  const possible = (sp) => { const key = sp.id + "|" + sp.len + "|" + sp.Mpos + "|" + sp.Mneg; if (!pos.has(key)) pos.set(key, !!designGroup([sp], f.mat, gM)); return pos.get(key); };
  if (pr.beamTypes.length > K) {
    // one analysis, merges on those forces (cached per pair), then one re-analysis and the in-place repair below
    const rr = pr.res ?? analyzeFrame({ ...f, beamTypes: pr.beamTypes, floors: pr.floors });
    const sps = rr.floors.flatMap((a) => a.spans).map((sp) => ({ ...sp, vDone: true }));
    let cl = pr.beamTypes.map((t, i) => ({ id: String(i), t, sps: sps.filter((sp) => sp.typeIdx === i) }));
    const L = (c) => c.sps.reduce((s, x) => s + x.len, 0), memo = new Map();
    while (cl.length > K) {
      // steel first (user 2026-12-24 "ทำไมไม่เสริมเหล็กปลอกก่อน ทำไมไปเพิ่มความลึก"): neighbours by section then cost, and a merge that
      // keeps every span on its section (same b × h, more steel) always goes before one that moves spans to a deeper section
      const steel = g.mode === "steel", area = (t) => Math.round(t.b * t.h * 1e4);
      cl.sort((a, b) => (steel ? area(a.t) - area(b.t) : 0) || beamCost(a.t, g) - beamCost(b.t, g));
      let bestM = null;
      for (let j = 0; j + 1 < cl.length; j++) {
        const A = cl[j], B = cl[j + 1], key = A.id + "+" + B.id;
        if (!memo.has(key)) { const all = [...A.sps, ...B.sps], can = all.filter((sp) => sp.ok || possible(sp));
          const big = A.t.b * A.t.h > B.t.b * B.t.h + 1e-9 ? A.t : B.t;
          // from the bigger type upward (stirrups, then bars of each size) — more robust than a fresh greedy design of a mixed group
          const up = (xs) => stirrupGrow(xs, big, f.mat, gM) ?? gM.bars.map((bar) => designBH(xs, big.b, big.h, bar, f.mat, gM, big) ?? designBH(xs, big.b, big.h, bar, f.mat, gM)).filter(Boolean).sort((a, b) => beamCost(a, gM) - beamCost(b, gM))[0];
          const dd = (xs) => { const a = designGroup(xs, f.mat, gM)?.t, u = up(xs); return a && u ? (beamCost(a, gM) <= beamCost(u, gM) ? a : u) : a ?? u; };
          const d0 = dd(all) ?? (can.length < all.length && can.length ? dd(can) : null), d = d0 ? { t: d0 } : null, t = d ? d.t : big;
          // concrete added to spans moved to a bigger section (m³), weighted far above any steel / cost difference
          const grow = steel ? 1e7 * [A, B].reduce((v, c) => v + Math.max(0, area(t) - area(c.t)) / 1e4 * L(c), 0) : 0;
          memo.set(key, { t, inc: beamCost(t, g) * (L(A) + L(B)) - beamCost(A.t, g) * L(A) - beamCost(B.t, g) * L(B) + grow + (d ? 0 : 1e9) }); }
        const m = memo.get(key); if (!bestM || m.inc < bestM.inc) bestM = { ...m, j };
      }
      const A = cl[bestM.j], B = cl[bestM.j + 1];
      cl = [...cl.filter((c) => c !== A && c !== B), { id: `(${A.id}+${B.id})`, t: bestM.t, sps: [...A.sps, ...B.sps] }];
    }
    const tt = cl.map((c) => ({ ...c.t, auto: true })).sort((a, b) => a.b * a.h - b.b * b.h || a.h - b.h || beamCost(a, g) - beamCost(b, g)).map((t, i) => ({ ...t, name: `B${i + 1}` }));
    pr = pruneUnusedTypes({ ...f, beamTypes: tt, floors: pr.floors });
  }
  // repair in place (never a new type): each failing span that something within the limits can carry goes to the type whose growth
  // (bars / stirrups, same b × h) to carry its own spans + this one costs least
  const gB = gM;
  for (let pass = 0; pass < 3; pass++) {
    const rr = pr.res ?? analyzeFrame({ ...f, beamTypes: pr.beamTypes, floors: pr.floors }), all = rr.floors.flatMap((a) => a.spans).map((sp) => ({ ...sp, vDone: true }));
    const fail = all.filter((sp) => !sp.ok && possible(sp));
    if (!fail.length) break;
    const tt = pr.beamTypes.map((t) => ({ ...t })), extra = tt.map(() => []); let grew = false;
    for (const sp of fail) {
      let bestG = null;
      tt.forEach((t, ti) => {
        const mine = [...all.filter((x) => x.typeIdx === ti && (x.ok || possible(x)) && x !== sp), ...extra[ti], sp];
        const grown = stirrupGrow(mine, t, f.mat, gB) ?? designBH(mine, t.b, t.h, parseBars(t.top)?.bar ?? "DB 12", f.mat, gB, t)
          ?? gB.bars.map((bar) => designBH(mine, t.b, t.h, bar, f.mat, gB)).filter(Boolean).sort((a, b) => beamCost(a, gB) - beamCost(b, gB))[0];
        if (!grown) return;
        const inc = (beamCost(grown, gB) - beamCost(t, gB)) * mine.reduce((s, x) => s + x.len, 0);
        if (!bestG || inc < bestG.inc) bestG = { ti, grown, inc };
      });
      // no type of its own b × h can grow to carry it (e.g. it needs 25 × 60 and there is no 25 × 60 type): the type whose re-design for
      // its spans + this one (any section within the limits) costs least takes the new section — the count stays
      if (!bestG) tt.forEach((t, ti) => {
        const mine = [...all.filter((x) => x.typeIdx === ti && (x.ok || possible(x)) && x !== sp), ...extra[ti], sp];
        const own = designGroup([sp], f.mat, gB)?.t;
        const c = [designGroup(mine, f.mat, gB)?.t, ...(own ? gB.bars.flatMap((bar) => [designBH(mine, own.b, own.h, bar, f.mat, gB, { ...t, b: own.b, h: own.h }), designBH(mine, own.b, own.h, bar, f.mat, gB)]) : [])]
          .filter(Boolean).sort((a, b) => beamCost(a, gB) - beamCost(b, gB));
        const d = c[0] ? { t: c[0] } : null; if (!d) return;
        const inc = (beamCost(d.t, gB) - beamCost(t, gB)) * mine.reduce((s2, x) => s2 + x.len, 0);
        if (!bestG || inc < bestG.inc) bestG = { ti, grown: d.t, inc };
      });
      if (bestG) { tt[bestG.ti] = { ...tt[bestG.ti], ...bestG.grown, name: tt[bestG.ti].name }; extra[bestG.ti].push(sp); grew = true; }
    }
    if (!grew) break;
    const cand = pruneUnusedTypes({ ...f, beamTypes: tt, floors: pr.floors }), rc = cand.res ?? analyzeFrame({ ...f, beamTypes: cand.beamTypes, floors: cand.floors });
    if (rc.floors.flatMap((a) => a.spans).filter((x) => x.ok).length < all.filter((x) => x.ok).length) break;
    pr = cand;
  }
  return pr;
}

// drop beam types that no span uses (user 2026-11-05: the applied set showed types with 0 spans). Removing a type can change which
// type the self-weight passes start from, so repeat until every listed type is used (≤ 5 rounds). Beams fixed to a type keep it
// (indices remapped); names of the form B<n> are renumbered in order, custom names stay.
export function pruneUnusedTypes(frame, rounds = 5) {
  let f = frame, res = null;
  for (let it = 0; it < rounds; it++) {
    res = analyzeFrame(f);
    const used = new Set(res.floors.flatMap((a) => a.spans).map((sp) => sp.typeIdx));
    for (const fl of f.floors) for (const b of fl.beams ?? []) if (b.type != null) used.add(b.type);
    if (used.size >= f.beamTypes.length || !used.size) break;
    const map = new Map(); f.beamTypes.forEach((_, i) => used.has(i) && map.set(i, map.size));
    let n = 0; const beamTypes = f.beamTypes.filter((_, i) => used.has(i)).map((t) => (/^B\d+$/.test(t.name ?? "") ? { ...t, name: `B${++n}` } : (n++, t)));
    const floors = f.floors.map((fl) => ({ ...fl, beams: (fl.beams ?? []).map((b) => (b.type == null ? b : { ...b, type: map.get(b.type) })) }));
    f = { ...f, beamTypes, floors }; res = null;
  }
  return { beamTypes: f.beamTypes, floors: f.floors, res };
}
