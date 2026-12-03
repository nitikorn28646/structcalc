// One floor of an RC frame (WSD): drawn beams → continuous beam lines, slab panels from closed beam loops,
// slab / wall / self weight → beam loads, secondary beams onto the beams carrying them, beam types auto-selected.
// Units: m, kg. Section checks reuse engine/beam.js (diff-tested); analysis is engine/contBeam.js.
import { designSection } from "./beam.js";
import { solveBeam } from "./contBeam.js";
import { arcGeom } from "./arc.js";
import { BARS, allowableFs } from "./tables.js";
import { designMat, realFc, esFor } from "./lawMat.js";

export const WALLS = { brick: ["อิฐมอญครึ่งแผ่น", 180], brick2: ["อิฐมอญเต็มแผ่น", 360], block: ["คอนกรีตบล็อก", 120], light: ["อิฐมวลเบา", 90] };
export const CONC = 2400; // kg/m³
// load groups, kept apart from input to report (all act together in the analysis: WSD, service loads)
export const GROUPS = { DL: ["โครงสร้าง (DL)", "#667085"], SDL: ["ปูผิว/ฝ้า/งานระบบ (SDL)", "#0e9384"], WALL: ["ผนัง", "#b54708"], LL: ["น้ำหนักจร (LL)", "#3e63dd"], SP: ["พิเศษ / จากชั้นบน", "#d6409f"] };
// riser / tread / waist of a stair, never 0 (user 2026-11-04: a cleared field became 0 → run ÷ 0 = endless step lines, the page crashed)
export const stairRT = (st) => ({ R: st.riser > 0.05 ? st.riser : 0.17, T: st.tread > 0.1 ? st.tread : 0.25, t: st.t > 0.05 ? st.t : 0.12 });
// U / L stair with a landing (user 2026-12-02, option ก): flight 1 (floor below → landing) and flight 2 (landing → this floor) each with its own riser
// count n1 / n2, ONE riser height R and ONE tread T for both; landing at the far end of the opening (depth Ll); flight k runs (nk − 1)·T back from
// the landing, so its low end sits at s = Lr − Ll − Lk from the start edge (the two low ends may differ — e.g. the ground beam and the floor beam
// are not on one line). Not set (old files) → both flights fill the opening (split false: the old load path, unchanged).
export function landingFlights(st, Lr) {
  const { R, T } = stairRT(st), Ll = Math.min(st.landingL ?? 1.2, Lr), room = Math.max(0, Lr - Ll);
  if (!(st.n1 >= 2 && st.n2 >= 2)) return { split: false, R, T, Ll, L1: room, L2: room, s1: 0, s2: 0 };
  // st.s1 / st.s2 = where the low end of each flight sits (its beam, set by "ปรับตามคาน"): the span is beam → landing; else from the step count
  const need1 = (st.n1 - 1) * T, need2 = (st.n2 - 1) * T, at = (sk, need) => (sk >= 0 && sk < room ? room - sk : Math.min(need, room));
  const L1 = at(st.s1, need1), L2 = at(st.s2, need2);
  return { split: true, n1: st.n1, n2: st.n2, R, T, Ll, L1, L2, s1: room - L1, s2: room - L2, zLand: st.n1 * R, need1, need2,
    short1: need1 > room + 0.005, short2: need2 > room + 0.005, off1: Math.abs(need1 - L1), off2: Math.abs(need2 - L2) };
}
// "ปรับตามคาน": the riser counts / tread that put flight 1 on the beam of the floor below and flight 2 on the beam of this floor (beams across
// the run inside the opening, on each half), with the landing at zLand (the landing beam's level, else H/2). One riser R = H/(n1+n2), one tread T
// (option ก) → the runs cannot always hit both beams exactly: the best fit (R 0.15–0.20, T 0.22–0.30, 2R+T 0.60–0.65) is returned with its errors.
// the far (landing) edge of a stair rectangle and the beam inside the storey drawn along it (the landing beam), if any
export function landingBeamOf(st, beams = []) {
  const x0 = Math.min(st.a[0], st.b[0]), x1 = Math.max(st.a[0], st.b[0]), y0 = Math.min(st.a[1], st.b[1]), y1 = Math.max(st.a[1], st.b[1]);
  const ax = st.up?.[1] ?? "x", sg = st.up?.[0] === "-" ? -1 : 1, k = ax === "x" ? 0 : 1, e = ax === "x" ? (sg > 0 ? x1 : x0) : (sg > 0 ? y1 : y0);
  const i = beams.findIndex((b) => b.lvl > 0 && Math.abs(b.a[k] - e) < 0.02 && Math.abs(b.b[k] - e) < 0.02);
  return i >= 0 ? { i, beam: beams[i] } : null;
}
export function fitLanding(st, Lr, H, belowBeams = [], thisBeams = [], zLand = null) {
  const x0 = Math.min(st.a[0], st.b[0]), x1 = Math.max(st.a[0], st.b[0]), y0 = Math.min(st.a[1], st.b[1]), y1 = Math.max(st.a[1], st.b[1]);
  const ax = st.up?.[1] ?? "x", sg = st.up?.[0] === "-" ? -1 : 1, Ll = Math.min(st.landingL ?? 1.2, Lr), room = Lr - Ll;
  const start = ax === "x" ? (sg > 0 ? x0 : x1) : (sg > 0 ? y0 : y1), w0 = ax === "x" ? y0 : x0, w1 = ax === "x" ? y1 : x1, wm = (w0 + w1) / 2;
  // a beam across the run (parallel to the start edge) that covers the middle of the half [lo, hi] across the width → its distance from the start edge
  const across = (beams, lo, hi) => { const mid = (lo + hi) / 2, out = [];
    for (const b of beams) { if (b.lvl > 0) continue; const k = ax === "x" ? 0 : 1, w = 1 - k;
      if (Math.abs(b.a[k] - b.b[k]) > 0.01) continue; // not across the run
      if (Math.min(b.a[w], b.b[w]) > mid + 1e-6 || Math.max(b.a[w], b.b[w]) < mid - 1e-6) continue;
      const sPos = (b.a[k] - start) * sg; if (sPos > -0.06 && sPos < room - 0.3) out.push(Math.max(0, sPos)); }
    return out.length ? Math.min(...out) : null; };
  const s1 = across(belowBeams, w0, wm), s2 = across(thisBeams, wm, w1);
  const L1 = room - (s1 ?? 0), L2 = room - (s2 ?? 0), zL = zLand ?? H / 2;
  let best = null;
  for (let n = Math.ceil(H / 0.2 - 1e-9); n <= Math.floor(H / 0.15); n++) {
    const R = H / n;
    for (let n1 = 2; n1 <= n - 2; n1++) {
      const n2 = n - n1;
      for (const T0 of [L1 / (n1 - 1), L2 / (n2 - 1)]) {
        const T = Math.max(0.22, Math.min(0.3, Math.round(T0 / 0.005) * 0.005)), c = 2 * R + T;
        const e1 = Math.abs((n1 - 1) * T - L1), e2 = Math.abs((n2 - 1) * T - L2), ez = Math.abs(n1 * R - zL);
        const score = e1 + e2 + 2 * ez + (c < 0.6 - 1e-9 || c > 0.65 + 1e-9 ? 1 : 0) + Math.abs(R - 0.175);
        if (!best || score < best.score) best = { score, n1, n2, R, T, e1, e2, ez, c };
      }
    }
  }
  if (!best) return { error: "หาจำนวนขั้นไม่ได้ (ความสูงหรือช่องบันไดไม่พอ)" };
  return { patch: { n1: best.n1, n2: best.n2, riser: +best.R.toFixed(5), tread: +best.T.toFixed(3), s1: s1 ?? undefined, s2: s2 ?? undefined },
    s1, s2, L1, L2, zL, ...best };
}
export const STAIR_KINDS = { long: "ท้องเรียบ พาดตามยาว", side: "พาดข้าง (คานแม่บันได/ผนัง)", cant: "บันไดยื่น (ยื่นจากด้านข้าง)", landing: "มีชานพัก (รูป U / L)" };
// stair load on plan (kg/m²): inclined waist t/cosθ + half the step + finish + live
export function stairLoads(st) {
  const { R, T, t } = stairRT(st), th = Math.atan(R / T);
  return { th, flight: { DL: CONC * (t / Math.cos(th) + R / 2), SDL: st.finish ?? 100, LL: st.live ?? 300 }, landing: { DL: CONC * t, SDL: st.finish ?? 100, LL: st.live ?? 300 } };
}
export const SLAB_KINDS = { S: "S พื้นหล่อในที่", PS: "PS พื้นสำเร็จ", GS: "GS พื้นวางบนดิน" };
export const DEFAULT_WALL_TYPES = [
  { id: "brick", name: "อิฐมอญครึ่งแผ่น", w: 180 }, { id: "brick2", name: "อิฐมอญเต็มแผ่น", w: 360 }, { id: "block", name: "คอนกรีตบล็อก", w: 120 },
  { id: "light", name: "อิฐมวลเบา", w: 90 }, { id: "gypsum", name: "ผนังเบา ยิปซัม", w: 30 },
];
// wall build-up (wall type editor): core material × thickness + plaster on 1–2 sides → kg/m²; a type keeps `w` (what the
// analysis uses) and, when built from layers, { core, t (m), plaster (cm per side), sides }
export const WALL_MATERIALS = { brick: ["อิฐมอญ", 1600], block: ["คอนกรีตบล็อก (กลวง)", 1200], aac: ["อิฐมวลเบา", 650], concrete: ["คอนกรีตหล่อ", 2400], gypsum: ["ผนังเบา ยิปซัม (กก./ม.² ทั้งผนัง)", 0] };
export const PLASTER = 2000; // kg/m³ cement plaster
export const wallTypeW = (t) => (t.core ? (t.core === "gypsum" ? t.dry ?? 30 : WALL_MATERIALS[t.core][1] * (t.t ?? 0.1)) + (t.core === "gypsum" ? 0 : PLASTER * ((t.plaster ?? 1.5) / 100) * (t.sides ?? 2)) : t.w);
export const wallThick = (t) => (t?.core ? (t.t ?? 0.1) + (t.core === "gypsum" ? 0 : ((t.plaster ?? 1.5) / 100) * (t.sides ?? 2)) : t?.id === "brick2" ? 0.2 : 0.1);
// openings of a wall: doors / windows by size (instead of a %); presets for the inspector
export const OPENINGS = [["door", "ประตู 0.80×2.00", 0.8, 2.0, 0], ["door", "ประตู 0.90×2.00", 0.9, 2.0, 0], ["door", "ประตูคู่ 1.60×2.00", 1.6, 2.0, 0],
  ["window", "หน้าต่าง 1.20×1.10", 1.2, 1.1, 1.0], ["window", "หน้าต่าง 0.60×1.10", 0.6, 1.1, 1.0], ["window", "ช่องแสง 0.60×0.40", 0.6, 0.4, 2.0]];
// a wall as the analysis sees it: height = clear height under the beam above (wall.hAuto), gable walls average h/2,
// doors / windows turned into the opening % of the wall face (the load stays uniform along the wall — stated in the report)
export function resolveWall(w, frame, k) {
  let h = w.h ?? 3;
  if (w.hAuto && frame) {
    const up = frame.floors[k + 1], same = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.05;
    const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), on = (b) => { // a beam of the floor above along this wall
      const u = [(w.b[0] - w.a[0]) / L, (w.b[1] - w.a[1]) / L], off = (p) => Math.abs((p[0] - w.a[0]) * u[1] - (p[1] - w.a[1]) * u[0]);
      return off(b.a) < 0.05 && off(b.b) < 0.05 || same(b.a, w.a) && same(b.b, w.b); };
    const bt = up?.beams?.find(on), depth = bt?.type != null ? frame.beamTypes?.[bt.type]?.h ?? 0.4 : 0.4;
    if (up) h = Math.max(0.3, (up.h ?? 3) - depth);
  }
  const hEff = w.gable ? h / 2 : h, L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) || 1;
  const open = w.openings?.length ? Math.min(90, (100 * w.openings.reduce((s, o) => s + o.w * o.h, 0)) / (L * hEff)) : w.open ?? 0;
  return { ...w, h: hEff, hFull: h, open };
}
// load library (step 6 "น้ำหนักอื่น"): kind line kg/m · point kg · area kg/m² (added to the slab panel clicked)
export const DEFAULT_LOAD_LIB = [
  { id: "rail-rc", name: "ราวกันตก คสล. สูง 1.0 ม.", kind: "line", v: 240 }, { id: "rail-steel", name: "ราวเหล็ก / สแตนเลส", kind: "line", v: 30 },
  { id: "parapet", name: "ผนังกันตกอิฐ 1.0 ม.", kind: "line", v: 240 }, { id: "counter", name: "เคาน์เตอร์ครัว คสล.", kind: "line", v: 300 },
  { id: "tank1", name: "ถังน้ำ 1,000 ลิตร (เต็ม)", kind: "point", v: 1100 }, { id: "tank2", name: "ถังน้ำ 2,000 ลิตร (เต็ม)", kind: "point", v: 2200 },
  { id: "ac", name: "คอยล์ร้อนแอร์", kind: "point", v: 60 }, { id: "bath", name: "ห้องน้ำ (ปูผิว + กันซึม + ปรับระดับ)", kind: "area", v: 100 },
  { id: "ceiling", name: "ฝ้า + งานระบบ", kind: "area", v: 30 }, { id: "store", name: "ห้องเก็บของ (จรเพิ่ม)", kind: "area", v: 300 },
];
// kg/m of one wall line: unit weight × height × (1 − openings) × layers (2 = double wall)
export const wallLoad = (w, wt) => (wt.find((x) => x.id === w.kind) ?? wt[0]).w * w.h * (1 - (w.open ?? 0) / 100) * (w.layers ?? 1);
// walls of a floor; files from before the wall layer kept the wall on the beam (beam.wall)
export const wallsOf = (floor) => floor.walls ?? (floor.beams ?? []).filter((b) => b.wall?.h > 0).map((b) => ({ a: b.a, b: b.b, kind: b.wall.kind ?? "brick", h: b.wall.h, open: 0, layers: 1 }));

// top / bot = through bars; topX = extra top bars at the supports (L/4), botX = extra bottom bars at mid-span (3L/5);
// stirrup bar with spacing at the supports / mid-span (m)
const T = (name, b, h, top, bot, topX, botX, st, sSup, sMid) => ({ name, b, h, top, bot, topX, botX, st, sSup, sMid });
// side widening types (พอกข้างคาน, user 2026-11-20; examples from the user's drawing): strip width w (m), corner bars, stirrup set(s)
export const DEFAULT_WIDEN_TYPES = [ // set from the standard rules below (user 2026-11-20: "ไม่ต้องยึดตามแบบผม อิงมาตรฐาน"), not copied from a sheet
  { name: "W10", w: 0.1, top: "1-DB12", bot: "1-DB12", st: "RB 6", s: 0.15, sets: 1 },
  { name: "W20", w: 0.2, top: "1-DB12", bot: "1-DB12", st: "RB 6", s: 0.15, sets: 1 },
  { name: "W30", w: 0.3, top: "2-DB12", bot: "2-DB12", st: "RB 6", s: 0.15, sets: 1 },
];
export const DEFAULT_BEAM_TYPES = [ // the user's standard beam schedule (drawing 26546466)
  T("B1", 0.2, 0.4, "2-DB12", "2-DB12", "1-DB12", "1-DB12", "RB 6", 0.15, 0.15),
  T("B2", 0.2, 0.4, "2-DB12", "2-DB12", "2-DB12", "2-DB12", "RB 6", 0.15, 0.15),
  T("B3", 0.2, 0.4, "2-DB12", "2-DB12", "3-DB12", "3-DB12", "RB 6", 0.1, 0.1),
  T("B4", 0.2, 0.4, "2-DB16", "2-DB16", "3-DB16", "3-DB16", "RB 6", 0.1, 0.15),
  T("B5", 0.2, 0.5, "2-DB16", "2-DB16", "3-DB16", "3-DB16", "RB 6", 0.15, 0.15),
  T("B6", 0.2, 0.5, "2-DB16", "2-DB16", "3-DB16", "3-DB16", "RB 9", 0.1, 0.1),
];

// Column types by level, bottom up (level k = the column under floor k): Bx/By cm, n bars, ties. The user's schedule C1.
const CT = (level, B, n, s) => ({ level, Bx: B, By: B, n, mainBar: "DB 12", tieBar: "RB 6", s });
export const DEFAULT_COLUMN_TYPES = [
  { name: "C1", levels: [CT("ตอม่อ", 30, 8, 0.15), CT("ชั้น 1", 20, 6, 0.2), CT("ชั้น 2", 20, 4, 0.2)] },
];
// n bars → bars on the x / y faces incl. corners as tiedColumn counts them (4 → 4/4, 6 → 6/4, 8 → 6/6, 10 → 8/6, 12 → 8/8)
export const faceBars = (n) => (n % 4 === 0 ? [(n + 4) / 2, (n + 4) / 2] : [(n + 6) / 2, (n + 2) / 2]);

// "2-DB16" → { n: 2, bar: "DB 16" } (null when empty / unknown)
export function parseBars(s) {
  const m = /^\s*(\d+)\s*-\s*([A-Za-z]+)\s*(\d+)\s*$/.exec(s ?? "");
  if (!m) return null;
  const bar = `${m[2].toUpperCase()} ${m[3]}`;
  return BARS[bar] ? { n: +m[1], bar } : null;
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const segDist = (p, a, b) => { const d = sub(b, a), L2 = d[0] ** 2 + d[1] ** 2 || 1, t = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / L2)); return dist(p, [a[0] + d[0] * t, a[1] + d[1] * t]); };
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const TOL = 0.03;

// position of p along a line (start A, unit u, length L): t, or null when off the line / outside it
const insidePoly = (P, [x, y]) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, yi] = P[i], [xj, yj] = P[j]; if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; };
function along(ln, p, inside = false) {
  const d = sub(p, ln.A), t = d[0] * ln.u[0] + d[1] * ln.u[1];
  if (Math.abs(cross(ln.u, d)) > TOL || t < -TOL || t > ln.L + TOL) return null;
  if (inside && (t < TOL || t > ln.L - TOL)) return null;
  return Math.min(ln.L, Math.max(0, t));
}

// Overlapping beams (user 2026-11-04: beams drawn twice on top of each other without noticing — the 3D view showed two beams in one
// place). Two straight drawn beams overlap when they are collinear (within TOL) and share more than TOL of length. Returns
// [{ i, j, len, a, b }] (a–b = the shared piece); mergeOverlaps joins every overlapping group into one beam spanning their union,
// keeping the first beam's type / role (arc beams are left alone).
export function findOverlaps(beams = []) {
  const out = [];
  for (let i = 0; i < beams.length; i++) for (let j = i + 1; j < beams.length; j++) {
    const p = beams[i], q = beams[j]; if (p.arc?.s || q.arc?.s || (+p.lvl || 0) !== (+q.lvl || 0)) continue; // a beam inside the storey is not on top of a floor beam
    const L = dist(p.a, p.b); if (L < TOL) continue;
    const u = [(p.b[0] - p.a[0]) / L, (p.b[1] - p.a[1]) / L], off = (x) => Math.abs(cross(u, sub(x, p.a))), t = (x) => (x[0] - p.a[0]) * u[0] + (x[1] - p.a[1]) * u[1];
    if (off(q.a) > TOL || off(q.b) > TOL) continue;
    const s0 = Math.max(0, Math.min(t(q.a), t(q.b))), s1 = Math.min(L, Math.max(t(q.a), t(q.b)));
    if (s1 - s0 > TOL) out.push({ i, j, len: s1 - s0, a: [p.a[0] + u[0] * s0, p.a[1] + u[1] * s0], b: [p.a[0] + u[0] * s1, p.a[1] + u[1] * s1] });
  }
  return out;
}
export function mergeOverlaps(beams = []) {
  const ov = findOverlaps(beams); if (!ov.length) return beams;
  const root = beams.map((_, i) => i), find = (i) => (root[i] === i ? i : (root[i] = find(root[i])));
  for (const o of ov) { const a = find(o.i), b = find(o.j); if (a !== b) root[Math.max(a, b)] = Math.min(a, b); }
  const groups = new Map(); beams.forEach((_, i) => { const r = find(i); groups.set(r, [...(groups.get(r) ?? []), i]); });
  const out = [];
  beams.forEach((bm, i) => {
    const g = groups.get(find(i)); if (g[0] !== i) return; if (g.length === 1) { out.push(bm); return; }
    const L = dist(bm.a, bm.b), u = [(bm.b[0] - bm.a[0]) / L, (bm.b[1] - bm.a[1]) / L], t = (x) => (x[0] - bm.a[0]) * u[0] + (x[1] - bm.a[1]) * u[1];
    const ts = g.flatMap((k) => [t(beams[k].a), t(beams[k].b)]), t0 = Math.min(...ts), t1 = Math.max(...ts), P = (s) => [bm.a[0] + u[0] * s, bm.a[1] + u[1] * s].map((v) => Math.round(v * 1e4) / 1e4);
    const typed = g.map((k) => beams[k]).find((x) => x.type !== null && x.type !== undefined);
    out.push({ ...bm, a: P(t0), b: P(t1), type: bm.type ?? typed?.type ?? null });
  });
  return out;
}

