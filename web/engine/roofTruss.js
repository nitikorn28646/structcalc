// Lattice (Warren) truss for a roof member that is too long for one rolled C (user 2026-12-03: "อะเสยาวๆ มันไม่มีขาย"):
// geometry, 2-D analysis (chords continuous beam elements, webs pin-ended bars), ASD member checks (AISC 1989, as post()).
// Units: kg, m (geometry / forces), cm (sections), ksc (stresses). Joints / welds are NOT checked (stated in the report).
import { SECTIONS, findSection } from "./steelSections.js";
import { FY } from "./roofDesign.js";
import { dimH, dimV } from "./dimParts.js";
import { bbox } from "./stairDetail.js";

export const DEFAULT_TRUSS = { top: "auto:SHS", bot: "auto:SHS", web: "auto:SHS", cTop: 1, cBot: 1, cWeb: 1, minDepth: 0.3 };
export const TRUSS_GROUPS = { top: "คอร์ดบน", bot: "คอร์ดล่าง", web: "ตัวเอียง" };

// automatic depth ≈ L/10 (≥ minDepth, 5 cm steps); panels so the diagonals are about 45° (each panel = 2 × depth)
export function trussShape(L, o = {}) {
  const depth = o.depth > 0.05 ? o.depth : Math.max(o.minDepth ?? 0.3, Math.ceil((L / 10) * 20 - 1e-9) / 20);
  const n = o.panels >= 1 ? Math.round(o.panels) : Math.max(2, Math.round(L / (2 * depth)));
  return { L, depth, n, p: L / n };
}

// Warren with top-chord bearing: top joints T0…Tn at x = i·p (top chord = the member line, rafters sit on it, the supports are
// T0 and Tn on the columns), bottom joints B0…B(n−1) at x = (i + ½)·p, depth below. Extra top joints where point loads stand.
export function trussGeometry(sh, pointXs = []) {
  const { L, depth, n, p } = sh, nodes = [], members = [];
  const tx = [...new Set([...Array.from({ length: n + 1 }, (_, i) => +(i * p).toFixed(6)), ...pointXs.filter((x) => x > 1e-6 && x < L - 1e-6).map((x) => +x.toFixed(6))])].sort((a, b) => a - b);
  const T = tx.map((x) => { nodes.push({ x, y: 0, top: true }); return nodes.length - 1; });
  const Tat = (x) => T[tx.findIndex((v) => Math.abs(v - x) < 1e-5)];
  const B = Array.from({ length: n }, (_, i) => { nodes.push({ x: (i + 0.5) * p, y: -depth }); return nodes.length - 1; });
  for (let i = 0; i + 1 < T.length; i++) members.push({ i: T[i], j: T[i + 1], g: "top" });
  for (let i = 0; i + 1 < n; i++) members.push({ i: B[i], j: B[i + 1], g: "bot" });
  for (let i = 0; i < n; i++) { members.push({ i: Tat(+(i * p).toFixed(6)), j: B[i], g: "web" }); members.push({ i: B[i], j: Tat(+((i + 1) * p).toFixed(6)), g: "web" }); }
  return { nodes, members, sup: [T[0], T[T.length - 1]] };
}

