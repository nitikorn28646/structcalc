// Trussed roof (ระบบโครงถัก, user 2026-12-03: "จันทัน สะพานรับจันทันก็เป็นโครงทรัสหมด" — choose conventional framing or trusses):
// layout from the roof geometry, analysis of every truss (2-D, chords continuous, webs pin-ended; roofTruss.solveTruss2D) and ASD checks
// (roofTruss.checkMember). Layout rules:
//  • common trusses square to each ridge at the spacing s, spanning wall to wall; at a hip end the last one is a GIRDER truss (at the
//    ridge end), at a gable end the last one stands on the gable wall (gable truss);
//  • jack (mono) trusses square to every eave wall where no common truss reaches: from the wall inward to the first hip line or girder;
//  • hip trusses along each hip line: wall corner → girder apex; they carry the jacks that end on them;
//  • load path jacks → hip trusses / girders → walls. Battens / purlins span between trusses (purlin design uses D = s).
// Roofs with valleys (L / T / U plans, layoutValley): ridges by priority (higher, then longer); commons square to each ridge span its
// own two faces (virtual walls at ±(zr − H)/tanθ), the truss profile = those two faces (valley sets sit on top, not designed — their
// area is carried by the trusses below); a lower ridge's commons stop at the higher ridge's strip, the last one becomes the GIRDER that
// carries the ends of the higher commons over the wing opening; jacks from the walls end on the first truss; loads by plan area
// (each plan point → nearest truss), total = eave area exactly. Pyramid roofs (no ridge) are not laid out (error → conventional framing).
// Joints / screws / bolts are NOT checked; wind uplift is not checked (gravity D + L).
import { SECTIONS, findSection } from "./steelSections.js";
import { FY } from "./roofDesign.js";
import { checkMember, solveTruss2D } from "./roofTruss.js";
import { surfaceZ } from "./roofFrame.js";

export const DEFAULT_TRUSS_SYS = { top: "auto:C", bot: "auto:C", web: "auto:C", cTop: 1, cBot: 1, cWeb: 1, minT: 1.6, panel: 1.2, braceBot: 2.0, ceiling: 0 };
export const trussSpacing = (d) => d.trussSp > 0.3 ? d.trussSp : ["cpac", "ceramic"].includes(d.roofing) ? 1.0 : 1.2;
export const KIND_TH = { common: "โครงถักหลัก", girder: "โครงถักรับ (girder)", gable: "โครงถักหน้าจั่ว", jack: "โครงถักขาเดียว (jack)", hip: "โครงถักตะเข้ (hip)" };

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]], dot = (a, b) => a[0] * b[0] + a[1] * b[1], len = (a) => Math.hypot(a[0], a[1]);
const add = (a, b, t = 1) => [a[0] + b[0] * t, a[1] + b[1] * t];
// plan intersections (t along p + t·u) of a line with a closed polygon
function cutsOf(P, p, u) {
  const ts = [];
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length], ex = b[0] - a[0], ey = b[1] - a[1], den = u[0] * ey - u[1] * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((a[0] - p[0]) * ey - (a[1] - p[1]) * ex) / den, s = ((a[0] - p[0]) * u[1] - (a[1] - p[1]) * u[0]) / den;
    if (s >= -1e-9 && s < 1 - 1e-9) ts.push(t);
  }
  return ts.sort((x, y) => x - y);
}
// the interval of the line through p (direction u) inside polygon P that contains p: [t0, t1] (t0 ≤ 0 ≤ t1) or null
function interval(P, p, u) {
  const ts = cutsOf(P, p, u);
  for (let k = 0; k + 1 < ts.length; k += 2) if (ts[k] <= 1e-6 && ts[k + 1] >= -1e-6) return [ts[k], ts[k + 1]];
  return null;
}
// first hit (t > eps) of the ray p + t·u with segments [{ a, b, ref }]
function firstHit(p, u, segs, eps = 1e-4) {
  let best = null;
  for (const sg of segs) {
    const ex = sg.b[0] - sg.a[0], ey = sg.b[1] - sg.a[1], den = u[0] * ey - u[1] * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((sg.a[0] - p[0]) * ey - (sg.a[1] - p[1]) * ex) / den, s = ((sg.a[0] - p[0]) * u[1] - (sg.a[1] - p[1]) * u[0]) / den;
    if (t > eps && s >= -1e-6 && s <= 1 + 1e-6 && (!best || t < best.t)) best = { t, sg, s };
  }
  return best;
}