// Beam lines and which beam carries which (user 2026-11-03: the result must not depend on how the beams were drawn).
// 1. drawn beams that are collinear and share an end become one straight run (arc beams stay lines of their own);
// 2. where two runs cross inside both with no column there, one is the main beam (คานหลัก) and the other (คานซอย) is cut at
//    the crossing and rests on it. Main = the run whose drawn beam there has role "main" (the other "secondary"), else the run
//    standing on more columns, else the shorter run (stiffer), else the one drawn first. The last two are a guess → listed in
//    `guess` so the floor warns and the engineer can set the role (beam.role) on the plan.
function buildLines(beams, cols = []) {
  let lines = beams.map((b, i) => ({ A: b.a, B: b.b, members: [i] })).filter((l) => dist(l.A, l.B) > 0.05);
  for (let changed = true; changed;) {
    changed = false;
    outer: for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
      const p = lines[i], q = lines[j], d = sub(p.B, p.A), e = sub(q.B, q.A);
      if (Math.abs(cross(d, e)) > 1e-6 * Math.hypot(...d) * Math.hypot(...e) || Math.abs(cross(d, sub(q.A, p.A))) / Math.hypot(...d) > TOL) continue;
      const shared = [[p.A, q.A], [p.A, q.B], [p.B, q.A], [p.B, q.B]].find(([x, y]) => dist(x, y) < TOL);
      if (!shared) continue;
      if ([...p.members, ...q.members].some((k) => beams[k].arc?.s)) continue; // an arc beam is a line of its own
      const pts = [p.A, p.B, q.A, q.B], u = d.map((v) => v / Math.hypot(...d)), key = (x) => (x[0] - p.A[0]) * u[0] + (x[1] - p.A[1]) * u[1];
      pts.sort((x, y) => key(x) - key(y));
      lines[i] = { A: pts[0], B: pts[3], members: [...p.members, ...q.members] };
      lines.splice(j, 1); changed = true; break outer;
    }
  }
  const unitOf = (l) => { const L = dist(l.A, l.B); return [(l.B[0] - l.A[0]) / L, (l.B[1] - l.A[1]) / L]; };
  const tOf = (l, p) => { const u = unitOf(l); return (p[0] - l.A[0]) * u[0] + (p[1] - l.A[1]) * u[1]; };
  // drawn beam of a run covering position t (for its role)
  const memberAt = (l, t) => l.members.find((m) => { const a = tOf(l, beams[m].a), b = tOf(l, beams[m].b); return t >= Math.min(a, b) - TOL && t <= Math.max(a, b) + TOL; });
  const nCols = (l) => cols.filter((c) => Math.abs(cross(unitOf(l), sub(c, l.A))) < TOL && tOf(l, c) > -TOL && tOf(l, c) < dist(l.A, l.B) + TOL).length;
  const isArc = (l) => l.members.some((k) => beams[k].arc?.s);
  const guess = [];
  for (let changed = true, guard = 0; changed && guard < 500; guard++) {
    changed = false;
    outer2: for (let i = 0; i < lines.length; i++) for (let j = 0; j < lines.length; j++) {
      if (i >= j) continue;
      const p = lines[i], q = lines[j];
      if (isArc(p) || isArc(q)) continue;
      const d = sub(p.B, p.A), e = sub(q.B, q.A), den = cross(d, e);
      if (Math.abs(den) < 1e-9 * Math.hypot(...d) * Math.hypot(...e)) continue;
      const s = cross(sub(q.A, p.A), e) / den, r = cross(sub(q.A, p.A), d) / den, Lp = Math.hypot(...d), Lq = Math.hypot(...e);
      if (s * Lp < TOL || s * Lp > Lp - TOL || r * Lq < TOL || r * Lq > Lq - TOL) continue; // not inside both
      const J = [p.A[0] + d[0] * s, p.A[1] + d[1] * s];
      if (cols.some((c) => dist(c, J) < TOL)) continue; // a column there: both runs are supported by it
      if ([p, q].some((l) => l.through?.some((x) => dist(x, J) < TOL))) continue; // already a secondary resting there, kept whole
      const role = (l) => beams[memberAt(l, tOf(l, J))]?.role;
      let main;
      if (role(p) === "main" && role(q) !== "main" || role(q) === "secondary" && role(p) !== "secondary") main = p;
      else if (role(q) === "main" && role(p) !== "main" || role(p) === "secondary" && role(q) !== "secondary") main = q;
      else if (nCols(p) !== nCols(q)) main = nCols(p) > nCols(q) ? p : q;
      else { main = Lp < Lq - 1e-6 ? p : Lq < Lp - 1e-6 ? q : p; guess.push({ p: J, main: main === p ? i : j, sec: main === p ? j : i }); }
      const sec = main === p ? q : p, k = main === p ? j : i;
      const t = tOf(sec, J), Ls = dist(sec.A, sec.B);
      // a piece past the crossing whose far end stands on nothing (no column, no other beam) is a cantilever of the secondary
      // (user 2026-11-04: a stub drawn past the main beam had no forces — cut off it had one support and was unstable): keep the
      // secondary whole, resting on the main at J (interior support), so the stub is a cantilever with the back span behind it
      const onSome = (e) => cols.some((c) => dist(c, e) < TOL) || lines.some((o) => o !== sec && (() => { const L = dist(o.A, o.B), u = unitOf(o), dd = sub(e, o.A), tt = dd[0] * u[0] + dd[1] * u[1];
        return Math.abs(cross(u, dd)) < TOL && tt > -TOL && tt < L + TOL; })());
      if (!onSome(sec.A) || !onSome(sec.B)) {
        if (!(sec.through ??= []).some((x) => dist(x, J) < TOL)) { sec.through.push(J); changed = true; break outer2; }
        continue;
      }
      const keep = (a, b) => sec.members.filter((m) => { const x = tOf(sec, beams[m].a), y = tOf(sec, beams[m].b); return Math.min(Math.max(x, y), b) - Math.max(Math.min(x, y), a) > TOL; });
      const thr = (a, b) => (sec.through ?? []).filter((x) => { const v = tOf(sec, x); return v > a + TOL && v < b - TOL; });
      lines.splice(k, 1, { A: sec.A, B: J, members: keep(0, t), through: thr(0, t) }, { A: J, B: sec.B, members: keep(t, Ls), through: thr(t, Ls) });
      changed = true; break outer2;
    }
  }
  const out = lines.map((l, k) => {
    const L = dist(l.A, l.B), u = [(l.B[0] - l.A[0]) / L, (l.B[1] - l.A[1]) / L];
    const arc = l.members.length === 1 && beams[l.members[0]].arc?.s ? beams[l.members[0]].arc : null;
    return { id: k, A: l.A, B: l.B, L, u, members: l.members, through: l.through ?? [], ...(arc ? { arc } : {}) };
  });
  // guesses by index → by the final line objects (indices moved while splitting): report the point only
  out.guess = guess.map((g) => g.p);
  return out;
}

// closed beam loops (bounded faces of the plan graph); dangling beams (cantilevers) are ignored
function findPanels(lines) {
  const V = [], vid = (p) => { let i = V.findIndex((q) => dist(p, q) < TOL); if (i < 0) { V.push(p); i = V.length - 1; } return i; };
  const E = new Set();
  for (const ln of lines) {
    const ts = [0, ln.L];
    for (const o of lines) if (o !== ln) {
      for (const p of [o.A, o.B]) { const t = along(ln, p); if (t !== null) ts.push(t); }
      const den = cross(ln.u, o.u);
      if (Math.abs(den) > 1e-9) { const s = cross(sub(o.A, ln.A), o.u) / den, r = cross(sub(o.A, ln.A), ln.u) / den; if (s > -TOL && s < ln.L + TOL && r > -TOL && r < o.L + TOL) ts.push(s); }
    }
    const pts = [...new Set(ts.map((t) => +t.toFixed(4)))].sort((a, b) => a - b).map((t) => vid([ln.A[0] + ln.u[0] * t, ln.A[1] + ln.u[1] * t]));
    for (let i = 0; i + 1 < pts.length; i++) if (pts[i] !== pts[i + 1]) E.add(pts[i] < pts[i + 1] ? `${pts[i]}-${pts[i + 1]}` : `${pts[i + 1]}-${pts[i]}`);
  }
  let edges = [...E].map((k) => k.split("-").map(Number));
  for (let pruned = true; pruned;) { // drop dangling edges
    const deg = new Map(); edges.forEach(([a, b]) => { deg.set(a, (deg.get(a) ?? 0) + 1); deg.set(b, (deg.get(b) ?? 0) + 1); });
    const keep = edges.filter(([a, b]) => deg.get(a) > 1 && deg.get(b) > 1); pruned = keep.length < edges.length; edges = keep;
  }
  const out = new Map(); // vertex → neighbours sorted by angle
  for (const [a, b] of edges) { (out.get(a) ?? out.set(a, []).get(a)).push(b); (out.get(b) ?? out.set(b, []).get(b)).push(a); }
  const ang = (a, b) => Math.atan2(V[b][1] - V[a][1], V[b][0] - V[a][0]);
  for (const [a, list] of out) list.sort((p, q) => ang(a, p) - ang(a, q));
  const used = new Set(), panels = [];
  for (const [a0, b0] of edges.flatMap(([a, b]) => [[a, b], [b, a]])) {
    if (used.has(`${a0}>${b0}`)) continue;
    const loop = []; let a = a0, b = b0;
    while (!used.has(`${a}>${b}`)) {
      used.add(`${a}>${b}`); loop.push(a);
      const list = out.get(b), i = list.indexOf(a), c = list[(i - 1 + list.length) % list.length]; // next edge clockwise → face on the left
      a = b; b = c;
    }
    const P = loop.map((i) => V[i]), area = P.reduce((s, p, i) => s + cross(p, P[(i + 1) % P.length]), 0) / 2;
    if (area > 1e-6) panels.push(P);
  }
  // corners only (drop collinear vertices)
  return panels.map((P) => P.filter((p, i) => Math.abs(cross(sub(p, P[(i - 1 + P.length) % P.length]), sub(P[(i + 1) % P.length], p))) > 1e-6));
}

const panelKey = (P) => { const c = P.reduce((s, p) => [s[0] + p[0] / P.length, s[1] + p[1] / P.length], [0, 0]); return `${c[0].toFixed(2)},${c[1].toFixed(2)}`; };

// load on each panel edge as pieces { s0, s1, w0, w1 } (s from the edge start, kg/m)
function panelLoads(P, w, dir) {
  const n = P.length, sides = P.map((p, i) => dist(p, P[(i + 1) % n]));
  const rect = n === 4 && P.every((p, i) => Math.abs((P[(i + 1) % n][0] - p[0]) * (P[(i + 3) % n][0] - p[0]) + (P[(i + 1) % n][1] - p[1]) * (P[(i + 3) % n][1] - p[1])) < 1e-4);
  if (rect) {
    const S = Math.min(sides[0], sides[1]), Lg = Math.max(sides[0], sides[1]), m = S / Lg, peak = (w * S) / 2;
    if (dir) { // precast planks spanning along dir rest on the two edges across them
      const v = dir === "x" ? [1, 0] : [0, 1], along_ = (i) => Math.abs(sub(P[(i + 1) % n], P[i])[0] * v[0] + sub(P[(i + 1) % n], P[i])[1] * v[1]) / sides[i];
      const span = sides.find((_, i) => along_(i) > 0.7) ?? Lg;
      return { kind: "oneway", m, S, L: Lg, span, edges: sides.map((len, i) => (along_(i) < 0.3 ? [{ s0: 0, s1: len, w0: (w * span) / 2, w1: (w * span) / 2 }] : [])) };
    }
    if (Lg / S > 2) return { kind: "oneway", m, S, L: Lg, edges: sides.map((len) => (Math.abs(len - Lg) < 1e-6 ? [{ s0: 0, s1: len, w0: peak, w1: peak }] : [])) };
    return { kind: "twoway", m, S, L: Lg, edges: sides.map((len) => (len - S < 1e-6 ? [{ s0: 0, s1: len / 2, w0: 0, w1: peak }, { s0: len / 2, s1: len, w0: peak, w1: 0 }]
      : [{ s0: 0, s1: S / 2, w0: 0, w1: peak }, { s0: S / 2, s1: len - S / 2, w0: peak, w1: peak }, { s0: len - S / 2, s1: len, w0: peak, w1: 0 }])) };
  }
  // other shapes: each edge takes the triangle it forms with the centroid, spread evenly (approximate)
  const c = P.reduce((s, p) => [s[0] + p[0] / n, s[1] + p[1] / n], [0, 0]);
  return { kind: "other", edges: P.map((p, i) => { const q = P[(i + 1) % n], A = Math.abs(cross(sub(p, c), sub(q, c))) / 2; return [{ s0: 0, s1: sides[i], w0: (w * A) / sides[i], w1: (w * A) / sides[i] }]; }) };
}

// bars of one face in layers (user: keep the clear spacing between bars; what does not fit goes to the next layer):
// per layer n ≤ floor((b − 2·cover − 2·ds + s) / (db + s)) with clear spacing s = max(mat.barClear ?? DEFAULT_BAR_CLEAR (3.5) cm, db), at least the 2 corner
// bars; main bars first, then the extra bars; the 3rd layer takes whatever is left. b in m, cover / bar sizes in cm.
// stirrup text of a beam type: "RB 9" or "2×RB 9" (two sets)
export const stLabel = (t) => `${(t.stSets ?? 1) > 1 ? `${t.stSets}×` : ""}${t.st}`;
// clear spacing between bars of one layer (cm): user standard 3.5 (2026-11-03; was 2.5); per project mat.barClear
export const DEFAULT_BAR_CLEAR = 3.5;
export function barLayers(b, mat, st, main, special) {
  const ds = BARS[st]?.d ?? 0.6, L = [{}, {}, {}];
  const cap = (db) => { const s = Math.max(mat.barClear ?? DEFAULT_BAR_CLEAR, db); return Math.max(2, Math.floor((b * 100 - 2 * (mat.cover ?? 3) - 2 * ds + s) / (db + s) + 1e-9)); };
  const groups = [main, special].filter((g) => g?.n > 0), N = groups.reduce((t, g) => t + g.n, 0);
  if (!N) return L;
  // main = bars running through the whole span, special = extra bars of this section (top extras at the support, bottom extras at
  // mid-span). The through bars keep the SAME place in both sections (user 2026-11-18: a bar cannot change layer along the beam —
  // before, both sections were split on their own, e.g. 3 through bars sat in layer 1 at mid-span but 2 + 2 at the support):
  // 1. through bars alone: layer 1 up to what fits across the width (clear spacing max(barClear, db), largest bar of the face),
  //    an upper layer never holds ONE bar alone (4 → 2 + 2, 5 → 3 + 2, 7 → 3 + 2 + 2; user 2026-11-04);
  // 2. extra bars fill the free places of layer 1, then layer 2, then layer 3; a layer left with one extra bar alone takes one
  //    more extra bar from the layer below (the through bars never move); still alone → L.odd (cannot be built: warning, auto
  //    types reject it).
  const C = cap(Math.max(...groups.map((g) => BARS[g.bar]?.d ?? 1.2))), M = main?.n > 0 ? main.n : 0, X = special?.n > 0 ? special.n : 0;
  const tc = [];
  if (M) { tc.push(Math.min(M, C)); let r = M - tc[0]; while (r > 0) { const k = tc.length === 2 ? r : Math.min(r, C); tc.push(k); r -= k; }
    for (let k = tc.length - 1; k >= 1; k--) if (tc[k] === 1) { if (tc[k - 1] - 1 >= 2) { tc[k - 1]--; tc[k]++; } else if (k >= 2 && tc[0] - 1 >= 2) { tc[0]--; tc[k]++; } else L.odd = true; } }
  const xc = tc.map(() => 0); let r = X;
  for (let k = 0; r > 0; k++) { if (k >= tc.length) { tc.push(0); xc.push(0); } const free = Math.max(0, C - tc[k] - xc[k]), take = k >= 2 ? r : Math.min(r, free); xc[k] += take; r -= take; }
  for (let k = tc.length - 1; k >= 1; k--) if (tc[k] + xc[k] === 1) { if (xc[k - 1] >= 1 && tc[k - 1] + xc[k - 1] - 1 >= 2) { xc[k - 1]--; xc[k]++; } else L.odd = true; }
  const cnt = tc.map((t, k) => t + xc[k]);
  L.cap = C;
  if (cnt.length > 3 || cnt.some((c) => c > C)) L.over = { cnt, C }; // more bars than fit across the width in a layer (audit F5)
  cnt.forEach((_, k) => { if (k > 2) return;
    if (tc[k]) L[k].main = { n: tc[k], bar: main.bar };
    if (xc[k]) L[k].special = { n: xc[k], bar: special.bar }; // a layer of extra bars only keeps them as extras (drawn / labelled as such)
  });
  return L;
}
// "lighter" type: smaller concrete section first, then less steel
const steel = (s) => { const x = parseBars(s); return x ? x.n * BARS[x.bar].A : 0; };
// "lighter" = cheaper per metre (user 2026-11-05): concrete + formwork + ALL steel incl. stirrups (was b·h then main bars only, so two
// types differing only in stirrups tied and the first listed — often the denser — was taken). Same unit prices as beamTypes.beamCost.
export const BEAM_PRICE = { conc: 2500, steel: 28, form: 350 };
const kgmF = (s) => { const x = parseBars(s); return x ? (x.n * BARS[x.bar].A * 7850) / 1e4 : 0; };
export function typeCostM(t, P = BEAM_PRICE) {
  const stA = (BARS[t.st]?.A ?? 0.28) * (t.stSets ?? 1), per = 2 * (t.b + t.h) - 0.16, stir = ((stA * 7850) / 1e4) * per * ((1 / (t.sSup || 0.2) + 1 / (t.sMid || 0.2)) / 2);
  return t.b * t.h * P.conc + (t.b + 2 * t.h) * P.form + (kgmF(t.top) + kgmF(t.bot) + 0.5 * kgmF(t.topX) + 0.6 * kgmF(t.botX) + stir) * P.steel;
}
// mat.beamPick "steel" (default, user 2026-11-06: "more steel before a bigger beam"): the smaller concrete section first (b·h), then the
// cheaper — a 20×40 with more bars is taken before a 20×50 with fewer; "cost" = cheapest per metre (2026-11-05)
// types the automatic choice may use, lightest first (a list of only hand-made types still works: then all of them)
export function autoOrder(types, weight) {
  const all = types.map((t, i) => ({ t, i })), auto = all.filter((o) => !o.t.manual);
  return (auto.length ? auto : all).sort((x, y) => weight(x.t) - weight(y.t) || x.i - y.i);
}
export const typeWeightOf = (mat) => (mat?.beamPick === "cost" ? (t) => typeCostM(t) : (t) => Math.round(t.b * t.h * 1e4) * 1e6 + typeCostM(t));
// numerical robustness (user 2026-11-05): node and the browser differ in the last bits of pow / trig (different libm), which could flip a
// choice sitting exactly on a limit. Type CHOICES are therefore made with the full-precision forces × (1 + 1e-9) — only types that pass with
// that margin are chosen (never less safe); the reported pass / fail is always the plain full-precision check. Nothing is rounded.
export const ROBUST = 1 + 1e-9;
export function robustSpan(sp, f = ROBUST) {
  if (!sp) return sp;
  const o = { ...sp }; for (const k of ["Mpos", "Mneg", "V", "Vmax", "Vface", "Mt", "MtEq"]) if (typeof o[k] === "number") o[k] *= f;
  if (o.Vx) o.Vx = o.Vx.map(([x, v]) => [x, v * f]);
  if (o.defl) o.defl = { ...o.defl, dT: o.defl.dT * f, dL: o.defl.dL * f, ok: o.defl.dT * f <= o.defl.limT + 1e-9 && o.defl.dL * f <= o.defl.limL + 1e-9 };
  return o;
}

// Design shear (mat.shearAt, default "d"; "max" = the largest shear of the span, as the reference sheets): ACI 318 / ว.ส.ท. — a
// section closer than d to a support may be designed for the shear at d when the support puts the beam end in compression (a
// column), the load is on the top and no concentrated load acts within d. d ≈ h − cover − 1.5 cm, measured from the column centre
// line (the face is c/2 further: conservative). A carried end (beam on a girder) or a point load within d keeps the shear at the
// support; a span shorter than 2d (deep) keeps its largest shear. range(sp, h, mat) → [a0, a1] or null (use the largest shear)
export function shearRange(sp, h, mat) { mat = designMat(mat);
  if ((mat.shearAt ?? "d") !== "d" || !sp.endCol) return null;
  // a deep span (clear span < 4h, ACI 318-11 11.7.1 / 10.7.1) keeps the largest shear: the "shear at d" rule does not apply (audit F2,
  // 2026-11-04: a 2.0 m × h 1.0 m span got V = 0 because both d-sections met in the middle)
  if (sp.len < 4 * h) return null;
  const d = h - ((mat.cover ?? 3) + 1.5) / 100, P = sp.Pat ?? [];
  const a0 = sp.endCol[0] && !P.some((x) => x > 1e-6 && x < d) ? d : 0, a1 = sp.endCol[1] && !P.some((x) => x < sp.len - 1e-6 && x > sp.len - d) ? d : 0;
  if (!(a0 || a1) || a0 + a1 >= sp.len - 1e-6) return null;
  return [a0, sp.len - a1];
}
export function vAtD(sp, h, mat) {
  const r = shearRange(sp, h, mat);
  if (!r || !sp.Vx?.length) return sp.V;
  // |V| envelope exactly at x: linear between the samples (exact for uniform loads), the larger side at a jump (audit F6: the first
  // sample past d was used — up to 5 % low)
  const at = (x) => { let best = -1; const V = sp.Vx;
    for (let i = 0; i + 1 < V.length; i++) { const [x0, v0] = V[i], [x1, v1] = V[i + 1]; if (x < x0 - 1e-9 || x > x1 + 1e-9) continue;
      best = Math.max(best, x1 - x0 < 1e-9 ? Math.max(v0, v1) : v0 + ((v1 - v0) * (x - x0)) / (x1 - x0)); }
    return best; };
  const vs = sp.Vx.filter(([x]) => x > r[0] + 1e-9 && x < r[1] - 1e-9).map(([, v]) => v), ends = [at(r[0]), at(r[1])].filter((v) => v >= 0);
  return vs.length || ends.length ? Math.min(sp.V, Math.max(...vs, ...ends)) : sp.V;
}