// 2-D direct stiffness: 3 DOF per joint (u, v, θ); chords = beam elements (E A I), webs = bars (axial only). Member UDL w (kg/m,
// vertical, down) on horizontal chords as fixed-end forces; inclined webs put half their weight on each end joint. Node loads
// [{ n, P }] down. Supports: sup[0] pinned, sup[1] roller (vertical). Returns joint displacements and member end forces.
export function solveTruss2D(geo, props, nodeLoads = []) {
  const { nodes, members, sup } = geo, nd = nodes.length * 3, K = Array.from({ length: nd }, () => new Float64Array(nd)), F = new Float64Array(nd);
  const els = members.map((m, e) => {
    const a = nodes[m.i], b = nodes[m.j], dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy), c = dx / L, s = dy / L;
    const pr = props[e], EA = pr.E * pr.A, EI = pr.beam ? pr.E * pr.I : 0;
    const kl = Array.from({ length: 6 }, () => new Float64Array(6));
    kl[0][0] = kl[3][3] = EA / L; kl[0][3] = kl[3][0] = -EA / L;
    if (EI) {
      const k1 = (12 * EI) / L ** 3, k2 = (6 * EI) / L ** 2, k3 = (4 * EI) / L, k4 = (2 * EI) / L;
      [[1, 1, k1], [1, 2, k2], [1, 4, -k1], [1, 5, k2], [2, 2, k3], [2, 4, -k2], [2, 5, k4], [4, 4, k1], [4, 5, -k2], [5, 5, k3]].forEach(([i, j, v]) => { kl[i][j] = v; kl[j][i] = v; });
    }
    const T = [[c, s, 0], [-s, c, 0], [0, 0, 1]], R = (i, j) => (Math.floor(i / 3) === Math.floor(j / 3) ? T[i % 3][j % 3] : 0);
    const dofs = [m.i * 3, m.i * 3 + 1, m.i * 3 + 2, m.j * 3, m.j * 3 + 1, m.j * 3 + 2];
    // fixed-end forces (local) of the vertical UDL w: local transverse wy = −w·c, axial wx = −w·s
    const w = pr.w ?? 0, wy = -w * c, wx = -w * s;
    const fe = EI ? [-wx * L / 2, -wy * L / 2, -wy * L * L / 12, -wx * L / 2, -wy * L / 2, wy * L * L / 12] : [0, 0, 0, 0, 0, 0];
    if (!EI && w) { F[dofs[1]] -= (w * L) / 2; F[dofs[4]] -= (w * L) / 2; } // bars: half the weight on each joint
    // global K and load: Kg = Rᵀ kl R, Fg −= Rᵀ fe (fe = member end forces with joints fixed)
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
      let v = 0; for (let p = 0; p < 6; p++) { const rp = R(p, i); if (!rp) continue; for (let q = 0; q < 6; q++) { const rq = R(q, j); if (rq) v += rp * kl[p][q] * rq; } }
      K[dofs[i]][dofs[j]] += v;
    }
    for (let i = 0; i < 6; i++) { let v = 0; for (let p = 0; p < 6; p++) v += R(p, i) * fe[p]; F[dofs[i]] -= v; }
    return { m, L, c, s, kl, R, dofs, fe, w, EI };
  });
  for (const l of nodeLoads) F[l.n * 3 + 1] -= l.P;
  // tiny rotational spring on every joint (joints that only bars meet have no rotational stiffness)
  const kr = Math.max(...els.map((e) => (e.EI ? (4 * e.EI) / e.L : 0)), 1) * 1e-9;
  for (let n = 0; n < nodes.length; n++) K[n * 3 + 2][n * 3 + 2] += kr;
  const fixed = new Set([sup[0] * 3, sup[0] * 3 + 1, sup[1] * 3 + 1]);
  const free = [...Array(nd).keys()].filter((i) => !fixed.has(i)), nf = free.length;
  const A = free.map((i) => Float64Array.from(free.map((j) => K[i][j]))), bvec = Float64Array.from(free.map((i) => F[i]));
  for (let k = 0; k < nf; k++) { // Gaussian elimination with partial pivoting
    let piv = k; for (let i = k + 1; i < nf; i++) if (Math.abs(A[i][k]) > Math.abs(A[piv][k])) piv = i;
    if (Math.abs(A[piv][k]) < 1e-12) return { error: "โครงถักไม่มีเสถียรภาพ" };
    [A[k], A[piv]] = [A[piv], A[k]]; [bvec[k], bvec[piv]] = [bvec[piv], bvec[k]];
    for (let i = k + 1; i < nf; i++) { const f = A[i][k] / A[k][k]; if (!f) continue; for (let j = k; j < nf; j++) A[i][j] -= f * A[k][j]; bvec[i] -= f * bvec[k]; }
  }
  const x = new Float64Array(nf);
  for (let i = nf - 1; i >= 0; i--) { let v = bvec[i]; for (let j = i + 1; j < nf; j++) v -= A[i][j] * x[j]; x[i] = v / A[i][i]; }
  const U = new Float64Array(nd); free.forEach((i, k) => { U[i] = x[k]; });
  // member end forces (local): f = kl·R·u + fe → N (+ tension), V, M at each end; M along the chord from the end values + UDL
  const out = els.map((e) => {
    const ug = e.dofs.map((d) => U[d]), ul = Array.from({ length: 6 }, (_, p) => { let v = 0; for (let q = 0; q < 6; q++) v += e.R(p, q) * ug[q]; return v; });
    const f = Array.from({ length: 6 }, (_, p) => { let v = e.fe[p]; for (let q = 0; q < 6; q++) v += e.kl[p][q] * ul[q]; return v; });
    const N = (f[3] - f[0]) / 2, Mi = -f[2], Mj = f[5], wy = -e.w * e.c; // beam sign: sagging +
    const Mx = (x) => Mi + (Mj - Mi) * (x / e.L) + (e.EI ? (-wy * x * (e.L - x)) / 2 : 0);
    const Ms = e.EI ? Array.from({ length: 21 }, (_, k) => Mx((e.L * k) / 20)) : [0];
    return { ...e.m, L: e.L, N, Mi, Mj, Mmax: Math.max(...Ms.map(Math.abs)), Vmax: Math.max(Math.abs(f[1]), Math.abs(f[4])) };
  });
  const R0 = -F[sup[0] * 3 + 1] + K[sup[0] * 3 + 1].reduce((t, k, j) => t + k * U[j], 0);
  const R1 = -F[sup[1] * 3 + 1] + K[sup[1] * 3 + 1].reduce((t, k, j) => t + k * U[j], 0);
  const dmax = Math.max(...nodes.map((_, n) => -U[n * 3 + 1]));
  return { U, members: out, R: [R0, R1], dmax };
}