// Truss layout in plan. Returns { trusses: [{ id, kind, a, u, S, ov: [ovA, ovB], trib, carrier?, … }], error? }
export function layoutTrusses(g, d) {
  const s = trussSpacing(d), W = g.pts.map((p) => [p[0], p[1]]), E = g.eave.map((p) => [p[0], p[1]]);
  const ridges = g.lines.filter((l) => l.type === "ridge"), hips = g.lines.filter((l) => l.type === "hip");
  if (!ridges.length) return { error: "ระบบโครงถักต้องมีอกไก่ (หลังคาทรงพีระมิดยังไม่รองรับ)" };
  if (g.lines.some((l) => l.type === "valley")) return layoutValley(g, d);
  const near2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-3;
  const trusses = [];
  const section = (p, u) => { // span between walls through plan point p along u, with the eave overhangs
    const iw = interval(W, p, u), ie = interval(E, p, u);
    if (!iw || !ie) return null;
    return { a: add(p, u, iw[0]), S: iw[1] - iw[0], ov: [Math.max(0, iw[0] - ie[0]), Math.max(0, ie[1] - iw[1])] };
  };
  // a common section: the roof along it is exactly z = H + tanθ · (distance to the nearer wall) — two faces meeting at a ridge
  const isCommon = (sec, u) => {
    for (let k = 1; k < 12; k++) { const x = (sec.S * k) / 12, z = surfaceZ(g, add(sec.a, u, x)) - g.H; if (Math.abs(z - g.tan * Math.min(x, sec.S - x)) > 0.02 + 0.002 * sec.S) return false; }
    return true;
  };
  const cover = []; // per ridge: { r, o, v (unit along the ridge), t0, t1 } = stretch covered by commons
  ridges.forEach((r, ri) => {
    const o = [r.p[0], r.p[1]], R = sub([r.q[0], r.q[1]], o), Lr = len(R), v = [R[0] / Lr, R[1] / Lr], u = [-v[1], v[0]];
    // stretch along the ridge where the square section is a common truss (clipped by gable walls)
    const ok = (t) => { const sec = section(add(o, v, t), u); return sec && isCommon(sec, u) ? sec : null; };
    const hipEnd = [r.p, r.q].map((e) => hips.some((h) => near2(h.p, e) || near2(h.q, e)));
    let t0 = 0, t1 = Lr;
    const clip = (from, to) => { // move from → to until the section is a common one (gable end: the wall line)
      if (ok(from)) return from;
      let a = from, b = to; if (!ok(b)) return null;
      for (let k = 0; k < 40; k++) { const m = (a + b) / 2; if (ok(m)) b = m; else a = m; }
      return b;
    };
    t0 = clip(0, Lr / 2) ?? null; t1 = clip(Lr, Lr / 2) ?? null;
    if (t0 === null || t1 === null) return;
    const n = Math.max(1, Math.ceil((t1 - t0) / s - 1e-9));
    for (let i = 0; i <= n; i++) {
      const t = t0 + ((t1 - t0) * i) / n, sec = section(add(o, v, t + (i === 0 ? 1e-3 : i === n ? -1e-3 : 0)), u);
      if (!sec) continue;
      const end = i === 0 ? 0 : i === n ? 1 : -1, kind = end < 0 ? "common" : hipEnd[end] && (end === 0 ? t0 < 0.05 : t1 > Lr - 0.05) ? "girder" : "gable";
      const gap = (t1 - t0) / n, outer = kind === "gable" ? Math.max(0, end === 0 ? t0 : Lr - t1) : kind === "girder" ? s / 2 : gap / 2;
      trusses.push({ id: `R${ri + 1}-${i + 1}`, kind, ridge: ri, a: sec.a, u, S: sec.S, ov: sec.ov, trib: end < 0 ? gap : gap / 2 + outer, apex: add(o, v, t) });
    }
    cover.push({ o, v, t0, t1, u });
  });
  if (!trusses.length) return { error: "หาตำแหน่งโครงถักหลักไม่ได้ — รูปทรงหลังคานี้ยังไม่รองรับ" };
  // hip trusses: wall corner → upper hip end (on a girder apex)
  const girders = trusses.filter((t) => t.kind === "girder");
  hips.forEach((h, k) => {
    const lo = h.p[2] <= h.q[2] ? h.p : h.q, hi = lo === h.p ? h.q : h.p, P0 = [lo[0], lo[1]], P1 = [hi[0], hi[1]], D = sub(P1, P0), L = len(D), u = [D[0] / L, D[1] / L];
    const iw = interval(W, add(P1, u, -1e-3), u); // from the top end back to the wall corner
    if (!iw) return;
    const a = add(P1, u, iw[0] - 1e-3), S = len(sub(P1, a)), gd = girders.find((t) => Math.abs((P1[0] - t.a[0]) * t.u[1] - (P1[1] - t.a[1]) * t.u[0]) < 0.02);
    trusses.push({ id: `H${k + 1}`, kind: "hip", a, u, S, ov: [len(sub(a, P0)), 0], trib: 0, carrier: gd ? { id: gd.id, p: P1 } : null, top: P1 });
  });
  // jack trusses square to each eave wall outside the commons' reach, ending on the first hip truss or girder
  const carriers = [...trusses.filter((t) => t.kind === "hip").map((t) => ({ a: t.a, b: t.top, ref: t })),
    ...girders.map((t) => ({ a: t.a, b: add(t.a, t.u, t.S), ref: t }))];
  W.forEach((A, k) => {
    const B = W[(k + 1) % W.length], e = sub(B, A), Le = len(e), ue = [e[0] / Le, e[1] / Le];
    let nIn = [-ue[1], ue[0]]; if (!interval(W, add(add(A, e, 0.5), nIn, 1e-3), nIn)) nIn = [ue[1], -ue[0]];
    // gable walls: the gable truss stands on them — no jacks
    if (trusses.some((t) => t.kind === "gable" && Math.abs(dot(t.u, ue)) > 0.999 && Math.abs((t.a[0] - A[0]) * ue[1] - (t.a[1] - A[1]) * ue[0]) < 0.02)) return;
    // stretch of this wall covered by commons (wall parallel to a ridge, projection inside the ridge's common stretch)
    const cv = cover.find((c) => Math.abs(dot(c.v, ue)) > 0.999);
    let pos = [];
    if (cv) { // continue the common spacing outward from both ends of the stretch
      const tA = dot(sub(A, cv.o), cv.v), tB = dot(sub(B, cv.o), cv.v), lo = Math.min(tA, tB), hi = Math.max(tA, tB);
      for (let t = cv.t0 - s; t > lo + 0.05; t -= s) pos.push(t);
      for (let t = cv.t1 + s; t < hi - 0.05; t += s) pos.push(t);
      pos = pos.map((t) => add(cv.o, cv.v, t)).map((P) => add(P, cv.u, dot(sub(A, P), cv.u))); // onto the wall line
    } else {
      const n = Math.max(1, Math.ceil(Le / s - 1e-9));
      for (let i = 1; i < n; i++) pos.push(add(A, e, i / n));
    }
    const along = pos.map((P) => dot(sub(P, A), ue)).sort((x, y) => x - y);
    // tributary: half the gap to each neighbour — jacks, the wall corners and the ends of the commons' stretch (girder: its outer half)
    const stops = [0, Le, ...(cv ? [cv.t0, cv.t1].map((t) => dot(sub(add(cv.o, cv.v, t), A), ue)).filter((x) => x > 0 && x < Le) : []), ...along].sort((x, y) => x - y);
    along.forEach((x, i) => {
      const P = add(A, ue, x), hit = firstHit(add(P, nIn, 1e-3), nIn, carriers);
      if (!hit) return;
      const ie = interval(E, add(P, nIn, 1e-3), nIn), ov = ie ? Math.max(0, -ie[0]) : 0;
      const j = stops.findIndex((y) => Math.abs(y - x) < 1e-9), g1 = x - stops[j - 1], g2 = stops[j + 1] - x;
      trusses.push({ id: `J${k + 1}-${i + 1}`, kind: "jack", a: P, u: nIn, S: hit.t + 1e-3, ov: [ov, 0], trib: (g1 + g2) / 2, carrier: { id: hit.sg.ref.id, p: add(P, nIn, hit.t + 1e-3) }, wall: k });
    });
  });
  // roof area no truss line reaches (corner wedges beside the hips, eave corner squares): carried by the hip trusses as a uniform
  // load along their plan length, so the whole roof plan area is loaded exactly once
  const Aeave = Math.abs(E.reduce((q, a, i) => { const c = E[(i + 1) % E.length]; return q + a[0] * c[1] - c[0] * a[1]; }, 0)) / 2;
  const hipT = trusses.filter((t) => t.kind === "hip"), assigned = trusses.reduce((q, t) => q + t.trib * (t.S + t.ov[0] + t.ov[1]), 0);
  const hipLen = hipT.reduce((q, t) => q + t.S + t.ov[0], 0);
  if (hipT.length && hipLen > 0) for (const t of hipT) t.trib = Math.max(0, Aeave - assigned) / hipLen;
  return { trusses, s, Aeave };
}