// WSD checks of one span with one beam type (mid-span sagging + support hogging), like the beam module
// can the top bars of type t be anchored by a standard 90° hook in the column at a step joint j {along, perp (m)}? (ACI 318-11 12.5.2/12.5.3a)
export function hookFit(t, mat, j) { mat = designMat(mat);
  const bars = [parseBars(t.top), parseBars(t.topX)].filter(Boolean), db = Math.max(0, ...bars.map((b) => BARS[b.bar]?.d ?? 0)); // cm
  if (!(j.along > 0) || !db) return { ok: false, avail: 0, ldh: null, db };
  const fc = mat.fcBeam ?? mat.fcPrime, fy = mat.fy ?? 4000, side = ((j.perp ?? j.along) - t.b) / 2 + (mat.cover ?? 3) / 100 >= 0.065;
  // mat.jointTies (user option ก, 2026-12-03): column ties at ≤ 3db over the hook tail + bend, first tie within 2db of the bend
  // (ACI 318-11 12.5.3(b), 90° hook enclosed by ties parallel to the bar) → × 0.8; the 8db / 15 cm minimums still apply
  const ties = !!mat.jointTies, ldh = Math.max((0.075 * fy * db) / Math.sqrt(fc) * (side ? 0.7 : 1) * (ties ? 0.8 : 1), 8 * db, 15), avail = j.along * 100 - 5;
  return { ok: ldh <= avail + 1e-9, ldh: +ldh.toFixed(1), avail: +avail.toFixed(1), db, side, ties, sTie: ties ? +(3 * db).toFixed(1) : null };
}
// a type with the depth lost at a level step (m): the inscribed rectangle b × (h − cut) used for every check of that span
export const cutType = (t, cut) => (cut > 0 && t ? { ...t, h: Math.max(0.1, +(t.h - cut).toFixed(4)), hCut: cut } : t);
export function checkSpan(t, sp, mat) { mat = designMat(mat);
  // levels (2026-11-20): a step joint at a supported end → that support checked again with h − dz (the bars running through the joint
  // sit at the lower beam's top level); mid-span keeps the full depth (M+ of the cut run set to 0). Both runs must pass.
  // At a column big enough for the higher beam's top bars to be hooked in (ACI 318-11 12.5: ldh = 0.075·fy·db/√f'c ≥ 8db ≥ 15 cm,
  // × 0.7 with side cover ≥ 6.5 cm (12.5.3a), within the column depth along the beam − 5 cm cover beyond the hook) the face keeps the full depth.
  if (sp.stepSup?.length) { const hk = sp.stepSup.map((j) => hookFit(t, mat, j)), need = sp.stepSup.filter((_, i) => !hk[i].ok);
    const s0 = { ...sp, stepSup: null }, full = checkSpan(t, s0, mat);
    if (!need.length || full.error) return { ...full, stepHook: hk };
    const cut = Math.max(...need.map((j) => j.dz)), cr = checkSpan(cutType(t, cut), { ...s0, Mpos: 0 }, mat);
    if (cr.error) return cr;
    return { ...full, sup: cr.sup, supFull: full.sup, stepHook: hk, step: { cut, sup: cr.sup, mid: cr.mid, ok: cr.ok, util: cr.util }, ok: full.ok && cr.ok, util: Math.max(full.util, cr.util) }; }
  if (sp.hCut > 0) t = cutType(t, sp.hCut); // levels: step beam (notch) / step joint inside the span → inscribed rectangle b × (h − dz)
  if (sp.Vx && !sp.vDone) sp = { ...sp, Vface: sp.V, V: vAtD(sp, t.h, mat) }; // the frame envelope passes vDone (already at d)
  // a candidate depth that makes the span deep (L < 4h) must use the largest shear even when V came "at d" for another depth (audit F2;
  // the type search passes vDone forces computed for the current type)
  else if (sp.vDone && sp.len < 4 * t.h && sp.Vmax > sp.V) sp = { ...sp, V: sp.Vmax };
  const top = parseBars(t.top), bot = parseBars(t.bot), topX = parseBars(t.topX), botX = parseBars(t.botX);
  // compatibility torsion (user 2026-11-04, ACI 318 22.7.3): the part of the torsion that comes only from members framing in (3D frame,
  // secondary beams / slabs) is not needed for equilibrium — it may be reduced to the cracking torque. Equilibrium torsion (cantilever
  // slabs / loads hung on the beam = the continuous model's Mt, sp.MtEq) is kept in full. Cap (WSD, from φ·4√f'c·Acp²/pcp at an average
  // load factor 1.5): Tlim = 0.53·√f'c·(b·h)²/(2(b + h)) kg-cm.
  const fcB = mat.fcBeam ?? mat.fcPrime, Tlim = (0.53 * Math.sqrt(fcB) * (t.b * 100 * t.h * 100) ** 2 / (2 * (t.b * 100 + t.h * 100))) / 100;
  const MtAll = sp.Mt ?? 0, MtEq = Math.min(MtAll, sp.MtEq ?? MtAll), MtUse = mat.compatTorsion === false || sp.MtEq === undefined ? MtAll : MtEq + Math.min(MtAll - MtEq, Tlim);
  const base = { ...mat, fcPrime: mat.fcBeam ?? mat.fcPrime, Es: esFor(mat, "fcBeam"), type: sp.kind, b: t.b, h: t.h, L: sp.len, V: sp.V, Mt: MtUse, stirrup: { bar: t.st, sets: t.stSets ?? 1 } }; // stSets 2 = double stirrups (2 sets, user: RB9 is the largest)
  const out = {};
  try {
    // the frozen sheet (beam.js) reads a layer as main bars + special bars: a layer of extra bars only goes in as its main bars (as before)
    const lay = (m, x) => { const L = barLayers(t.b, mat, t.st, m, x); return Object.assign(L.map((l) => (!l.main && l.special ? { main: l.special } : l)), { odd: L.odd, over: L.over }); };
    if (sp.kind !== "cantilever") out.mid = designSection({ ...base, M: sp.Mpos, s: t.sMid, top: lay(top), bottom: lay(bot, botX) });
    out.sup = designSection({ ...base, M: sp.Mneg, s: t.sSup, top: lay(bot), bottom: lay(top, topX) }); // tension at the top
  } catch (e) { return { error: e.message, ok: false }; }
  // ACI 318 minimum-shear-reinforcement exemption (mat.stirrupExempt, user 2026-11-04, off by default): a shallow beam (h ≤ 25 cm)
  // or one with V ≤ Vc/2, without design torsion, needs no minimum stirrups — the spacing limit d/2 and Av,min do not govern
  // (stirrups of the type are still placed as detailing). Ole's house: grade beams 20×20 failed only on s ≤ d/2.
  if (mat.stirrupExempt) for (const r of [out.mid, out.sup]) {
    if (!r || !(t.h <= 0.25 + 1e-9 || base.V <= r.Vc / 2) || MtUse > (Tlim ?? 0) / 4 || r.Vp > 0) continue; // V > Vc needs stirrups by strength; torsion ≥ ¼ cracking (ACI threshold) too
    Object.assign(r, { stExempt: t.h <= 0.25 + 1e-9 ? "h ≤ 25 ซม." : "V ≤ Vc/2", AminOk: true, stirrup: r.stirrup === "CHECK_SPACING" ? `${t.stSets ?? 1}-${t.st} @ ${r === out.mid ? t.sMid : t.sSup}` : r.stirrup });
  }
  // ---- checks added by the audit of 2026-11-04 (beam.js itself is frozen; every rule cites ACI 318-11, the base of วสท. — UNVERIFIED
  // against the วสท. text, user decision 2026-11-04) ----
  const bcm = t.b * 100, hcm = t.h * 100, sq = Math.sqrt(fcB), fys = mat.fys ?? 2400, fsL = out.sup?.fs ?? out.mid?.fs ?? 1700, ds = BARS[t.st]?.d ?? 0.6;
  const coverB = mat.cover ?? 3, xo = bcm - 2 * coverB - ds, yo = hcm - 2 * coverB - ds, Aoh = xo * yo, ph = 2 * (xo + yo), A0 = 0.85 * Aoh;
  const torsionOn = MtUse > (Tlim ?? 0) / 4; // threshold: ¼ of the cracking torque (11.5.1), Tlim as above
  for (const [r, s, k] of [[out.mid, t.sMid, "mid"], [out.sup, t.sSup, "sup"]]) {
    if (!r) continue;
    // minimum stirrups at the INSTALLED spacing (user decision 2026-11-06, option ข): the frozen sheet takes Av ≥ 0.0015·b·sMax with sMax the
    // largest spacing allowed (d/2 …), which no RB6 stirrup can meet in a beam deeper than ~45 cm whatever its spacing. The rule is applied
    // with the spacing actually used, Av ≥ 0.0015·b·s — not below ACI 318-11 eq. (11-13) 3.5·bw·s/fyt (= 0.00146·b·s for SR24); that rule
    // (F3 below), the spacing limits (sheet d/2 · d/4, ACI d/2 ≤ 60 cm, torsion ph/8 ≤ 30 cm) and the shear / torsion strength are unchanged.
    if (typeof r.sMax === "number" && !r.stExempt) { r.AminSheet = r.Amin; r.Amin = 0.0015 * bcm * s * 100; r.AminOk = r.Aact >= r.Amin - 1e-9; r.AminAt = s; }
    // F1: compression bars below the neutral axis (k < d′/d) give fs′ ≤ 0 → As′ < 0 and the check passed; such a section must be deeper
    if (r.mode === "doubly" && !(r.fsPrime > 0)) r.compBarsOk = false;
    // stresses of the bars actually provided (cracked transformed section, As′ with 2n − 1): fc ≤ allowable, fs ≤ allowable
    const lay = k === "mid" ? [barLayers(t.b, mat, t.st, bot, botX), barLayers(t.b, mat, t.st, top)] : [barLayers(t.b, mat, t.st, top, topX), barLayers(t.b, mat, t.st, bot)];
    const M = k === "mid" ? sp.Mpos : sp.Mneg;
    if (M > 1 && r.provBot > 0) { const n = r.n, As = r.provBot, Asp = r.provTop, d = r.d, dp = r.dPrime, a2 = bcm / 2, b2 = (2 * n - 1) * Asp + n * As, c2 = -((2 * n - 1) * Asp * dp + n * As * d);
      const kd = (-b2 + Math.sqrt(b2 * b2 - 4 * a2 * c2)) / (2 * a2), I = (bcm * kd ** 3) / 3 + (2 * n - 1) * Asp * (kd - dp) ** 2 + n * As * (d - kd) ** 2;
      r.act = { kd, I, fc: (M * 100 * kd) / I, fs: (n * M * 100 * (d - kd)) / I }; r.stressOk = r.act.fc <= r.fc * 1.001 && r.act.fs <= r.fs * 1.001; }
    // F5: bars that do not fit in their layers
    if (lay[0].over || lay[1].over) r.barsFit = false;
    // a layer with ONE bar alone cannot be built (user 2026-11-18: "ต้องอย่างน้อย 2 เส้น") — the span fails until the bars change
    if (lay[0].odd || lay[1].odd) { r.barsFit = false; r.barsLone = true; }
    // F3: minimum shear reinforcement (ACI 318-11 11.4.6.1: where V > ½Vc — the WSD form of Vu > 0.5φVc; exempt (d) h ≤ 250 mm;
    // (e) beams integral with slabs is not applied) — Av,min = max(0.062√f′c, 0.35)·bw·s/fyt (eq. 11-13; ksc: 0.2√f′c, 3.5), s ≤ d/2 ≤ 600 mm (11.4.5.1)
    const need = base.V > r.Vc / 2 && !(hcm <= 25 + 1e-9 && r.Vp === 0 && !torsionOn) && !r.stExempt;
    if (need) { const AvMin = (Math.max(0.2 * sq, 3.5) * bcm * s * 100) / fys, sMaxV = Math.min(r.d / 2, 60) / 100;
      r.minShear = { AvMin, sMax: sMaxV, Av: r.Aact }; r.minShearOk = r.Aact >= AvMin - 1e-9 && s <= sMaxV + 1e-9; }
    // F8: torsion by the thin-walled tube of ACI 318-11 11.5.3.6 / 11.5.3.7 (θ = 45°), WSD stresses fv / fs instead of φ·fy:
    // At/s = T/(2·A0·fv) per leg, A0 = 0.85·Aoh; Al = (At/s)·ph·(fv/fs); minimum 11.5.5.2 (Av + 2At ≥ Av,min), 11.5.5.3 (Al,min), spacing 11.5.6.1 ≤ min(ph/8, 300 mm)
    if (torsionOn) { const At1 = (MtUse * 100) / (2 * A0 * r.fsv), AvS = typeof r.AvS === "number" ? r.AvS : 0, tot = AvS + 2 * At1;
      // Al,min (eq. 11-24) and the At/s floor 0.175·bw/fyt (MPa) are ratios of the YIELD strengths fy / fyt (ksc: 1.34√f′c·Acp/fy, 1.78·bw/fyt)
      const fyL = mat.fy ?? 4000, sReq = tot > 0 ? r.Aact / tot / 100 : Infinity, sTor = Math.min(ph / 8, 30) / 100, At1m = Math.max(At1, (1.78 * bcm) / fys / 2);
      const Al = At1 * ph * (r.fsv / fsL), AlMin = Math.max(0, (1.34 * sq * bcm * hcm) / fyL - At1m * ph * (fys / fyL)), AlReq = Math.max(Al, AlMin);
      const extraFace = Math.max(0, AlReq / 2 - 2 * (r.Ast ?? 0)); // beam.js already adds 2·Ast to each face
      r.torsionAci = { At1, A0, Aoh, ph, sReq, sTor, Al, AlMin, extraFace };
      r.torsionAciOk = s <= Math.min(sReq, sTor) + 1e-9 && (typeof r.reqBot !== "number" || r.provBot >= r.reqBot + extraFace - 1e-9) && (typeof r.reqTop !== "number" || r.provTop >= r.reqTop + extraFace - 1e-9); }
  }
  // a short segment (span < 4h, e.g. between close columns) is a deep beam: its h/L ratio is reported, the WSD checks still apply
  const deep = sp.len < 4 * t.h;
  const add = (r) => r.compBarsOk !== false && r.stressOk !== false && r.barsFit !== false && r.minShearOk !== false && r.torsionAciOk !== false;
  const ok1 = (r) => r.minDepthOk && (r.deepOk || deep) && r.nOk && r.AsMinOk !== false && r.doublyCheck === "OK" && r.VpOk && r.vtOk && r.vOk && r.AminOk !== false && r.stirrup !== "CHECK_SPACING" && r.topOk && r.botOk && add(r);
  // tension steel, compression steel (doubly reinforced when M > Mc) and shear, as required / provided
  const util = (r) => Math.max(typeof r.reqBot === "number" ? r.reqBot / r.provBot : 9, typeof r.reqTop === "number" && r.reqTop > 0 ? r.reqTop / (r.provTop || 1e-9) : 0, r.Vp > 0 ? r.Vp / r.Vc2 : 0);
  // As,min applies to the sagging face; a support with no hogging moment only needs its shear checked
  const supOk = sp.Mneg < 1 ? out.sup.VpOk && out.sup.stirrup !== "CHECK_SPACING" && out.sup.AminOk !== false && out.sup.minShearOk !== false && out.sup.torsionAciOk !== false && out.sup.barsFit !== false : ok1(out.sup);
  return { ...out, MtUse, MtAll, Tlim, deep: deep && !(out.mid ?? out.sup).deepOk, ok: (!out.mid || ok1(out.mid)) && supOk, util: Math.max(out.mid ? util(out.mid) : 0, sp.Mneg < 1 ? 0 : util(out.sup)) };
}

// why a span check fails, in plain Thai (inspector, tables): one line per failed criterion, mid-span first then support
export function spanReasons(c) {
  if (!c) return [];
  if (c.error) return [c.error];
  const out = [], at = { mid: "กลางช่วง", sup: "ที่รองรับ" };
  for (const k of ["mid", "sup"]) {
    const r = c[k];
    if (!r) continue;
    const w = at[k];
    if (r.minDepthOk === false) out.push(`${w}: คานลึกน้อยกว่าขั้นต่ำ ${(r.minDepth * 100).toFixed(0)} ซม.`);
    if (r.deepOk === false && !c.deep) out.push(`${w}: h/L ${r.deepRatio} > ${r.deepLimit} (คานลึก)`);
    if (r.doublyCheck && r.doublyCheck !== "OK") out.push(`${w}: โมเมนต์เกินกำลังหน้าตัด (${r.doublyCheck === "STEEL_BEAM" ? "ต้องใช้เหล็กรับแรงทั้งหมด" : "เหล็กรับแรงอัดไม่พอ"})`);
    if (r.botOk === false && typeof r.reqBot === "number") out.push(`${w}: เหล็กรับแรงดึงต้องการ ${r.reqBot.toFixed(2)} > ใส่ ${r.provBot.toFixed(2)} ซม.²`);
    if (r.topOk === false && typeof r.reqTop === "number") out.push(`${w}: เหล็กด้านอัด (+ เหล็กรับบิด) ต้องการ ${r.reqTop.toFixed(2)} > ใส่ ${r.provTop.toFixed(2)} ซม.²`);
    if (r.AsMinOk === false && k === "mid") out.push(`${w}: เหล็กน้อยกว่า As,min ${r.AsMin.toFixed(2)} ซม.²`);
    if (r.VpOk === false) out.push(`${w}: แรงเฉือนเกินขีดจำกัดหน้าตัด (V − Vc > 1.32√f'c·b·d)`);
    if (r.vtOk === false || r.vOk === false) out.push(`${w}: หน่วยแรงบิด/เฉือนรวมเกินกำหนด`);
    if (r.stirrup === "CHECK_SPACING") out.push(`${w}: ระยะเหล็กปลอกเกิน s ≤ ${typeof r.sMax === "number" ? r.sMax.toFixed(2) : "–"} ม.`);
    if (r.AminOk === false) out.push(`${w}: เหล็กปลอกน้อยกว่าขั้นต่ำ — Av ${(+r.Aact).toFixed(2)} < 0.0015·b·s = ${(+r.Amin).toFixed(2)} ซม.²${r.AminAt ? ` (s ${r.AminAt.toFixed(2)} ม.)` : ""}`);
    if (r.compBarsOk === false) out.push(`${w}: เหล็กรับแรงอัดอยู่ใต้แกนสะเทิน (k ${r.k.toFixed(3)} < d′/d ${(r.dPrime / r.d).toFixed(3)}) — หน้าตัดตื้นเกินไป ต้องเพิ่มความลึก`);
    if (r.stressOk === false) out.push(`${w}: หน่วยแรงจริงของเหล็กที่ใส่ fc ${r.act.fc.toFixed(1)} / ${r.fc.toFixed(1)} · fs ${r.act.fs.toFixed(0)} / ${r.fs.toFixed(0)} กก./ซม.² เกินที่ยอมให้`);
    if (r.barsLone) out.push(`${w}: เหล็กชั้นที่ 2 เหลือเส้นเดียว (ชั้นแรกเต็มตามความกว้างแล้ว) — เสริมจริงไม่ได้ ต้องมีอย่างน้อย 2 เส้นต่อชั้น: ปรับจำนวนเหล็กเดินตลอด / เสริมพิเศษ (เช่น 2 + 2 หรือ 3 + 2) หรือขยายความกว้างคาน`);
    else if (r.barsFit === false) out.push(`${w}: จัดเหล็กไม่ได้ — จำนวนเหล็กต่อชั้นเกินที่ใส่ได้ตามความกว้าง (หรือเกิน 3 ชั้น)`);
    if (r.minShearOk === false) out.push(`${w}: เหล็กปลอกขั้นต่ำ (ACI 318-11 11.4.6: V > ½Vc) — Av ${r.minShear.Av.toFixed(2)} ≥ ${r.minShear.AvMin.toFixed(2)} ซม.² และ s ≤ ${r.minShear.sMax.toFixed(3)} ม.`);
    if (r.torsionAciOk === false) out.push(`${w}: แรงบิด (ACI 318-11 11.5 ท่อผนังบาง) — s ≤ ${Math.min(r.torsionAci.sReq, r.torsionAci.sTor).toFixed(3)} ม., เหล็กตามยาวเพิ่ม ${r.torsionAci.extraFace.toFixed(2)} ซม.²/ด้าน`);
  }
  for (const w of c.cut?.reasons ?? []) out.push(w);
  if (c.defl && c.defl.ok === false) out.push(`ระยะแอ่น ${(c.defl.dT * 1000).toFixed(1)} มม. (ยอมให้ ${(c.defl.limT * 1000).toFixed(1)}) / จร ${(c.defl.dL * 1000).toFixed(1)} (ยอมให้ ${(c.defl.limL * 1000).toFixed(1)})`);
  return [...new Set(out)];
}

