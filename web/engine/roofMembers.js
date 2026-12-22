// Design every member group of a framed roof (ASD), auto-selecting the lightest passing section of each group.
import { SECTIONS, findSection } from "./steelSections.js";
import { FY, hip, overhangBeam, pointBeam, purlin, rafter, simpleBeam } from "./roofDesign.js";
import { solveBeam } from "./contBeam.js";
import { wallTopZ } from "./roofFrame.js";
import { designTruss } from "./roofTruss.js";
import { designTrussRoof, trussSpacing } from "./roofTrussSystem.js";

export const ROOFINGS = { metal: ["เมทัลชีท", 7], cpac: ["กระเบื้องคอนกรีต", 50], ceramic: ["กระเบื้องเซรามิก", 60], fiber: ["ไฟเบอร์ซีเมนต์ลอนคู่", 17] };

export const DEFAULT_DESIGN = {
  roofing: "metal", battenW: 0.6, minT: 2.3, minSec: "100x50x20x2.3", live: 50, wind: 50, extra: 15, grade: "Fe-24", E: 2100000, sagRows: 1, rodFy: 2400, plateSpan: 4,
  // per group: "auto:<type>" picks the lightest passing section of that type, "<type>:<name>" fixes the section
  pick: { purlin: "auto:C", rafter: "auto:C", hip: "auto:C", ridge: "auto:C", support: "auto:C", plate: "auto:C", post: "auto:C" },
  counts: { hip: 2, ridge: 2, support: 2, plate: 2, post: 2 },
};

// Plan intersections (parameter 0..1 along p→q) of a segment with polygon edges and support lines.
function hits(p, q, segs) {
  const out = [];
  for (const [a, b] of segs) {
    const rx = q[0] - p[0], ry = q[1] - p[1], sx = b[0] - a[0], sy = b[1] - a[1], den = rx * sy - ry * sx;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((a[0] - p[0]) * sy - (a[1] - p[1]) * sx) / den, s = ((a[0] - p[0]) * ry - (a[1] - p[1]) * rx) / den;
    if (t > 1e-6 && t < 1 - 1e-6 && s >= -1e-6 && s <= 1 + 1e-6) out.push(t);
  }
  return out;
}

// wall thickness (mm) is the last figure of the section name, e.g. 100x50x20x2.3
export const thickness = (s) => parseFloat(s.name.split("x").pop());

// Section for one member group: a fixed choice, or the lightest passing section of the type that is at least
// `minT` mm thick and (for C sections, when `useMin`) no smaller than the minimum section in Sx and Ix.
const choose = (pick, run, d, useMin) => {
  let [a, b] = String(pick ?? "").split(":");
  if (a !== "auto" && !findSection(a, b)) { a = "auto"; b = SECTIONS[b] ? b : "C"; } // unreadable pick → automatic, never a crash
  if (a !== "auto") return { ...run(findSection(a, b)), fixed: true };
  if (!SECTIONS[b]) b = "C";
  const min = useMin && b === "C" ? findSection("C", d.minSec) : null;
  const all = [...SECTIONS[b]].sort((x, y) => x.w - y.w);
  const ok = all.filter((s) => thickness(s) >= (d.minT ?? 0) - 1e-9 && (!min || (s.Sx >= min.Sx - 1e-9 && s.Ix >= min.Ix - 1e-9)));
  // lightest that passes; if none does, the least-utilised one (the heaviest is not always the stiffest)
  const util = (x) => (x.fa !== undefined ? Math.max(x.fa / x.Fa, x.KLr / 200)
    : Math.max(Math.abs((x.fb ?? 0) / (x.Fb ?? 1)), (x.d ?? x.dy ?? 0) / (x.dAllow ?? x.dyAllow ?? 1)));
  let best = null;
  for (const section of ok.length ? ok : all) { const r = run(section); if (r.ok) return r; if (!best || util(r) < util(best)) best = r; }
  return best;
};

// Roof batten for concrete / ceramic tiles: spacing must suit the tile lap (0.30–0.33 m); strength per maker's table.
export const BATTEN_RANGE = [0.3, 0.33];
function batten(s, w) {
  const ok = s >= BATTEN_RANGE[0] - 1e-9 && s <= BATTEN_RANGE[1] + 1e-9;
  return { batten: true, section: { type: "BAT", name: "แปสำเร็จรูป", w }, Mx: 0, fb: 0, Fb: 1, dy: 0, dyAllow: 1, dx: 0, dxAllow: 1, s, ok };
}

// first hit (t > 0) of the ray P + t·u with a set of segments
function rayHit(P, u, segs) {
  let best = Infinity;
  for (const [a, b] of segs) {
    const ex = b[0] - a[0], ey = b[1] - a[1], den = u[0] * ey - u[1] * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((a[0] - P[0]) * ey - (a[1] - P[1]) * ex) / den, s = ((a[0] - P[0]) * u[1] - (a[1] - P[1]) * u[0]) / den;
    if (t > 1e-6 && s >= -1e-9 && s <= 1 + 1e-9) best = Math.min(best, t);
  }
  return best;
}
const r3 = (p) => p.map((v) => +v.toFixed(3));
const sameLine = (o, a, b) => [a, b].every((p) => Math.abs((o.b[0] - o.a[0]) * (p[1] - o.a[1]) - (o.b[1] - o.a[1]) * (p[0] - o.a[0])) < 1e-3)
  && Math.min(Math.hypot(a[0] - o.a[0], a[1] - o.a[1]) + Math.hypot(b[0] - o.b[0], b[1] - o.b[1]), Math.hypot(a[0] - o.b[0], a[1] - o.b[1]) + Math.hypot(b[0] - o.a[0], b[1] - o.a[1])) < 0.05;

// Default interior plates:
// 1) at every inner (re-entrant) wall corner, the wall line continued across the house — the original wall line between
//    wings (e.g. grid B), preferring the extension that lands on another corner, else the shorter one;
// 2) through every ดั้ง, square to its ridge, stopping at the first wall or plate of (1) on each side.
// interior plates to carry posts that stand on nothing (button "เพิ่มอะเสรับ"): through each point along X or Y, whichever is
// shorter, between the nearest plate / wall lines on both sides; duplicates (same line) are dropped. pts: [[x, y]] → [{ a, b }]
export function carrierPlates(roof, g, pts) {
  const segs = [...(roof.plates?.length ? roof.plates.map((l) => [l.a, l.b]) : []), ...(g?.pts ?? []).map((p, i, P) => [p, P[(i + 1) % P.length]]), ...(roof.innerPlates ?? []).map((l) => [l.a, l.b])];
  const hit = (p, d) => segs.reduce((best, [a, b]) => {
    const e = [b[0] - a[0], b[1] - a[1]], den = d[0] * e[1] - d[1] * e[0];
    if (Math.abs(den) < 1e-9) return best;
    const w = [a[0] - p[0], a[1] - p[1]], t = (w[0] * e[1] - w[1] * e[0]) / den, u = (w[0] * d[1] - w[1] * d[0]) / den;
    return t > 0.05 && u >= -1e-6 && u <= 1 + 1e-6 ? Math.min(best, t) : best;
  }, Infinity);
  const out = [], r3 = (v) => +v.toFixed(3);
  for (const p of pts) {
    const opts = [[[1, 0], [-1, 0]], [[0, 1], [0, -1]]].map(([d1, d2]) => { const t1 = hit(p, d1), t2 = hit(p, d2);
      return { L: t1 + t2, a: [r3(p[0] + d2[0] * t2), r3(p[1] + d2[1] * t2)], b: [r3(p[0] + d1[0] * t1), r3(p[1] + d1[1] * t1)] }; }).filter((o) => Number.isFinite(o.L)).sort((x, y) => x.L - y.L);
    const c = opts[0];
    if (c && !out.some((o) => Math.hypot(o.a[0] - c.a[0], o.a[1] - c.a[1]) < 0.02 && Math.hypot(o.b[0] - c.b[0], o.b[1] - c.b[1]) < 0.02)) out.push({ a: c.a, b: c.b });
  }
  return out;
}

export function autoInnerPlates(g, fr) {
  const P = g.pts, n = P.length, walls = P.map((p, i) => [p, P[(i + 1) % n]]), out = [];
  for (let i = 0; i < n; i++) {
    const v = P[i], pv = P[(i - 1 + n) % n], nx = P[(i + 1) % n];
    const din = [v[0] - pv[0], v[1] - pv[1]], dout = [nx[0] - v[0], nx[1] - v[1]];
    if (din[0] * dout[1] - din[1] * dout[0] >= -1e-9) continue; // convex corner (outline is counter-clockwise)
    const cands = [din, [-dout[0], -dout[1]]].map((d) => {
      const L = Math.hypot(...d), u = [d[0] / L, d[1] / L], t = rayHit(v, u, walls), e = [v[0] + u[0] * t, v[1] + u[1] * t];
      return Number.isFinite(t) ? { a: r3(v), b: r3(e), L: t, onCorner: P.some((p) => Math.hypot(p[0] - e[0], p[1] - e[1]) < 0.02) } : null;
    }).filter(Boolean).sort((x, y) => (y.onCorner - x.onCorner) || x.L - y.L);
    const c = cands[0];
    if (c && !out.some((o) => sameLine(o, c.a, c.b))) out.push({ a: c.a, b: c.b });
  }
  const stops = [...walls, ...out.map((o) => [o.a, o.b])], ridges = g.lines.filter((l) => l.type === "ridge");
  for (const pt of fr.posts.filter((p) => p.kind === "ดั้ง" && !p.wallTop)) {
    const Q = [pt.x, pt.y];
    let best = null, bd = Infinity;
    for (const l of ridges) {
      const dx = l.q[0] - l.p[0], dy = l.q[1] - l.p[1], L2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((Q[0] - l.p[0]) * dx + (Q[1] - l.p[1]) * dy) / L2)), d = Math.hypot(l.p[0] + dx * t - Q[0], l.p[1] + dy * t - Q[1]);
      if (d < bd) { bd = d; best = [dx, dy]; }
    }
    if (!best) continue;
    const L = Math.hypot(...best), u = [-best[1] / L, best[0] / L];
    // a post already standing on a plate of (1) needs no cross plate
    if (out.some((o) => {
      const dx = o.b[0] - o.a[0], dy = o.b[1] - o.a[1], L2 = dx * dx + dy * dy, t = ((Q[0] - o.a[0]) * dx + (Q[1] - o.a[1]) * dy) / L2;
      return t > -0.01 && t < 1.01 && Math.abs(dx * (Q[1] - o.a[1]) - dy * (Q[0] - o.a[0])) / Math.sqrt(L2) < 0.05;
    })) continue;
    const hi = rayHit(Q, u, stops), lo = rayHit(Q, [-u[0], -u[1]], stops);
    if (!Number.isFinite(hi) || !Number.isFinite(lo)) continue;
    const a = r3([Q[0] - u[0] * lo, Q[1] - u[1] * lo]), b = r3([Q[0] + u[0] * hi, Q[1] + u[1] * hi]);
    if (!out.some((o) => sameLine(o, a, b))) out.push({ a, b });
  }
  return out;
}
// Simple ASD compression check for a post (AISC 1989 column formula, K = 1).
export function post(p) {
  const s = p.section, Fy = FY[p.grade], r = Math.min(s.rx, s.ry), KLr = (p.L * 100) / r, Cc = Math.sqrt((2 * Math.PI ** 2 * p.E) / Fy);
  const Fa = KLr <= Cc
    ? ((1 - KLr ** 2 / (2 * Cc ** 2)) * Fy) / (5 / 3 + (3 * KLr) / (8 * Cc) - KLr ** 3 / (8 * Cc ** 3))
    : (12 * Math.PI ** 2 * p.E) / (23 * KLr ** 2);
  const fa = p.P / (s.A * (p.count ?? 1));
  return { KLr, Fa, fa, P: p.P, section: s, ok: fa <= Fa && KLr <= 200 };
}