// ── roofs with valleys ──
const pip = (P, x) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const a = P[i], b = P[j]; if ((a[1] > x[1]) !== (b[1] > x[1]) && x[0] < ((b[0] - a[0]) * (x[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
const segDist = (p, a, b) => { const e = sub(b, a), L2 = dot(e, e), t = L2 ? Math.max(0, Math.min(1, dot(sub(p, a), e) / L2)) : 0; return len(sub(p, add(a, e, t))); };
const bdist = (P, p) => Math.min(...P.map((a, i) => segDist(p, a, P[(i + 1) % P.length])));
const inOn = (P, p, tol = 0.02) => pip(P, p) || bdist(P, p) < tol;
// collinear ridge pieces of one level meeting end to end (the skeleton splits a ridge where a wing ridge meets it) → one ridge
function mergeRidges(rs) {
  const L = rs.map((r) => ({ p: [...r.p], q: [...r.q] })), eq = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-3;
  for (let again = true; again;) {
    again = false;
    for (let i = 0; i < L.length && !again; i++) for (let j = i + 1; j < L.length && !again; j++) {
      const A = L[i], B = L[j]; if (Math.abs(A.p[2] - B.p[2]) > 0.01) continue;
      for (const [a0, a1] of [[A.p, A.q], [A.q, A.p]]) for (const [b0, b1] of [[B.p, B.q], [B.q, B.p]]) {
        if (again || !eq(a1, b0)) continue;
        const u = sub(a1, a0), w = sub(b1, b0); if (Math.abs(u[0] * w[1] - u[1] * w[0]) > 1e-4 * len(u) * len(w) || dot(u, w) <= 0) continue;
        L[i] = { p: a0, q: b1 }; L.splice(j, 1); again = true;
      }
    }
  }
  return L;
}
// does segment A→B pass through the inside of a claimed strip { o, v, u, t0, t1, hw } (shrunk by e)?
function crossStrip(A, B, c, e = 0.01) {
  const loc = (P) => [dot(sub(P, c.o), c.v), dot(sub(P, c.o), c.u)], a = loc(A), b = loc(B), dd = [b[0] - a[0], b[1] - a[1]];
  let lo = 0, hi = 1;
  for (const [k, mn, mx] of [[0, c.t0 + e, c.t1 - e], [1, -c.hw + e, c.hw - e]]) {
    if (mx <= mn) return false;
    if (Math.abs(dd[k]) < 1e-12) { if (a[k] <= mn || a[k] >= mx) return false; continue; }
    let t1 = (mn - a[k]) / dd[k], t2 = (mx - a[k]) / dd[k]; if (t1 > t2) [t1, t2] = [t2, t1];
    lo = Math.max(lo, t1); hi = Math.min(hi, t2); if (hi - lo < 1e-9) return false;
  }
  return true;
}
function layoutValley(g, d) {
  const s = trussSpacing(d), W = g.pts.map((p) => [p[0], p[1]]), E = g.eave.map((p) => [p[0], p[1]]), tan = g.tan, warnings = [];
  const hips = g.lines.filter((l) => l.type === "hip"), trusses = [], claimed = [];
  const ridges = mergeRidges(g.lines.filter((l) => l.type === "ridge")).map((r) => ({ ...r, z: r.p[2], Lr: len(sub(r.q, r.p)) })).sort((a, b) => b.z - a.z || b.Lr - a.Lr);
  const onWall = (P) => bdist(W, P) < 0.02;
  const ovAt = (P, u) => { // eave overhang beyond a wall end along u (0 when the line stays inside the walls)
    if (!onWall(P) || inOn(W, add(P, u, 0.05), 0.01)) return 0;
    const ie = interval(E, add(P, u, -1e-3), u); return ie ? Math.min(3, Math.max(0, ie[1] - 1e-3)) : 0;
  };
  ridges.forEach((r, ri) => {
    const o = [r.p[0], r.p[1]], R = sub([r.q[0], r.q[1]], o), v = [R[0] / r.Lr, R[1] / r.Lr], u = [-v[1], v[0]], hw = (r.z - g.H) / tan;
    if (hw < 0.05) return;
    const sec = (t) => {
      const p = add(o, v, t), A = add(p, u, -hw), B = add(p, u, hw);
      if (!inOn(W, A) || !inOn(W, B)) return null;
      for (let k = 1; k < 20; k++) if (!inOn(W, add(A, u, (2 * hw * k) / 20))) return null;
      for (let k = 1; k < 12; k++) { const x = (2 * hw * k) / 12, z = surfaceZ(g, add(A, u, x)) - g.H; if (z < tan * Math.min(x, 2 * hw - x) - 0.02 - 0.002 * hw) return null; }
      if (Math.abs(surfaceZ(g, p) - r.z) > 0.03) return null;
      if (claimed.some((c) => crossStrip(A, B, c))) return null;
      return { p, A, B };
    };
    const h = Math.min(0.05, r.Lr / 40), N = Math.max(1, Math.ceil(r.Lr / h)), ts = Array.from({ length: N + 1 }, (_, i) => (r.Lr * i) / N);
    const at = (t) => sec(Math.min(Math.max(t, 1e-3), r.Lr - 1e-3)), okv = ts.map((t) => !!at(t)), runs = [];
    const edge = (bad, good) => { let a = bad, b = good; for (let k = 0; k < 30; k++) { const m = (a + b) / 2; if (at(m)) b = m; else a = m; } return b; };
    for (let i = 0; i <= N; i++) if (okv[i] && (i === 0 || !okv[i - 1])) {
      let j = i; while (j < N && okv[j + 1]) j++;
      runs.push([i === 0 ? 0 : edge(ts[i - 1], ts[i]), j === N ? r.Lr : edge(ts[j + 1], ts[j])]); i = j;
    }
    const hipAt = (e) => hips.some((hh) => Math.hypot(hh.p[0] - e[0], hh.p[1] - e[1]) < 1e-3 || Math.hypot(hh.q[0] - e[0], hh.q[1] - e[1]) < 1e-3);
    runs.forEach(([t0, t1], k) => {
      const n = t1 - t0 < 0.05 ? 0 : Math.max(1, Math.ceil((t1 - t0) / s - 1e-9));
      for (let i = 0; i <= n; i++) {
        const t = n ? t0 + ((t1 - t0) * i) / n : (t0 + t1) / 2, x = at(t + (i === 0 && n ? 1e-3 : i === n && n ? -1e-3 : 0)) ?? at(t);
        if (!x) continue;
        const endT = i === 0 ? t0 : i === n ? t1 : null, mid = add(x.A, sub(x.B, x.A), 0.5);
        const kind = endT === null ? "common" : onWall(x.A) && onWall(x.B) && onWall(mid) ? "gable"
          : (endT < 0.05 && hipAt(r.p)) || (endT > r.Lr - 0.05 && hipAt(r.q)) ? "girder" : "common";
        trusses.push({ id: `R${ri + 1}${runs.length > 1 ? String.fromCharCode(97 + k) : ""}-${i + 1}`, kind, ridge: ri, a: x.A, u, S: 2 * hw, ov: [ovAt(x.A, [-u[0], -u[1]]), ovAt(x.B, u)], trib: 0, apex: x.p, prof: "common" });
      }
      claimed.push({ o, v, u, t0, t1, hw });
    });
  });
  if (!trusses.length) return { error: "หาตำแหน่งโครงถักหลักไม่ได้ — รูปทรงหลังคานี้ยังไม่รองรับ" };
  const carriersOf = (P, self, pref) => trusses.filter((t) => t !== self && t.kind !== "jack" && t.kind !== "hip" && segDist(P, t.a, add(t.a, t.u, t.S)) < 0.03)
    .sort((a, b) => (pref ? len(sub(a.apex, P)) - len(sub(b.apex, P)) : Math.abs(dot(a.u, self?.u ?? [0, 0])) - Math.abs(dot(b.u, self?.u ?? [0, 0]))))[0];
  for (const t of [...trusses]) {
    const B = add(t.a, t.u, t.S), wa = onWall(t.a), wb = onWall(B);
    if (!wa && wb) { t.a = B; t.u = [-t.u[0], -t.u[1]]; t.ov = [t.ov[1], t.ov[0]]; }
    const A2 = t.a, B2 = add(t.a, t.u, t.S);
    if (!onWall(B2)) { const c = carriersOf(B2, t); if (c) t.carrier = { id: c.id, p: B2 }; else warnings.push(`ปลายโครงถัก ${t.id} ไม่มีที่รองรับ`); }
    if (!onWall(A2)) { const c = carriersOf(A2, t); if (c) t.carrierA = { id: c.id, p: A2 }; else warnings.push(`ปลายโครงถัก ${t.id} ไม่มีที่รองรับ`); }
  }
  hips.forEach((hh, k) => {
    const lo = hh.p[2] <= hh.q[2] ? hh.p : hh.q, hi = lo === hh.p ? hh.q : hh.p, P0 = [lo[0], lo[1]], P1 = [hi[0], hi[1]], D = sub(P1, P0), L = len(D), u = [D[0] / L, D[1] / L];
    const iw = interval(W, add(P1, u, -1e-3), u); if (!iw) return;
    const a = add(P1, u, iw[0] - 1e-3), S = len(sub(P1, a)), c = carriersOf(P1, null, true);
    if (!c) warnings.push(`ยอดโครงถักตะเข้ H${k + 1} ไม่มีโครงถักรับ`);
    trusses.push({ id: `H${k + 1}`, kind: "hip", a, u, S, ov: [len(sub(a, P0)), 0], trib: 0, carrier: c ? { id: c.id, p: P1 } : null, top: P1 });
  });
  const segs = trusses.map((t) => ({ a: t.a, b: t.kind === "hip" ? t.top : add(t.a, t.u, t.S), ref: t }));
  W.forEach((A, k) => {
    const B = W[(k + 1) % W.length], e = sub(B, A), Le = len(e), ue = [e[0] / Le, e[1] / Le];
    let nIn = [-ue[1], ue[0]]; if (!pip(W, add(add(A, e, 0.5), nIn, 1e-3))) nIn = [ue[1], -ue[0]];
    const onEdge = (P) => segDist(P, A, B) < 0.02;
    if (trusses.some((t) => t.kind === "gable" && onEdge(t.a) && onEdge(add(t.a, t.u, t.S)))) return;
    const xs = [...new Set(trusses.filter((t) => t.kind !== "hip").flatMap((t) => [t.a, add(t.a, t.u, t.S)]).filter(onEdge).map((P) => +dot(sub(P, A), ue).toFixed(4)))].sort((x, y) => x - y);
    const groups = []; for (const x of xs) { const gq = groups[groups.length - 1]; if (gq && x - gq[1] <= 1.6 * s) gq[1] = x; else groups.push([x, x]); }
    const pos = [];
    if (!groups.length) { const n = Math.max(1, Math.ceil(Le / s - 1e-9)); for (let i = 1; i < n; i++) pos.push((Le * i) / n); }
    else {
      for (let x = groups[0][0] - s; x > 0.05; x -= s) pos.push(x);
      for (let x = groups[groups.length - 1][1] + s; x < Le - 0.05; x += s) pos.push(x);
      for (let i = 0; i + 1 < groups.length; i++) { const x0 = groups[i][1], x1 = groups[i + 1][0], n = Math.max(1, Math.ceil((x1 - x0) / s - 1e-9)); for (let j = 1; j < n; j++) pos.push(x0 + ((x1 - x0) * j) / n); }
    }
    pos.sort((x, y) => x - y).forEach((x, i) => {
      const P = add(A, ue, x), hit = firstHit(add(P, nIn, 1e-3), nIn, segs);
      if (!hit || !pip(W, add(P, nIn, hit.t / 2))) return;
      trusses.push({ id: `J${k + 1}-${i + 1}`, kind: "jack", a: P, u: nIn, S: hit.t + 1e-3, ov: [ovAt(P, [-nIn[0], -nIn[1]]), 0], trib: 0, carrier: { id: hit.sg.ref.id, p: add(P, nIn, hit.t + 1e-3) }, wall: k });
    });
  });
  for (const t of trusses) if (t.kind === "common" && trusses.some((x) => x.carrier?.id === t.id || x.carrierA?.id === t.id)) t.kind = "girder";
  // loads by plan area: every point of the eave plan goes to the nearest truss line (eave tips included); total = eave area exactly
  const Aeave = Math.abs(E.reduce((q, a, i) => { const c = E[(i + 1) % E.length]; return q + a[0] * c[1] - c[0] * a[1]; }, 0)) / 2;
  const hs = Aeave > 400 ? 0.1 : 0.05, xs0 = E.map((p) => p[0]), ys0 = E.map((p) => p[1]), lines = trusses.map((t) => [add(t.a, t.u, -t.ov[0]), add(t.a, t.u, t.S + t.ov[1])]);
  const cnt = new Array(trusses.length).fill(0); let tot = 0;
  for (let x = Math.min(...xs0) + hs / 2; x < Math.max(...xs0); x += hs) for (let y = Math.min(...ys0) + hs / 2; y < Math.max(...ys0); y += hs) {
    const P = [x, y]; if (!pip(E, P)) continue;
    let bi = 0, bd = Infinity; for (let i = 0; i < lines.length; i++) { const dd = segDist(P, lines[i][0], lines[i][1]); if (dd < bd) { bd = dd; bi = i; } }
    cnt[bi]++; tot++;
  }
  trusses.forEach((t, i) => { t.trib = tot ? (cnt[i] / tot) * Aeave / (t.S + t.ov[0] + t.ov[1]) : 0; });
  return { trusses, s, Aeave, valley: true, warnings };
}

// one truss: geometry along its line (s from the wall support at 0 to S), profile y(s) = roof surface − H, Pratt webs (verticals at the
// panel points, diagonals sloping down towards the peak), top chord continued to the eave overhang(s)
export function trussGeo(g, t, panel = 1.2, pointSs = []) {
  const surf = (x) => Math.max(0, surfaceZ(g, add(t.a, t.u, Math.min(Math.max(x, 1e-3), t.S - 1e-3))) - g.H);
  // commons of a valley roof: the two faces of their own ridge (a valley set may sit above)
  const prof = t.prof === "common" ? (x) => Math.min(surf(x), g.tan * Math.max(0, Math.min(x, t.S - x))) : surf;
  const mono = t.kind === "jack" || t.kind === "hip";
  // peak: the highest point (commons: the ridge; mono: the high end)
  let peak = t.S; if (!mono) { let best = -1; for (let k = 0; k <= 200; k++) { const x = (t.S * k) / 200, y = prof(x); if (y > best + 1e-9) { best = y; peak = x; } } }
  const n1 = Math.max(1, Math.round(peak / panel)), n2 = mono || peak > t.S - 1e-6 ? 0 : Math.max(1, Math.round((t.S - peak) / panel));
  const bs = [...Array.from({ length: n1 + 1 }, (_, i) => (peak * i) / n1), ...Array.from({ length: n2 }, (_, i) => peak + ((t.S - peak) * (i + 1)) / n2)];
  const nodes = [], members = [], bot = bs.map((x) => { nodes.push({ x, y: 0 }); return nodes.length - 1; });
  const topAt = new Map(); // s → node
  bs.forEach((x, i) => { const y = prof(x); if (y > 0.02) { nodes.push({ x, y, top: true }); topAt.set(i, nodes.length - 1); } });
  const topList = [...bs.map((x, i) => ({ x, n: topAt.get(i) ?? bot[i] }))];
  for (const x of pointSs) if (x > 1e-3 && x < t.S - 1e-3 && !topList.some((q) => Math.abs(q.x - x) < 1e-3)) { nodes.push({ x, y: prof(x), top: true }); topList.push({ x, n: nodes.length - 1 }); }
  if (t.ov[0] > 1e-3) { nodes.push({ x: -t.ov[0], y: -t.ov[0] * g.tan, top: true, eave: true }); topList.push({ x: -t.ov[0], n: nodes.length - 1 }); }
  if (t.ov[1] > 1e-3) { nodes.push({ x: t.S + t.ov[1], y: -t.ov[1] * g.tan, top: true, eave: true }); topList.push({ x: t.S + t.ov[1], n: nodes.length - 1 }); }
  topList.sort((a, b) => a.x - b.x);
  for (let i = 0; i + 1 < topList.length; i++) members.push({ i: topList[i].n, j: topList[i + 1].n, g: "top" });
  for (let i = 0; i + 1 < bot.length; i++) members.push({ i: bot[i], j: bot[i + 1], g: "bot" });
  bs.forEach((x, i) => { if (topAt.has(i)) members.push({ i: bot[i], j: topAt.get(i), g: "web" }); });
  for (let i = 0; i + 1 < bs.length; i++) {
    const left = (bs[i] + bs[i + 1]) / 2 < peak;
    if (left && topAt.has(i)) members.push({ i: topAt.get(i), j: bot[i + 1], g: "web" });
    if (!left && topAt.has(i + 1)) members.push({ i: topAt.get(i + 1), j: bot[i], g: "web" });
  }
  return { nodes, members, sup: [bot[0], bot[bot.length - 1]], peak, prof, topList };
}

const thick = (sct) => parseFloat(sct.name.split("x").pop());
const candidates = (pick, minT) => {
  const [a, b] = pick.split(":");
  if (a !== "auto") { const x = findSection(a, b); return x ? [x] : []; }
  const all = [...(SECTIONS[b] ?? [])].sort((x, y) => x.w - y.w), ok = all.filter((x) => thick(x) >= (minT ?? 0) - 1e-9);
  return ok.length ? ok : all;
};

// analyse + design one truss: q = roof load per plan m² (kg/m²), ceiling per m² on the bottom chord, point loads [{ s, P }] on the top
export function designOne(g, t, o) {
  const Fy = FY[o.grade] ?? 2400, E = o.E ?? 2100000, Ecm = E * 1e4, cnt = { top: o.cTop ?? 1, bot: o.cBot ?? 1, web: o.cWeb ?? 1 };
  const geo = trussGeo(g, t, o.panel ?? 1.2, (t.loads ?? []).map((l) => l.s));
  const cand = { top: candidates(o.top, o.minT), bot: candidates(o.bot, o.minT), web: candidates(o.web, o.minT) };
  if (!cand.top.length || !cand.bot.length || !cand.web.length) return { error: "ไม่พบหน้าตัดที่เลือก" };
  const wq = o.q * t.trib, wc = (o.ceiling ?? 0) * t.trib;
  const nodeLoads = (t.loads ?? []).filter((l) => Math.abs(l.P) > 1e-9).map((l) => ({ n: (geo.topList.find((q) => Math.abs(q.x - l.s) < 2e-3) ?? geo.topList.reduce((a, q) => (Math.abs(q.x - l.s) < Math.abs(a.x - l.s) ? q : a))).n, P: l.P }));
  const props = (sec) => geo.members.map((m) => {
    const a = geo.nodes[m.i], b = geo.nodes[m.j], c = Math.abs(b.x - a.x) / Math.hypot(b.x - a.x, b.y - a.y), x = sec[m.g], k = cnt[m.g];
    return { E: Ecm, A: x.A * k * 1e-4, I: x.Ix * k * 1e-8, beam: m.g !== "web", w: x.w * k + (m.g === "top" ? wq * c : m.g === "bot" ? wc : 0) };
  });
  // out of plane: top chord held by the battens / purlins, bottom chord by the lateral ties at braceBot, webs their own length
  const lout = (mf) => (mf.g === "top" ? Math.min(mf.L, o.braceTop ?? mf.L) : mf.g === "bot" ? (o.braceBot > 0 ? o.braceBot : t.S) : mf.L);
  const util = (mf, x, k) => { const c = checkMember(mf, x, k, mf.L, lout(mf), Fy, E); return Math.max(c.util, c.slender); };
  let sec = { top: cand.top[0], bot: cand.bot[0], web: cand.web[0] }, res = null;
  for (let pass = 0; pass < 4; pass++) {
    res = solveTruss2D(geo, props(sec), nodeLoads);
    if (res.error) return { error: res.error };
    const next = {};
    for (const gk of ["top", "bot", "web"]) {
      const ms = res.members.filter((m) => m.g === gk); let best = null;
      for (const x of cand[gk]) { const u = Math.max(...ms.map((mf) => util(mf, x, cnt[gk]))); if (u <= 1) { best = { x, u }; break; } if (!best || u < best.u) best = { x, u }; }
      next[gk] = best.x;
    }
    const same = ["top", "bot", "web"].every((gk) => next[gk].name === sec[gk].name); sec = next;
    if (same && pass) break;
  }
  res = solveTruss2D(geo, props(sec), nodeLoads);
  if (res.error) return { error: res.error };
  const mem = res.members.map((mf) => ({ ...mf, chk: checkMember(mf, sec[mf.g], cnt[mf.g], mf.L, lout(mf), Fy, E) }));
  const groups = Object.fromEntries(["top", "bot", "web"].map((gk) => {
    const ms = mem.filter((m) => m.g === gk);
    if (!ms.length) return [gk, null];
    const gov = ms.reduce((a, m) => (Math.max(m.chk.util, m.chk.slender) > Math.max(a.chk.util, a.chk.slender) ? m : a)), L = ms.reduce((q, m) => q + m.L, 0);
    return [gk, { section: sec[gk], count: cnt[gk], gov, len: L, weight: L * sec[gk].w * cnt[gk], ok: ms.every((m) => m.chk.ok), util: Math.max(gov.chk.util, gov.chk.slender) }];
  }).filter(([, v]) => v));
  // deflection between the supports (eave tips excluded), limit S/360 (mono: S/360 too); eave tip ≤ 2·ov/360
  const inSpan = geo.nodes.map((nd, i) => (nd.x >= -1e-6 && nd.x <= t.S + 1e-6 ? -res.U[i * 3 + 1] : 0));
  const d = Math.max(0, ...inSpan) * 100, dAllow = (t.S * 100) / (o.defl === 240 ? 240 : 360);
  const weight = Object.values(groups).reduce((q, x) => q + x.weight, 0), ut = Math.max(...Object.values(groups).map((x) => x.util));
  const applied = wq * (t.S + t.ov[0] + t.ov[1]) + wc * t.S + (t.loads ?? []).reduce((q, l) => q + l.P, 0) + weight;
  return { geo, shape: { L: t.S, depth: Math.max(...geo.nodes.map((nd) => nd.y)), n: geo.members.filter((m) => m.g === "bot").length }, members: mem, groups, R: res.R, d, dAllow,
    defl: d / dAllow, weight, util: ut, applied, braceTop: o.braceTop, braceBot: o.braceBot, loads: (t.loads ?? []).map((l) => ({ a: l.s, P: l.P })), w: wq,
    ok: Object.values(groups).every((x) => x.ok) && d <= dAllow + 1e-9 };
}

// whole roof: layout, then jacks → hips → girders → commons / gables, carried reactions as point loads on the carriers.
// q (kg/m² plan) = roof dead load / cosθ + live + battens / purlins. Returns { trusses (with r), bear: [{ p, P, from }], weight, ok, s, error? }
export function designTrussRoof(g, d, q, purlinSp) {
  const lay = layoutTrusses(g, d);
  if (lay.error) return lay;
  const o = { ...DEFAULT_TRUSS_SYS, ...(d.trussSys ?? {}), grade: d.grade, E: d.E, q, braceTop: purlinSp, defl: d.trussDefl };
  const by = new Map(lay.trusses.map((t) => [t.id, t])), order = ["jack", "hip", "girder", "common", "gable"], bear = [], warnings = [];
  for (const t of lay.trusses) t.loads = [];
  let seq = order.flatMap((kind) => lay.trusses.filter((x) => x.kind === kind));
  if (lay.valley) { // carried before carrier
    const done = new Set(), out = [];
    for (let guard = 0; out.length < seq.length && guard < seq.length + 2; guard++)
      for (const t of seq) if (!done.has(t.id) && seq.every((x) => done.has(x.id) || x === t || (x.carrier?.id !== t.id && x.carrierA?.id !== t.id))) { done.add(t.id); out.push(t); }
    for (const t of seq) if (!done.has(t.id)) { out.push(t); warnings.push(`${t.id}: ลำดับการรับน้ำหนักวนกัน`); }
    seq = out; warnings.push(...(lay.warnings ?? []));
  }
  for (const t of seq) {
    t.r = designOne(g, t, o);
    if (t.r.error) { warnings.push(`${t.id}: ${t.r.error}`); continue; }
    const [R0, R1] = t.r.R;
    if (t.carrierA && by.get(t.carrierA.id)) { const c = by.get(t.carrierA.id); c.loads.push({ s: Math.min(Math.max(dot(sub(t.carrierA.p, c.a), c.u), 0), c.S), P: R0, from: t.id }); }
    else bear.push({ p: t.a, P: R0, from: t.id });
    const end = add(t.a, t.u, t.S);
    if (t.carrier && by.get(t.carrier.id)) {
      const c = by.get(t.carrier.id), sOn = dot(sub(t.carrier.p, c.a), c.u);
      c.loads.push({ s: Math.min(Math.max(sOn, 0), c.S), P: R1, from: t.id });
    } else bear.push({ p: end, P: R1, from: t.id });
  }
  // types: identical kind / span / trib / loads / sections → T1, T2 … (commons first)
  const key = (t) => [t.kind, t.S.toFixed(2), t.ov.map((v) => v.toFixed(2)).join(","), t.trib.toFixed(2), (t.loads ?? []).map((l) => `${l.s.toFixed(2)}:${Math.round(l.P)}`).join(";"),
    t.r?.groups ? Object.values(t.r.groups).map((x) => `${x.count}${x.section.name}`).join("|") : "err"].join("#");
  const types = new Map(), pre = { common: "T", gable: "TG", girder: "G", hip: "H", jack: "J" };
  for (const kind of ["common", "gable", "girder", "hip", "jack"]) for (const t of lay.trusses.filter((x) => x.kind === kind)) {
    const k = key(t); if (!types.has(k)) types.set(k, { tag: `${pre[kind]}${[...types.values()].filter((y) => y.kind === kind).length + 1}`, kind, list: [] });
    const ty = types.get(k); ty.kind = kind; ty.list.push(t); t.tag = ty.tag;
  }
  const ok = lay.trusses.every((t) => t.r?.ok);
  return { trusses: lay.trusses, types: [...types.values()], bear, warnings, s: lay.s, weight: lay.trusses.reduce((q2, t) => q2 + (t.r?.weight ?? 0), 0), ok };
}