// floor: { columns: [[x,y]], beams: [{ a, b, type (index | null = auto), role ("main" | "secondary" | undefined = auto, at crossings), wall: { h, kind } }], t, finish, live, panels: { key: { t, finish, live, open } } }
// extra: point loads [{ p: [x,y], P, from }] from columns of the floor above that stand on a beam here
// floor.panels[key] = { kind: S | PS | GS, dir: x | y (PS), t, finish, live, open }; floor.walls = [{ a, b, kind, h, open %, layers }];
// floor.cants = [{ a, b (on a beam), L, side ±1, t, finish, live }] cantilever slabs
// floor.stairs = [{ a, b (plan rectangle corners), up: +x|-x|+y|-y, kind, t, riser, tread, finish, live, landingL, landingTo: this|below, side ±1 (cant),
//   support: both|top|bottom (long kind: where the stair load goes) }]
// floor.lineLoads = [{ a, b, q kg/m, name, g: SDL | WALL | LL (Load Cases page; none = SP) }] railings, walls typed as kg/m etc.; floor.pointLoads = [{ p, P kg, name }]; panels[key].extra kg/m² (SDL)
// downLines: line loads handed down by the floor above (stair bottoms) → [{ a, b, q, g, from }]
// minTypes: { drawnBeamIndex: typeIdx } lightest type allowed (set by the 3D-frame envelope of analyzeFrame)
// end torque of a span x0–x1 from distributed torques [{a, b, m}] (kg-m per m): lever rule, larger end; cantilever = all at the fixed end
export function spanTorque(list, x0, x1, cant = false) {
  const L = x1 - x0; if (!(L > 0)) return 0; let T0 = 0, T1 = 0, all = 0;
  for (const q of list) { const a = Math.max(q.a, x0), b = Math.min(q.b, x1), ov = b - a; if (!(ov > 0)) continue;
    const T = q.m * ov, xc = (a + b) / 2; all += T; T0 += (T * (x1 - xc)) / L; T1 += (T * (xc - x0)) / L; }
  return cant ? all : Math.max(T0, T1);
}
// the widened part of a drawn beam in line coordinates: beam.widen.from / to = distances from the beam's start point a (default the whole beam)
// a beam may carry several widenings (user 2026-11-20: "พอกทั้ง 2 ฝั่ง"): beam.widen = one {type, side, from, to, e} or a list of them
export const widensOf = (bm) => (Array.isArray(bm?.widen) ? bm.widen : bm?.widen ? [bm.widen] : []).filter((x) => x && x.type != null);
// a wall line load belongs to strip j: drawn on that strip (sl.strip), or standing on the beam axis (counted once, with the first strip)
const wallOnStrip = (sl, j) => sl.g === "WALL" && sl.tw !== undefined && (sl.strip === j || (sl.strip === undefined && j === 0));
export function widenRange(bm, ln, pt, wd = widensOf(bm)[0]) {
  const L = Math.hypot(bm.b[0] - bm.a[0], bm.b[1] - bm.a[1]), f = Math.max(0, Math.min(L, wd?.from ?? 0)), g = Math.max(f, Math.min(L, wd?.to ?? L));
  const ta = (bm.a[0] - ln.A[0]) * ln.u[0] + (bm.a[1] - ln.A[1]) * ln.u[1], tb = (bm.b[0] - ln.A[0]) * ln.u[0] + (bm.b[1] - ln.A[1]) * ln.u[1], dir = tb >= ta ? 1 : -1;
  const x0 = ta + dir * f, x1 = ta + dir * g, lo = Math.max(Math.min(x0, x1), pt?.t0 ?? -Infinity), hi = Math.min(Math.max(x0, x1), pt?.t1 ?? Infinity);
  return [lo, Math.max(lo, hi)];
}
// a column of this floor that stops INSIDE the storey (user 2026-12-02: a post on the end of the ground beam that ends at the stair landing
// beam): floor.colTop["x.xx,y.yy"] = height of its top above the floor below (m). It supports only the beams at that level (beam.lvl),
// not the floor beams. null = full storey height.
export const colKey = (p) => `${(+p[0]).toFixed(2)},${(+p[1]).toFixed(2)}`;
export const colTopOf = (floor, p) => { const v = +floor?.colTop?.[colKey(p)]; if (!(v > 0) || (floor.h > 0 && v >= floor.h - 1e-6)) return null;
  // the post follows the beam inside the storey that ends at / passes over it when that beam's level was moved (e.g. "ตั้งคานชานพักที่ระดับนี้" →
  // 1.50 → 1.59, user 2026-12-02: the posts stayed at 1.50 and the landing beam lost its supports); within 0.30 m, else the typed top stays
  const lv = (floor.beams ?? []).filter((b) => b.lvl > 0 && (() => { const L = Math.hypot(b.b[0] - b.a[0], b.b[1] - b.a[1]) || 1, t = ((p[0] - b.a[0]) * (b.b[0] - b.a[0]) + (p[1] - b.a[1]) * (b.b[1] - b.a[1])) / L;
    return t > -0.02 && t < L + 0.02 && Math.abs(((p[0] - b.a[0]) * (b.b[1] - b.a[1]) - (p[1] - b.a[1]) * (b.b[0] - b.a[0])) / L) < 0.02; })()).map((b) => +b.lvl);
  if (!lv.length || lv.some((l) => Math.abs(l - v) < 1e-3)) return v;
  const near = lv.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a));
  return Math.abs(near - v) <= 0.3 && !(floor.h > 0 && near >= floor.h - 1e-6) ? near : v; };