// ASD allowable axial compression (AISC 1989 E2-1 / E2-2), KL/r in cm/cm
export function allowFa(KLr, Fy, E) {
  const Cc = Math.sqrt((2 * Math.PI ** 2 * E) / Fy);
  return KLr <= Cc ? ((1 - KLr ** 2 / (2 * Cc ** 2)) * Fy) / (5 / 3 + (3 * KLr) / (8 * Cc) - KLr ** 3 / (8 * Cc ** 3)) : (12 * Math.PI ** 2 * E) / (23 * KLr ** 2);
}

// one member check. Lin = in-plane length (node to node), Lout = out-of-plane unbraced length (m). Chords: section web vertical,
// strong axis (rx, Sx) in the truss plane; 2C counted as 2 × A, I, S with the single C's radii (conservative).
export function checkMember(mf, sec, k, Lin, Lout, Fy, E) {
  const A = sec.A * k, Ft = 0.6 * Fy, Fb = 0.6 * Fy, fa = Math.abs(mf.N) / A, comp = mf.N < 0;
  const KLrIn = (Lin * 100) / sec.rx, KLrOut = (Lout * 100) / sec.ry, KLr = Math.max(KLrIn, KLrOut), fb = ((mf.Mmax ?? 0) * 100) / (sec.Sx * k);
  let util, eq, Fa = null, limit;
  if (comp) {
    Fa = allowFa(KLr, Fy, E); limit = 200;
    if (fb > 0) {
      const Fe = (12 * Math.PI ** 2 * E) / (23 * KLrIn ** 2), Cm = 0.85;
      const h1 = fa / Fa + (Cm * fb) / ((1 - fa / Fe) * Fb), h2 = fa / (0.6 * Fy) + fb / Fb;
      util = fa / Fa <= 0.15 ? fa / Fa + fb / Fb : Math.max(fa / Fe >= 1 ? 9 : h1, h2); eq = fa / Fa <= 0.15 ? "H1-3" : "H1-1/H1-2";
    } else { util = fa / Fa; eq = "fa ≤ Fa"; }
  } else { limit = 300; util = fa / Ft + fb / Fb; eq = fb > 0 ? "ft/Ft + fb/Fb" : "ft ≤ Ft"; }
  const slender = KLr / limit;
  return { N: mf.N, M: mf.Mmax ?? 0, fa, fb, Fa, Ft, Fb, KLr, KLrIn, KLrOut, limit, util, eq, slender, comp, ok: util <= 1 + 1e-9 && slender <= 1 + 1e-9 };
}

const thick = (s) => parseFloat(s.name.split("x").pop());
const sectionsOf = (pick, minT) => {
  const [a, b] = pick.split(":");
  if (a !== "auto") { const s = findSection(a, b); return s ? [s] : []; }
  const all = [...(SECTIONS[b] ?? [])].sort((x, y) => x.w - y.w), ok = all.filter((s) => thick(s) >= (minT ?? 0) - 1e-9);
  return ok.length ? ok : all;
};