export function designRoof(g, fr, roof, d) {
  const tan = g.tan, cos = 1 / Math.sqrt(1 + tan * tan), roofing = ROOFINGS[d.roofing][1];
  const base = { grade: d.grade, E: d.E }, loads = { roofing, live: d.live, wind: d.wind, extra: d.extra };
  const { rafterSp: D, purlinSp: s } = roof.frame, rows = [];
  const pick = (k, run) => choose(d.pick[k], run, d, k !== "purlin");

  // purlins: span = rafter spacing
  // tile roofs: roll-formed roof battens (แปสำเร็จรูป) chosen from the maker's table, only the spacing is checked here
  // trussed roof (d.roofSystem "truss", user 2026-12-03): battens / purlins span between the trusses (spacing by roofing, trussSpacing)
  const sysT = d.roofSystem === "truss", Dp = sysT ? trussSpacing(d) : D;
  const pu = d.pick.purlin === "batten" ? batten(s, d.battenW ?? 0.6) : pick("purlin", (section) => purlin({ ...base, ...loads, section, selfW: section.w, rise: tan, width: 2, s, D: Dp, sagRows: d.sagRows, rodFy: d.rodFy }));
  rows.push({ key: "purlin", label: pu.batten ? "แปสำเร็จรูป" : "แป", span: Dp, r: pu, count: 1, len: fr.totals.purlin });
  // whole-roof trusses: plan load q = (roofing + live + extra) on the slope / cosθ + battens; gravity only (wind uplift not checked)
  let TR = null;
  if (sysT) {
    const qT = (roofing + d.live + d.extra) / cos + (pu.section.w ?? 0) / (s * cos);
    TR = designTrussRoof(g, d, qT, s);
    if (TR.error) { TR = { error: TR.error }; }
    else { TR.q = qT; TR.H = g.H; TR.D = Dp; }
  }
  const TS = !!(TR && !TR.error); // trusses replace rafters / hips / ridge / supports / posts

  // rafters: the longest clear span between supports together with the longest overhang
  const span = Math.max(fr.maxSpan, 0.3), cant = Math.max(fr.maxCant, 0);
  const ra = pick("rafter", (section) => rafter({ ...base, ...loads, section, selfW: section.w, purlinW: pu.section.w,
    rise: (span + cant) * cos * tan, run: span * cos, overhang: cant * cos, D, s }));
  if (!TS) rows.push({ key: "rafter", label: "จันทัน", span: ra.L, r: ra, count: 1, len: fr.totals.rafter });
  // LOAD PATH (audit 2026-12-14): the sheet's rafter reactions come from the load NORMAL to the slope (gravity × cosθ, or 0.75 × (gravity·cosθ +
  // wind)) — right for bending, but the structure below needs the VERTICAL gravity load D + L (at 30° the sheet sent 13 % too little). The same
  // rafter (span + overhang) with the full vertical load per metre of slope gives the vertical reactions; wind is not a gravity load here.
  const wV = (((roofing + d.live + d.extra) * s + pu.section.w) * D) / s + ra.section.w, RV = overhangBeam(wV, ra.L, ra.a, 1);
  const rWall = RV.Rnear, rTop = RV.Rfar; ra.wV = wV; ra.RvWall = rWall; ra.RvTop = rTop; // shown in the report // vertical reactions of one rafter at the wall plate / at its upper support
  // rafters continuous over the สะพาน (user 2026-12-14, choice ข: one long rafter laid across the supports — d.rafterCont !== false): the
  // interior reaction of a continuous rafter exceeds the simple tributary w·L (up to 1.25 w·L for two equal spans). Every real rafter is
  // solved as a continuous beam (overhang + its spans, full vertical load wV); the largest interior reaction, never less than the simple
  // value w·span, is what each สะพาน gets per rafter. End reactions stay the simple ones (a continuous rafter gives less there).
  let rInt = wV * span, rIntCont = 0;
  if (d.rafterCont !== false) for (const rf of fr.rafters) {
    if (rf.barge || (rf.spans?.length ?? 0) < 2) continue;
    const x = rf.cant > 1e-3 ? [0, rf.cant] : [0];
    for (const L of rf.spans) x.push(x[x.length - 1] + L);
    // an end span under 0.30 m (a สะพาน a few cm from the hip / valley / ridge end) is not a real span — the end is taken as free there,
    // else the stiff stub makes a fake ± reaction pair
    const sup = x.map((_, i) => !(rf.cant > 1e-3 && i === 0) && !(i === 0 && x[1] - x[0] < 0.3) && !(i === x.length - 1 && x[i] - x[i - 1] < 0.3)), sol = solveBeam({ x, sup, loads: [{ a: 0, b: x[x.length - 1], wa: wV, wb: wV }] });
    if (sol.error) continue;
    const sIdx = sup.flatMap((v, i) => (v ? [i] : []));
    if (sIdx.length < 3) continue; // one span left = no interior support
    for (const i of sIdx.slice(1, -1)) rIntCont = Math.max(rIntCont, sol.R[i]);
  }
  rInt = Math.max(rInt, rIntCont); ra.RvInt = rInt; ra.RvIntCont = rIntCont;
  const lineLoad = Math.max(0, 2 * rTop) / D; // load per metre delivered by rafters to their upper end (an uplifting end adds nothing)

  // PER-RAFTER LOAD PATH (user 2026-12-16 "ทำเลย" after the audit of a 6-corner house: the governing rafter's reactions on every metre of
  // wall plate / สะพาน / ridge / hip counted the hip corners up to 3× — roof load sent down 21.8 t vs 16.1 t real). Every real rafter of the
  // frame is solved with its own length, spans and overhang (continuous over its supports when d.rafterCont, else simple pieces) under the
  // vertical gravity load of its own strip (tributary width = face area / Σ rafter lengths of the face, so the strips cover the roof exactly;
  // a barge rafter's load goes to the nearest real rafter of its face). Each reaction lands where it really is — ridge / hip / valley /
  // สะพาน line (here) or wall-plate span (further down); the members get the equivalent UDL of their own reactions (Voronoi strips along
  // the line, same total, never less moment than the strips give). The rafter MEMBER check stays the governing rafter above.
  const rafPts = [], rafLoose = [];
  const segAt = (a, b, pt) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1e-9, t = ((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy) / (L * L);
    return { t, s: t * L, L, off: Math.abs((pt[0] - a[0]) * dy - (pt[1] - a[1]) * dx) / L }; };
  // tributary strips along a line 0..L: coincident points summed, each point spread from mid-gap to mid-gap, the end ones to the line ends ({ x0, x1, q } or a point)
  const strips = (pts, L) => {
    const ps = [];
    [...pts].sort((u, v) => u.s - v.s).forEach((pt) => { const s0 = Math.min(L, Math.max(0, pt.s)), last = ps[ps.length - 1];
      if (last && s0 - last.s < 0.02) last.P += pt.P; else ps.push({ s: s0, P: pt.P }); });
    return ps.map((pt, i) => {
      const gl = i ? pt.s - ps[i - 1].s : ps[1] ? ps[1].s - pt.s : D, gr = i < ps.length - 1 ? ps[i + 1].s - pt.s : i ? pt.s - ps[i - 1].s : D;
      const x0 = i ? Math.max(0, pt.s - gl / 2) : 0, x1 = i < ps.length - 1 ? Math.min(L, pt.s + gr / 2) : L; // the end strips reach the line ends (rafter load spread over the member, as a UDL)
      return x1 - x0 > 1e-4 ? { x0, x1, q: pt.P / (x1 - x0) } : { x0: pt.s, x1: pt.s, P: pt.P };
    });
  };
  const loadIn = (it, u0, u1) => it.reduce((t, b) => t + (b.P != null ? (b.x0 >= u0 - 1e-9 && b.x0 < u1 - 1e-9 ? b.P : 0) : b.q * Math.max(0, Math.min(u1, b.x1) - Math.max(u0, b.x0))), 0);
  // equivalent UDL on [u0, u1]: the same total and never less moment (simple span; cant = "0" | "1" = the fixed end of a cantilever)
  const wEqOf = (it, u0, u1, cant = null) => {
    const L = u1 - u0; if (L < 1e-6) return 0;
    const n = 24, h = L / n, F = Array.from({ length: n }, (_, i) => loadIn(it, u0 + i * h, u0 + (i + 1) * h)), W = F.reduce((a, b) => a + b, 0);
    if (cant) { const M = F.reduce((t, f, i) => t + f * (cant === "0" ? (i + 0.5) * h : L - (i + 0.5) * h), 0); return Math.max(0, W / L, (2 * M) / (L * L)); }
    const RA = W - F.reduce((t, f, i) => t + f * (i + 0.5) * h, 0) / L; let M = 0;
    for (let j = 1; j < n; j++) { let m = RA * j * h; for (let i = 0; i < j; i++) m -= F[i] * (j - i - 0.5) * h; M = Math.max(M, m); }
    return Math.max(0, W / L, (8 * M) / (L * L));
  };
  const rafTargets = [];
  if (!TS) {
    const qS = roofing + d.live + d.extra + pu.section.w / s, areaOf = new Map(), byFace = new Map();
    for (const f of g.faces ?? []) if (!f.gable && f.plane) areaOf.set(f.edge, (areaOf.get(f.edge) ?? 0) + f.area);
    fr.rafters.forEach((rf, k) => { if (rf.len > 1e-3) (byFace.get(rf.face) ?? byFace.set(rf.face, []).get(rf.face)).push(k); });
    const w = fr.rafters.map(() => 0), add = fr.rafters.map(() => 0);
    for (const [e, ks] of byFace) { const Ls = ks.reduce((t, k) => t + fr.rafters[k].len, 0), trib = areaOf.has(e) && Ls > 0 ? areaOf.get(e) / Ls : D; ks.forEach((k) => (w[k] = qS * trib + ra.section.w)); }
    const mid = (rf) => [(rf.p[0] + rf.q[0]) / 2, (rf.p[1] + rf.q[1]) / 2];
    fr.rafters.forEach((rf, k) => { if (!rf.barge || rf.len <= 1e-3) return;
      let best = -1, bd = Infinity;
      fr.rafters.forEach((o, j) => { if (o.barge || o.face !== rf.face || o.len <= 1e-3) return; const dd = Math.hypot(mid(o)[0] - mid(rf)[0], mid(o)[1] - mid(rf)[1]); if (dd < bd) { bd = dd; best = j; } });
      if (best >= 0) add[best] += w[k] * rf.len; else rafLoose.push({ p: mid(rf), P: w[k] * rf.len }); });
    for (const l of g.lines) if (l.type === "ridge" || l.type === "hip" || l.type === "valley") rafTargets.push({ kind: l.type, l, a: l.p, b: l.q, pts: [] });
    fr.supports.forEach((x, i) => rafTargets.push({ kind: "support", i, a: x.a, b: x.b, pts: [] }));
    const pref = { top: ["ridge", "hip", "valley", "support"], low: ["valley", "hip", "support"], int: ["support", "hip", "valley", "ridge"], wall: [] };
    const place = (p, P, role) => {
      for (const kind of pref[role]) {
        let best = null, bo = 0.08;
        for (const t of rafTargets) { if (t.kind !== kind) continue; const r = segAt(t.a, t.b, p); if (r.t > -0.02 && r.t < 1.02 && r.off < bo) { bo = r.off; best = { t, s: r.s }; } }
        if (best) { best.t.pts.push({ s: best.s, P }); return; }
      }
      rafPts.push({ p, P, role }); // wall-plate spans further down
    };
    fr.rafters.forEach((rf, k) => {
      if (rf.barge || rf.len <= 1e-3) return;
      const len = rf.len, wk = w[k] + add[k] / len, eave = !rf.jack, hang = eave && rf.cant > 1e-3;
      const at = (xs) => [rf.p[0] + ((rf.q[0] - rf.p[0]) * xs) / len, rf.p[1] + ((rf.q[1] - rf.p[1]) * xs) / len];
      const x = [0];
      if (hang) x.push(Math.min(rf.cant, len));
      for (const L of rf.spans ?? []) if (x[x.length - 1] + L < len + 0.02) x.push(x[x.length - 1] + L);
      if (len - x[x.length - 1] > 0.02) x.push(len); else x[x.length - 1] = len;
      if (x.length < 2) return;
      const sup = x.map((_, i) => i > 0 || !hang), R = x.map(() => 0), si = sup.flatMap((v, i) => (v ? [i] : []));
      let done = false;
      if (d.rafterCont !== false && si.length >= 3) { // continuous rafter; a stub end span under 0.30 m is not a real support (see rInt above)
        const sc = sup.map((v, i) => v && !(i === 0 && x[1] - x[0] < 0.3) && !(i === x.length - 1 && x[i] - x[i - 1] < 0.3));
        if (sc.filter(Boolean).length >= 2) { const sol = solveBeam({ x, sup: sc, loads: [{ a: 0, b: len, wa: wk, wb: wk }] });
          if (!sol.error) { sol.R.forEach((v, i) => (R[i] = v)); done = true; } }
      }
      if (!done) { // simple pieces between supports, the free ends hanging on the end pieces
        if (si.length === 1) R[si[0]] = wk * len;
        else for (let j = 0; j + 1 < si.length; j++) {
          const A = x[si[j]], B = x[si[j + 1]], u0 = j === 0 ? 0 : A, u1 = j + 2 === si.length ? len : B, W = wk * (u1 - u0), RB = (W * ((u0 + u1) / 2 - A)) / (B - A);
          R[si[j]] += W - RB; R[si[j + 1]] += RB;
        }
      }
      // no hold-down at a rafter support (rafters sit / are screwed on; a jack near a hip corner with a back span of a few cm would pull the
      // hip up by more than its own load): an uplift is taken by the nearest support pushing down — the total stays w·len
      for (let i = 0; i < R.length; i++) if (R[i] < 0) { let j = -1; for (let k = 0; k < R.length; k++) if (k !== i && R[k] > 0 && (j < 0 || Math.abs(x[k] - x[i]) < Math.abs(x[j] - x[i]))) j = k;
        if (j >= 0) { R[j] += R[i]; R[i] = 0; } }
      R.forEach((P, i) => { if (Math.abs(P) < 1e-6) return;
        const role = i === x.length - 1 ? "top" : i === 0 ? (eave ? "wall" : "low") : i === 1 && hang ? "wall" : "int";
        place(at(x[i]), P, role); });
    });
  }
  const tgOf = (kind, l) => rafTargets.find((t) => t.kind === kind && (t.l === l || t.i === l));
  // equivalent UDL of one line target over its pieces (cuts = fractions of the plan length), per plan metre; the largest piece governs
  const lineW = (t, cuts) => { if (!t) return cuts.slice(1).map(() => 0); const L = segAt(t.a, t.b, t.b).L, it = strips(t.pts, L);
    return cuts.slice(1).map((c, j) => wEqOf(it, cuts[j] * L, c * L)); }; // per piece (between posts), each ≥ its own share

  // Members designed span by span: each may carry its own section ("memberPick") and single/double ("memberCount").
  const members = [];
  const lerp = (p, q, t) => p.map((v, i) => v + (q[i] - v) * t);
  const addMember = (group, pk, ck, id, label, p, q, span, run, extra0 = {}) => {
    const { force, ...extra } = extra0; // force = the section of the continuous run this span belongs to
    const len = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]), types = group === "plate" ? (d.plateTypes ?? []).filter((t) => findSection(...t.pick.split(":"))) : [];
    if (types.length) {
      // wall-plate types (AS1, AS2, …): the span's own type, or the lightest type that passes
      const order = types.map((t) => ({ t, i: d.plateTypes.indexOf(t), sec: findSection(...t.pick.split(":")) })).sort((a, b) => a.sec.w * a.t.count - b.sec.w * b.t.count);
      const want = d.memberType?.[id], fixed = order.find((o) => o.i === want);
      let o = force ? order.find((x) => x.i === force.typeIdx) : fixed, r;
      if (o) r = run(o.sec, o.t.count);
      else {
        // lightest type that passes; if none passes, the one with the lowest utilisation (not simply the heaviest)
        const util = (x) => Math.max(Math.abs(x.fb / x.Fb), x.d / x.dAllow);
        let best = null;
        for (const c of order) { const rc = run(c.sec, c.t.count); if (rc.ok) { o = c; r = rc; break; } if (!best || util(rc) < util(best.r)) best = { o: c, r: rc }; }
        if (!r) ({ o, r } = best);
      }
      members.push({ id, group, label, p, q, span, count: o.t.count, len, r: { ...r, fixed: true }, own: !!fixed, typeName: o.t.name, typeIdx: o.i, ...extra });
      return;
    }
    const count = force ? force.count : d.memberCount?.[id] ?? d.counts[ck], choice = d.memberPick?.[id] ?? d.pick[pk];
    const r = force ? { ...run(force.section, count), ...(force.fixed ? { fixed: true } : {}) } : choose(choice, (section) => run(section, count), d, true);
    members.push({ id, group, label, p, q, span, count, len: Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]), r, own: !!d.memberPick?.[id], ...extra });
  };
  // lattice (Warren) truss instead of a rolled section (user 2026-12-03): d.memberTruss[id] = true | { depth, panels, top, bot, web,
  // cTop, cBot, cWeb } per span, or every simple span longer than d.trussOver (m) unless memberTruss[id] === false. Simple span
  // between its supports, top chord at the plate level (rafters on it, top-chord bearing on the columns).
  const autoT = new Set(); // "auto": spans whose rolled section failed in the first round
  const trussOpt = (id, L, free) => {
    if (free) return null;
    const own = d.memberTruss?.[id];
    if (own === false) return null;
    if (own) return { ...(d.truss ?? {}), ...(typeof own === "object" ? own : {}) };
    // d.plateKind (user 2026-12-03 "คำนวณทั้งหลังเป็นโครงถักอัตโนมัติ"): "c" rolled sections (default) · "truss" every span · "auto" a rolled
    // section where one passes and the span is not longer than the stock length d.stockLen (6 m), else a truss
    const kind = d.plateKind ?? "c";
    if (kind === "truss" || (kind === "auto" && (L > (d.stockLen ?? 6) + 1e-9 || autoT.has(id)))) return { ...(d.truss ?? {}) };
    return d.trussOver > 0 && L > d.trussOver + 1e-9 ? { ...(d.truss ?? {}) } : null;
  };
  const pushTruss = (group, id, label, p, q, L, w, loads, o, extra = {}) => {
    const tr = designTruss(L, w, loads, { ...o, grade: d.grade, E: d.E, minT: d.minT, braceTop: o.braceTop ?? D, defl: d.plateDefl });
    if (tr.error) { warnings.push(`${label}: ${tr.error} — ใช้เหล็กรูปพรรณแทนไม่ได้อัตโนมัติ ให้ตรวจความลึก / จำนวนช่อง`); return false; }
    const Fb = 0.6 * (FY[d.grade] ?? 2400), top = tr.groups.top, len = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    const r = { truss: tr, section: top.section, w: w + tr.weight / L, Mx: top.gov.chk.M, fb: tr.util * Fb, Fb, d: tr.d, dAllow: tr.dAllow, Ld: L, mode: "truss",
      Rl: tr.R[0], Rr: tr.R[1], R: Math.max(...tr.R), P: loads.reduce((t, l) => t + l.P, 0), ok: tr.ok, fixed: true };
    members.push({ id, group, label, p, q, span: L, count: 1, len, r, own: !!d.memberTruss?.[id], truss: true, ...extra });
    return true;
  };
  // split a straight line into n equal spans between posts / columns
  const spans = (group, pk, ck, id, label, p, q, maxL, run, nFix) => {
    const L = Math.hypot(q[0] - p[0], q[1] - p[1]), n = Math.max(1, Math.round(nFix ?? Math.ceil(L / maxL - 1e-9)));
    for (let k = 0; k < n; k++) addMember(group, pk, ck, `${id}-${k + 1}`, n > 1 ? `${label} ช่วง ${k + 1}/${n}` : label,
      lerp(p, q, k / n), lerp(p, q, (k + 1) / n), L / n, (section, count) => run(section, count, L / n));
  };

  // hips / valleys: jack rafters shorten linearly → half the ridge line load; each line is a beam with its eave overhang
  const supSegs = fr.supports.map((x) => [x.a, x.b]), wallSegs = g.pts.map((p, i) => [p, g.pts[(i + 1) % g.pts.length]]);
  for (const kind of TS ? [] : ["hip", "valley"]) {
    g.lines.filter((l) => l.type === kind).forEach((l, i) => {
      const low = l.p[2] <= l.q[2] ? l.p : l.q, high = low === l.p ? l.q : l.p, plan = Math.hypot(high[0] - low[0], high[1] - low[1]);
      const wallT = hits(low, high, wallSegs)[0] ?? 0, ts = [wallT, ...hits(low, high, supSegs).filter((t) => t > wallT), 1].sort((x, y) => x - y);
      const L = Math.max(...ts.slice(1).map((t, k) => (t - ts[k]) * plan)), a = wallT * plan, rise = (L + a) * ((high[2] - low[2]) / plan);
      // the jack rafters' own reactions on this line (per-rafter path), positions from the low end; equivalent UDL per metre of slope
      const tg = tgOf(kind, l), flip = low !== l.p, it = strips((tg?.pts ?? []).map((pt) => ({ s: flip ? plan - pt.s : pt.s, P: pt.P })), plan);
      const secH = Math.hypot(plan, high[2] - low[2]) / plan, Wj = it.reduce((t, b) => t + (b.P ?? b.q * (b.x1 - b.x0)), 0);
      const tr = Math.max(Wj / plan, ...(a > 1e-3 ? [wEqOf(it, 0, a, "1")] : []), ...ts.slice(1).map((t, k) => wEqOf(it, ts[k] * plan, t * plan))) / secH;
      // vertical reactions of the real line (overhang + every span over the wall, the สะพาน ends and the top), jack strips + own weight
      const xs = (a > 1e-3 ? [0] : []).concat(ts.map((t) => t * plan)).filter((v, k, arr) => k === 0 || v - arr[k - 1] > 1e-3), supH = xs.map((_, k) => !(a > 1e-3 && k === 0));
      const jl = it.map((b) => (b.P != null ? { at: b.x0, P: b.P } : { a: b.x0, b: b.x1, wa: b.q, wb: b.q }));
      const sJ = supH.filter(Boolean).length >= 2 ? solveBeam({ x: xs, sup: supH, loads: jl }) : null, sU = sJ ? solveBeam({ x: xs, sup: supH, loads: [{ a: 0, b: plan, wa: secH, wb: secH }] }) : null;
      const iW = a > 1e-3 ? 1 : 0;
      addMember(kind, "hip", "hip", `${kind}-${i + 1}`, `${kind === "hip" ? "ตะเข้สัน" : "ตะเข้ราง"} เส้น ${i + 1}`, low, high, L,
        (section, count) => { const r = hip({ ...base, section, selfW: section.w * count, transfer: tr, rise, overhang: a, run: L, count }), sw = section.w * count;
          if (sJ && !sJ.error && !sU.error) { const R = sJ.R.map((v, k) => v + sw * sU.R[k]);
            return { ...r, jackW: Wj, RvLow: R[iW], RvTop: R[R.length - 1], RvMid: R.slice(iW + 1, -1).map((P, k) => ({ p: lerp(low, high, xs[iW + 1 + k] / plan).slice(0, 2), P })) }; }
          const v = overhangBeam(tr + sw, r.L, r.a, 1); // vertical reactions (the sheet's Rmax / Rmin are normal to the hip)
          return { ...r, jackW: Wj, RvLow: v.Rnear, RvTop: v.Rfar }; }, { seat: lerp(low, high, wallT).slice(0, 2) });
    });
  }

  // joints between collinear plates (user 2026-12-14 "ผมจะรู้ไงว่าโปรแกรมคิดช่วงเดียวหรือต่อเนื่อง"): d.plateJoint["x.xx,y.yy"] = "cont" | "cut"
  // per joint; not set = the default (wall plates: continuous when d.plateSupport is "cont"; interior plates: cut = simple spans)
  const jKey = (pt) => `${(Math.round(pt[0] * 100) / 100 + 0).toFixed(2)},${(Math.round(pt[1] * 100) / 100 + 0).toFixed(2)}`;
  const jointCont = (pt, def) => { const v = d.plateJoint?.[jKey(pt)]; return v === "cont" ? true : v === "cut" ? false : def; };
  const plateJoints = [], limP = d.plateDefl === 240 ? 240 : 360;
  // ONE section per continuous run (user 2026-12-14 "ถ้าเหล็กคนละขนาด มันจะไม่เป็นคานต่อเนื่อง"): a run is designed as a whole (lightest section /
  // type passing every span with the uniform-EI solution); spans the engineer fixed to different sections split the run there (joint cut)
  const okTypes = () => (d.plateTypes ?? []).filter((t) => findSection(...t.pick.split(":")));
  const fixKey = (id, grp = "plate") => {
    if (grp === "plate" && okTypes().length) { const t = d.memberType?.[id]; return t != null && okTypes().some((x) => d.plateTypes.indexOf(x) === t) ? `T${t}` : null; }
    const p = d.memberPick?.[id], c = d.memberCount?.[id];
    if (p && !p.startsWith("auto")) return `P${p}|${c ?? d.counts[grp]}`;
    return c != null ? `C${c}` : null;
  };
  const splitByFix = (ks, idOf, grp = "plate") => { // consecutive pieces with one fixed choice (auto pieces follow the one before)
    const segs = [[]]; let cur = ks.map((k) => fixKey(idOf(k), grp)).find(Boolean) ?? null;
    ks.forEach((k) => { const f = fixKey(idOf(k), grp); if (f && cur && f !== cur && segs[segs.length - 1].length) segs.push([]); if (f) cur = f; segs[segs.length - 1].push(k); });
    return segs;
  };
  const markCut = (segs, idOf) => segs.slice(1).forEach((sg, i) => { const a = idOf(segs[i][segs[i].length - 1]), b = idOf(sg[0]);
    const jt = plateJoints.find((j) => j.ids.includes(a) && j.ids.includes(b)); if (jt) { jt.cont = false; jt.sizeCut = true; } });
  const lineChoose = (ids, runAll, grp = "plate") => {
    const u = (x) => Math.max(Math.abs((x.fb ?? 0) / (x.Fb || 1)), (x.d ?? 0) / (x.dAllow || 1));
    const agg = (rs, sec) => { let w = rs[0]; rs.forEach((r) => { if (u(r) > u(w)) w = r; }); return { ...w, ok: rs.every((r) => r.ok), sec }; };
    const key = ids.map((id) => fixKey(id, grp)).find(Boolean) ?? null, types = grp === "plate" ? okTypes() : [];
    if (types.length) {
      const order = types.map((t) => ({ t, i: d.plateTypes.indexOf(t), sec: findSection(...t.pick.split(":")) })).sort((a, b) => a.sec.w * a.t.count - b.sec.w * b.t.count);
      const fx = key ? order.find((o) => `T${o.i}` === key) : null;
      if (fx) return { section: fx.sec, count: fx.t.count, typeIdx: fx.i, fixed: true };
      let best = null;
      for (const c of order) { const r = agg(runAll(c.sec, c.t.count), c.sec); if (r.ok) return { section: c.sec, count: c.t.count, typeIdx: c.i }; if (!best || u(r) < u(best.r)) best = { c, r }; }
      return { section: best.c.sec, count: best.c.t.count, typeIdx: best.c.i };
    }
    const spec = key?.startsWith("P") ? key.slice(1).split("|") : null;
    const count = spec ? Number(spec[1]) : key?.startsWith("C") ? Number(key.slice(1)) : d.counts[grp];
    const r = choose(spec ? spec[0] : d.pick[grp], (sec) => agg(runAll(sec, count), sec), d, true);
    return { section: r.sec, count, fixed: !!spec };
  };
  // ridge / support (สะพาน) lines over their posts (user 2026-12-14 "สะพานรับจันทันคิดต่อเนื่องไหม"): the pieces of one line are ONE continuous beam over
  // the ดั้ง / ตุ๊กตา (uniform load = transfer + own weight, one section for the run — lineChoose); a joint set "cut" (d.plateJoint, clicked on the
  // อะเส plan) or pieces fixed to different sections split the run; a run of one piece = the frozen simpleBeam as before
  const chainLine = (group, idBase, label, tagBase, P, cuts, Lline, transfer, simpleRun) => {
    const n = cuts.length - 1, ids = cuts.slice(1).map((_, j) => `${idBase}-${j + 1}`), Ls = cuts.slice(1).map((t, j) => (t - cuts[j]) * Lline);
    const lab = (j) => (n > 1 ? `${label} ช่วง ${j + 1}/${n}` : label), tag = (j) => (n > 1 ? `${tagBase}/${j + 1}` : tagBase);
    const one = (j) => addMember(group, group, group, ids[j], lab(j), P(cuts[j]), P(cuts[j + 1]), Ls[j], (section, count) => simpleRun(section, count, Ls[j], j));
    const trs = Array.isArray(transfer) ? transfer : Ls.map(() => transfer); // transfer per piece (per-rafter loads)
    const runs = [[0]];
    for (let j = 1; j < n; j++) {
      const pt = P(cuts[j]), cont = jointCont(pt, true);
      plateJoints.push({ key: jKey(pt), p: [pt[0], pt[1]], kind: group === "ridge" ? "R" : "S", cont, set: d.plateJoint?.[jKey(pt)] != null, ids: [ids[j - 1], ids[j]], tags: [tag(j - 1), tag(j)] });
      if (cont) runs[runs.length - 1].push(j); else runs.push([j]);
    }
    const segs = runs.flatMap((rn) => { const sg = splitByFix(rn, (j) => ids[j], group); markCut(sg, (j) => ids[j]); return sg; });
    const keys = plateJoints.filter((jt) => jt.ids.some((id) => ids.includes(id))).map((jt) => jt.key);
    for (const sg of segs) {
      if (sg.length === 1) { one(sg[0]); members[members.length - 1].chainKeys = keys; continue; }
      const x = [0]; sg.forEach((j) => x.push(x[x.length - 1] + Ls[j]));
      const res = solveBeam({ x, sup: x.map(() => true), loads: [{ a: 0, b: x[x.length - 1], wa: 1, wb: 1 }] });
      if (res.error) { sg.forEach(one); continue; }
      // superposition: unit UDL on every piece (its own transfer) + unit UDL on the whole run (own weight)
      const un = prof(res), unK = sg.map((_, k) => prof(solveBeam({ x, sup: x.map(() => true), loads: [{ a: x[k], b: x[k + 1], wa: 1, wb: 1 }] })));
      const run = (i) => (section, count) => {
        const Li = Ls[sg[i]], s0 = simpleRun(section, count, Li, sg[i]), sw = section.w * count, EI = (d.E * s0.section.Ix * count) / 1e4;
        const mix = (f) => un[i][f].map((v, q) => sw * v + sg.reduce((t, jj, k) => t + trs[jj] * unK[k][i][f][q], 0));
        const u = { M: mix("M"), v: mix("v"), V0: sw * un[i].V0 + sg.reduce((t, jj, k) => t + trs[jj] * unK[k][i].V0, 0), V1: sw * un[i].V1 + sg.reduce((t, jj, k) => t + trs[jj] * unK[k][i].V1, 0) };
        const Mpos = Math.max(0, ...u.M), Mneg = Math.max(0, ...u.M.map((m) => -m)), Mx = Math.max(Mpos, Mneg);
        const dd = (Math.max(...u.v.map(Math.abs)) / EI) * 100, fb = (Mx * 100) / (count * s0.section.Sx), Rl = u.V0, Rr = -u.V1;
        return { ...s0, Mx, Mpos, Mneg, SxReq: (Mx * 100) / s0.Fb, fb, d: dd, Ld: Li, mode: "cont", Rl, Rr, R: Math.max(Rl, Rr), cont: true, cant: false, ok: fb <= s0.Fb && dd <= s0.dAllow };
      };
      const force = lineChoose(sg.map((j) => ids[j]), (sec, c) => sg.map((_, i) => run(i)(sec, c)), group);
      const info = { tags: sg.map(tag), n: sg.length, L: x[x.length - 1] };
      sg.forEach((j, i) => {
        addMember(group, group, group, ids[j], lab(j), P(cuts[j]), P(cuts[j + 1]), Ls[j], run(i), { force });
        const m = members[members.length - 1]; m.run = { ...info, j: i }; m.chainKeys = keys;
        if (m.r.Rl < -1 || m.r.Rr < -1) warnings0.push(`${lab(j)}: ปลายช่วงถูกยก ${Math.round(-Math.min(m.r.Rl, m.r.Rr))} กก. (คานต่อเนื่อง ช่วงสั้นติดช่วงยาว) — ยึดดั้ง/ตุ๊กตากันถอน หรือคลิกจุดต่อบนแผนอะเสให้เป็นตัดต่อ`);
      });
    }
  };
  const warnings0 = [];
  // ridge: rafters from both sides, spans between posts
  // self weight of a double member (2C) = 2 × one C (user check 2026-11-04: it was counted once; the sheet formulas are unchanged)
  const ridgeRun = (tr) => (section, count, L, j = 0) => simpleBeam({ ...base, section, selfW: section.w * count, transfer: tr[j] ?? 0, L, count });
  g.lines.filter((l) => !TS && l.type === "ridge").forEach((l, i) => {
    const Lr = Math.hypot(l.q[0] - l.p[0], l.q[1] - l.p[1]), Pr = (t) => l.p.map((v, k) => v + (l.q[k] - v) * t);
    if (!roof.dang) { const n = Math.max(1, Math.ceil(Lr / roof.frame.postSp - 1e-9)), c = Array.from({ length: n + 1 }, (_, k) => k / n), tr = lineW(tgOf("ridge", l), c); return chainLine("ridge", `ridge-${i + 1}`, `อกไก่ เส้น ${i + 1}`, `R${i + 1}`, Pr, c, Lr, tr, ridgeRun(tr)); }
    // ดั้ง placed by the user: the ridge spans between the ดั้ง standing on it
    const L = Math.hypot(l.q[0] - l.p[0], l.q[1] - l.p[1]);
    const cuts = [0, ...roof.dang.map(([x, y]) => {
      const t = ((x - l.p[0]) * (l.q[0] - l.p[0]) + (y - l.p[1]) * (l.q[1] - l.p[1])) / (L * L);
      const off = Math.abs((x - l.p[0]) * (l.q[1] - l.p[1]) - (y - l.p[1]) * (l.q[0] - l.p[0])) / L;
      return t > 0.01 && t < 0.99 && off < 0.05 ? t : null;
    }).filter((t) => t !== null).sort((a, b) => a - b), 1];
    const tr = lineW(tgOf("ridge", l), cuts);
    chainLine("ridge", `ridge-${i + 1}`, `อกไก่ เส้น ${i + 1}`, `R${i + 1}`, Pr, cuts, L, tr, ridgeRun(tr));
  });

  // supports (สะพาน): interior rafter reaction ≈ w × span per rafter, spread over the rafter spacing; spans between ตุ๊กตา
  const supWarn = []; // (the warnings list starts further down)
  const supRun = (tr) => (section, count, L, j = 0) => simpleBeam({ ...base, section, selfW: section.w * count, transfer: tr[j] ?? 0, L, count });
  (TS ? [] : fr.supports).forEach((x, i) => {
    if (!roof.dang) { const a0 = [...x.a, x.za], b0 = [...x.b, x.zb], L0 = Math.hypot(b0[0] - a0[0], b0[1] - a0[1]), n = Math.max(1, Math.ceil(L0 / roof.frame.postSp - 1e-9));
      const c = Array.from({ length: n + 1 }, (_, k) => k / n), tr = lineW(tgOf("support", i), c);
      return chainLine("support", `support-${i + 1}`, `สะพาน S${i + 1}`, `S${i + 1}`, (t) => lerp(a0, b0, t), c, L0, tr, supRun(tr)); }
    // posts placed by the engineer: the support spans between the ดั้ง / ตุ๊กตา on its line (its ends need one each)
    const a = [...x.a, x.za], b = [...x.b, x.zb], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const ts = roof.dang.map(([px, py]) => { const t = ((px - a[0]) * (b[0] - a[0]) + (py - a[1]) * (b[1] - a[1])) / (L * L), off = Math.abs((px - a[0]) * (b[1] - a[1]) - (py - a[1]) * (b[0] - a[0])) / L; return off < 0.05 && t > -0.01 && t < 1.01 ? Math.min(1, Math.max(0, t)) : null; }).filter((t) => t !== null);
    const ends = [ts.some((t) => t < 0.01), ts.some((t) => t > 0.99)];
    if (!ends[0] || !ends[1]) supWarn.push(`สะพาน S${i + 1}: ปลาย${!ends[0] && !ends[1] ? "ทั้งสองข้าง" : !ends[0] ? "ต้น" : "ท้าย"}ไม่มีดั้ง/ตุ๊กตารับ — วางดั้งที่ปลายสะพาน (เครื่องมือ "ดั้ง")`);
    const cuts = [...new Set([0, ...ts.filter((t) => t > 0.01 && t < 0.99), 1])].sort((p, q) => p - q), P = (t) => a.map((v, k) => v + (b[k] - v) * t);
    const tr = lineW(tgOf("support", i), cuts);
    chainLine("support", `support-${i + 1}`, `สะพาน S${i + 1}`, `S${i + 1}`, P, cuts, L, tr, supRun(tr));
  });

  // Plates bearing on plates (user 2026-11-03: "ทั้งคานทั้งอะเส"): every post (ดั้ง / ตุ๊กตา) and every end of an interior plate
  // that lands inside another plate is a point load on that plate; the wall plates (A) are designed with those loads too.
  // Each plate member carries `bear`: the loads it hands down to the structure [{ p: [x, y], P }] (roofLink sums them).
  const warnings = [...supWarn, ...warnings0, ...(TR?.error ? [`ระบบโครงถัก: ${TR.error} — คำนวณแบบโครงหลังคาธรรมดาแทน`] : []), ...(TS ? TR.warnings : [])], near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.05;
  const postLoad = (pt) => members.reduce((t, x) => t
    + ((x.group === "ridge" || x.group === "support") ? (near(x.p, pt) ? Math.max(0, x.r.Rl ?? x.r.R) : 0) + (near(x.q, pt) ? Math.max(0, x.r.Rr ?? x.r.R) : 0) : 0) // continuous: the end's own reaction (an uplifted end adds nothing)
    + ((x.group === "hip" || x.group === "valley") && near(x.q, pt) ? Math.max(0, x.r.RvTop ?? x.r.Rmin) : 0) // an uplifting hip end adds nothing
    + ((x.group === "hip" || x.group === "valley") ? (x.r.RvMid ?? []).filter((v) => near(v.p, pt)).reduce((t, v) => t + Math.max(0, v.P), 0) : 0), 0); // hip resting on a สะพาน end / ตุ๊กตา
  const alongSeg = (a, b, pt, tol = 0.15) => { // position (m from a) of a point lying inside segment a-b, else null
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]), t = ((pt[0] - a[0]) * (b[0] - a[0]) + (pt[1] - a[1]) * (b[1] - a[1])) / (L * L);
    const off = Math.abs((pt[0] - a[0]) * (b[1] - a[1]) - (pt[1] - a[1]) * (b[0] - a[0])) / L;
    return t > 0.01 && t < 0.99 && off < tol ? t * L : null;
  };
  const alongSegT = (a, b, pt) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]), t = ((pt[0] - a[0]) * (b[0] - a[0]) + (pt[1] - a[1]) * (b[1] - a[1])) / (L * L);
    return t > 0.005 && t < 0.995 && Math.abs((pt[0] - a[0]) * (b[1] - a[1]) - (pt[1] - a[1]) * (b[0] - a[0])) / L < 0.05 ? t * L : null; };
  const cols = roof.columns ?? [];
  // wall-plate spans (A): drawn plates split at the columns on them, or the outline edges
  const platesIn = roof.plates?.length ? roof.plates : (roof.columns?.length ? g.pts.map((a, i) => ({ a, b: g.pts[(i + 1) % g.pts.length] })) : []);
  const aSpans = [];
  if (platesIn.length) {
    platesIn.forEach((ln, i) => {
      const L = Math.hypot(ln.b[0] - ln.a[0], ln.b[1] - ln.a[1]);
      if (L < 0.1) return;
      const cuts = [0, ...cols.map((c) => {
        const t = ((c[0] - ln.a[0]) * (ln.b[0] - ln.a[0]) + (c[1] - ln.a[1]) * (ln.b[1] - ln.a[1])) / (L * L);
        const off = Math.abs((c[0] - ln.a[0]) * (ln.b[1] - ln.a[1]) - (c[1] - ln.a[1]) * (ln.b[0] - ln.a[0])) / L;
        return t > 0.01 && t < 0.99 && off < 0.05 ? t : null;
      }).filter((t) => t !== null).sort((x, y) => x - y), 1];
      const P = (t) => [ln.a[0] + (ln.b[0] - ln.a[0]) * t, ln.a[1] + (ln.b[1] - ln.a[1]) * t, g.H];
      // an end piece beyond the last column on a line with columns = cantilever plate (อะเสยื่น) — its free end carries nothing
      const hasCol = (t) => cols.some((c) => Math.hypot(c[0] - (ln.a[0] + (ln.b[0] - ln.a[0]) * t), c[1] - (ln.a[1] + (ln.b[1] - ln.a[1]) * t)) < 0.05);
      const nCol = cuts.filter((t) => hasCol(t)).length;
      cuts.slice(1).forEach((t, j) => {
        const t0 = cuts[j], free = nCol > 0 ? (t0 === 0 && !hasCol(0) ? "p" : t === 1 && !hasCol(1) ? "q" : null) : null;
        aSpans.push({ line: i, id: `plate-${i + 1}-${j + 1}`, label: `${free ? "อะเสยื่น" : "อะเส"} เส้น ${i + 1}${cuts.length > 2 ? ` ช่วง ${j + 1}/${cuts.length - 1}` : ""}`, p: P(t0), q: P(t), L: (t - t0) * L, free, loads: [], nCol, nSpan: cuts.length - 1 });
      });
    });
  } else {
    g.pts.forEach((p, i) => { const q = g.pts[(i + 1) % g.pts.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]), n = Math.max(1, Math.round(d.plateDiv?.[i + 1] ?? Math.ceil(L / d.plateSpan - 1e-9)));
      for (let k = 0; k < n; k++) aSpans.push({ line: i, id: n > 1 ? `plate-${i + 1}-${k + 1}` : `plate-${i + 1}`, label: n > 1 ? `อะเส ขอบ ${i + 1} ช่วง ${k + 1}/${n}` : `อะเส ขอบ ${i + 1}`, p: [...lerp(p, q, k / n), g.H], q: [...lerp(p, q, (k + 1) / n), g.H], L: L / n, free: null, loads: [] }); });
  }
  // spans along a "wall" edge (multi-level roof, user 2026-11-24): the wall plate fixed to the higher wall at the roof top there —
  // its height follows the roof surface on that line, its load = the rafters' upper-end reactions (not the wall-end reaction)
  const wallK = (sp) => (g.wallEdges ?? []).find((k) => { const a = g.pts[k], b = g.pts[(k + 1) % g.pts.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const on = (pt) => { const t = ((pt[0] - a[0]) * (b[0] - a[0]) + (pt[1] - a[1]) * (b[1] - a[1])) / (L * L); return t > -0.01 && t < 1.01 && Math.abs((pt[0] - a[0]) * (b[1] - a[1]) - (pt[1] - a[1]) * (b[0] - a[0])) / L < 0.05; };
    return on(sp.p) && on(sp.q); });
  // load: the governing rafter's upper reaction for every rafter that really ends on this span (near hip corners the jacks end on the
  // hips, whose tops are point loads here), spread over the span; height = the highest roof point along the span (the plate is level)
  const onSpan = (sp, pt) => { const L = Math.hypot(sp.q[0] - sp.p[0], sp.q[1] - sp.p[1]), t = ((pt[0] - sp.p[0]) * (sp.q[0] - sp.p[0]) + (pt[1] - sp.p[1]) * (sp.q[1] - sp.p[1])) / (L * L);
    return t > -0.01 && t < 1.01 && Math.abs((pt[0] - sp.p[0]) * (sp.q[1] - sp.p[1]) - (pt[1] - sp.p[1]) * (sp.q[0] - sp.p[0])) / L < 0.05; };
  for (const sp of TS ? [] : aSpans) { const k = wallK(sp); if (k === undefined) continue;
    const nR = fr.rafters.filter((r) => onSpan(sp, r.q[2] >= r.p[2] ? r.q : r.p)).length, z = Math.max(...Array.from({ length: 21 }, (_, i) => wallTopZ(g, k, lerp(sp.p, sp.q, i / 20))));
    sp.top = true; sp.wR = (Math.max(0, rTop) * nR) / Math.max(sp.L, 1e-6); sp.p = [sp.p[0], sp.p[1], z]; sp.q = [sp.q[0], sp.q[1], z]; // (replaced by the per-rafter loads below)
    sp.label = sp.label.replace(/^อะเส/, "อะเสยึดผนัง"); }
  // per-rafter path: the rafter reactions left over (wall seats, tops on a wall edge) land on the wall-plate span they stand on; each span gets
  // the equivalent UDL of its own reactions (sp.wR; cantilever spans about their column), sp.raf keeps the points (rc spans send them as they are)
  if (!TS) {
    for (const sp of aSpans) { sp.wR = 0; sp.raf = []; }
    for (const pt of rafPts) {
      let best = null, bo = 0.08;
      for (const sp of aSpans) { const r = segAt(sp.p, sp.q, pt.p); if (r.t > -0.005 && r.t < 1.005 && r.off < bo - 1e-9) { bo = r.off; best = { sp, s: Math.min(sp.L, Math.max(0, r.s)) }; } }
      if (best) best.sp.raf.push({ s: best.s, P: pt.P, p: pt.p }); else rafLoose.push(pt);
    }
    // strips along the whole drawn line (a rafter next to a column feeds both spans), each span its own window
    const byLine = new Map(); aSpans.forEach((sp) => (byLine.get(sp.line) ?? byLine.set(sp.line, []).get(sp.line)).push(sp));
    for (const sps of byLine.values()) {
      const o = sps[0].p, L0 = Math.hypot(sps[0].q[0] - o[0], sps[0].q[1] - o[1]) || 1, u = [(sps[0].q[0] - o[0]) / L0, (sps[0].q[1] - o[1]) / L0];
      const pr = (pt) => (pt[0] - o[0]) * u[0] + (pt[1] - o[1]) * u[1], ends = sps.flatMap((sp) => [pr(sp.p), pr(sp.q)]), lo = Math.min(...ends), hi = Math.max(...ends);
      const it = strips(sps.flatMap((sp) => sp.raf.map((x) => ({ s: pr(x.p) - lo, P: x.P }))), hi - lo);
      for (const sp of sps) { const a = pr(sp.p) - lo, b = pr(sp.q) - lo, u0 = Math.min(a, b), u1 = Math.max(a, b);
        const fixedEnd = sp.free === "p" ? (b > a ? "1" : "0") : sp.free === "q" ? (a > b ? "1" : "0") : null;
        sp.wR = wEqOf(it, u0, u1, fixedEnd); sp.rafW = sp.raf.reduce((t, x) => t + x.P, 0); }
    }
  }
  // trussed roof: no uniform rafter load on the wall plates — each truss end is a point load on the span it stands on;
  // ends on a span end (column / corner) or on no span go straight down (trussDown → bearDirect)
  const trussDown = [];
  if (TS) {
    for (const sp of aSpans) sp.wR = 0;
    for (const b of TR.bear) {
      const ai = aSpans.findIndex((sp) => alongSegT(sp.p, sp.q, b.p) !== null);
      if (ai >= 0) aSpans[ai].loads.push({ P: b.P, a: alongSegT(aSpans[ai].p, aSpans[ai].q, b.p), from: b.from });
      else trussDown.push({ p: b.p, P: b.P, from: b.from });
    }
  }
  // interior plates (B): two crossing inside both are not two simple spans side by side — the shorter one (stiffer) is the main
  // plate, the other is cut at the crossing and rests on it (same rule as the RC beams; ties: the one drawn first)
  // an interior plate lying along an RC roof beam of the structure is not a steel member: the posts on it stand on the RC beam (user 2026-11-05)
  const onGuide = (ln) => (roof.guide?.beams ?? []).some((b) => { const dx = b.b[0] - b.a[0], dy = b.b[1] - b.a[1], L2 = dx * dx + dy * dy || 1, tol = Math.max((b.w ?? 0.2) / 2, 0.05) + 0.1;
    const dist = (pt) => { const t = Math.max(0, Math.min(1, ((pt[0] - b.a[0]) * dx + (pt[1] - b.a[1]) * dy) / L2)); return Math.hypot(pt[0] - (b.a[0] + t * dx), pt[1] - (b.a[1] + t * dy)); };
    return dist(ln.a) <= tol && dist(ln.b) <= tol && dist([(ln.a[0] + ln.b[0]) / 2, (ln.a[1] + ln.b[1]) / 2]) <= tol; });
  const raw = (roof.innerPlates ?? []).map((ln, k) => ({ a: ln.a, b: ln.b, k })).filter((ln) => Math.hypot(ln.b[0] - ln.a[0], ln.b[1] - ln.a[1]) >= 0.3 && !onGuide(ln));
  const crossings = [];
  for (let changed = true, guard = 0; changed && guard < 200; guard++) {
    changed = false;
    outer: for (let i = 0; i < raw.length; i++) for (let j = i + 1; j < raw.length; j++) {
      const P = raw[i], Q = raw[j], dP = [P.b[0] - P.a[0], P.b[1] - P.a[1]], dQ = [Q.b[0] - Q.a[0], Q.b[1] - Q.a[1]], den = dP[0] * dQ[1] - dP[1] * dQ[0];
      if (Math.abs(den) < 1e-9) continue;
      const w = [Q.a[0] - P.a[0], Q.a[1] - P.a[1]], s1 = (w[0] * dQ[1] - w[1] * dQ[0]) / den, s2 = (w[0] * dP[1] - w[1] * dP[0]) / den, LP = Math.hypot(...dP), LQ = Math.hypot(...dQ);
      if (s1 * LP < 0.05 || s1 * LP > LP - 0.05 || s2 * LQ < 0.05 || s2 * LQ > LQ - 0.05) continue;
      const J = [P.a[0] + dP[0] * s1, P.a[1] + dP[1] * s1];
      if (cols.some((c) => near(c, J))) continue;
      const sec = LQ < LP - 1e-6 ? P : Q, si = sec === P ? i : j, main = sec === P ? Q : P;
      crossings.push({ p: J, main: main.k, sec: sec.k });
      raw.splice(si, 1, { a: sec.a, b: J, k: sec.k, piece: 1 }, { a: J, b: sec.b, k: sec.k, piece: 2 });
      changed = true; break outer;
    }
  }
  const nPieces = {}; raw.forEach((r) => { nPieces[r.k] = (nPieces[r.k] ?? 0) + 1; });
  const lines = raw.map((r) => ({ ...r, id: nPieces[r.k] > 1 ? `inner-${r.k + 1}-${r.piece}` : `inner-${r.k + 1}`, tag: nPieces[r.k] > 1 ? `B${r.k + 1}${r.piece === 1 ? "a" : "b"}` : `B${r.k + 1}`, L: Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1]) }));
  for (const c of crossings) warnings.push(`อะเสช่วงใน B${c.main + 1} กับ B${c.sec + 1} ตัดกันที่ (${c.p[0].toFixed(2)}, ${c.p[1].toFixed(2)}) ไม่มีเสา — คิด B${c.sec + 1} (ช่วงยาวกว่า) วางบน B${c.main + 1}`);
  // posts with their loads, each on the first plate found under it: interior plate → wall-plate span → column / wall line
  // own weight of each post (estimated with the minimum section; the difference to the designed section goes down where it stands)
  // is part of the load it hands to what it stands on (2026-12-22: the weight of a ดั้ง on an interior plate went straight down → "no column")
  const postWEst = (SECTIONS.C ?? []).find((x) => x.name === d.minSec)?.w ?? 0;
  const posts = (TS ? [] : fr.posts).filter((pt) => pt.kind === "ดั้ง" || pt.kind === "ตุ๊กตา").map((pt) => ({ ...pt, pp: [pt.x, pt.y], wEst: pt.len > 0 ? postWEst * (d.counts?.post ?? 2) * pt.len : 0 })).map((po) => ({ ...po, P: postLoad(po.pp) + po.wEst }));
  // a ridge / สะพาน end with no post under it (a gable ridge running out over the verge, the post on the gable wall) hands its reaction to the
  // nearest post on the same line (found by the per-rafter audit 2026-12-16: 2 × 197 kg of a gable roof went nowhere); none → warning, straight down
  const orphan = [];
  for (const x of members) if (x.group === "ridge" || x.group === "support") for (const [pt, R] of [[x.p, x.r.Rl ?? x.r.R], [x.q, x.r.Rr ?? x.r.R]]) {
    if (!(R > 0) || posts.some((po) => near(po.pp, pt)) || members.some((y) => y !== x && (y.group === "ridge" || y.group === "support") && (near(y.p, pt) || near(y.q, pt)))) continue;
    const L = Math.hypot(x.q[0] - x.p[0], x.q[1] - x.p[1]), u = [(x.q[0] - x.p[0]) / L, (x.q[1] - x.p[1]) / L];
    const cand = posts.filter((po) => Math.abs((po.x - pt[0]) * u[1] - (po.y - pt[1]) * u[0]) < 0.05 && Math.hypot(po.x - pt[0], po.y - pt[1]) <= L + 0.05)
      .sort((a, b) => Math.hypot(a.x - pt[0], a.y - pt[1]) - Math.hypot(b.x - pt[0], b.y - pt[1]));
    if (cand.length) cand[0].P += R; else orphan.push({ p: [pt[0], pt[1]], P: R, from: x.label });
  }
  for (const po of posts) {
    const li = lines.findIndex((ln) => alongSeg(ln.a, ln.b, po.pp) !== null);
    if (li >= 0) { po.on = { inner: li, a: alongSeg(lines[li].a, lines[li].b, po.pp) }; continue; }
    const ai = aSpans.findIndex((sp) => alongSeg(sp.p, sp.q, po.pp, 0.05) !== null);
    if (ai >= 0) { po.on = { wall: ai, a: alongSeg(aSpans[ai].p, aSpans[ai].q, po.pp, 0.05) }; continue; }
    if (cols.some((c) => near(c, po.pp))) { po.on = { column: true }; continue; }
    const onLine = (a, b) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]), t = ((po.x - a[0]) * (b[0] - a[0]) + (po.y - a[1]) * (b[1] - a[1])) / (L * L);
      return t > -0.01 && t < 1.01 && Math.abs((po.x - a[0]) * (b[1] - a[1]) - (po.y - a[1]) * (b[0] - a[0])) / L < 0.05; };
    if (aSpans.some((sp) => onLine(sp.p, sp.q)) || g.pts.some((a, i) => onLine(a, g.pts[(i + 1) % g.pts.length]))) { po.on = { wallLine: true }; continue; }
    po.on = null;
  }
  // interior plates (B): two drawn plates on one line meeting end to end AT A COLUMN may be one continuous beam over that column
  // (the engineer sets the joint "cont"); pieces cut at a crossing rest on the main plate and stay separate
  const ldir = (ln) => { const L = Math.hypot(ln.b[0] - ln.a[0], ln.b[1] - ln.a[1]); return [(ln.b[0] - ln.a[0]) / L, (ln.b[1] - ln.a[1]) / L]; };
  const bPar = lines.map((_, k) => k), bRoot = (k) => (bPar[k] === k ? k : (bPar[k] = bRoot(bPar[k])));
  const bAll = lines.map((_, k) => k), bAllRoot = (k) => (bAll[k] === k ? k : (bAll[k] = bAllRoot(bAll[k])));
  lines.forEach((P, i) => lines.forEach((Q, j) => {
    if (j <= i || P.k === Q.k) return;
    const u = ldir(P), v = ldir(Q);
    if (Math.abs(u[0] * v[1] - u[1] * v[0]) > 1e-3) return;
    const sh = [[P.a, Q.a, P.b, Q.b], [P.a, Q.b, P.b, Q.a], [P.b, Q.a, P.a, Q.b], [P.b, Q.b, P.a, Q.a]].find(([x, y]) => Math.hypot(x[0] - y[0], x[1] - y[1]) < 0.02);
    if (!sh) return;
    const [pt, , oP, oQ] = sh;
    if ((oP[0] - pt[0]) * (oQ[0] - pt[0]) + (oP[1] - pt[1]) * (oQ[1] - pt[1]) >= 0) return; // both on the same side = overlapping, not end to end
    if (!cols.some((c) => near(c, pt)) || trussOpt(P.id, P.L, false) || trussOpt(Q.id, Q.L, false)) return;
    const cont = jointCont(pt, false);
    plateJoints.push({ key: jKey(pt), p: [pt[0], pt[1]], kind: "B", cont, set: d.plateJoint?.[jKey(pt)] != null, tags: [P.tag, Q.tag], ids: [P.id, Q.id] });
    bAll[bAllRoot(j)] = bAllRoot(i);
    if (cont) bPar[bRoot(j)] = bRoot(i);
  }));
  const bGroup = new Map();
  { const by = new Map(); lines.forEach((_, k) => { const r = bRoot(k); if (!by.has(r)) by.set(r, []); by.get(r).push(k); });
    for (const G of by.values()) if (G.length > 1) G.forEach((k) => bGroup.set(k, G)); }
  const bChainKeys = (k) => plateJoints.filter((j) => j.kind === "B" && j.ids.some((id) => lines.findIndex((l) => l.id === id) >= 0 && bAllRoot(lines.findIndex((l) => l.id === id)) === bAllRoot(k))).map((j) => j.key);
  // interior plates, the ones resting on others first; ends inside another interior plate are point loads on it
  const done = new Map();
  const restingOf = (k) => { const ln = lines[k]; return lines.map((o, j) => (j !== k && [o.a, o.b].some((e) => alongSeg(ln.a, ln.b, e) !== null) ? j : null)).filter((j) => j !== null); };
  const loadsOf = (k, resting) => { const ln = lines[k]; return [
    ...posts.filter((po) => po.on?.inner === k && po.P > 0).map((po) => ({ P: po.P, a: po.on.a, from: po.kind })),
    ...resting.filter((j) => done.has(j)).flatMap((j) => { const o = lines[j], r = done.get(j).r;
      return [[o.a, r.Rl], [o.b, r.Rr]].map(([e, R]) => { const a = alongSeg(ln.a, ln.b, e); return a === null ? null : { P: Math.max(0, R), a, from: o.tag }; }); }),
  ].filter(Boolean); };
  const designOne = (k, loads) => {
    const ln = lines[k], tro = trussOpt(ln.id, ln.L, false);
    if (!tro || !pushTruss("plate", ln.id, `อะเสช่วงใน ${ln.tag}`, [...ln.a, g.H], [...ln.b, g.H], ln.L, 0, loads, tro))
      addMember("plate", "plate", "plate", ln.id, `อะเสช่วงใน ${ln.tag}`, [...ln.a, g.H], [...ln.b, g.H], ln.L,
        (section, count) => { // the frozen sheet checks L/360; the engineer's limit (d.plateDefl, as the wall plates) applies here too (2026-12-22)
          const r = pointBeam({ ...base, section, selfW: section.w * count, loads, L: ln.L, count }), dAllow = (ln.L * 100) / limP;
          return { ...r, dAllow, ok: r.fb <= r.Fb && r.d <= dAllow }; });
    if (!tro && (d.plateKind ?? "c") === "auto" && d.memberTruss?.[ln.id] !== false && !members[members.length - 1].r.ok) {
      const cm = members.pop();
      if (!pushTruss("plate", ln.id, `อะเสช่วงใน ${ln.tag}`, [...ln.a, g.H], [...ln.b, g.H], ln.L, 0, loads, { ...(d.truss ?? {}) })) members.push(cm);
    }
    const mem = members.pop();
    Object.assign(mem, { tag: ln.tag, inner: true, loads, k: ln.k, chainKeys: bChainKeys(k) });
    done.set(k, mem);
  };
  // a continuous run of interior plates: solved with contBeam over the end supports and the columns between (point loads only + each
  // piece's own weight by superposition); one section for the whole run (lineChoose) → uniform EI, one consistent solution
  const designGroup = (G) => {
    const u = ldir(lines[G[0]]), o = lines[G[0]].a, tt = (pt) => (pt[0] - o[0]) * u[0] + (pt[1] - o[1]) * u[1];
    const ks = [...G].sort((a, b) => Math.min(tt(lines[a].a), tt(lines[a].b)) - Math.min(tt(lines[b].a), tt(lines[b].b)));
    const segs = splitByFix(ks, (k) => lines[k].id);
    if (segs.length > 1) { markCut(segs, (k) => lines[k].id); segs.forEach((sg) => (sg.length > 1 ? designGroup(sg) : designOne(sg[0], loadsOf(sg[0], restingOf(sg[0]))))); return; }
    const flip = ks.map((k) => tt(lines[k].b) < tt(lines[k].a)), x = [0];
    ks.forEach((k) => x.push(x[x.length - 1] + lines[k].L));
    const lds = ks.map((k) => loadsOf(k, restingOf(k))), Lt = x[x.length - 1], sup = x.map(() => true);
    const pts = ks.flatMap((k, j) => lds[j].filter((l) => l.P > 0).map((l) => ({ at: x[j] + (flip[j] ? lines[k].L - l.a : l.a), P: l.P, from: l.from })));
    const cache = new Map();
    const solve = (EIs) => { const key = EIs.map((v) => v.toFixed(0)).join(",");
      if (!cache.has(key)) { const lo = solveBeam({ x, sup, EI: EIs, loads: [{ a: 0, b: Lt, wa: 0, wb: 0 }, ...pts] }), un = solveBeam({ x, sup, EI: EIs, loads: [{ a: 0, b: Lt, wa: 1, wb: 1 }] });
        cache.set(key, lo.error || un.error ? null : { lo: prof(lo, EIs, pts.map((p) => p.at)), un: prof(un, EIs, pts.map((p) => p.at)) }); }
      return cache.get(key); };
    if (!solve(ks.map(() => 1))) { ks.forEach((k, j) => designOne(k, lds[j])); return; } // cannot be solved → simple spans as before
    const run = (j) => (section, count) => {
      const EIc = (d.E * section.Ix * count) / 1e4, EIs = ks.map(() => EIc), pr = solve(EIs), Ls = lines[ks[j]].L, sw = section.w * count;
      const s0 = simpleBeam({ ...base, section, selfW: sw, transfer: 0, L: Ls, count });
      const a = pr.lo[j], un = pr.un[j], Ms = [...a.M.map((m, i) => m + sw * un.M[i]), ...a.Mk.map((m, i) => m + sw * un.Mk[i])], Mpos = Math.max(0, ...Ms), Mneg = Math.max(0, ...Ms.map((m) => -m)), Mx = Math.max(Mpos, Mneg);
      const dd = Math.max(...a.v.map((v, i) => Math.abs(v + sw * un.v[i]))) * 100, dAllow = (Ls * 100) / limP, fb = (Mx * 100) / (count * s0.section.Sx);
      const R0 = a.V0 + sw * un.V0, R1 = -(a.V1 + sw * un.V1), [Rl, Rr] = flip[j] ? [R1, R0] : [R0, R1];
      return { ...s0, w: sw, Mx, Mpos, Mneg, SxReq: (Mx * 100) / s0.Fb, fb, d: dd, dAllow, Ld: Ls, mode: "cont", Rl, Rr, R: Math.max(Rl, Rr), cont: true, cant: false,
        P: pts.filter((p) => p.at > x[j] - 1e-6 && p.at < x[j + 1] + 1e-6).reduce((t, p) => t + p.P, 0), ok: fb <= s0.Fb && dd <= dAllow };
    };
    const runInfo = { tags: ks.map((k) => lines[k].tag), n: ks.length, L: Lt };
    const force = lineChoose(ks.map((k) => lines[k].id), (sec, c) => ks.map((_, j) => run(j)(sec, c))); // one section for the run
    ks.forEach((k, j) => { const ln = lines[k];
      addMember("plate", "plate", "plate", ln.id, `อะเสช่วงใน ${ln.tag}`, [...ln.a, g.H], [...ln.b, g.H], ln.L, run(j), { force });
      done.set(k, Object.assign(members.pop(), { tag: ln.tag, inner: true, loads: lds[j], k: ln.k, run: { ...runInfo, j }, chainKeys: bChainKeys(k) })); });
  };
  for (let pass = 0; pass < lines.length + 1 && done.size < lines.length; pass++) {
    lines.forEach((ln, k) => {
      if (done.has(k)) return;
      const G = bGroup.get(k) ?? [k];
      const waiting = G.some((kk) => restingOf(kk).some((j) => !G.includes(j) && !done.has(j)));
      if (waiting && pass < lines.length) return; // wait for the plates that bear on this one
      if (G.length > 1) designGroup(G); else designOne(k, loadsOf(k, restingOf(k)));
    });
  }
  const inner = lines.map((_, k) => done.get(k)).filter(Boolean);
  // where an interior-plate end goes: another interior plate (already a load on it), a wall-plate span (point load on it), else down
  const endHost = (e, self) => {
    if (lines.some((o, j) => done.get(j) !== self && alongSeg(o.a, o.b, e) !== null)) return { inner: true };
    const ai = aSpans.findIndex((sp) => alongSeg(sp.p, sp.q, e, 0.05) !== null);
    return ai >= 0 ? { wall: ai, a: alongSeg(aSpans[ai].p, aSpans[ai].q, e, 0.05) } : null;
  };
  for (const m of inner) {
    m.bear = [];
    for (const [e, R] of [[m.p, m.r.Rl], [m.q, m.r.Rr]]) {
      const h = endHost(e, m);
      if (h?.wall !== undefined) aSpans[h.wall].loads.push({ P: Math.max(0, R), a: h.a, from: m.tag });
      else if (!h) m.bear.push({ p: [e[0], e[1]], P: Math.max(0, R) });
    }
  }
  for (const po of posts) if (po.on?.wall !== undefined && po.P > 0) aSpans[po.on.wall].loads.push({ P: po.P, a: po.on.a, from: po.kind });

  // wall plate (อะเส): rafter reaction at the wall (uniform) + point loads from posts / interior plates standing on the span.
  // d.plateSupport: "span" (default) simple span between columns · "cont" continuous over the columns (M × 0.8, deflection × 0.53,
  // applied to the whole span result — an approximation) · "beam" on an RC ring beam all along: the plate only spans between
  // anchor bolts d.plateAnchor (m, default 1.0); its load and the point loads go straight down into the RC beam.
  // d.plateDefl: deflection limit L/360 (default) or L/240 (roof without a hung ceiling); stress check unchanged (Fb = 0.6Fy)
  // a wall-plate span lying along an RC roof beam of the structure (roof.guide.beams, user 2026-11-05) rests on that beam: it is
  // designed as "beam" (anchors) and its load goes into the beam, whatever d.plateSupport says; spans with no beam under them keep it
  const gBeams = roof.guide?.beams ?? [];
  const autoPlates = !roof.plates?.length; // no wall plate drawn: the outline edges stand in for them
  const segDist = (pt, b) => { const dx = b.b[0] - b.a[0], dy = b.b[1] - b.a[1], L2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((pt[0] - b.a[0]) * dx + (pt[1] - b.a[1]) * dy) / L2)); return Math.hypot(pt[0] - (b.a[0] + t * dx), pt[1] - (b.a[1] + t * dy)); };
  const onRCBeam = (sp) => (d.plateSupport ?? "cont") !== "rc" && gBeams.some((b) => { const tol = Math.max((b.w ?? 0.2) / 2, 0.05) + 0.1; return segDist(sp.p, b) <= tol && segDist(sp.q, b) <= tol && segDist(lerp(sp.p, sp.q, 0.5), b) <= tol; });
  const plateRun = (section, count, L, pl = [], mode0 = null, wT = rWall / D) => {
    const mode = mode0 ?? d.plateSupport ?? "cont", Ld = mode === "beam" ? Math.min(L, d.plateAnchor > 0.1 ? d.plateAnchor : 1.0) : L, onBeam = mode === "beam";
    const r = !onBeam && pl.length ? pointBeam({ ...base, section, selfW: section.w * count, transfer: wT, L: Ld, count, loads: pl })
      : simpleBeam({ ...base, section, selfW: section.w * count, transfer: wT, L: Ld, count });
    const km = 1, kd = 1, lim = d.plateDefl === 240 ? 240 : 360; // "cont" lines are solved as continuous beams (contRun); a lone span stays simple
    const fb = r.fb * km, dd = r.d * kd, dAllow = (Ld * 100) / lim;
    return { ...r, Mx: r.Mx * km, SxReq: r.SxReq * km, fb, d: dd, dAllow, Ld, mode, Rl: r.Rl ?? r.R, Rr: r.Rr ?? r.R, ok: fb <= r.Fb && dd <= dAllow };
  };
  // cantilever plate (อะเสยื่น, fixed at its column): UDL M ×4 / δ ×9.6 of the simple span; point loads P at x from the column add
  // P·x to the moment and P·x²(3L − x)/(6EI) to the tip deflection
  const cantRun = (section, count, L, pl = [], fixedAt = "p", wT) => {
    const r = plateRun(section, count, L, [], null, wT), EI = d.E * section.Ix * count, xs = pl.map((l) => ({ P: l.P, x: fixedAt === "p" ? l.a : L - l.a }));
    const Mx = r.Mx * 4 + xs.reduce((t, l) => t + l.P * l.x, 0), fb = (r.fb * Mx) / (r.Mx || 1), dd = r.d * 9.6 + xs.reduce((t, l) => t + (l.P * (l.x * 100) ** 2 * (3 * L * 100 - l.x * 100)) / (6 * EI), 0), dAllow = r.dAllow * 2;
    return { ...r, Mx, SxReq: (r.SxReq * Mx) / (r.Mx || 1), fb, d: dd, dAllow, R: r.w * (r.Ld ?? L) + xs.reduce((t, l) => t + l.P, 0), cant: true, ok: fb <= r.Fb && dd <= dAllow };
  };
  // "cont" (default, user 2026-11-04): each wall-plate line (one drawn plate / outline edge) is a real continuous beam over its columns,
  // solved with contBeam (as the RC beams): rafter load w + point loads (posts, interior plates) and, by superposition, a unit UDL for
  // the plate's own weight (w × section weight). Uniform EI along the line (the moments depend on the EI ratios only; exact when one
  // section is used). Each span is checked with its own M+ (mid) / M− (over the columns), the true deflection (L/360 or L/240,
  // cantilever end 2L) and gives its end shears as the loads on the columns. Lines with fewer than 2 supports fall back to plateRun.
  const lim = d.plateDefl === 240 ? 240 : 360, wR = rWall / D;
  function prof(res, EIs = null, at = []) { return res.el.map((el, e) => { // at = line positions of point loads: M there too (Mk; the 40 samples missed the peak under a point load, 2026-12-14) // deflection along each element (×EI when EIs is null, EI = 1): v'' = +M/EI (v up, sagging M > 0; was −M = bent the wrong way, verification 2026-11-04), matched to the node values
    const n = 40, h = el.L / n, I1 = [0], I2 = [0], E = EIs ? EIs[e] : 1;
    for (let i = 1; i <= n; i++) { const k0 = el.M((i - 1) * h) / E, k1 = el.M(i * h) / E; I1.push(I1[i - 1] + ((k0 + k1) / 2) * h); I2.push(I2[i - 1] + ((I1[i - 1] + I1[i]) / 2) * h); }
    const [d0, d1] = el.d, c1 = (d1 - d0 - I2[n]) / el.L;
    const ks = at.map((t) => t - el.x0).filter((t) => t > -1e-9 && t < el.L + 1e-9);
    return { M: Array.from({ length: n + 1 }, (_, i) => el.M(i * h)), Mk: ks.flatMap((t) => [el.M(Math.max(0, t - 1e-9)), el.M(Math.min(el.L, t + 1e-9))]), v: I2.map((v, i) => v + d0 + c1 * i * h), V0: el.V(0), V1: el.V(el.L - 1e-9) };
  }); }
  const rcDirect = (sp) => (d.plateSupport ?? "cont") === "rc" || (autoPlates && onRCBeam(sp));
  const bearDirect = [...trussDown, ...orphan];
  if (orphan.length) warnings.push(`ปลาย${[...new Set(orphan.map((o) => o.from))].join(", ")} ไม่มีดั้ง/ตุ๊กตารับ (${Math.round(orphan.reduce((t, o) => t + o.P, 0))} กก. ส่งลงตรงจุดนั้น) — วางดั้งที่ปลาย`);
  // hip / valley low end (audit 2026-12-14): its seat on the wall corner carries the hip's own lower reaction (jack tops + overhang) — it went
  // nowhere before; straight down at the corner (a column there, else roofLink snaps it to the nearest column / beam)
  for (const x of members) if ((x.group === "hip" || x.group === "valley") && x.seat && x.r.RvLow > 0) bearDirect.push({ p: x.seat, P: x.r.RvLow, from: x.label });
  if (rafLoose.length) { const W = rafLoose.reduce((t, x) => t + x.P, 0); for (const x of rafLoose) bearDirect.push({ p: x.p, P: x.P, from: "จันทัน (ไม่มีอะเส/สะพานรับ)" });
    if (W > 1) warnings.push(`จันทัน ${rafLoose.length} จุด (${Math.round(W)} กก.) ไม่ได้วางบนอะเส / สะพาน / ตะเข้ — ส่งลงตรงจุดนั้น (เสา / คานที่ใกล้ที่สุด) ให้ตรวจว่าเขียนอะเสครบทุกขอบหรือไม่`); }
  {
    for (const sp of aSpans.filter(rcDirect)) {
      if (sp.raf) for (const x of sp.raf) bearDirect.push({ p: x.p, P: x.P, from: "จันทัน" });
      else { const n = Math.max(1, Math.round(sp.L / D)), W = (sp.wR ?? wR) * sp.L;
        for (let i = 0; i < n; i++) bearDirect.push({ p: lerp(sp.p, sp.q, (i + 0.5) / n).slice(0, 2), P: W / n, from: "จันทัน" }); }
      for (const l of sp.loads.filter((x) => x.P > 0)) bearDirect.push({ p: lerp(sp.p, sp.q, l.a / sp.L).slice(0, 2), P: l.P, from: l.from });
    }
  }
  // two cantilever plates meeting tip to tip at a corner with no column (user 2026-12-14: "A5 ไม่ใช่อะเสยื่น มันวางบนอะเสยื่น A6"): the plate on a
  // line with more columns (tie: the shorter cantilever) carries the other — the carried plate (a one-span line, column at its other end) becomes a
  // simple span column → carrier tip, its tip reaction (rafter load + point loads + own weight, estimated with the heaviest plate type) a point load at
  // the carrier's tip; nothing of it goes down at the corner. Checked after the design (warning if the real reaction is larger than the estimate).
  const restOn = new Map();
  if ((d.plateSupport ?? "cont") !== "rc") {
    const tipOf = (sp) => (sp.free === "p" ? sp.p : sp.q), okA = (sp) => sp.free && !rcDirect(sp) && !onRCBeam(sp);
    const swEst = Math.max(15, ...(d.plateTypes ?? []).map((t) => (findSection(...t.pick.split(":"))?.w ?? 0) * (t.count ?? 1)), ...(SECTIONS.C ?? []).filter((x) => x.name === d.minSec).map((x) => x.w * (d.counts?.plate ?? 2)));
    aSpans.forEach((a, i) => { if (!okA(a) || a.nSpan !== 1 || a.nCol !== 1) return;
      const cands = aSpans.map((b, j) => ({ b, j })).filter(({ b, j }) => j !== i && okA(b) && Math.hypot(tipOf(a)[0] - tipOf(b)[0], tipOf(a)[1] - tipOf(b)[1]) < 0.05
        && (b.nCol > a.nCol || (b.nCol === a.nCol && (b.L < a.L - 1e-6 || (Math.abs(b.L - a.L) <= 1e-6 && j < i)))));
      if (!cands.length || restOn.has(cands[0].j)) return;
      const { b, j } = cands[0], w = (a.wR ?? wR) + swEst, atQ = a.free === "q";
      const R = (w * a.L) / 2 + a.loads.reduce((t, l) => t + l.P * (atQ ? l.a : a.L - l.a) / a.L, 0);
      const load = { P: R, a: b.free === "p" ? 0 : b.L, from: "อะเสที่วางบนปลาย", tipOf: i };
      restOn.set(i, { k: j, est: R, atQ, load }); b.loads.push(load);
      a.free = null; a.restsOn = j; a.label = a.label.replace("อะเสยื่น", "อะเส");
    });
  }
  let contLines = new Map(), aAll = aSpans.map((_, k) => k); const plate00 = members.length;
  const aAllRoot = (k) => (aAll[k] === k ? k : (aAll[k] = aAllRoot(aAll[k])));
  let autoDone = false, tipPass = 0;
  for (let round = 0; round < 8; round++) {
  if (round) members.splice(plate00);
  contLines = new Map();
  for (let q = plateJoints.length - 1; q >= 0; q--) if (plateJoints[q].kind === "A") plateJoints.splice(q, 1);
  const psup = d.plateSupport ?? "cont";
  if (psup === "cont" || psup === "span") { // "span": every joint cut unless the engineer set it "cont"
    // lines = chains of collinear spans sharing an end (plates drawn column to column are one continuous plate)
    const par = aSpans.map((_, k) => k), root = (k) => (par[k] === k ? k : (par[k] = root(par[k])));
    aAll = aSpans.map((_, k) => k);
    const dir = (sp) => { const L = Math.hypot(sp.q[0] - sp.p[0], sp.q[1] - sp.p[1]); return [(sp.q[0] - sp.p[0]) / L, (sp.q[1] - sp.p[1]) / L]; };
    const same = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.02;
    const out = (sp) => onRCBeam(sp) || trussOpt(sp.id, sp.L, sp.free); // RC-beam / truss spans are not part of a steel continuous line
    aSpans.forEach((a, i) => aSpans.forEach((b, j) => {
      if (j <= i || out(a) || out(b)) return;
      const u = dir(a), v = dir(b);
      if (Math.abs(u[0] * v[1] - u[1] * v[0]) > 1e-3) return;
      const sh = [[a.p, b.p, a.q, b.q], [a.p, b.q, a.q, b.p], [a.q, b.p, a.p, b.q], [a.q, b.q, a.p, b.p]].find(([x, y]) => same(x, y));
      if (!sh) return;
      const [pt, , oA, oB] = sh;
      if ((oA[0] - pt[0]) * (oB[0] - pt[0]) + (oA[1] - pt[1]) * (oB[1] - pt[1]) >= 0) return; // overlapping, not end to end
      const cont = jointCont(pt, psup === "cont");
      plateJoints.push({ key: jKey(pt), p: [pt[0], pt[1]], kind: "A", cont, set: d.plateJoint?.[jKey(pt)] != null, ids: [a.id, b.id] });
      aAll[aAllRoot(j)] = aAllRoot(i);
      if (cont) par[root(j)] = root(i);
    }));
    const byLine = new Map(); aSpans.forEach((sp, k) => { if (out(sp)) return; const r = root(k); if (!byLine.has(r)) byLine.set(r, []); byLine.get(r).push(k); }); // spans on an RC beam are not part of a steel continuous line
    for (const [line, ks0] of byLine) {
      // order along the line; spans drawn the other way round are flipped (their point loads a measured from p)
      const u = dir(aSpans[ks0[0]]), o = aSpans[ks0[0]].p, tt = (pt) => (pt[0] - o[0]) * u[0] + (pt[1] - o[1]) * u[1];
      const ks1 = [...ks0].sort((a, b) => Math.min(tt(aSpans[a].p), tt(aSpans[a].q)) - Math.min(tt(aSpans[b].p), tt(aSpans[b].q)));
      const segs = splitByFix(ks1, (k) => aSpans[k].id); markCut(segs, (k) => aSpans[k].id);
      for (const ks of segs) {
      const flip = ks.map((k) => tt(aSpans[k].q) < tt(aSpans[k].p));
      const sps = ks.map((k) => aSpans[k]), x = [0];
      sps.forEach((sp) => x.push(x[x.length - 1] + sp.L));
      const freeAt = (j, end) => { const f = sps[j].free; return f && (f === (flip[j] ? (end === "start" ? "q" : "p") : (end === "start" ? "p" : "q"))); };
      const sup = x.map((_, i) => !((i === 0 && freeAt(0, "start")) || (i === x.length - 1 && freeAt(sps.length - 1, "end"))));
      if (sup.filter(Boolean).length < 2 || sps.length < 2) continue;
      const pts = sps.flatMap((sp, j) => sp.loads.filter((l) => l.P > 0).map((l) => ({ at: x[j] + (flip[j] ? sp.L - l.a : l.a), P: l.P, from: l.from })));
      const ws = sps.map((sp) => sp.wR ?? wR), wl = ws.map((w, j) => ({ a: x[j], b: x[j + 1], wa: w, wb: w })), wL = ws[0], L = x[x.length - 1];
      const lo = solveBeam({ x, sup, loads: [...wl, ...pts] }), un = solveBeam({ x, sup, loads: [{ a: 0, b: L, wa: 1, wb: 1 }] });
      if (lo.error || un.error) continue;
      const line0 = { x, sup, pts, w: wL, ws, wl, label: sps[0].label.replace(/ ช่วง .*$/, ""), lo: prof(lo, null, pts.map((p) => p.at)), un: prof(un, null, pts.map((p) => p.at)), cache: new Map() };
      ks.forEach((k, j) => contLines.set(k, { ...line0, ks, j, flip: flip[j] }));
      }
    }
  }
  const contRun = (cl, section, count) => {
    // one section along the run (lineChoose) → uniform EI (the solve stays general: contBeam takes EI per span)
    const EIc = (d.E * section.Ix * count) / 1e4, EIs = cl.ks.map(() => EIc), key = EIs.map((v) => v.toFixed(0)).join(",");
    if (!cl.cache.has(key)) { const L = cl.x[cl.x.length - 1], lo = solveBeam({ x: cl.x, sup: cl.sup, EI: EIs, loads: [...cl.wl, ...cl.pts] }), un = solveBeam({ x: cl.x, sup: cl.sup, EI: EIs, loads: [{ a: 0, b: L, wa: 1, wb: 1 }] });
      cl.cache.set(key, lo.error || un.error ? null : { lo: prof(lo, EIs, cl.pts.map((p) => p.at)), un: prof(un, EIs, cl.pts.map((p) => p.at)) }); }
    const pr = cl.cache.get(key), j = cl.j, sw = section.w * count, a = (pr ?? cl).lo[j], u = (pr ?? cl).un[j], Ls = cl.x[j + 1] - cl.x[j], cant = !cl.sup[j] || !cl.sup[j + 1];
    const s0 = simpleBeam({ ...base, section, selfW: section.w * count, transfer: cl.ws[cl.j], L: Ls, count }); // Fb and the section as the frozen sheet gives them
    const Ms = [...a.M.map((m, i) => m + sw * u.M[i]), ...a.Mk.map((m, i) => m + sw * u.Mk[i])], Mpos = Math.max(0, ...Ms), Mneg = Math.max(0, ...Ms.map((m) => -m)), Mx = Math.max(Mpos, Mneg);
    const EI = (d.E * s0.section.Ix * count) / 1e4, dd = (Math.max(...a.v.map((v, i) => Math.abs(v + sw * u.v[i]))) / (pr ? 1 : EI)) * 100;
    const dAllow = ((cant ? 2 : 1) * Ls * 100) / lim, fb = (Mx * 100) / (count * s0.section.Sx);
    const R0 = a.V0 + sw * u.V0, R1 = -(a.V1 + sw * u.V1), [Rl, Rr] = cl.flip ? [R1, R0] : [R0, R1]; // Rl at the span's p, Rr at its q
    return { ...s0, w: cl.ws[cl.j] + sw, Mx, Mpos, Mneg, SxReq: (Mx * 100) / s0.Fb, fb, d: dd, dAllow, Ld: Ls, mode: "cont", Rl, Rr, R: cant ? (cl.sup[j] ? R0 : R1) : Math.max(Rl, Rr),
      cont: true, cant, fixedEnd: cant ? ((cl.sup[j] !== cl.flip) ? "p" : "q") : null, P: cl.pts.filter((p) => p.at > cl.x[j] - 1e-6 && p.at < cl.x[j + 1] + 1e-6).reduce((t, p) => t + p.P, 0), ok: fb <= s0.Fb && dd <= dAllow };
  };
  // "rc" (user 2026-11-04): the rafters sit straight on the RC ring beam (คาน RB) — no steel wall plate is designed; the rafter
  // reactions and the posts / interior plates standing on the wall line go down where they are (points at the rafter spacing)
  // an outline edge the program put in as a wall plate (none drawn) that runs along an RC roof beam: no steel plate at all — the rafters
  // sit on the RC beam (user 2026-11-05: "ริมนอกผมไม่ได้สร้างอะเส … ให้คาน คสล รับเลย"), loads down at the rafter spacing like "rc"
  const lineForce = new Map(), seenKs = new Set();
  for (const cl of contLines.values()) { if (seenKs.has(cl.ks)) continue; seenKs.add(cl.ks);
    const f = lineChoose(cl.ks.map((kk) => aSpans[kk].id), (sec, c) => cl.ks.map((kk) => contRun(contLines.get(kk), sec, c)));
    cl.ks.forEach((kk) => lineForce.set(kk, f)); }
  for (const [k, sp] of (d.plateSupport ?? "cont") === "rc" ? [] : aSpans.entries()) {
    if (rcDirect(sp)) continue; // rafters straight on the RC beam (bearDirect above)
    const pl = sp.loads.filter((l) => l.P > 0), onRC = onRCBeam(sp), cl = onRC ? null : contLines.get(k), tro = onRC ? null : trussOpt(sp.id, sp.L, sp.free);
    if (tro && pushTruss("plate", sp.id, sp.label, sp.p, sp.q, sp.L, sp.wR ?? wR, pl, tro, { ...(sp.top ? { wallTop: true } : {}), loads: pl })) {
      const m = members[members.length - 1];
      m.bear = [{ p: sp.p.slice(0, 2), P: m.r.Rl }, { p: sp.q.slice(0, 2), P: m.r.Rr }];
      continue;
    }
    addMember("plate", "plate", "plate", sp.id, sp.label, sp.p, sp.q, sp.L,
      (section, count) => (onRC ? plateRun(section, count, sp.L, pl, "beam", sp.wR) : cl ? contRun(cl, section, count) : sp.free ? cantRun(section, count, sp.L, pl, sp.free === "p" ? "q" : "p", sp.wR) : plateRun(section, count, sp.L, pl, null, sp.wR)), { ...(sp.top ? { wallTop: true } : {}), ...(sp.free && !onRC ? { free: sp.free } : {}), ...(sp.rafW != null ? { rafW: sp.rafW } : {}), loads: pl, ...(cl ? { contLine: sp.line, force: lineForce.get(k) } : {}), ...(onRC ? { onRCBeam: true } : {}) });
    const m = members[members.length - 1], mode = onRC ? "beam" : d.plateSupport ?? "cont";
    if (mode === "beam" && (!sp.free || onRC)) { // straight down along the RC beam: the plate load at the anchors + each point load where it stands
      const n = Math.max(1, Math.min(200, Math.round(sp.L / (d.plateAnchor > 0.1 ? d.plateAnchor : 1.0)))), W = m.r.w * sp.L;
      m.bear = Array.from({ length: n + 1 }, (_, i) => ({ p: lerp(sp.p, sp.q, i / n).slice(0, 2), P: (W / n) * (i === 0 || i === n ? 0.5 : 1) }))
        .concat(pl.map((l) => ({ p: lerp(sp.p, sp.q, l.a / sp.L).slice(0, 2), P: l.P })));
    } else if (m.r.cont) m.bear = m.r.cant ? [{ p: (m.r.fixedEnd === "p" ? sp.p : sp.q).slice(0, 2), P: m.r.R }] : [{ p: sp.p.slice(0, 2), P: m.r.Rl }, { p: sp.q.slice(0, 2), P: m.r.Rr }];
    else if (sp.free) m.bear = [{ p: (sp.free === "p" ? sp.q : sp.p).slice(0, 2), P: m.r.R }];
    else m.bear = [{ p: sp.p.slice(0, 2), P: m.r.Rl ?? m.r.R }, { p: sp.q.slice(0, 2), P: m.r.Rr ?? m.r.R }];
    const ro = restOn.get(k);
    if (ro && m.bear) { m.bear = m.bear.filter((x) => Math.hypot(x.p[0] - (ro.atQ ? sp.q : sp.p)[0], x.p[1] - (ro.atQ ? sp.q : sp.p)[1]) > 0.02); m.restsOn = aSpans[ro.k].id; m.tipR = ro.atQ ? (m.r.Rr ?? m.r.R) : (m.r.Rl ?? m.r.R); m.tipEst = ro.est; }
  }
  // carried plates: re-run with the real tip reaction (own weight of the chosen section) until it matches the load put on the carrier
  let tipAgain = false;
  for (const [i, ro] of restOn) { const mm = members.slice(plate00).find((x) => x.id === aSpans[i].id);
    if (mm && mm.tipR != null && Math.abs(mm.tipR - ro.load.P) > 0.5) { ro.load.P = mm.tipR; ro.est = mm.tipR; tipAgain = true; } }
  if (tipAgain && tipPass < 4) { tipPass++; continue; }
  if (autoDone || (d.plateKind ?? "c") !== "auto") break;
  const bad = members.slice(plate00).filter((m) => !m.truss && !m.r.ok && !m.free && !m.r.cant && d.memberTruss?.[m.id] !== false).map((m) => m.id);
  if (!bad.length) break;
  bad.forEach((id) => autoT.add(id)); autoDone = true;
  }
  members.filter((x) => x.group === "plate" && !x.inner).forEach((x, k) => { x.tag = `A${k + 1}`; x.edge = Number(x.id.split("-")[1]); });
  for (const m of members) if (m.restsOn) { const c = members.find((x) => x.id === m.restsOn); if (!c) continue; m.restsOnTag = c.tag;
    for (const l of c.loads ?? []) if (l.tipOf != null && aSpans[l.tipOf]?.id === m.id) l.from = m.tag;
    if (m.tipR > m.tipEst + 0.5) warnings.push(`${m.tag} วางบนปลาย ${c.tag}: แรงจริง ${Math.round(m.tipR)} กก. มากกว่าที่ใช้ออกแบบ ${c.tag} (${Math.round(m.tipEst)} กก.)`); }
  { // continuous runs / joints for the plan, the card and the report; runs longer than a stock length need a moment splice (not designed)
    const byId = new Map(members.filter((x) => x.group === "plate").map((m) => [m.id, m]));
    for (const [k, cl] of contLines) { const m = byId.get(aSpans[k].id); if (m && !m.truss && m.r?.cont) m.run = { tags: cl.ks.map((kk) => byId.get(aSpans[kk].id)?.tag), j: cl.j, n: cl.ks.length, L: cl.x[cl.x.length - 1] }; }
    for (const jt of plateJoints) jt.tags ??= jt.ids.map((id) => byId.get(id)?.tag);
    aSpans.forEach((sp, k) => { const m = byId.get(sp.id); if (m) m.chainKeys = plateJoints.filter((j) => j.kind === "A" && j.ids.some((id) => { const kk = aSpans.findIndex((x) => x.id === id); return kk >= 0 && aAllRoot(kk) === aAllRoot(k); })).map((j) => j.key); });
  }
  members.push(...inner); // interior plates listed after the wall plates (B1, B2, …)

  // posts with nothing under them: their load goes straight down where they stand (roofLink → column / beam) — say so
  const loose = [];
  const bearLoose = [];
  const lost = [];
  for (const po of posts) {
    if (po.on?.column || po.on?.wallLine) { if (po.P > 0) bearLoose.push({ p: po.pp, P: po.P, kind: po.kind, under: po.on.column ? "column" : "wall" }); continue; }
    if (po.on) continue;
    // a post standing on an RC roof beam of the structure (roof.guide.beams, user 2026-11-05): its load goes into that beam (roofLink puts
    // it on the beam as a point load) — a real support, not a loose post
    const onRC = (roof.guide?.beams ?? []).some((b) => { const dx = b.b[0] - b.a[0], dy = b.b[1] - b.a[1], L2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((po.pp[0] - b.a[0]) * dx + (po.pp[1] - b.a[1]) * dy) / L2));
      return Math.hypot(po.pp[0] - (b.a[0] + t * dx), po.pp[1] - (b.a[1] + t * dy)) <= Math.max((b.w ?? 0.2) / 2, 0.05) + 0.1; });
    if (onRC) { if (po.P > 0) bearLoose.push({ p: po.pp, P: po.P, kind: po.kind, under: "rcBeam" }); continue; }
    loose.push(po.pp);
    if (po.P > 0) bearLoose.push({ p: po.pp, P: po.P, kind: po.kind, under: null });
    lost.push(po);
  }
  // one line per post when there are few, else one summary line (the plan marks every post in red)
  if (lost.length <= 3) for (const po of lost) {
    const ends = lines.filter((ln) => near(ln.a, po.pp) || near(ln.b, po.pp)).map((ln) => ln.tag);
    warnings.push(`${po.kind}ที่ (${po.x.toFixed(2)}, ${po.y.toFixed(2)}) ไม่มีอะเสรับ (${Math.round(po.P)} กก. ลงโครงสร้างตรงจุดนั้น)${ends.length ? ` — อยู่ที่ปลาย ${ends.join(", ")} ซึ่งไม่มีอะไรรองรับรอยต่อ ให้วาดอะเสรับยาวต่อเนื่องผ่านจุดนี้` : " — กด \"เพิ่มอะเสรับ\" หรือวาดอะเสรับผ่านจุดนี้"}`);
  } else {
    const by = (k) => lost.filter((po) => po.kind === k);
    warnings.push(`${["ดั้ง", "ตุ๊กตา"].filter((k) => by(k).length).map((k) => `${k} ${by(k).length} ต้น`).join(" · ")} ไม่มีอะเสรับ (รวม ${Math.round(lost.reduce((t, po) => t + po.P, 0)).toLocaleString()} กก. ลงโครงสร้างตรงจุดที่ยืน — จุดสีแดงบนแปลน) — กด "เพิ่มอะเสรับ" หรือวาดอะเสรับผ่านจุดเหล่านั้น`);
  }


  const ratio = (key, r) => ({
    stress: key === "post" ? r.fa / r.Fa : r.fb / r.Fb,
    defl: key === "post" ? r.KLr / 200 : r.dyAllow ? Math.max(r.dy / r.dyAllow, r.dx / r.dxAllow) : r.d / r.dAllow,
  });
  for (const x of members) Object.assign(x, ratio(x.group, x.r), { weight: x.r.truss ? x.r.truss.weight : x.r.section.w * x.count * x.len });
  // one summary row per group: the governing span, total length and weight
  const LABEL = { hip: "ตะเข้สัน", valley: "ตะเข้ราง", ridge: "อกไก่", support: "สะพานรับจันทัน", plate: "อะเส" };
  for (const key of ["hip", "valley", "ridge", "support", "plate"]) {
    const list = members.filter((x) => x.group === key);
    if (!list.length) continue;
    const gov = list.reduce((a, x) => (Math.max(x.stress, x.defl) > Math.max(a.stress, a.defl) ? x : a));
    rows.push({ key, label: LABEL[key], span: gov.span, r: gov.r, count: gov.count, len: list.reduce((a, x) => a + x.len, 0),
      members: list, weight: list.reduce((a, x) => a + x.weight, 0), ok: list.every((x) => x.r.ok), mixed: list.some((x) => x.truss) || new Set(list.map((x) => `${x.count}${x.r.section.name}`)).size > 1 });
  }

  // trussed roof: every truss is a member (group "truss", tag T1 / G1 / … = its type), one summary row (governing truss)
  if (TS) {
    const Fb = 0.6 * (FY[d.grade] ?? 2400), H = g.H;
    const tm = TR.trusses.filter((t) => t.r && !t.r.error).map((t) => {
      const end = [t.a[0] + t.u[0] * t.S, t.a[1] + t.u[1] * t.S], tr = t.r;
      const r = { truss: tr, section: tr.groups.top.section, fb: tr.util * Fb, Fb, d: tr.d, dAllow: tr.dAllow, Rl: tr.R[0], Rr: tr.R[1], R: Math.max(...tr.R), mode: "truss", ok: tr.ok, fixed: true };
      return { id: t.id, group: "truss", kind: t.kind, label: `${t.tag} ${t.id}`, tag: t.tag, p: [...t.a, H], q: [...end, H], span: t.S, count: 1, len: t.S, r, truss: true, stress: tr.util, defl: tr.defl, weight: tr.weight };
    });
    for (const t of TR.trusses.filter((x) => x.r?.error)) warnings.push(`โครงถัก ${t.id}: ${t.r.error}`);
    if (tm.length) {
      members.push(...tm);
      const gov = tm.reduce((a, x) => (Math.max(x.stress, x.defl) > Math.max(a.stress, a.defl) ? x : a));
      rows.push({ key: "truss", label: "โครงถักหลังคา", span: gov.span, r: gov.r, count: 1, len: tm.reduce((a, x) => a + x.len, 0), members: tm,
        weight: tm.reduce((a, x) => a + x.weight, 0), ok: tm.every((x) => x.r.ok) && TR.trusses.every((t) => !t.r?.error), mixed: true });
    }
  }

  // posts: the tallest post with the largest beam reaction above it
  if (!TS && fr.posts.some((p) => !p.wallTop)) {
    const rs = members.filter((x) => x.group === "ridge" || x.group === "support"), endR = (pt) => rs.reduce((t, x) => t + (near(x.p, pt) ? Math.max(0, x.r.Rl ?? x.r.R) : 0) + (near(x.q, pt) ? Math.max(0, x.r.Rr ?? x.r.R) : 0), 0);
    const Pmax = Math.max(...rs.filter((x) => !x.r.cont).map((x) => 2 * x.r.R), ...rs.filter((x) => x.r.cont).flatMap((x) => [endR(x.p), endR(x.q)]), 0); // continuous lines: the sum of the end reactions at the post
    const L = Math.max(...fr.posts.map((p) => p.len)), Pall = Math.max(Pmax, ...posts.map((x) => x.P)); // every post's own load too (hip tops, a ridge end handed over)
    const po = pick("post", (section) => post({ ...base, section, P: Pall, L, count: d.counts.post }));
    rows.push({ key: "post", label: "ดั้ง / ตุ๊กตา", span: L, r: po, count: d.counts.post, len: fr.totals.post });
    // the posts' own weight goes down where they stand (it was not sent anywhere before, 2026-12-16)
    for (const x of posts) { const extra = x.len > 0 ? po.section.w * d.counts.post * x.len - x.wEst : 0; if (extra > 1e-6) bearDirect.push({ p: x.pp, P: extra, from: `น้ำหนัก${x.kind}` }); }
  }

  for (const x of rows) {
    Object.assign(x, ratio(x.key === "truss" ? "plate" : x.key, x.r));
    if (x.key === "truss") x.defl = x.r.truss.defl;
    x.weight ??= x.r.section.w * x.count * (x.len ?? 0);
    x.ok ??= x.r.ok;
  }
  // continuous wall-plate lines for the report diagrams: rafter load + each span's own weight (its chosen section) + point loads
  const plateLines = [];
  for (const [k, cl] of contLines) {
    if (cl.j !== 0) continue;
    const ms = cl.ks.map((kk) => members.find((m) => m.id === aSpans[kk].id));
    plateLines.push({ label: cl.label, tags: ms.map((m) => m?.tag), x: cl.x, sup: cl.sup,
      loads: [...ms.map((m, j) => ({ a: cl.x[j], b: cl.x[j + 1], wa: m?.r.w ?? cl.w, wb: m?.r.w ?? cl.w })), ...cl.pts.map((p) => ({ at: p.at, P: p.P }))] });
  }
  const sumP = (a) => a.reduce((t, x) => t + x.P, 0), rafLoad = TS ? null : { plates: aSpans.reduce((t, sp) => t + (sp.rafW ?? 0), 0),
    lines: Object.fromEntries(["ridge", "hip", "valley", "support"].map((k) => [k, rafTargets.filter((t) => t.kind === k).reduce((a, t) => a + sumP(t.pts), 0)])), loose: sumP(rafLoose), n: fr.rafters.filter((r) => !r.barge).length };
  if (rafLoad) rafLoad.total = rafLoad.plates + Object.values(rafLoad.lines).reduce((a, b) => a + b, 0) + rafLoad.loose;
  return { rafLoad, rows, members, warnings, loose, bearLoose, bearDirect, plateLines, plateJoints, trussRoof: TS ? TR : null, system: TS ? "truss" : "conventional", weight: rows.reduce((a, x) => a + x.weight, 0), ok: rows.every((x) => x.ok) };
}