const colServes = (floor, p, lvl) => { const top = colTopOf(floor, p); return top == null || Math.abs(top - (lvl || 0)) < 1e-3; };
export function analyzeFloor(floor, types, mat, extra = [], wallTypes = DEFAULT_WALL_TYPES, downLines = [], minTypes = null, colSize = null) {
  mat = designMat(mat);
  const warnings = [], cols = floor.columns ?? [];
  // beams inside the storey (beam.lvl = height above the floor below, m — e.g. a stair landing beam at mid level, user 2026-11-04):
  // their own lines, never merged / crossed / resting with the floor beams, no slab panels; supported by this floor's columns
  const lvKey = (b) => (b.lvl > 0 ? +(+b.lvl).toFixed(3) : 0), lvGroups = new Map();
  (floor.beams ?? []).forEach((b, i) => { const k = lvKey(b); if (!lvGroups.has(k)) lvGroups.set(k, []); lvGroups.get(k).push(i); });
  const lines = []; let guessAll = [];
  for (const [k, idx] of [...lvGroups].sort((a, b) => a[0] - b[0])) {
    const sub = buildLines(idx.map((i) => floor.beams[i]), cols.filter((c) => colServes(floor, c, k)));
    for (const l of sub) lines.push({ ...l, id: lines.length, members: l.members.map((m) => idx[m]), lvl: k || null });
    guessAll = guessAll.concat(sub.guess ?? []);
  }
  lines.guess = guessAll;
  const flat = lines.filter((o) => !o.lvl), same = (o, ln) => (o.lvl ?? null) === (ln.lvl ?? null);
  const overlaps = findOverlaps(floor.beams ?? []);
  if (overlaps.length) warnings.push(`คานซ้อนกัน ${overlaps.length} คู่ (${overlaps.slice(0, 4).map((o) => `คาน ${o.i + 1}/${o.j + 1} ทับกัน ${o.len.toFixed(2)} ม.`).join(" · ")}${overlaps.length > 4 ? " …" : ""}) — น้ำหนักคานคิดซ้ำ · กด "รวมคานซ้อน" ที่ขั้น 2 โครง`);
  // members along each line (t range) and supports
  for (const ln of lines) {
    // a drawn beam may run past the end of this line (a secondary cut at a crossing): its part is clipped to the line
    const pr = (p) => Math.min(ln.L, Math.max(0, (p[0] - ln.A[0]) * ln.u[0] + (p[1] - ln.A[1]) * ln.u[1]));
    ln.parts = ln.members.map((i) => { const b = floor.beams[i], t0 = pr(b.a), t1 = pr(b.b); return { i, t0: Math.min(t0, t1), t1: Math.max(t0, t1) }; });
    ln.cols = cols.map((c, ci) => ({ ci, t: colServes(floor, c, ln.lvl) ? along(ln, c) : null })).filter((x) => x.t !== null);
  }
  // an end with no column resting on another line → carried by that line. Except (user 2026-11-03, cantilevers carrying an edge
  // beam): when that line stands on no column at all and this one does, it is the other way round — the line without columns
  // rests on this one there (e.g. an edge beam on the tips of cantilever beams; the cantilever tip stays free and takes its reaction).
  // The cantilever needs a back span (≥ 2 columns on its line) — supports are pins in this model, one column alone holds no tip
  for (const ln of lines) ln.carriers = [];
  const addCarrier = (ln, c) => { if (!ln.carriers.some((x) => Math.abs(x.t - c.t) < TOL && x.host === c.host)) ln.carriers.push(c); };
  for (const ln of lines) {
    for (const [t, p] of [[0, ln.A], [ln.L, ln.B]]) {
      if (ln.cols.some((c) => Math.abs(c.t - t) < TOL)) continue;
      const host = lines.find((o) => o !== ln && same(o, ln) && along(o, p) !== null && Math.abs(cross(ln.u, o.u)) > 1e-6);
      if (!host) continue;
      if (!host.cols.length && ln.cols.length >= 2) addCarrier(host, { t: along(host, p), host: ln.id, at: t, rev: true });
      else if (!host.carriers.some((x) => x.rev && x.host === ln.id && Math.abs(x.at - t) < TOL)) addCarrier(ln, { t, host: host.id, at: along(host, p) }); // not when that line already rests here on this one
    }
  }
  // corner without a column where two lines rest on each other (user 2026-11-04: the 0.60 m piece past the last column was not a
  // cantilever): the line whose end is a stub past a column, with a back span (≥ 2 columns), is a cantilever and carries the other
  // one at its tip; both such → the shorter stub carries; neither → left as before (warned below)
  // supports of a line = its columns + the points it rests on (e.g. an edge beam on cantilever tips, user 2026-11-16: "ให้คานยื่นเป็นตัวรับคาน"),
  // the corner itself excluded; ≥ 2 supports and the end past the last one = a cantilever end
  const stub = (l, t) => { const s = [...l.cols.map((c) => c.t), ...l.carriers.filter((x) => Math.abs(x.t - t) > TOL).map((x) => x.t)];
    return s.length >= 2 ? Math.min(...s.map((v) => Math.abs(v - t))) : Infinity; };
  for (const ln of lines) for (const c of [...ln.carriers]) {
    const h = lines.find((o) => o.id === c.host); if (!h || c.rev) continue;
    const back = h.carriers.find((d) => d.host === ln.id && !d.rev && Math.abs(d.t - c.at) < TOL && Math.abs(d.at - c.t) < TOL);
    if (!back || !(c.t < TOL || c.t > ln.L - TOL) || !(back.t < TOL || back.t > h.L - TOL)) continue; // both must be line ends
    const sL = stub(ln, c.t), sH = stub(h, back.t);
    if (sL === Infinity && sH === Infinity) continue;
    const [cant, rest] = sL <= sH ? [ln, h] : [h, ln];
    cant.carriers = cant.carriers.filter((x) => x.host !== rest.id || Math.abs(x.t - (cant === ln ? c.t : back.t)) > TOL);
  }
  // secondaries kept whole over a main beam (a cantilever stub past it): interior support where they cross
  for (const ln of lines) for (const J of ln.through ?? []) {
    const host = lines.find((o) => o !== ln && same(o, ln) && along(o, J) !== null && Math.abs(cross(ln.u, o.u)) > 1e-6);
    const t = along(ln, J);
    if (host && t !== null) addCarrier(ln, { t, host: host.id, at: along(host, J) });
  }
  // crossings decided by length only (no role, same number of columns): say which one was taken as the main beam
  const guesses = lines.guess ?? [];
  if (guesses.length > 3) warnings.push(`คานตัดกัน ${guesses.length} จุดที่ไม่มีเสา — คิดว่าคานช่วงสั้นกว่า (หรือวาดก่อน) เป็นคานหลัก อีกตัววางบน · ตรวจบนแปลน (△ = ปลายคานซอย) แล้วเปลี่ยนได้ที่ "บทบาท" ของคาน`);
  else for (const J of guesses) {
    const main = lines.find((o) => along(o, J, true) !== null), secs = lines.filter((o) => o !== main && (dist(o.A, J) < TOL || dist(o.B, J) < TOL));
    if (main && secs.length) warnings.push(`คานตัดกันที่ (${J[0].toFixed(2)}, ${J[1].toFixed(2)}) ไม่มีเสา — คิดว่าแนว ${secs.map((o) => o.id + 1).join(", ")} (คานซอย) วางบนแนว ${main.id + 1} (คานหลัก: ช่วงสั้นกว่าหรือวาดก่อน) · เปลี่ยนได้ที่ "บทบาท" ของคาน`);
  }
  const corners = [];
  for (const ln of lines) for (const c of ln.carriers) { // two lines resting on each other (corner without a column): no real support there
    const h = lines.find((o) => o.id === c.host);
    if (ln.id < h.id && h.carriers.some((d) => d.host === ln.id && Math.hypot(...[0, 1].map((k) => (d.t ? h.B : h.A)[k] - (c.t ? ln.B : ln.A)[k])) < TOL)) corners.push(`${ln.id + 1}/${h.id + 1}`);
  }
  // one line for all of them (user 2026-11-03: too many warnings)
  if (corners.length) warnings.push(`มุมคานไม่มีเสา ${corners.length} จุด (แนว ${corners.join(", ")}) — คานต่อเนื่องคิดว่าวางบนกันเอง ใช้ผลโครง 3 มิติ (มุมยึดแน่น) ประกอบ · ใส่เสาที่มุม หรือให้คานด้านหนึ่งยื่นรับ`);
  // slab panels by kind: S cast in place (two-way / one-way), PS precast planks (one-way along dir), GS on ground (nothing to the beams)
  const panels = findPanels(flat).map((P) => {
    const key = panelKey(P), o = floor.panels?.[key] ?? {}, open = !!o.open, st = o.kind ?? floor.slabKind ?? "S";
    // floor default kind (new-project wizard, 2026-11-16): precast planks from the floor default span the shorter side of the panel
    const bw = Math.max(...P.map((p) => p[0])) - Math.min(...P.map((p) => p[0])), bh = Math.max(...P.map((p) => p[1])) - Math.min(...P.map((p) => p[1]));
    const dir = st === "PS" ? o.dir ?? (o.kind == null && floor.slabKind === "PS" ? (bw <= bh ? "x" : "y") : "x") : null;
    const t = o.t ?? floor.t, finish = o.finish ?? floor.finish, live = o.live ?? floor.live;
    const area = Math.abs(P.reduce((s, p, i) => s + cross(p, P[(i + 1) % P.length]), 0) / 2);
    const g = open ? { DL: 0, SDL: 0, LL: 0, WALL: 0 } : { DL: CONC * t, SDL: finish + (o.extra ?? 0), LL: live, WALL: 0 };
    return { key, P, st, dir, t, finish, live, extraSDL: o.extra ?? 0, open, area, g, dz: Number.isFinite(+o.dz) ? +o.dz : 0, ...panelLoads(P, 1, dir), ...(st === "GS" ? { kind: "ground" } : {}) };
  });
  const inPanel = (pt) => panels.find((pn) => { let c = false; for (let i = 0, j = pn.P.length - 1; i < pn.P.length; j = i++) { const [xi, yi] = pn.P[i], [xj, yj] = pn.P[j]; if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c; } return c; });
  // LEVELS (user 2026-11-20: a porch slab 10 cm below the rooms, both PS → beams at different levels). The slab level is set per panel
  // (floor.panels[key].dz, m from the floor level); a drawn beam follows the slabs beside it: top = the higher side, low = the lower side.
  // Sides at different levels = a STEP beam (คานบ่า): bottom kept, the low side notched dz deep (notch width beam.notchW, default b/2)
  // for the low slab to bear on → checked with the inscribed rectangle b × (h − dz) (always inside the real section = conservative).
  // beam.dz = a top level set by hand (overrides the slabs). Beams inside the storey (lvl) are not concerned.
  const beamLv = (floor.beams ?? []).map((b) => {
    const L = dist(b.a, b.b); if (b.lvl > 0 || L < 0.05) return null;
    const u = [(b.b[0] - b.a[0]) / L, (b.b[1] - b.a[1]) / L], m = [(b.a[0] + b.b[0]) / 2, (b.a[1] + b.b[1]) / 2];
    const side = (sg) => { const pn = inPanel([m[0] - u[1] * 0.06 * sg, m[1] + u[0] * 0.06 * sg]); return pn && !pn.open && pn.st !== "GS" ? pn : null; };
    const sides = [side(1), side(-1)], zs = sides.filter(Boolean).map((pn) => pn.dz), set = Number.isFinite(b.dz);
    // user 2026-11-20: no step (notch) beams — a beam that a lowered slab rests on is lowered whole (top = the lowest slab beside it);
    // a slab on the other side standing higher is noted (up: the edge of that slab sits that much above the beam top)
    const top = set ? +b.dz : zs.length ? Math.min(...zs) : 0, up = zs.length && Math.max(...zs) - top > 0.005 ? +(Math.max(...zs) - top).toFixed(3) : 0;
    return { top, low: top, step: 0, up, auto: !set, sides: sides.map((pn) => (pn ? { key: pn.key, dz: pn.dz, st: pn.st, dir: pn.dir } : null)), u };
  });
  const topOf = (i) => beamLv[i]?.top ?? 0;
  lines.lv = beamLv;
  // step joints: two drawn beams of one line meeting at different top levels. Detail (ACI 318-11 12.12.1, 12.5; crank 1:6 as 7.8.1):
  // the lower beam's top bars run through the joint into the higher beam (≥ ld), the higher beam's top bars end in standard hooks in
  // the column → the higher beam is checked with h − dz on the spans touching the joint
  for (const ln of flat) {
    const ps = [...ln.parts].sort((a, b) => a.t0 - b.t0); ln.steps = [];
    for (let k = 0; k + 1 < ps.length; k++) {
      const a = ps[k], b = ps[k + 1], za = topOf(a.i), zb = topOf(b.i);
      if (Math.abs(a.t1 - b.t0) > TOL || Math.abs(za - zb) <= 0.005) continue;
      ln.steps.push({ t: b.t0, p: [ln.A[0] + ln.u[0] * b.t0, ln.A[1] + ln.u[1] * b.t0], dz: +Math.abs(za - zb).toFixed(3), hi: za > zb ? a.i : b.i, lo: za > zb ? b.i : a.i,
        col: ln.cols.some((c) => Math.abs(c.t - b.t0) < TOL), ...(() => { const cs = colSize?.([ln.A[0] + ln.u[0] * b.t0, ln.A[1] + ln.u[1] * b.t0]); if (!cs) return {};
          const alongX = Math.abs(ln.u[0]) >= Math.abs(ln.u[1]); return { colAlong: alongX ? cs.Bx : cs.By, colPerp: alongX ? cs.By : cs.Bx }; })() });
    }
  }
  for (const ln of lines) { ln.slab = []; ln.torsion = []; }
  // walls: on a beam → line load on that beam; on a slab → spread over that panel
  const walls = wallsOf(floor).map((w, i) => {
    const q0 = wallLoad(w, wallTypes), L = dist(w.a, w.b), u = sub(w.b, w.a).map((v) => v / (L || 1)), out = { i, q: q0, len: L, on: [] };
    // levels (user 2026-11-20 "ผนังลอยจากคาน"): an auto-height wall standing on a lowered beam / slab is taller by the drop (its top stays under the
    // beam above) → weight for that height; a typed height is kept as typed
    const qAt = (drop) => (w.hAuto && drop > 0.001 ? wallLoad({ ...w, h: (w.h ?? 3) + (w.gable ? drop / 2 : drop) }, wallTypes) : q0);
    const lineDrop = (ln, a, b) => Math.max(0, ...ln.parts.filter((pt) => Math.min(pt.t1, b) - Math.max(pt.t0, a) > 1e-6).map((pt) => -(beamLv[pt.i]?.top ?? 0)));
    for (const ln of flat) {
      if (Math.abs(cross(ln.u, u)) > 1e-6 || Math.abs(cross(ln.u, sub(w.a, ln.A))) > TOL) continue;
      const proj = (p) => (p[0] - ln.A[0]) * ln.u[0] + (p[1] - ln.A[1]) * ln.u[1], a = Math.max(0, Math.min(proj(w.a), proj(w.b))), b = Math.min(ln.L, Math.max(proj(w.a), proj(w.b)));
      if (b - a > 0.05) { const wt = wallTypes.find((x) => x.id === w.kind), q = qAt(lineDrop(ln, a, b)); out.q = q; ln.slab.push({ a, b, wa: q, wb: q, g: "WALL", from: `ผนัง ${i + 1}`, tw: wallThick(wt) * (w.layers ?? 1) + ((w.layers ?? 1) > 1 ? 0.03 : 0) }); out.on.push({ line: ln.id, len: b - a }); }
    }
    // a wall drawn on a side widening (พอกข้าง, user 2026-11-20): parallel to a widened beam, standing on its widened side within the strip
    // (axis distance ≤ 0.25 + w) and over the widened part → a line load on that beam, its real eccentricity e = the distance drawn
    if (!out.on.length && L > 0.05) for (const ln of flat) {
      if (Math.abs(cross(ln.u, u)) > 1e-6) continue;
      const nrm = [-ln.u[1], ln.u[0]], d = (w.a[0] - ln.A[0]) * nrm[0] + (w.a[1] - ln.A[1]) * nrm[1];
      for (const pt of ln.parts) for (const [j, wd] of widensOf(floor.beams[pt.i]).entries()) {
        const bm = floor.beams[pt.i], wt = (mat.widenTypes ?? [])[wd.type]; if (!wt || out.on.length) continue;
        const bL = dist(bm.a, bm.b) || 1, bn = [-(bm.b[1] - bm.a[1]) / bL, (bm.b[0] - bm.a[0]) / bL], sideSign = (wd.side ?? 1) * Math.sign(bn[0] * nrm[0] + bn[1] * nrm[1]);
        if (!(d * sideSign > 0.02 && Math.abs(d) <= 0.25 + wt.w + 1e-6)) continue;
        const [r0, r1] = widenRange(bm, ln, pt, wd), proj = (p) => (p[0] - ln.A[0]) * ln.u[0] + (p[1] - ln.A[1]) * ln.u[1];
        const a = Math.max(r0, Math.min(proj(w.a), proj(w.b))), b = Math.min(r1, Math.max(proj(w.a), proj(w.b)));
        if (b - a <= 0.05) continue;
        const wtT = wallTypes.find((x) => x.id === w.kind), q = qAt(lineDrop(ln, a, b)); out.q = q;
        ln.slab.push({ a, b, wa: q, wb: q, g: "WALL", from: `ผนัง ${i + 1}`, tw: wallThick(wtT) * (w.layers ?? 1) + ((w.layers ?? 1) > 1 ? 0.03 : 0), e: Math.abs(d), strip: j });
        out.on.push({ line: ln.id, len: b - a, widen: true });
      }
      if (out.on.length) break;
    }
    // a wall on a beam inside the storey (stair landing beam, user 2026-12-02 "ผนังนี้ต้องไปตั้งที่คานชานพัก ไม่มีคานชั้น 2"): line load on that beam;
    // an auto-height wall also fills the part from the landing beam up to this floor's level (h + floor height − beam level); a typed height is kept
    if (!out.on.length && L > 0.05) for (const ln of lines.filter((o) => o.lvl)) {
      if (Math.abs(cross(ln.u, u)) > 1e-6 || Math.abs(cross(ln.u, sub(w.a, ln.A))) > TOL) continue;
      const proj = (p) => (p[0] - ln.A[0]) * ln.u[0] + (p[1] - ln.A[1]) * ln.u[1], a = Math.max(0, Math.min(proj(w.a), proj(w.b))), b = Math.min(ln.L, Math.max(proj(w.a), proj(w.b)));
      if (b - a <= 0.05) continue;
      const wt = wallTypes.find((x) => x.id === w.kind), q = w.hAuto && floor.h > ln.lvl ? wallLoad({ ...w, h: (w.h ?? 3) + floor.h - ln.lvl }, wallTypes) : q0; out.q = q;
      ln.slab.push({ a, b, wa: q, wb: q, g: "WALL", from: `ผนัง ${i + 1}`, tw: wallThick(wt) * (w.layers ?? 1) });
      out.on.push({ line: ln.id, len: b - a, mid: ln.lvl }); break;
    }
    if (!out.on.length && L > 0.05) {
      const pn = inPanel([(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2]);
      if (pn && pn.st !== "GS") { const q = qAt(Math.max(0, -(floor.panels?.[pn.key]?.dz ?? 0))); out.q = q; pn.g.WALL += (q * L) / pn.area; out.panel = pn.key; }
      else if (!pn) warnings.push(`ผนัง ${i + 1} ไม่อยู่บนคานหรือพื้น — ไม่ได้นำน้ำหนักไปใช้`);
      else out.ground = true;
    }
    return out;
  });
  panels.forEach((pn) => { pn.w = pn.st === "GS" ? 0 : pn.g.DL + pn.g.SDL + pn.g.LL + pn.g.WALL; });
  // cantilever slabs along a beam: line load w·L and torsion w·L²/2 per metre on that beam
  const cants = (floor.cants ?? []).map((c, i) => {
    const t = c.t ?? floor.t, g = { DL: CONC * t, SDL: c.finish ?? floor.finish, LL: c.live ?? floor.live }, L = c.L, ab = dist(c.a, c.b);
    const n = [(-(c.b[1] - c.a[1]) / ab) * (c.side ?? 1), ((c.b[0] - c.a[0]) / ab) * (c.side ?? 1)];
    const P = [c.a, c.b, [c.b[0] + n[0] * L, c.b[1] + n[1] * L], [c.a[0] + n[0] * L, c.a[1] + n[1] * L]];
    const ln = flat.find((o) => along(o, c.a) !== null && along(o, c.b) !== null);
    if (ln) {
      const a = Math.min(along(ln, c.a), along(ln, c.b)), b = Math.max(along(ln, c.a), along(ln, c.b));
      for (const [k, v] of Object.entries(g)) if (v > 0) ln.slab.push({ a, b, wa: v * L, wb: v * L, g: k, from: `พื้นยื่น ${i + 1}` });
      // compatibility torsion (user decision 2026-11-04, option ข): when a cast-in-place slab panel continues on the other side of the
      // beam, the cantilever moment wL²/2 is carried across by the slab (its top bars run into the interior panel) — the beam's
      // torsion is then compatibility torsion (ACI 318-11 11.5.2.2: may be reduced to the cracking torque), not equilibrium torsion
      const mid = [(c.a[0] + c.b[0]) / 2 - n[0] * 0.15, (c.a[1] + c.b[1]) / 2 - n[1] * 0.15], back = panels.find((pn) => !pn.open && pn.st === "S" && pn.t > 0 && insidePoly(pn.P, mid));
      ln.torsion.push({ a, b, m: ((g.DL + g.SDL + g.LL) * L * L) / 2, mL: (g.LL * L * L) / 2, compat: !!back, from: `พื้นยื่น ${i + 1}` }); // mL = live part (load combinations)
      if (back) back.cantEdge = [...(back.cantEdge ?? []), { i, M: ((g.DL + g.SDL + g.LL) * L * L) / 2, L }];
    } else warnings.push(`พื้นยื่น ${i + 1} ไม่ได้วางบนคาน`);
    return { i, P, t, L, g, w: g.DL + g.SDL + g.LL, area: ab * L, line: ln?.id, back: ln ? ln.torsion.at(-1)?.compat : false };
  });
  // a uniform load along segment a-b onto the beam line under it (false when no beam is there)
  const onBeam = (a, b, q, g, from, mid = false) => { // mid: onto a beam inside the storey (stair landing)
    const L = dist(a, b), u = sub(b, a).map((v) => v / (L || 1));
    const ln = (mid ? lines.filter((o) => o.lvl) : flat).find((o) => Math.abs(cross(o.u, u)) < 1e-6 && along(o, a) !== null && along(o, b) !== null);
    if (!ln || !(q > 0)) return !!ln;
    const t0 = along(ln, a), t1 = along(ln, b);
    ln.slab.push({ a: Math.min(t0, t1), b: Math.max(t0, t1), wa: q, wb: q, g, from });
    return true;
  };
  // stairs: rectangle on plan; reactions per metre of width onto the beams at its edges; bottom edge onto the floor below
  const down = [];
  const stairs = (floor.stairs ?? []).map((st, i) => {
    const x0 = Math.min(st.a[0], st.b[0]), x1 = Math.max(st.a[0], st.b[0]), y0 = Math.min(st.a[1], st.b[1]), y1 = Math.max(st.a[1], st.b[1]);
    const ax = st.up?.[1] ?? "x", sg = st.up?.[0] === "-" ? -1 : 1, from = `บันได ${i + 1}`, { th, flight, landing } = stairLoads(st);
    const Lr = ax === "x" ? x1 - x0 : y1 - y0, B = ax === "x" ? y1 - y0 : x1 - x0;
    // edges: start (bottom of the run), end (far), sideA / sideB (along the run)
    const E = ax === "x"
      ? { start: sg > 0 ? [[x0, y0], [x0, y1]] : [[x1, y0], [x1, y1]], end: sg > 0 ? [[x1, y0], [x1, y1]] : [[x0, y0], [x0, y1]], sideA: [[x0, y0], [x1, y0]], sideB: [[x0, y1], [x1, y1]] }
      : { start: sg > 0 ? [[x0, y0], [x1, y0]] : [[x0, y1], [x1, y1]], end: sg > 0 ? [[x0, y1], [x1, y1]] : [[x0, y0], [x1, y0]], sideA: [[x0, y0], [x0, y1]], sideB: [[x1, y0], [x1, y1]] };
    const half = (e, k) => { const [p, q] = e, m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; return k === 0 ? [p, m] : [m, q]; };
    let headOk = null; // the edges this floor carries: true = on a beam, false = no beam (load not taken), null = none put here
    const put = (edge, perM, where) => { // perM: { DL, SDL, LL } kg/m
      for (const [g, q] of Object.entries(perM)) {
        if (!(q > 0)) continue;
        if (where === "below") down.push({ a: edge[0], b: edge[1], q, g, from, si: i });
        else if (where === "mid" && !onBeam(edge[0], edge[1], q, g, from, true)) { warnings.push(`${from}: ชานพักไม่มีคานรับที่ระดับชานพัก (คานระดับกลางชั้นตามขอบ (${edge[0].map((v) => v.toFixed(2))})–(${edge[1].map((v) => v.toFixed(2))})) — วาดคานชานพักแล้วตั้ง "ระดับ" ของคาน`); break; }
        else if (where === "mid") continue;
        else if (!onBeam(edge[0], edge[1], q, g, from)) { headOk = false; warnings.push(`${from}: ขอบ (${edge[0].map((v) => v.toFixed(2))})–(${edge[1].map((v) => v.toFixed(2))}) ไม่มีคานรับ`); break; }
        else if (headOk === null) headOk = true;
      }
    };
    const scale = (o, f) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v * f]));
    const add = (a, b) => Object.fromEntries(Object.keys(a).map((k) => [k, a[k] + b[k]]));
    const total = scale(flight, Lr * B);
    if (st.kind === "side") { put(E.sideA, scale(flight, B / 2), "this"); put(E.sideB, scale(flight, B / 2), "this"); } // spans across the width: each side wB/2 per metre of run
    else if (st.kind === "cant") put(st.side === -1 ? E.sideA : E.sideB, scale(flight, B), "this");
    else if (st.kind === "landing") {
      // U / L: flight 1 up on one half, landing at the far end, flight 2 back on the other half (simple span start → far edge)
      const LF = landingFlights(st, Lr), midThere = lines.some((o) => o.lvl && along(o, E.end[0]) !== null && along(o, E.end[1]) !== null);
      const farTo = st.landingTo === "this" ? "this" : st.landingTo === "below" ? "below" : st.landingTo === "mid" || midThere ? "mid" : "below";
      if (LF.split) {
        // each half = a simple span from its own low end to the landing edge: flight Lk then landing Ll (per metre of that half's width)
        const u = ax === "x" ? [sg, 0] : [0, sg], shift = (e, d) => e.map((p) => [p[0] + u[0] * d, p[1] + u[1] * d]);
        const reac = (Lk) => { const Ls = Lk + LF.Ll, far = add(scale(flight, (Lk * Lk) / 2 / Ls), scale(landing, (LF.Ll * (Lk + LF.Ll / 2)) / Ls));
          return { far, low: Object.fromEntries(Object.keys(flight).map((g) => [g, flight[g] * Lk + landing[g] * LF.Ll - far[g]])) }; };
        const r1 = reac(LF.L1), r2 = reac(LF.L2);
        put(shift(half(E.start, 0), LF.s1), r1.low, "below"); put(shift(half(E.start, 1), LF.s2), r2.low, "this");
        put(half(E.end, 0), r1.far, farTo); put(half(E.end, 1), r2.far, farTo);
        { const ml = lines.find((o) => o.lvl && along(o, E.end[0]) !== null && along(o, E.end[1]) !== null);
          if (ml && Math.abs(ml.lvl - LF.zLand) > 0.02) warnings.push(`${from}: ชานพักอยู่ที่ ${LF.n1} × ${LF.R.toFixed(3)} = ${LF.zLand.toFixed(2)} ม. แต่คานชานพักอยู่ที่ ${(+ml.lvl).toFixed(2)} ม. — ตั้งระดับคานชานพักให้เท่ากัน หรือเปลี่ยนจำนวนขั้นช่วงที่ 1`); }
        for (const [k, off] of [[1, LF.off1], [2, LF.off2]]) if (off > 0.10 + 1e-6) warnings.push(`${from}: ช่วงที่ ${k} ตีนบันไดหลุดจากคาน — ขั้นยาว ${((k === 1 ? LF.need1 : LF.need2)).toFixed(2)} ม. แต่ระยะคาน → ชานพัก ${(k === 1 ? LF.L1 : LF.L2).toFixed(2)} ม. (ต่าง ${off.toFixed(2)}) — ปรับจำนวนขั้น / ลูกนอน หรือกด "ปรับตามคาน"`);
        if (LF.short1 || LF.short2) warnings.push(`${from}: ช่องบันไดสั้นเกินจำนวนขั้น — ช่วง${LF.short1 ? "ที่ 1" : ""}${LF.short1 && LF.short2 ? " และ" : ""}${LF.short2 ? "ที่ 2" : ""} ต้องการ ${(((LF.short1 ? LF.n1 : LF.n2) - 1) * LF.T).toFixed(2)} ม. แต่มี ${(Lr - LF.Ll).toFixed(2)} ม. (คิดความยาวที่มี)`);
        for (const g of Object.keys(total)) total[g] = flight[g] * (LF.L1 + LF.L2) * B / 2 + landing[g] * LF.Ll * B;
      } else {
        const Ll = Math.min(st.landingL ?? 1.2, Lr), Lf = Lr - Ll, Rfar = add(scale(flight, (Lf * Lf) / 2 / Lr), scale(landing, (Ll * (Lf + Ll / 2)) / Lr)), Rst = add(scale(flight, Lf - (Lf * Lf) / 2 / Lr), scale(landing, Ll - (Ll * (Lf + Ll / 2)) / Lr));
        put(half(E.start, 0), Rst, "below"); put(half(E.start, 1), Rst, "this");
        // the landing edge: a landing beam inside the storey ("mid", default when one is drawn along it), this floor or the floor below
        const midThere = lines.some((o) => o.lvl && along(o, E.end[0]) !== null && along(o, E.end[1]) !== null);
        put(E.end, Rfar, st.landingTo === "this" ? "this" : st.landingTo === "below" ? "below" : st.landingTo === "mid" || midThere ? "mid" : "below");
        total.DL = flight.DL * Lf * B + landing.DL * Ll * B; total.SDL = flight.SDL * Lr * B; total.LL = flight.LL * Lr * B;
      }
    } else { // long: simple span along the run — st.support (user 2026-11-19): "both" = wL/2 to each end (default); "top" / "bottom" = the WHOLE
      // stair load wL onto that end's beam (the other end sends nothing into the frame; the total is kept; the waist is still designed as a span L)
      const sup = st.support === "top" || st.support === "bottom" ? st.support : "both";
      if (sup !== "top") put(E.start, scale(flight, sup === "bottom" ? Lr : Lr / 2), "below");
      if (sup !== "bottom") put(E.end, scale(flight, sup === "top" ? Lr : Lr / 2), "this");
    }
    if (st.kind === "cant") { // the supporting beam also takes the torque wB²/2 per metre
      const e = st.side === -1 ? E.sideA : E.sideB, ln = flat.find((o) => along(o, e[0]) !== null && along(o, e[1]) !== null);
      if (ln) { const a = along(ln, e[0]), b = along(ln, e[1]); ln.torsion.push({ a: Math.min(a, b), b: Math.max(a, b), m: ((flight.DL + flight.SDL + flight.LL) * B * B) / 2, mL: (flight.LL * B * B) / 2 }); }
    }
    return { i, P: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], kind: st.kind ?? "long", up: st.up ?? "+x", th, Lr, B, total, w: flight.DL + flight.SDL + flight.LL,
      support: (st.kind ?? "long") === "long" ? (st.support === "top" || st.support === "bottom" ? st.support : "both") : null,
      headOk, foot: down.some((d) => d.si === i) ? "pending" : null,
      ...(st.kind === "landing" ? (() => { const LF = landingFlights(st, Lr), d = LF.split ? LF.s2 : 0; // the opening this floor needs starts where flight 2 starts
        const op = ax === "x" ? (sg > 0 ? [x0 + d, y0, x1, y1] : [x0, y0, x1 - d, y1]) : (sg > 0 ? [x0, y0 + d, x1, y1] : [x0, y0, x1, y1 - d]);
        return { flights: LF, Ld: LF.split ? Math.max(LF.L1, LF.L2) + LF.Ll : Lr, openP: [[op[0], op[1]], [op[2], op[1]], [op[2], op[3]], [op[0], op[3]]] }; })() : {}) }; // foot: set by frame.js from the floor below (beam / panel / none / ground)
  });
  // a panel under a stair is its stair well: the stair replaces that slab
  for (const pn of panels) {
    const c = pn.P.reduce((s, q) => [s[0] + q[0] / pn.P.length, s[1] + q[1] / pn.P.length], [0, 0]);
    if (stairs.some((st) => c[0] > st.P[0][0] && c[0] < st.P[2][0] && c[1] > st.P[0][1] && c[1] < st.P[2][1])) { pn.g = { DL: 0, SDL: 0, LL: 0, WALL: 0 }; pn.w = 0; pn.stairWell = true; continue; }
    // a stair covering only part of a panel (no beams around the stair well): that slab still carries its full load → warn
    if (pn.open) continue;
    const xs = pn.P.map((q) => q[0]), ys = pn.P.map((q) => q[1]), X0 = Math.min(...xs), X1 = Math.max(...xs), Y0 = Math.min(...ys), Y1 = Math.max(...ys), N = 24;
    for (const st of stairs) {
      let inP = 0, inS = 0;
      for (let a = 0; a < N; a++) for (let b = 0; b < N; b++) { const q = [X0 + ((a + 0.5) / N) * (X1 - X0), Y0 + ((b + 0.5) / N) * (Y1 - Y0)]; if (!insidePoly(pn.P, q)) continue; inP++; if (q[0] > (st.openP ?? st.P)[0][0] && q[0] < (st.openP ?? st.P)[2][0] && q[1] > (st.openP ?? st.P)[0][1] && q[1] < (st.openP ?? st.P)[2][1]) inS++; }
      if (inP && inS / inP > 0.1) warnings.push(`บันได ${st.i + 1} ทับแผ่นพื้น P${panels.indexOf(pn) + 1} ${Math.round((inS / inP) * 100)} % — แผ่นนี้ยังคิดน้ำหนักพื้นเต็มแผ่น (ซ้ำกับบันได) · วาดคานรอบช่องบันได ให้ช่องบันไดเป็นแผ่นของตัวเอง`);
    }
  }
  // railings / line loads: on a cantilever slab tip → that slab's beam (+ torsion), on a beam → the beam, else spread over the panel
  const lineLoads = (floor.lineLoads ?? []).map((l, i) => {
    const from = l.name || `น้ำหนักเส้น ${i + 1}`, L = dist(l.a, l.b), g = ["SDL", "WALL", "LL"].includes(l.g) ? l.g : "SP"; // load case (Load Cases page), old data = SP
    const tip = cants.find((c) => segDist(l.a, c.P[3], c.P[2]) < TOL && segDist(l.b, c.P[3], c.P[2]) < TOL);
    if (tip && tip.line !== undefined) {
      const ln = lines[tip.line], src = floor.cants[tip.i], a = along(ln, src.a), b = along(ln, src.b), f = L / dist(src.a, src.b);
      ln.slab.push({ a: Math.min(a, b), b: Math.max(a, b), wa: l.q * f, wb: l.q * f, g, from });
      ln.torsion.push({ a: Math.min(a, b), b: Math.max(a, b), m: l.q * f * tip.L, mL: g === "LL" ? l.q * f * tip.L : 0, compat: !!tip.back }); // the railing moment goes the same way as its slab's
      return { i, on: "cant" };
    }
    if (onBeam(l.a, l.b, l.q, g, from)) return { i, on: "beam" };
    const pn = inPanel([(l.a[0] + l.b[0]) / 2, (l.a[1] + l.b[1]) / 2]);
    if (pn && pn.st !== "GS") { pn.g[g] = (pn.g[g] ?? 0) + (l.q * L) / pn.area; pn.w += (l.q * L) / pn.area; return { i, on: "panel", panel: pn.key }; }
    warnings.push(`${from} ไม่มีคานหรือพื้นรับ`); return { i, on: null };
  });
  // point loads: on a beam → point load; else spread over the panel
  const pointLoads = (floor.pointLoads ?? []).map((pl, i) => {
    const from = pl.name || `น้ำหนักจุด ${i + 1}`, ci = cols.findIndex((c) => dist(c, pl.p) < 0.05 && colServes(floor, c, 0));
    if (ci >= 0) return { i, on: "column", ci, P: pl.P }; // e.g. roof plates bearing on a column top
    const ln = flat.find((o) => along(o, pl.p) !== null);
    if (ln) { (ln.extra ??= []).push({ at: along(ln, pl.p), P: pl.P, from, g: "SP" }); return { i, on: "beam" }; }
    const pn = inPanel(pl.p);
    if (pn && pn.st !== "GS") { pn.g.SP = (pn.g.SP ?? 0) + pl.P / pn.area; pn.w += pl.P / pn.area; return { i, on: "panel", panel: pn.key }; }
    warnings.push(`${from} ไม่มีคานหรือพื้นรับ`); return { i, on: null };
  });
  // stair bottoms of the floor above: onto a beam here; with no beam under them, spread over the slab panel they stand on (user 2026-11-19:
  // the load used to be dropped with only a warning) as SP (×2 for the slab moments, like walls / point loads on slabs); else lost → warned
  const downOn = downLines.map((d) => {
    if (onBeam(d.a, d.b, d.q, d.g, d.from)) return { si: d.si, on: "beam" };
    const L = dist(d.a, d.b), pn = inPanel([(d.a[0] + d.b[0]) / 2, (d.a[1] + d.b[1]) / 2]);
    if (pn && pn.st !== "GS" && !pn.open && !pn.stairWell && pn.area > 0) { pn.g.SP = (pn.g.SP ?? 0) + (d.q * L) / pn.area; pn.w += (d.q * L) / pn.area; return { si: d.si, on: "panel", panel: pn.key }; }
    return { si: d.si, on: pn?.st === "GS" ? "ground" : "none" };
  });
  for (const si of [...new Set(downOn.map((x) => x.si))]) {
    const xs = downOn.filter((x) => x.si === si), from = downLines.find((d) => d.si === si)?.from ?? "บันได";
    if (xs.some((x) => x.on === "none")) warnings.push(`${from} (ชั้นบน): ปลายล่างไม่มีคานหรือพื้นรับที่ชั้นนี้ — น้ำหนักส่วนนี้ไม่ได้เข้าโครงสร้าง`);
    else if (xs.some((x) => x.on === "panel")) warnings.push(`${from} (ชั้นบน): ปลายล่างไม่มีคานรับ → กระจายลงแผ่นพื้น ${xs.find((x) => x.panel)?.panel ?? ""}`);
  }
  panels.forEach((pn, k) => pn.st !== "GS" && pn.edges.forEach((pieces, e) => {
    const p = pn.P[e], q = pn.P[(e + 1) % pn.P.length], L = dist(p, q), u = sub(q, p).map((v) => v / L);
    const mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], ln = flat.find((o) => along(o, mid) !== null && Math.abs(cross(o.u, u)) < 1e-6);
    if (!ln) return;
    const t0 = along(ln, p), dir = u[0] * ln.u[0] + u[1] * ln.u[1] > 0 ? 1 : -1;
    for (const pc of pieces) for (const [gk, gv] of Object.entries(pn.g)) {
      if (!(gv > 0)) continue;
      const a = t0 + dir * pc.s0, b = t0 + dir * pc.s1, w0 = pc.w0 * gv, w1 = pc.w1 * gv;
      ln.slab.push(a < b ? { a, b, wa: w0, wb: w1, g: gk, from: `P${k + 1}` } : { a: b, b: a, wa: w1, wb: w0, g: gk, from: `P${k + 1}` });
    }
  }));
  // arc beams: the slab reaches the arc, not the chord — a panel whose chord edge has the arc outside it gets the segment
  // between chord and arc as extra load, spread evenly on the beam (by load group)
  for (const ln of lines.filter((o) => o.arc)) {
    const g = arcGeom(ln.A, ln.B, ln.arc.s);
    panels.forEach((pn, k) => {
      if (pn.open || pn.stairWell || pn.st === "GS" || !pn.P.some((p, e) => { const q = pn.P[(e + 1) % pn.P.length]; return along(ln, p) !== null && along(ln, q) !== null && dist(p, q) > TOL; })) return;
      if (insidePoly(pn.P, g.mid)) return; // arc bulges into the panel: its area is smaller (ignored, conservative)
      for (const [gk, gv] of Object.entries(pn.g)) if (gv > 0) ln.slab.push({ a: 0, b: ln.L, wa: (gv * g.area) / ln.L, wb: (gv * g.area) / ln.L, g: gk, from: `P${k + 1} ส่วนโค้ง` });
    });
  }
  // columns from above standing on a beam: point load on the first line through that point
  for (const e of extra) {
    const ln = flat.find((o) => along(o, e.p) !== null);
    if (ln) (ln.extra ??= []).push({ at: along(ln, e.p), P: e.P, from: e.from });
    else warnings.push(`${e.from} ที่ (${e.p[0].toFixed(2)}, ${e.p[1].toFixed(2)}) ไม่มีเสาหรือคานรับที่ชั้นนี้ — แรงหายไป`);
  }
  // types: fixed per drawn beam, or auto (lightest passing); iterate because self weight and stiffness depend on the choice
  const typeWeight = typeWeightOf(mat);
  // auto choice: every type except those made by hand for chosen beams (t.manual, user 2026-11-19: "อยากเลือกเองว่าคานไหนเป็นเบอร์นี้")
  const order = autoOrder(types, typeWeight);
  const typeOf = new Map(); // drawn beam index → type index in use
  (floor.beams ?? []).forEach((b, i) => typeOf.set(i, b.type ?? minTypes?.[i] ?? order[0]?.i ?? 0));
  const allowed = (i, t) => minTypes?.[i] == null || typeWeight(t) >= typeWeight(types[minTypes[i]]) - 1e-9;
  const heaviest = (list) => list.reduce((a, b) => (typeWeight(types[b]) > typeWeight(types[a]) ? b : a));
  const spanType = (sp) => heaviest(sp.members.map((m) => typeOf.get(m)));
  let result, changed = false, solveW = [];
  for (let pass = 0; pass < 4; pass++) {
    solveW = []; result = solveFloor(floor, lines, types, mat, typeOf, solveW, true); // warnings of the LAST solve only (was pass 3 only → lost when the passes stopped early, e.g. locked types: a floating line dropped its load silently, 2026-12-02)
    changed = false;
    // deflection with another type: δ · I(current) / I(type)
    const deflWith = (sp, t0) => { const cur = cutType(types[spanType(sp)] ?? types[0], sp.hCut), t = cutType(t0, sp.hCut), f = (cur.b * cur.h ** 3) / (t.b * t.h ** 3), d = sp.defl;
      return { ...d, dL: d.dL * f, dT: d.dT * f, ok: d.dL * f <= d.limL + 1e-9 && d.dT * f <= d.limT + 1e-9 }; };
    const withDefl = (c, sp, t) => { const d = deflWith(sp, t); return { ...c, defl: d, ok: c.ok && d.ok, util: Math.max(c.util, d.dT / d.limT, d.dL / d.limL) }; };
    for (const sp of result.spans) {
      const fixed = sp.members.filter((m) => floor.beams[m].type != null).map((m) => floor.beams[m].type);
      if (fixed.length) { const ft = heaviest(fixed); sp.check = withDefl(checkSpan(types[ft], sp, mat), sp, types[ft]); sp.typeIdx = ft; sp.own = true; continue; }
      let best = null;
      const spR = robustSpan(sp);
      for (const { t, i } of order) { if (!sp.members.every((m) => allowed(m, t))) continue; const c = withDefl(checkSpan(t, spR, mat), spR, t); if (c.ok) { best = { c, i }; break; } if (!best || c.util < best.c.util - 1e-9 || (Math.abs(c.util - best.c.util) < 1e-9 && typeWeight(t) > typeWeight(types[best.i]))) best = { c, i }; }
      sp.check = best.c; sp.typeIdx = best.i; // none passes: the lowest utilisation, ties (sections that fail outright) → the strongest
    }
    // a drawn beam uses one type over all its spans: the heaviest its spans need
    for (const [i] of typeOf) {
      const need = result.spans.filter((s) => s.members.includes(i)).map((s) => s.typeIdx);
      if (!need.length || floor.beams[i].type != null) continue;
      const pick = heaviest(need);
      if (pick !== typeOf.get(i)) { typeOf.set(i, pick); changed = true; }
    }
    if (!changed) break;
  }
  // types still moving after the last pass: solve once more so self weight / stiffness match the types reported
  if (changed) { solveW = []; result = solveFloor(floor, lines, types, mat, typeOf, solveW, true); }
  warnings.push(...solveW);
  for (const sp of result.spans) {
    // the span is checked with the heaviest type of its drawn beams; sp.member = that beam (inspector, plan)
    const ti = spanType(sp), t = types[ti] ?? types[0];
    sp.member = sp.members.find((m) => typeOf.get(m) === ti) ?? sp.member;
    sp.typeIdx = ti; const c = checkSpan(t, sp, mat), d = sp.defl;
    sp.check = { ...c, defl: d, ok: c.ok && d.ok, util: Math.max(c.util, d.dT / d.limT, d.dL / d.limL) };
    { const cut = cutoffs(sp, result.lines.find((l) => l.id === sp.line), cutType(t, sp.hCut), mat, { Mpos: sp.Mpos, Mneg: sp.Mneg }, sp.check); // audit F4 (frame.js repeats it with the envelope forces)
      if (cut) { sp.cut = cut; sp.check.cut = cut; if (!cut.ok) sp.check.ok = false; } }
  }
  // a cantilever span is shown as its type + "A" (user 2026-11-03: B1A = B1's section and support bars, top bars the whole length)
  for (const sp of result.spans) Object.assign(sp, { type: types[sp.typeIdx], ok: sp.check.ok, typeName: `${types[sp.typeIdx]?.name ?? ""}${sp.kind === "cantilever" ? "A" : ""}` });
  // Cantilever detailing (user 2026-11-03: "คานยื่นต้องเน้นเหล็กบนยาวตลอด"): the top bars that take the root moment (through + extra)
  // run the whole cantilever, hooked down at the tip, and continue into the back span by max(cantilever length, ld) — not the L/4
  // cut-off of the extra top bars elsewhere. ld (WSD, ว.ส.ท. / ACI 318 working stress): 0.06·Ab·fy/√f'c ≥ 0.006·db·fy (cm), × 1.4
  // for top bars. A back span shorter than that: the bars run its whole length; no back span (one column): anchored in the column.
  const ldOf = (bar) => { const b = BARS[bar]; if (!b) return 0; const fc = mat.fcBeam ?? mat.fcPrime, fy = mat.fy ?? 4000;
    return (1.4 * Math.max((0.06 * b.A * fy) / Math.sqrt(fc), 0.006 * b.d * fy)) / 100; };
  for (const sp of result.spans.filter((x) => x.kind === "cantilever" && x.fixedAt)) {
    const t = sp.type, bars = [parseBars(t.top), parseBars(t.topX)].filter(Boolean), big = bars.reduce((a, b) => (!a || BARS[b.bar].d > BARS[a.bar].d ? b : a), null);
    const ld = big ? ldOf(big.bar) : 0, ext = Math.max(sp.len, ld);
    const back = result.spans.find((o) => o !== sp && o.line === sp.line && (sp.fixedAt === "start" ? Math.abs(o.x1 - sp.x0) < 1e-6 : Math.abs(o.x0 - sp.x1) < 1e-6));
    const through = !!back && back.len < ext - 1e-9;
    sp.detail = { ld, ext, bars: [t.top, t.topX].filter(Boolean).join(" + "), bar: big?.bar ?? null, back: back?.id ?? null, backLen: back?.len ?? 0, through, noBack: !back };
    if (!back) warnings.push(`คานยื่น ${sp.id} (${sp.len.toFixed(2)} ม.) ไม่มีช่วงคานด้านหลัง — เหล็กบน ${sp.detail.bars} ต้องฝังในเสาอย่างน้อย ld = ${ld.toFixed(2)} ม. พร้อมงอขอ (หรือต่อคานเข้าไปช่วงหลัง)`);
    else if (through) warnings.push(`คานยื่น ${sp.id}: ช่วงหลัง ${back.id} ยาว ${back.len.toFixed(2)} ม. < ระยะฝาก ${ext.toFixed(2)} ม. — เหล็กบน ${sp.detail.bars} ยาวตลอดช่วง ${back.id} แล้วฝังต่อในเสา/คานถัดไป`);
  }
  // a support that the continuous beam pulls down (negative reaction: a short end span next to a long one lifts its far end):
  // the column load is not reduced (envelope), but that end must be held down — beam bars anchored into the column, and the
  // column / footing able to take the pull. Said once per support (review 2026-11-03: −9.5 t on Yasothon with no warning)
  for (const ln of result.lines) {
    if (!ln.res) continue;
    ln.x.forEach((x, k) => {
      // small pulls are normal at a pinned end next to a long span: warn when it matters (> 300 kg and > 5 % of the line's load)
      const total = (ln.loads ?? []).reduce((t, l) => t + (l.P ?? ((l.wa + l.wb) / 2) * (l.b - l.a)), 0);
      if (!ln.sup[k] || !(-ln.res.R[k] > Math.max(300, 0.05 * total))) return;
      const p = [ln.A[0] + ln.u[0] * x, ln.A[1] + ln.u[1] * x], col = cols.some((c) => dist(c, p) < TOL && colServes(floor, c, ln.lvl));
      (ln.uplift ??= []).push({ x, p, R: ln.res.R[k] });
      warnings.push(`แนวคาน ${ln.id + 1} ที่ (${p[0].toFixed(2)}, ${p[1].toFixed(2)}): ปลายคานถูกยก ${Math.round(-ln.res.R[k]).toLocaleString()} กก. (คานต่อเนื่อง — ช่วงสั้นติดช่วงยาว) — ${col ? "ยึดเหล็กคานเข้าเสาให้รับแรงดึง และตรวจเสา/ฐานรากรับแรงถอน" : "จุดรองรับต้องรับแรงดึงได้"} หรือปรับช่วงคาน/ตำแหน่งเสา`);
    });
  }
  // short span hogging all along (user 2026-11-04, automatic): when the live-load envelope keeps a negative moment at mid-span
  // (a short span between long ones, or an end lifted by its neighbour) the extra top bars cut at L/4 would stop inside the
  // hogging zone — they run the whole span instead (sp.topFull, detailing only; the section check is unchanged)
  for (const sp of result.spans) {
    if (sp.kind === "cantilever") continue;
    const ln = result.lines.find((l) => l.id === sp.line); if (!ln?.env) continue;
    const xm = (sp.x0 + sp.x1) / 2, e = ln.env.env.find((v) => xm >= v.curve.x0 - 1e-9 && xm <= v.curve.x0 + v.curve.L + 1e-9); if (!e) continue;
    const i = Math.round(((xm - e.curve.x0) / (e.curve.L || 1)) * 40), Mm = e.curve.Mmin[Math.max(0, Math.min(40, i))];
    const lifted = (ln.uplift ?? []).some((u) => Math.abs(u.x - sp.x0) < 1e-3 || Math.abs(u.x - sp.x1) < 1e-3);
    if (Mm < -Math.max(10, 0.05 * sp.Mneg) || lifted) sp.topFull = { bars: [sp.type?.top, sp.type?.topX].filter(Boolean).join(" + "), Mmid: Mm, lifted };
  }
  for (const pl of pointLoads) if (pl.on === "column") { result.columns[pl.ci].R += pl.P; result.columns[pl.ci].from.push({ point: pl.i, R: pl.P }); }
  // a secondary beam deeper than the beam carrying it (user 2026-11-04: "why is a secondary sometimes deeper than the main?") — each
  // drawn beam takes the lightest type passing its own forces, so a long / loaded secondary can end up deeper than a short main beam
  const deeper = [];
  for (const ln of lines) for (const c of ln.carriers) {
    if (c.rev) continue;
    const host = lines.find((o) => o.id === c.host), at = (l, t) => result.spans.find((x) => x.line === l.id && t >= x.x0 - 1e-6 && t <= x.x1 + 1e-6);
    const sp = at(ln, c.t), hp = host && at(host, c.at);
    if (sp?.type && hp?.type && sp.type.h > hp.type.h + 1e-6) deeper.push(`แนว ${ln.id + 1} (${sp.typeName ?? sp.type.name} ลึก ${Math.round(sp.type.h * 100)}) บนแนว ${host.id + 1} (${hp.typeName ?? hp.type.name} ลึก ${Math.round(hp.type.h * 100)}) ที่ (${(ln.A[0] + ln.u[0] * c.t).toFixed(2)}, ${(ln.A[1] + ln.u[1] * c.t).toFixed(2)})`);
  }
  if (deeper.length) warnings.push(`คานซอยลึกกว่าคานหลักที่รับ ${deeper.length} จุด: ${deeper.slice(0, 3).join(" · ")}${deeper.length > 3 ? " …" : ""} — ตามหลักปฏิบัติคานหลักควรลึก ≥ คานซอย: เลือก type ของคานหลักให้ลึกเท่าหรือมากกว่า (ขั้น 7 / แผงคาน)`);
  // a type whose bars leave one bar alone in an upper layer (too narrow to make a pair): cannot be tied — say which (user 2026-11-04)
  for (const ti of new Set(result.spans.map((sp) => sp.typeIdx))) {
    const t = types[ti]; if (!t) continue;
    const L = (m, x) => barLayers(t.b, mat, t.st, parseBars(m), parseBars(x)), lays = [["บน", L(t.top, t.topX)], ["ล่าง", L(t.bot, t.botX)]].filter(([, l]) => l.odd), bad = lays.map(([w]) => w), cap = lays[0]?.[1].cap ?? 2;
    if (bad.length) warnings.push(`Type ${t.name}: เหล็ก${bad.join(" / ")}ชั้นบนเหลือเส้นเดียว (คานกว้าง ${Math.round(t.b * 100)} ซม. ชั้นแรกวางได้ ${cap} เส้น เหล็กเดินตลอดอยู่ชั้นแรกตลอดความยาว) — เสริมจริงไม่ได้ ต้อง ≥ 2 เส้นต่อชั้น: ปรับจำนวนเหล็กเดินตลอด / เสริมพิเศษ (เช่น 2 + 2 หรือ 3 + 2) หรือขยายความกว้างคาน — ช่วงที่ใช้ type นี้ไม่ผ่านจนกว่าจะแก้`);
  }
  const groups = { DL: 0, SDL: 0, WALL: 0, LL: 0, SP: pointLoads.reduce((s, pl) => s + (pl.on === "column" ? pl.P : 0), 0) };
  for (const ln of lines) {
    for (const l of ln.slab) groups[l.g ?? "DL"] += ((l.wa + l.wb) / 2) * (l.b - l.a);
    for (const e of ln.extra ?? []) groups[e.g ?? "SP"] += e.P;
  }
  for (const sp of result.spans) groups.DL += CONC * sp.type.b * sp.type.h * sp.len;
  // the type each drawn beam ended with (fixed or chosen) — engine/beamAssign.js locks these
  const beamTypeOf = (floor.beams ?? []).map((_, i) => typeOf.get(i));
  // level checks (user 2026-11-20 — ACI 318-11 refs; ว.ส.ท. equivalents not checked against the text)
  const levels = { beams: beamLv, steps: [], notes: [] }, cover = (mat.cover ?? 3) / 100;
  const tyOf = (i) => types[typeOf.get(i)] ?? types[0];
  for (const ln of flat) for (const j of ln.steps ?? []) {
    const th = tyOf(j.hi), tl = tyOf(j.lo), left = th.h - j.dz, colW = 0.2; // the higher beam's depth below the lower beam's top
    const crank = j.dz <= (colW - 2 * cover) / 6 + 1e-9; // 1:6 inside a 0.20 m column (7.8.1 slope, as for offset column bars)
    const ok = left >= Math.max(0.15, 2 * cover + 0.05) && tl.h >= 0.15;
    levels.steps.push({ ...j, line: ln.id, left, crank, ok, hi: j.hi, lo: j.lo });
    const at = `แนวคาน ${ln.id + 1} ที่ (${j.p[0].toFixed(2)}, ${j.p[1].toFixed(2)})`;
    if (!ok) warnings.push(`${at}: คานต่างระดับ ${(j.dz * 100).toFixed(0)} ซม. — คานตัวสูงเหลือความลึกใต้หลังคานตัวต่ำ ${(left * 100).toFixed(0)} ซม. ไม่พอให้เหล็กบนวิ่งผ่าน (ต้อง ≥ 15 ซม.) — ลดระยะต่างระดับหรือเพิ่มความลึกคาน`);
    if (!j.col) warnings.push(`${at}: คานต่างระดับ ${(j.dz * 100).toFixed(0)} ซม. กลางแนวคาน ไม่มีเสารับ — เหล็กล่างสองข้างอยู่คนละระดับ ควรมีเสาหรือคานรับที่จุดนี้ (คานตัวสูงคิดความลึก h − ${(j.dz * 100).toFixed(0)} ซม. ทั้งช่วง)`);
  }
  // a secondary beam whose bottom is below the bottom of the beam carrying it: its bottom bars cannot sit on the main bars
  for (const ln of lines) for (const c of ln.carriers ?? []) {
    if (c.rev) continue; const h = lines.find((o) => o.id === c.host); if (!h) continue;
    const ms = ln.parts.find((p) => Math.abs(p.t0 - c.t) < TOL || Math.abs(p.t1 - c.t) < TOL)?.i, mh = h.parts.find((p) => c.at >= p.t0 - TOL && c.at <= p.t1 + TOL)?.i;
    if (ms == null || mh == null) continue;
    const bs = topOf(ms) - tyOf(ms).h, bh = topOf(mh) - tyOf(mh).h;
    if (bs < bh - 0.005) warnings.push(`คานซอยแนว ${ln.id + 1} วางบนแนว ${h.id + 1} แต่ท้องคานซอยต่ำกว่าท้องคานหลัก ${((bh - bs) * 100).toFixed(0)} ซม. (ระดับต่าง) — เหล็กล่างคานซอยต้องวางบนเหล็กล่างคานหลัก: ลดความลึกคานซอยหรือเพิ่มความลึกคานหลัก`);
  }
  // precast planks (PS) on a step beam: bearing ≥ max(5 cm, ln/180) on each side (ACI 318-11 16.6.2.2) — low side on the notch
  // (beam.notchW, default b/2), high side on the rest of the width
  (floor.beams ?? []).forEach((b, i) => {
    const lv = beamLv[i]; if (!lv?.step) return;
    const t = tyOf(i), wl = b.notchW > 0 ? Math.min(b.notchW, t.b - 0.02) : t.b / 2;
    lv.notchW = wl; lv.type = t.name;
    for (const sd of lv.sides) {
      if (!sd || sd.st !== "PS") continue;
      const pn = panels.find((q) => q.key === sd.key); if (!pn) continue;
      const along = sd.dir === "y" ? Math.abs(lv.u[1]) : Math.abs(lv.u[0]); if (along > 0.3) continue; // planks parallel to this beam: not a bearing edge
      const xs = pn.P.map((q) => q[0]), ys = pn.P.map((q) => q[1]), ln_ = sd.dir === "y" ? Math.max(...ys) - Math.min(...ys) : Math.max(...xs) - Math.min(...xs);
      const need = Math.max(0.05, ln_ / 180), have = sd.dz < lv.top - 0.005 ? wl : t.b - wl;
      if (have < need - 1e-9) warnings.push(`คานบ่า ${t.name} (คาน ${i + 1}) รับแผ่นพื้น PS ${sd.dz < lv.top - 0.005 ? "ฝั่งต่ำบนบ่า" : "ฝั่งสูง"} วางได้ ${(have * 100).toFixed(1)} ซม. < ${(need * 100).toFixed(1)} ซม. (≥ 5 ซม. และ ≥ ln/180) — ขยายความกว้างคานหรือปรับความกว้างบ่า`);
    }
  });
  // side widening checks (ACI 318-11 11.6 shear friction across the vertical joint strip/beam, cast monolithically μ = 1.4, φ = 0.75,
  // Vu = 1.4·(strip + wall) per metre (USD factors of ว.ส.ท.); Avf = the strip's stirrup legs crossing the joint (2 per set, anchored around the
  // beam's corner bars, 11.6.8 / 12.13.3); Vn ≤ min(0.2f′c, 3.3 + 0.08f′c MPa, 11 MPa)·Ac (11.6.5); corner bars top and bottom; spacing ≤ the beam's)
  const widen = (floor.beams ?? []).map((bm, i) => { const list = widensOf(bm).map((wd, j) => {
    const wt = (mat.widenTypes ?? [])[wd.type]; if (!wt || !(wt.w > 0) || bm.lvl > 0) return null;
    const t = tyOf(i), fc = mat.fcBeam ?? mat.fcPrime, qw = CONC * wt.w * t.h;
    const lns = flat.filter((l) => l.members.includes(i)), rg = lns.map((l) => widenRange(bm, l, l.parts.find((p) => p.i === i), wd)), len = Math.max(0, ...rg.map(([a, b]) => b - a));
    const qWall = Math.max(0, ...lns.flatMap((l, k) => { const [a0, a1] = rg[k]; return l.slab.filter((x) => wallOnStrip(x, j) && Math.min(x.b, a1) - Math.max(x.a, a0) > 1e-6).map((x) => x.wa); }));
    const tw = Math.max(0.1, ...lns.flatMap((l) => l.slab.filter((x) => wallOnStrip(x, j)).map((x) => x.tw))), eD = Math.max(0, ...lns.flatMap((l) => l.slab.filter((x) => wallOnStrip(x, j) && Number.isFinite(x.e)).map((x) => x.e)));
    const eFlush = t.b / 2 + wt.w - tw / 2, eSrc = Number.isFinite(wd.e) ? "set" : eD > eFlush + 1e-6 ? "drawn" : "flush";
    const e = eSrc === "set" ? Math.abs(wd.e) : Math.max(eD, eFlush); // same rule as the torque above
    const st = BARS[wt.st] ?? { A: 0.283, d: 0.6 }, sets = wt.sets ?? 1, s = wt.s ?? 0.15, fyt = String(wt.st).startsWith("RB") ? mat.fys ?? 2400 : mat.fy ?? 4000;
    const Avf = (2 * st.A * sets) / s, Vu = 1.4 * (qw + qWall), phiVn = 0.75 * 1.4 * fyt * Avf, Ac = t.h * 100 * 100;
    const vmax = Math.min(0.2 * fc, (3.3 + 0.08 * (fc / 10.197)) * 10.197, 11 * 10.197), phiVlim = 0.75 * vmax * Ac;
    // detailing (standard, not a sheet): a bar in each outer corner (12.13.3: every bend of the stirrup encloses a bar); longitudinal bars ≤ 30 cm
    // apart counted from the beam's corner bar (11.5.6.2); As ≥ ρ·w·h by the bars' grade (7.12.2.1: SR24 0.0025 · SD30 0.0020 · SD40 0.0018);
    // stirrup spacing ≤ d/2 of the beam and ≤ 30 cm (11.4.5.1) — and enough for the shear friction above
    const bT = parseBars(wt.top), bB = parseBars(wt.bot), corner = (bT?.n ?? 0) >= 1 && (bB?.n ?? 0) >= 1;
    const gap = Math.max(...[bT, bB].map((b) => (wt.w + 0.05) / Math.max(1, b?.n ?? 1))), gapOk = gap <= 0.3 + 1e-9;
    const rhoL = (b) => (String(b?.bar).startsWith("RB") ? 0.0025 : (mat.fy ?? 4000) >= 4000 ? 0.0018 : 0.002);
    const AsL = [bT, bB].reduce((a, b) => a + (b ? b.n * (BARS[b.bar]?.A ?? 0) : 0), 0), AsMinL = rhoL(bT ?? bB) * wt.w * 100 * t.h * 100, AsOk = AsL >= AsMinL - 1e-9;
    const dB = t.h - (mat.cover ?? 3) / 100 - 0.015, sMax = Math.min(dB / 2, 0.3), sOk = s <= sMax + 1e-9;
    const why = [!(Vu <= phiVn + 1e-6) && `แรงเฉือนผ่านรอยต่อ Vu ${Math.round(Vu)} > φVn ${Math.round(phiVn)} กก./ม. — ปลอกส่วนพอกถี่ขึ้นหรือใหญ่ขึ้น`,
      !(Vu <= phiVlim + 1e-6) && `Vu เกินขีดจำกัด φ·${vmax.toFixed(1)}·Ac`, !corner && "ส่วนพอกต้องมีเหล็กมุมบนและล่างอย่างน้อยด้านละ 1 เส้น (12.13.3)", !gapOk && `เหล็กยืนส่วนพอกห่าง ${gap.toFixed(2)} > 0.30 ม. — เพิ่มจำนวนเส้น (11.5.6.2)`,
      !AsOk && `เหล็กยืนส่วนพอก ${AsL.toFixed(2)} < ${AsMinL.toFixed(2)} ซม.² (ρ·w·h, 7.12.2.1)`, !sOk && `ระยะปลอกส่วนพอก ${s} > ${sMax.toFixed(2)} ม. (d/2 ≤ 0.30, 11.4.5.1)`].filter(Boolean);
    // end torque on each span this strip lies on (lever rule, spanTorque) and the span's whole equilibrium torque (all strips, cantilever slabs …)
    const spT = result.spans.filter((sp) => sp.members.includes(i)).map((sp) => { const ln = flat.find((l) => l.id === sp.line), it = (ln?.torsion ?? []).filter((q) => q.widen && q.beam === i && q.strip === j);
      const T = spanTorque(it, sp.x0, sp.x1, sp.kind === "cantilever"); return T > 0 ? { id: sp.id, L: sp.len, kind: sp.kind, T, Mt: sp.MtEq ?? sp.Mt ?? 0, MtAll: sp.Mt ?? 0, ok: sp.ok } : null; }).filter(Boolean);
    if (why.length) warnings.push(`คาน ${i + 1} พอกข้าง ${wt.name}${(wd.side ?? 1) > 0 ? " ซ้าย" : " ขวา"}: ${why.join(" · ")}`);
    return { i, j, spans: spT, Ab: st.A, eSrc, eDrawn: eD, name: wt.name, w: wt.w, side: wd.side ?? 1, len, from: wd.from ?? 0, b: t.b, h: t.h, qw, qWall, e, tw, m: qw * (t.b + wt.w) / 2 + qWall * e, Vu, Avf, fyt, phiVn, vmax, phiVlim, sMax, gap, AsL, AsMinL, sReq: Math.floor(((0.75 * 1.4 * fyt * 2 * st.A * sets) / Math.max(Vu, 1)) * 40) / 40, ok: !why.length, why };
  }); return list.some(Boolean) ? list : null; // index = position in widensOf(beam)
  });
  return { ...result, beamTypeOf, levels, widen, downOn, overlaps, panels, walls, cants, stairs, lineLoads, pointLoads, down, groups, warnings: [...new Set(warnings)], ok: result.spans.every((s) => s.ok) && !result.lines.some((l) => l.error) };
}