// Design one truss: span L (m), UDL w on the top chord (kg/m, roof load), point loads [{ a (m from the start), P }], options
// o = { depth, panels, top, bot, web, cTop, cBot, cWeb, braceTop (rafter spacing, top chord out of plane), braceBot (bottom chord
// lateral brace spacing, default the span), defl (360 | 240), grade, E, minT }. Each group: fixed section or the lightest passing
// section of its type (forces re-solved with the chosen sections, 4 passes).
export function designTruss(L, w, loads = [], o = {}) {
  const t = { ...DEFAULT_TRUSS, ...o }, Fy = FY[t.grade] ?? 2400, E = t.E ?? 2100000;
  const sh = trussShape(L, t), geo = trussGeometry(sh, loads.map((l) => l.a)), Ecm = E * 1e4; // kg/m²
  const cnt = { top: t.cTop ?? 1, bot: t.cBot ?? 1, web: t.cWeb ?? 1 };
  const cand = { top: sectionsOf(t.top, t.minT), bot: sectionsOf(t.bot, t.minT), web: sectionsOf(t.web, t.minT) };
  if (!cand.top.length || !cand.bot.length || !cand.web.length) return { error: "ไม่พบหน้าตัดที่เลือก" };
  const braceTop = Math.min(t.braceTop > 0 ? t.braceTop : sh.p, L), braceBot = t.braceBot > 0 ? Math.min(t.braceBot, L) : L;
  const lout = (m, mf) => (m.g === "top" ? Math.min(mf.L, braceTop) : m.g === "bot" ? braceBot : mf.L);
  const nodeLoads = loads.filter((l) => l.P > 0).map((l) => ({ n: geo.nodes.findIndex((nd) => nd.top && Math.abs(nd.x - l.a) < 1e-5), P: l.P }));
  const analyse = (sec) => solveTruss2D(geo, geo.members.map((m) => {
    const s = sec[m.g], k = cnt[m.g];
    return { E: Ecm, A: s.A * k * 1e-4, I: s.Ix * k * 1e-8, beam: m.g !== "web", w: s.w * k + (m.g === "top" ? w : 0) };
  }), nodeLoads);
  const checkAll = (res, sec) => res.members.map((mf) => ({ ...mf, chk: checkMember(mf, sec[mf.g], cnt[mf.g], mf.L, lout(mf, mf), Fy, E) }));
  let sec = { top: cand.top[0], bot: cand.bot[0], web: cand.web[0] }, res = null;
  for (let pass = 0; pass < 4; pass++) {
    res = analyse(sec);
    if (res.error) return { error: res.error, shape: sh };
    const next = {};
    for (const g of ["top", "bot", "web"]) {
      const ms = res.members.filter((m) => m.g === g);
      let best = null;
      for (const s of cand[g]) {
        const u = Math.max(...ms.map((mf) => { const c = checkMember(mf, s, cnt[g], mf.L, lout(mf, mf), Fy, E); return Math.max(c.util, c.slender); }));
        if (u <= 1) { best = { s, u }; break; }
        if (!best || u < best.u) best = { s, u };
      }
      next[g] = best.s;
    }
    const same = ["top", "bot", "web"].every((g) => next[g].name === sec[g].name);
    sec = next;
    if (same && pass) break;
  }
  res = analyse(sec);
  if (res.error) return { error: res.error, shape: sh };
  const mem = checkAll(res, sec), lim = t.defl === 240 ? 240 : 360, dAllow = (L * 100) / lim, d = res.dmax * 100;
  const groups = Object.fromEntries(["top", "bot", "web"].map((g) => {
    const ms = mem.filter((m) => m.g === g), gov = ms.reduce((a, m) => (Math.max(m.chk.util, m.chk.slender) > Math.max(a.chk.util, a.chk.slender) ? m : a));
    const len = ms.reduce((s, m) => s + m.L, 0);
    return [g, { section: sec[g], count: cnt[g], gov, len, weight: len * sec[g].w * cnt[g], ok: ms.every((m) => m.chk.ok), util: Math.max(gov.chk.util, gov.chk.slender), fixed: !t[g].startsWith("auto") }];
  }));
  const weight = Object.values(groups).reduce((s, x) => s + x.weight, 0), util = Math.max(...Object.values(groups).map((x) => x.util));
  return { shape: sh, geo, members: mem, groups, braceTop, braceBot, R: res.R, d, dAllow, defl: d / dAllow, weight, util, w, loads, ok: Object.values(groups).every((x) => x.ok) && d <= dAllow + 1e-9 };
}