// largest |deflection| (m) of each element: v'' = M/EI integrated twice, matched to the nodal deflections
function elementDeflections(res, EI) {
  return res.el.map((el, e) => {
    const n = 40, h = el.L / n, I1 = [0], I2 = [0];
    for (let i = 1; i <= n; i++) {
      const k0 = el.M((i - 1) * h) / EI[e], k1 = el.M(i * h) / EI[e]; // v up positive (nodal d < 0 under gravity): sagging M > 0 → v'' = +M/EI (verification 2026-11-04: −M/EI bent each element the wrong way, max δ 3–10 % low)
      I1.push(I1[i - 1] + ((k0 + k1) / 2) * h); I2.push(I2[i - 1] + ((I1[i - 1] + I1[i]) / 2) * h);
    }
    const [d0, d1] = el.d, c1 = (d1 - d0 - I2[n]) / el.L;
    return Math.max(...I2.map((v, i) => Math.abs(v + d0 + c1 * i * h)));
  });
}
// deflection profiles (41 points per element, v up positive) — for the Branson deflections (difference D+L − D)
function elementProfiles(res, EI) {
  return res.el.map((el, e) => { const n = 40, h = el.L / n, I1 = [0], I2 = [0];
    for (let i = 1; i <= n; i++) { const k0 = el.M((i - 1) * h) / EI[e], k1 = el.M(i * h) / EI[e]; I1.push(I1[i - 1] + ((k0 + k1) / 2) * h); I2.push(I2[i - 1] + ((I1[i - 1] + I1[i]) / 2) * h); }
    const [d0, d1] = el.d, c1 = (d1 - d0 - I2[n]) / el.L; return I2.map((v, i) => v + d0 + c1 * i * h); });
}
// Branson effective moment of inertia (ACI 318-11 9.5.2.3, eq. 9-8; UNVERIFIED against วสท. — user decision 2026-11-04):
// Ie = (Mcr/Ma)³·Ig + [1 − (Mcr/Ma)³]·Icr ≤ Ig, Mcr = fr·Ig/yt, fr = 7.5√f′c psi = 2.0√f′c ksc (9-9, 9-10); Icr of the cracked transformed
// section (tension n·As, compression (n − 1)·As′). Section: b, h (m); tension / compression bar areas (cm²) at depths d, d′ (cm). Units cm⁴, kg-m.
const faceDepth = (L, cover, ds) => { let A = 0, Ay = 0, y = cover + ds; for (const l of L) { const g = [l.main, l.special].filter(Boolean); if (!g.length) continue;
  const db = Math.max(...g.map((x) => BARS[x.bar]?.d ?? 1.2)); for (const x of g) { const a = (BARS[x.bar]?.A ?? 0) * x.n; A += a; Ay += a * (y + (BARS[x.bar]?.d ?? 1.2) / 2); } y += db + 2.5; }
  return { A, c: A ? Ay / A : cover + ds }; };
export function bransonSection(t, mat, face) { mat = designMat(mat); // face "pos" (tension bottom) | "neg" (tension top)
  const top = parseBars(t.top), bot = parseBars(t.bot), topX = parseBars(t.topX), botX = parseBars(t.botX), cover = mat.cover ?? 3, ds = BARS[t.st]?.d ?? 0.6;
  const T = face === "pos" ? faceDepth(barLayers(t.b, mat, t.st, bot, botX), cover, ds) : faceDepth(barLayers(t.b, mat, t.st, top, topX), cover, ds);
  const C = face === "pos" ? faceDepth(barLayers(t.b, mat, t.st, top), cover, ds) : faceDepth(barLayers(t.b, mat, t.st, bot), cover, ds);
  const b = t.b * 100, h = t.h * 100, d = h - T.c, dp = C.c, fc = mat.fcBeam ?? mat.fcPrime, Ecc = 15100 * Math.sqrt(realFc(mat, "fcBeam")), n = (mat.Es ?? 2040000) / Ecc;
  const a2 = b / 2, b2 = n * T.A + (n - 1) * C.A, c2 = -(n * T.A * d + (n - 1) * C.A * dp), kd = (-b2 + Math.sqrt(b2 * b2 - 4 * a2 * c2)) / (2 * a2);
  const Ig = (b * h ** 3) / 12, Icr = (b * kd ** 3) / 3 + n * T.A * (d - kd) ** 2 + (n - 1) * C.A * Math.max(0, kd - dp) ** 2, Mcr = (2.0 * Math.sqrt(fc) * Ig) / (h / 2) / 100;
  return { Ig, Icr, Mcr, d, rhoP: C.A / (b * d), As: T.A, Asp: C.A };
}
export const bransonIe = (S, Ma) => (Ma <= S.Mcr ? S.Ig : Math.max(S.Icr, Math.min(S.Ig, (S.Mcr / Ma) ** 3 * S.Ig + (1 - (S.Mcr / Ma) ** 3) * S.Icr)));
// span Ie (9.5.2.4): simple span → mid-span section; cantilever → support; continuous → average of the positive section and the
// continuous end(s); Ma = the largest moment under the load considered (D, or D + L)
export function spanIe(t, mat, kind, Ma) { const P = bransonSection(t, mat, "pos"), N = bransonSection(t, mat, "neg");
  const IeP = bransonIe(P, Ma.pos), IeN = Ma.negs.length ? Ma.negs.map((m) => bransonIe(N, m)).reduce((a, b) => a + b, 0) / Ma.negs.length : null;
  const Ie = kind === "cantilever" ? bransonIe(N, Math.max(...Ma.negs, 0)) : kind === "simple" || IeN === null ? IeP : (IeP + IeN) / 2;
  return { Ie, IeP, IeN, P, N, rhoP: kind === "cantilever" ? N.rhoP : P.rhoP }; }
// ---- bar cut-offs (audit F4, user decision 2026-11-04: extend beyond the theoretical cut-off; ACI 318-11 ch. 12 — UNVERIFIED against วสท.) ----
// ld (12.2.2, deformed bars, ksc): db ≤ 19 mm: 0.15·ψt·ψe·fy/(λ√f′c)·db, larger: 0.19 (clear spacing ≥ db, cover ≥ db, stirrups ≥ minimum);
// otherwise ×1.5; ψt = 1.3 top bars; ≥ 30 cm (12.2.1). db in cm → ld in m.
export const devLength = (db, mat, top = false, good = true) => (mat = designMat(mat), Math.max(0.3, (((db <= 1.9 ? 0.15 : 0.19) * (top ? 1.3 : 1) * (mat.fy ?? 4000)) / Math.sqrt(mat.fcBeam ?? mat.fcPrime)) * db * (good ? 1 : 1.5) / 100));
// allowable moment (WSD) of a face's bars: cracked transformed section, As′ with 2n − 1; fc ≤ 0.45f′c (≤ 65), fs ≤ allowable
function wsdMa(t, mat, tens, comp) {
  const cover = mat.cover ?? 3, ds = BARS[t.st]?.d ?? 0.6, T = faceDepth(barLayers(t.b, mat, t.st, ...tens), cover, ds), C = faceDepth(barLayers(t.b, mat, t.st, ...comp), cover, ds);
  if (!T.A) return 0;
  const fcp = mat.fcBeam ?? mat.fcPrime, fcA = mat.capFc !== false ? Math.min((mat.F ?? 0.45) * fcp, 65) : (mat.F ?? 0.45) * fcp, fsA = allowableFs(mat.fy ?? 4000, mat.F ?? 0.45) || 1700; // law mode F 0.375 → SD40 1500 (was 1700 fixed)
  const b = t.b * 100, d = t.h * 100 - T.c, dp = C.c, n = (mat.Es ?? 2040000) / (15100 * Math.sqrt(fcp)), a2 = b / 2, b2 = (2 * n - 1) * C.A + n * T.A, c2 = -((2 * n - 1) * C.A * dp + n * T.A * d);
  const kd = (-b2 + Math.sqrt(b2 * b2 - 4 * a2 * c2)) / (2 * a2), I = (b * kd ** 3) / 3 + (2 * n - 1) * C.A * (kd - dp) ** 2 + n * T.A * (d - kd) ** 2;
  return Math.min((fcA * I) / kd, (fsA * I) / (n * (d - kd))) / 100; // kg-m
}
// cut-off detail of one span: F = design forces (envelope), ln = its line (continuous envelope curve, scaled up to F), c = its check
export function cutoffs(sp, ln, t, mat, F, c) { mat = designMat(mat);
  if (sp.kind === "cantilever" || !ln?.env) return null;
  const L = sp.len, els = ln.env.env.filter((e) => e.curve.x0 >= sp.x0 - 1e-6 && e.curve.x0 + e.curve.L <= sp.x1 + 1e-6);
  const pts = els.flatMap((e) => e.curve.Mmax.map((m, i) => ({ x: e.curve.x0 - sp.x0 + (e.curve.L * i) / 40, Mp: m, Mn: e.curve.Mmin[i] }))).sort((a, b) => a.x - b.x);
  if (!pts.length) return null;
  const pk = Math.max(1, ...pts.map((p) => p.Mp)), nk = Math.max(1, ...pts.map((p) => -p.Mn)), sP = Math.max(1, (F.Mpos ?? 0) / pk), sN = Math.max(1, (F.Mneg ?? 0) / nk);
  const top = parseBars(t.top), bot = parseBars(t.bot), topX = parseBars(t.topX), botX = parseBars(t.botX), A = (g) => (g ? g.n * BARS[g.bar].A : 0), db = (g) => (g ? BARS[g.bar].d : 1.2);
  const d = t.h - ((mat.cover ?? 3) + (BARS[t.st]?.d ?? 0.6) + 1.0) / 100, good = c?.mid?.minShearOk !== false && c?.sup?.minShearOk !== false;
  const Vcap = (x) => { const r = x < L / 4 || x > (3 * L) / 4 ? c?.sup : c?.mid, s = x < L / 4 || x > (3 * L) / 4 ? t.sSup : t.sMid; return r ? r.Vc + (r.Aact * r.fsv * r.d) / (s * 100) : Infinity; };
  const Vat = (x) => { let v = 0; for (const [xx, vv] of sp.Vx ?? []) if (Math.abs(xx - x) <= L / 40 + 1e-6) v = Math.max(v, vv); return v || sp.V; };
  const out = { reasons: [], ok: true }, round = (v) => Math.ceil(v * 20 - 1e-9) / 20;
  // bottom: extra bars where M+ exceeds what the through bars carry
  if (botX) {
    const Ma = wsdMa(t, mat, [bot, null], [top, null]), need = pts.filter((p) => p.Mp * sP > Ma), ld = devLength(db(botX), mat, false, good), ext = Math.max(d, (12 * db(botX)) / 100);
    if (need.length) { const xa = need[0].x, xb = need.at(-1).x, xp = pts.reduce((a, p) => (p.Mp > a.Mp ? p : a)).x;
      let s0 = Math.min(xa - ext, xp - ld), s1 = Math.max(xb + ext, xp + ld), shear = [];
      for (const xc of [s0, s1]) if (xc > 0.02 && xc < L - 0.02 && Vat(xc) > (2 / 3) * Vcap(xc)) shear.push(xc); // 12.10.5.1: cut in a tension zone only with V ≤ ⅔·φVn
      if (shear.length) { s0 = 0; s1 = L; }
      s0 = Math.max(0, s0); s1 = Math.min(L, s1);
      out.bot = { Ma, theo: [xa, xb], start: round(s0) === 0 ? 0 : Math.floor(s0 * 20) / 20, end: Math.min(L, round(s1)), ld, ext, full: s0 <= 0.02 && s1 >= L - 0.02, shear: shear.length > 0 };
      out.bot.len = out.bot.end - out.bot.start;
    } else out.bot = { Ma, notNeeded: true };
    // 12.11.1: at least 1/3 (simple) or 1/4 (continuous) of the positive steel runs into the support
    const frac = sp.kind === "simple" ? 1 / 3 : 1 / 4; if (A(bot) < frac * (A(bot) + A(botX)) - 1e-9) { out.ok = false; out.reasons.push(`เหล็กล่างที่วิ่งเข้าหัวเสาน้อยกว่า ${sp.kind === "simple" ? "1/3" : "1/4"} ของเหล็กล่างทั้งหมด (ACI 318-11 12.11.1)`); }
  }
  // top: extra bars at each supported end with hogging
  if (topX) {
    const Ma = wsdMa(t, mat, [top, null], [bot, null]), ld = devLength(db(topX), mat, true, good), ext = Math.max(d, (12 * db(topX)) / 100), ln16 = L / 16;
    const third = A(top) >= (A(top) + A(topX)) / 3 - 1e-9; // 12.12.3: ≥ 1/3 of the top steel past the inflection point — the through bars do it when they are 1/3
    out.top = [["L", 0, 1], ["R", L, -1]].map(([side, x0, dir]) => {
      const along = pts.map((p) => ({ u: Math.abs(p.x - x0), M: -p.Mn * sN })).sort((a, b) => a.u - b.u);
      if (!(along[0]?.M > 1)) return { side, none: true };
      const need = along.filter((p) => p.M > Ma), uc = need.length ? need.at(-1).u : 0, ip = (along.find((p) => p.M <= 0) ?? along.at(-1)).u;
      let len = Math.max(uc + ext, ld, third ? 0 : ip + Math.max(d, (12 * db(topX)) / 100, ln16));
      const xc = x0 + dir * len; if (xc > 0.02 && xc < L - 0.02 && Vat(xc) > (2 / 3) * Vcap(xc)) len = Math.max(len, ip + ext); // past the hogging zone (no longer a tension cut)
      return { side, Ma, theo: uc, ip, ld, ext, len: Math.min(L, round(len)) };
    });
    const [l, r] = out.top; if (!l.none && !r.none && l.len + r.len >= L - 1e-6) out.topFull = true;
  }
  return out;
}
// Ec (kg/m²) as in the beam module: 4270·w^1.5·√f'c ksc
const EcOf = (mat) => 2.323 ** 1.5 * 4270 * Math.sqrt(realFc(mat, "fcBeam")) * 1e4;