export const trussText = (tr) => tr && !tr.error ? ["top", "bot", "web"].map((g) => `${TRUSS_GROUPS[g]} ${tr.groups[g].count > 1 ? `${tr.groups[g].count}` : ""}${tr.groups[g].section.type === "C" ? "C" : ""}${tr.groups[g].section.name}`).join(" · ") : "";

// elevation drawing model of one truss (metres, y up; primitives as engine/stairDetail.js → beamDetailDxf emitModel / stairSvg):
// chords, webs, support marks, panel / depth / span dimensions, member group labels, title. k = drawing scale factor (1 = 1:25 sheet).
export function trussDetailModel(tr, o = {}) {
  const P = [], k = o.k ?? 1, th = 0.07, { geo, shape } = tr, X = (x) => x * k, Y = (y) => y * k;
  const name = (g) => { const x = tr.groups[g]; return `${x.count > 1 ? "2-" : ""}${x.section.type === "C" ? "C" : x.section.type === "SHS" || x.section.type === "RHS" ? "□" : "["}${x.section.name}`; };
  for (const m of tr.members) { const a = geo.nodes[m.i], b = geo.nodes[m.j]; P.push({ t: "line", x1: X(a.x), y1: Y(a.y), x2: X(b.x), y2: Y(b.y), layer: m.g === "web" ? "C-BAR" : "C-CONC" }); }
  for (const n of geo.sup) { const p = geo.nodes[n]; P.push({ t: "tri", x: X(p.x), y: Y(p.y) - 0.18, s: 0.16, layer: "C-CONC" }); }
  const L = shape.L, D = shape.depth, txt = (x, y, s, h = th, ha = 1) => P.push({ t: "text", x, y, h, s, layer: "C-TEXT", ha, va: 0, rot: 0 });
  // generic bounds (wall-plate trusses hang below y = 0, roof trusses stand on their bottom chord at y = 0)
  const ys = geo.nodes.map((n) => n.y), yLo = Math.min(...ys), yHi = Math.max(...ys), xs = geo.nodes.map((n) => n.x), xLo = Math.min(...xs), xHi = Math.max(...xs);
  const ySup = geo.nodes[geo.sup[0]].y, bots = tr.members.filter((m) => m.g === "bot").flatMap((m) => [geo.nodes[m.i].x, geo.nodes[m.j].x]);
  const bx = [...new Set(bots.map((x) => x.toFixed(4)))].map(Number).sort((p, q) => p - q), yb = Math.min(...tr.members.filter((m) => m.g === "bot").map((m) => geo.nodes[m.i].y));
  P.push(dimH(X(geo.nodes[geo.sup[0]].x), X(geo.nodes[geo.sup[1]].x), Y(Math.min(yLo, ySup)), Y(Math.min(yLo, ySup)) - 0.45, `${L.toFixed(2)}`, th));
  for (let i = 0; i + 1 < bx.length; i++) P.push(dimH(X(bx[i]), X(bx[i + 1]), Y(yHi), Y(yHi) + 0.3, `${(bx[i + 1] - bx[i]).toFixed(2)}`, th * 0.8));
  P.push(dimV(Y(yLo), Y(yHi), X(xLo), X(xLo) - 0.35, `${D.toFixed(2)}`, th));
  txt(X((xLo + xHi) / 2), Y(yHi) + 0.5, `คอร์ดบน ${name("top")}`);
  txt(X((xLo + xHi) / 2), Y(yb) - 0.25, `คอร์ดล่าง ${name("bot")}`);
  txt(X(xHi) + 0.25, Y((yLo + yHi) / 2), `ตัวเอียง ${name("web")}`, th, 0);
  txt(X((xLo + xHi) / 2), Y(yLo) - 0.9, `${o.title ?? "โครงถัก"} — ยาว ${L.toFixed(2)} ม. ลึก ${D.toFixed(2)} ม. ${shape.n} ช่อง · มาตราส่วน 1:${Math.round(25 / k)}`, th * 1.3);
  txt(X((xLo + xHi) / 2), Y(yLo) - 1.1, "ต่อเชื่อมรอบรอยต่อ — ผู้ออกแบบต้องออกแบบรอยเชื่อม / แผ่นต่อให้รับแรงในรายการคำนวณ", th * 0.85);
  return { items: P, box: bbox(P, 0.1) };
}