function solveFloor(floor, lines, types, mat, typeOf, warnings, last) {
  const done = new Map(), cols = (floor.columns ?? []).map((p) => ({ p, R: 0, from: [] }));
  const spans = [];
  for (let pass = 0; pass <= lines.length && done.size < lines.length; pass++) {
    for (const ln of lines) {
      if (done.has(ln.id)) continue;
      const resting = lines.filter((o) => o.carriers.some((c) => c.host === ln.id));
      if (resting.some((o) => !done.has(o.id)) && pass < lines.length) continue; // wait for the beams resting on this one
      // BEAM SIDE WIDENING (พอกข้างคาน, user 2026-11-20): a strip w wide cast with the beam over its full depth on one side to seat a masonry
      // wall. The beam itself carries everything (user's choice): the strip's weight 2400·w·h is a dead line load, and the strip + the wall on it
      // stand off the beam axis → torque per metre m = q_strip·(b + w)/2 + q_wall·e, e = b/2 + w − t_wall/2 (outer wall face flush with the
      // strip, or beam.widen.e) — EQUILIBRIUM torsion (ACI 318-11 11.5.2.1: not reduced). Rebuilt every pass (the beam depth follows its type).
      const WT = mat.widenTypes ?? [];
      ln.slab = ln.slab.filter((l) => l.from !== "พอกข้าง"); ln.torsion = ln.torsion.filter((q) => !q.widen);
      for (const pt of ln.parts) for (const [j, wd] of widensOf(floor.beams[pt.i]).entries()) {
        const bm = floor.beams[pt.i], wt = WT[wd.type]; if (!wt || !(wt.w > 0) || bm.lvl > 0) continue;
        const t = types[typeOf.get(pt.i)] ?? types[0], qw = CONC * wt.w * t.h, ew = (t.b + wt.w) / 2;
        const [w0, w1] = widenRange(bm, ln, pt, wd); if (w1 - w0 < 1e-6) continue; // a part of the beam only (user 2026-11-20: "อาจไม่ได้พอกทั้งเส้น")
        ln.slab.push({ a: w0, b: w1, wa: qw, wb: qw, g: "DL", from: "พอกข้าง" });
        // torques of strips on opposite sides are ADDED (not cancelled) — conservative
        ln.torsion.push({ a: w0, b: w1, m: qw * ew, mL: 0, compat: false, from: `พอกข้าง ${wt.name}`, widen: true, beam: pt.i, strip: j });
        for (const sl of ln.slab.filter((l) => wallOnStrip(l, j))) { // walls standing on this strip (not wall load handed over by a slab)
          const a = Math.max(sl.a, w0), b = Math.min(sl.b, w1); if (b - a < 1e-6) continue;
          // e (user 2026-11-20 "ไม่สอดคล้องกับระยะเยื้องจริง"): the wall's outer face is flush with the strip's outer face (agreed default) —
          // a wall drawn inside the strip is moved out to that position (the strip exists to seat it there; larger e = conservative); a wall
          // drawn past the strip keeps its real offset; beam.widen.e (typed) overrides
          const e = Number.isFinite(wd.e) ? Math.abs(wd.e) : Math.max(Number.isFinite(sl.e) ? sl.e : 0, t.b / 2 + wt.w - (sl.tw ?? 0.1) / 2);
          ln.torsion.push({ a, b, m: sl.wa * Math.max(0, e), mL: 0, compat: false, from: `${sl.from} บนพอกข้าง`, widen: true, beam: pt.i, strip: j }); }
      }
      // loads: slab, wall, self weight per member, point loads from beams resting here
      const loads = [...ln.slab], pts = [];
      for (const pt of ln.parts) {
        const t = types[typeOf.get(pt.i)] ?? types[0];
        loads.push({ a: pt.t0, b: pt.t1, wa: CONC * t.b * t.h, wb: CONC * t.b * t.h, g: "DL", from: "self" });
      }
      for (const o of resting) for (const c of o.carriers.filter((c) => c.host === ln.id)) {
        const R = done.get(o.id)?.reaction?.(c.t) ?? 0;
        if (R > 0) { loads.push({ at: c.at, P: R, g: "SP" }); pts.push({ at: c.at, P: R, from: `แนว ${o.id + 1}` }); }
      }
      for (const e of ln.extra ?? []) { loads.push({ at: e.at, P: e.P, g: "SP" }); pts.push(e); }
      // nodes: ends, member joints, supports, point loads
      const sx = [...ln.cols.map((c) => c.t), ...ln.carriers.map((c) => c.t)];
      const x = [...new Set([0, ln.L, ...sx, ...ln.parts.flatMap((p) => [p.t0, p.t1])].map((v) => +v.toFixed(4)))].sort((a, b) => a - b);
      const sup = x.map((v) => sx.some((s) => Math.abs(s - v) < 1e-3));
      // EI = Ec · 0.5 Ig (cracked section, for deflections; the reactions only depend on the ratios)
      // depth lost at a step (levels): notch of a step beam / the higher beam at a step joint — per support-to-support interval
      const supK = sup.map((v, k) => (v ? k : -1)).filter((k) => k >= 0), lvB = lines.lv ?? [];
      // all: notch of a step beam, or a step joint inside the span (no column) → the whole span; sup: a step joint at a supported end of
      // the span where its beam is the higher one → the support check only (mid-span keeps the full depth)
      const cutIn = (x0, x1) => { const ms = ln.parts.filter((p) => Math.min(p.t1, x1) - Math.max(p.t0, x0) > 1e-6).map((p) => p.i), js = (ln.steps ?? []).filter((j) => ms.includes(j.hi));
        return { all: Math.max(0, ...ms.map((i) => lvB[i]?.step ?? 0), ...js.filter((j) => j.t > x0 + 1e-6 && j.t < x1 - 1e-6).map((j) => j.dz)),
          sup: js.filter((j) => Math.abs(j.t - x0) < 1e-3 || Math.abs(j.t - x1) < 1e-3).map((j) => ({ dz: j.dz, along: j.colAlong ?? null, perp: j.colPerp ?? null, p: j.p })) }; };
      const cutAtEl = (k) => { const a = [...supK].reverse().find((q) => q <= k) ?? 0, b = supK.find((q) => q > k) ?? x.length - 1; return cutIn(x[a], x[b]).all; };
      const Ec = EcOf(mat), EI = x.slice(1).map((v, k) => { const m = (v + x[k]) / 2, pt = ln.parts.find((p) => m >= p.t0 - 1e-6 && m <= p.t1 + 1e-6), t = cutType(types[typeOf.get(pt?.i)] ?? types[0], cutAtEl(k)); return (Ec * 0.5 * t.b * t.h ** 3) / 12; });
      const res = solveBeam({ x, sup, EI, loads });
      ln.beamIn = { x, sup, EI, loads }; // kept for the PyNite differential test (cli/frame3d-export.mjs)
      if (res.error) {
        // say how much load this line drops (it is NOT passed on to any column — review 2026-11-05: roof points on a floating beam vanished)
        const lost = loads.reduce((t, l) => t + (l.P ?? ((l.wa + l.wb) / 2) * (l.b - l.a)), 0);
        if (last) warnings.push(`แนวคาน ${ln.id + 1}: ${res.error} — น้ำหนัก ${Math.round(lost).toLocaleString()} กก. บนคานนี้ไม่ได้ส่งลงเสา (ผลไม่ครบ) · วางเสาหรือให้ปลายคานวางบนคานอื่น`);
        done.set(ln.id, { reaction: () => 0 }); Object.assign(ln, { error: res.error, res: null, loads, pts }); continue;
      }
      const Rat = (t) => { const k = x.findIndex((v) => Math.abs(v - t) < 1e-3); return k >= 0 ? res.R[k] : 0; };
      done.set(ln.id, { reaction: Rat });
      // column loads: the larger of the continuous-beam reaction and the simple-span (tributary) reaction, so that a support
      // lifted by a long neighbouring span (pinned model, no frame action) never takes load away from its column
      const sk = sup.map((v, k) => (v ? k : -1)).filter((k) => k >= 0), Rs = new Array(x.length).fill(0);
      for (let k = 0; k + 1 < sk.length; k++) {
        const lo = k === 0 ? 0 : sk[k], hi = k === sk.length - 2 ? x.length - 1 : sk[k + 1], last = k === sk.length - 2;
        const segLoads = loads.filter((l) => l.P === undefined || last || l.at < x[sk[k + 1]] - 1e-6);
        const r = solveBeam({ x: x.slice(lo, hi + 1), sup: x.slice(lo, hi + 1).map((_, j) => lo + j === sk[k] || lo + j === sk[k + 1]), EI: EI.slice(lo, hi), loads: segLoads });
        if (!r.error) r.R.forEach((v, j) => (Rs[lo + j] += v));
      }
      const RsAt = (t) => { const k = x.findIndex((v) => Math.abs(v - t) < 1e-3); return k >= 0 ? Rs[k] : 0; };
      Object.assign(ln, { res, x, sup, loads, pts, error: null });
      // spans between supports (cantilevers past the end supports)
      const si = sup.map((s, k) => (s ? k : -1)).filter((k) => k >= 0), cut = [...new Set([0, ...si, x.length - 1])].sort((a, b) => a - b);
      // live-load patterns: the dead part once plus the live load of each span on its own → max / min envelopes by superposition
      const isLL = (l) => l.g === "LL", dead = solveBeam({ x, sup, EI, loads: loads.filter((l) => !isLL(l)) });
      const liveBy = cut.slice(1).map((i1, k) => {
        const x0 = x[cut[k]], x1 = x[i1], last = k === cut.length - 2;
        const part = loads.filter(isLL).flatMap((l) => {
          if (l.P !== undefined) return l.at >= x0 - 1e-9 && (l.at < x1 - 1e-9 || last) ? [l] : [];
          const a = Math.max(l.a, x0), b = Math.min(l.b, x1), w = (t) => l.wa + ((l.wb - l.wa) * (t - l.a)) / (l.b - l.a || 1);
          return b - a > 1e-9 ? [{ a, b, wa: w(a), wb: w(b), g: "LL" }] : [];
        });
        return part.length ? solveBeam({ x, sup, EI, loads: part }) : null;
      }).filter((r) => r && !r.error);
      const env = res.el.map((el, e) => {
        const pts = Array.from({ length: 41 }, (_, i) => (el.L * i) / 40), Md = pts.map(dead.el[e].M), Vd = pts.flatMap((t) => [dead.el[e].V(t), dead.el[e].V(Math.min(el.L, t + 1e-6))]);
        const Ms = liveBy.map((r) => pts.map(r.el[e].M)), Vs = liveBy.map((r) => pts.flatMap((t) => [r.el[e].V(t), r.el[e].V(Math.min(el.L, t + 1e-6))]));
        const up = (base, list, f) => base.map((v, i) => v + list.reduce((t, l) => t + f(0, l[i]), 0));
        const Mmax = up(Md, Ms, Math.max), Mmin = up(Md, Ms, Math.min), Vmax = up(Vd, Vs, Math.max), Vmin = up(Vd, Vs, Math.min);
        const Vabs = pts.flatMap((t, i) => [[x[e] + t, Math.max(Math.abs(Vmax[2 * i]), Math.abs(Vmin[2 * i]))], [x[e] + t, Math.max(Math.abs(Vmax[2 * i + 1]), Math.abs(Vmin[2 * i + 1]))]]);
        return { Mmax: Math.max(0, ...Mmax), Mmin: Math.min(0, ...Mmin), ML: Math.min(Mmin[0], 0), MR: Math.min(Mmin[40], 0), Vmax: Math.max(...Vmax.map(Math.abs), ...Vmin.map(Math.abs)),
          curve: { x0: x[e], L: el.L, Mmax, Mmin }, Vabs }; // 41 points along the element, for the report diagrams; |V| envelope with x on the line
      });
      const Renv = x.map((_, k) => dead.R[k] + liveBy.reduce((t, r) => t + Math.max(0, r.R[k]), 0));
      // deflections: dead (sustained, ×3 for creep and shrinkage) and full live load
      const live = solveBeam({ x, sup, EI, loads: loads.filter(isLL) }), dD = dead.error ? [] : elementDeflections(dead, EI), dL = live.error ? [] : elementDeflections(live, EI);
      // F7 (audit 2026-11-04, ACI 318-11 9.5.2): deflections with Branson Ie per span (D and D + L each with its own Ma), live = (D + L) − D,
      // long-term λΔ = ξ/(1 + 50ρ′), ξ = 2.0 (5 years +) on the sustained load (dead + mat.sustainedLive × live)
      const brn = (() => { if ((mat.deflMethod ?? "branson") !== "branson" || dead.error || res.error) return null;
        const sk2 = sup.map((v, k) => (v ? k : -1)).filter((k) => k >= 0), cuts = [...new Set([0, ...sk2, x.length - 1])].sort((a, b) => a - b), nIn2 = sk2.length - 1;
        const spansB = cuts.slice(1).map((i1, k) => { const i0 = cuts[k], cant = !sup[i0] || !sup[i1], j = sk2.indexOf(i0), kind = cant ? "cantilever" : nIn2 === 1 ? "simple" : j === 0 || j === nIn2 - 1 ? "one_end" : "both_ends";
          const mid = (x[i0] + x[i1]) / 2, pt = ln.parts.find((p) => mid >= p.t0 - 1e-6 && mid <= p.t1 + 1e-6), t = cutType(types[typeOf.get(pt?.i)] ?? types[0], cutIn(x[i0], x[i1]).all);
          const Ma = (r) => { const els = r.el.slice(i0, i1), Ms = els.flatMap((el) => Array.from({ length: 21 }, (_, q) => el.M((el.L * q) / 20)));
            const hog = (i) => { const el = i === i0 ? r.el[i0] : r.el[i1 - 1]; return Math.max(0, -(i === i0 ? el.M(0) : el.M(el.L))); }; // hogging at a supported end (continuous or with a cantilever beyond)
            const negs = cant ? [Math.max(0, ...Ms.map((m) => -m))] : [i0, i1].filter((i) => sup[i]).map(hog).filter((m) => m > 1);
            return { pos: Math.max(0, ...Ms), negs }; };
          return { i0, i1, t, kind, D: spanIe(t, mat, kind, Ma(dead)), DL: spanIe(t, mat, kind, Ma(res)) }; });
        const EIof = (key) => x.slice(1).map((_, e) => { const sB = spansB.find((q) => e >= q.i0 && e < q.i1) ?? spansB[0]; return (Ec * sB[key].Ie) / 1e8; });
        const EID = EIof("D"), EIDL = EIof("DL"), dB = solveBeam({ x, sup, EI: EID, loads: loads.filter((l) => !isLL(l)) }), fB = solveBeam({ x, sup, EI: EIDL, loads });
        if (dB.error || fB.error) return null;
        const vD = elementProfiles(dB, EID), vF = elementProfiles(fB, EIDL), sus = mat.sustainedLive ?? 0;
        return spansB.map((q) => { const els = Array.from({ length: q.i1 - q.i0 }, (_, e) => q.i0 + e), dDi = Math.max(0, ...els.flatMap((e) => vD[e].map(Math.abs))), dLi = Math.max(0, ...els.flatMap((e) => vF[e].map((v, i) => Math.abs(v - vD[e][i]))));
          const lam = 2.0 / (1 + 50 * q.D.rhoP); return { ...q, dDi, dLi, lam, dLong: lam * (dDi + sus * dLi), dT: dDi + lam * (dDi + sus * dLi) + dLi }; }); })();
      ln.env = { env, Renv };
      const ReAt = (t) => { const k = x.findIndex((v) => Math.abs(v - t) < 1e-3); return k >= 0 ? Renv[k] : 0; };
      ln.cols.forEach((c) => { const Rc = Rat(c.t), R = Math.max(Rc, RsAt(c.t), ReAt(c.t)); cols[c.ci].R += R; cols[c.ci].from.push({ line: ln.id, R, Rc }); });
      const nIn = si.length - 1;
      for (let k = 0; k + 1 < cut.length; k++) {
        const i0 = cut[k], i1 = cut[k + 1], els = res.el.slice(i0, i1), cant = !sup[i0] || !sup[i1];
        const j = si.indexOf(i0), kind = cant ? "cantilever" : nIn === 1 ? "simple" : j === 0 || j === nIn - 1 ? "one_end" : "both_ends";
        const mid = (x[i0] + x[i1]) / 2, member = ln.parts.find((p) => mid >= p.t0 - 1e-6 && mid <= p.t1 + 1e-6)?.i ?? ln.members[0];
        // every drawn beam lying on this span (a span over a missing column covers two or more drawn beams; all get its type)
        const members = ln.parts.filter((p) => Math.min(p.t1, x[i1]) - Math.max(p.t0, x[i0]) > 1e-6).map((p) => p.i);
        const { all: hCut, sup: stepSup } = cutIn(x[i0], x[i1]);
        spans.push({ id: `${ln.id + 1}-${spans.filter((s) => s.line === ln.id).length + 1}`, line: ln.id, member, members: members.length ? members : [member], x0: x[i0], x1: x[i1], len: x[i1] - x[i0], kind, ...(hCut > 0 ? { hCut } : {}), ...(stepSup.length ? { stepSup } : {}),
          ...(cant ? { fixedAt: sup[i0] ? "start" : sup[i1] ? "end" : null } : {}),
          a: [ln.A[0] + ln.u[0] * x[i0], ln.A[1] + ln.u[1] * x[i0]], b: [ln.A[0] + ln.u[0] * x[i1], ln.A[1] + ln.u[1] * x[i1]],
          Mpos: Math.max(0, ...env.slice(i0, i1).map((e) => e.Mmax)), Mneg: Math.max(0, -env[i0].ML, -env[i1 - 1].MR, ...(cant ? env.slice(i0, i1).map((e) => -e.Mmin) : [])),
          V: Math.max(...env.slice(i0, i1).map((e) => e.Vmax)),
          // shear at d (checkSpan): |V| envelope along the span, ends standing on a column, point loads on the span (local x, m)
          Vx: env.slice(i0, i1).flatMap((e) => e.Vabs).map(([xg, v]) => [xg - x[i0], v]),
          endCol: [i0, i1].map((i) => sup[i] && ln.cols.some((c) => Math.abs(c.t - x[i]) < 1e-3)),
          Pat: loads.filter((l) => l.P !== undefined && l.at > x[i0] - 1e-6 && l.at < x[i1] + 1e-6).map((l) => l.at - x[i0]),
          defl: (() => { const Le = (cant ? 2 : 1) * (x[i1] - x[i0]), bq = brn?.find((q) => q.i0 === i0 && q.i1 === i1);
            // Branson (default): live = immediate (D+L) − D; total = immediate dead + long-term λΔ·sustained + live — the immediate dead
            // part is kept in the total (conservative, as before: assumes the partitions are built before the formwork is struck)
            const dl = bq ? bq.dLi : Math.max(0, ...dL.slice(i0, i1)), dt = bq ? bq.dT : 3 * Math.max(0, ...dD.slice(i0, i1)) + dl;
            // limits from the design criteria (mat.deflLive / mat.deflTotal, default L/360 and L/240; ACI 318-11 Table 9.5(b))
            const lL = Le / (mat.deflLive ?? 360), lT = Le / (mat.deflTotal ?? 240);
            return { dL: dl, dT: dt, limL: lL, limT: lT, ok: dl <= lL + 1e-9 && dt <= lT + 1e-9, I: (els[0] && EI[i0]) || 0,
              ...(bq ? { method: "branson", dD: bq.dDi, lam: bq.lam, dLong: bq.dLong, IeD: bq.D.Ie, IeDL: bq.DL.Ie, Ig: bq.D.P.Ig, IcrP: bq.D.P.Icr, IcrN: bq.D.N.Icr, Mcr: bq.D.P.Mcr, MaD: null, kind: bq.kind } : { method: "0.5Ig" }) }; })(),
          // end torque of a span held against twisting at both ends (2026-11-20, was Σ/2): each distributed torque m over its overlap
          // goes to the ends by the lever rule (like an axial load in a bar fixed at both ends) — T0 = Σ m·ov·(x1 − xc)/L, T1 = Σ m·ov·(xc − x0)/L;
          // Mt = the larger end. Same as Σ/2 for torque along the whole span; larger for a part near one end (partial widening, short
          // cantilever slab). A cantilever span takes it all at the fixed end.
          Mt: spanTorque(ln.torsion, x[i0], x[i1], cant),
          // equilibrium part (cantilever slabs with no slab behind the beam, loads hung on it); the rest is compatibility torsion
          MtEq: spanTorque(ln.torsion.filter((q) => !q.compat), x[i0], x[i1], cant) });
      }
    }
  }
  if (done.size < lines.length) warnings.push("มีคานวางพาดกันเป็นวง — ตรวจจุดรองรับ");
  return { lines, spans, columns: cols };
}
