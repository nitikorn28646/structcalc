// Multi-storey frame (WSD): floors analysed from the top down; column axial loads accumulate floor by floor (+ self weight);
// a column with nothing under it becomes a point load on the beams of the floor below. Columns are checked with engine/column.js.
// frame.floors run bottom up: floor k is a beam level, its columns (length h) stand below it; column type level k is used there.
import { designMat, esFor } from "./lawMat.js";
const lawFrame = (fr) => (fr?.mat?.law && !fr.mat._law ? { ...fr, mat: designMat(fr.mat) } : fr);
import { borePileRebar } from "./borePile.js";
import { CONC, DEFAULT_WALL_TYPES, DEFAULT_WIDEN_TYPES, analyzeFloor, autoOrder, checkSpan, cutType, cutoffs, robustSpan, faceBars, parseBars, resolveWall, vAtD, colTopOf } from "./floor.js";
import { BARS, allowableFs } from "./tables.js";
import { frame3dModel, columnPatternSets } from "./frame3d.js";
import { storeyStability, columnSlender } from "./colStability.js";
import { tiedColumn } from "./column.js";
import { PILES, pileCap, spreadFooting } from "./footing.js";
import { punchingFull } from "./footingExtra.js";
import { expandCombos, levels, seismicForces, windForces } from "./lateral.js";
import { depthJoints, levelJoints } from "./levelDetail.js";
import { plantedColumns } from "./plantedCol.js";
import { combinedFooting, cfBarText } from "./combinedFooting.js";

const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.05;
// spans framing into the TOP of a column at p: a short post (top = level above the floor below) only takes the beams at that level
const topBeamsOf = (an, p, top) => (sp) => (Math.hypot(sp.a[0] - p[0], sp.a[1] - p[1]) < 0.01 || Math.hypot(sp.b[0] - p[0], sp.b[1] - p[1]) < 0.01) && (top == null || Math.abs((an.lines[sp.line]?.lvl ?? 0) - top) < 1e-3);
export const stackKey = (p) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`;

// one column level: P (kg), clear height L (m), moments Mx / My (kg-m) from the 3D frame.
// slender (optional, engine/colStability.js columnSlender): { R, klr } decided once there and passed to tiedColumn as inp.slenderR —
// frame.js does not reduce again; without it column.js keeps its own rule (frame case 2, k = 1, L/B > 15).
// Column audit fixes (user approval 2026-11-05):
//  K3 minimum eccentricity e = max(2.5 cm, 0.1·narrow side) applied about EACH axis in turn (two checks, the worse governs)
//  K5 clear distance between longitudinal bars ≥ max(1.5·db, 4 cm) (ACI 318-11 7.6.3)
//  K6 tension (P < 0): As·fs ≥ T with fs = allowableFs (the beam table, tables.js); the compression check runs with P = 1 kg for the record
export function checkColumn(lv, P, L, mat, mom = {}, slender = null) { mat = designMat(mat);
  const [nx, ny] = faceBars(lv.n), e = Math.max(2.5, 0.1 * Math.min(lv.Bx, lv.By)); // cm
  const ST = { L: L * 100, bx: lv.Bx, by: lv.By }, BM = { L: 400, b: 20, t: 40 }; // stiffness data only enter frame cases 3–4
  const Pc = Math.max(P, 1), Mx0 = mom.Mx ?? 0, My0 = mom.My ?? 0;
  const base = { ...mat, fcPrime: mat.fcCol ?? mat.fcPrime, Es: esFor(mat, "fcCol"), cover: mat.coverCol ?? mat.cover, L, Bx: lv.Bx, By: lv.By, nx, ny, mainBar: lv.mainBar, tieBar: lv.tieBar, tieSets: 1, P: Pc,
    frameCase: 2, beamTL: BM, beamTR: BM, beamBL: BM, beamBR: BM, colTop: ST, colThis: ST, colThisB: ST, colBot: ST, ...(slender ? { slenderR: { R: slender.R, klr: slender.klr } } : {}) };
  try {
    const one = (Mx, My) => {
      const r = tiedColumn({ ...base, Mx, My });
      // the slenderness reduction R = 1.07 − 0.008·klu/r is valid up to klu/r = 100; beyond it R ≤ 0.27 and falls below zero
      // (a negative R gave a negative utilisation that passed) — such a column needs a second-order analysis: NG here
      const slenderOk = Number.isFinite(r.R) && r.R > 0 && !(r.klr > 100 + 1e-9);
      const util = r.mode === "I" ? r.axialRatio : r.ratio;
      return { r, slenderOk, util: slenderOk && Number.isFinite(util) ? util : 9 };
    };
    const cx = one(Math.max((Pc * e) / 100, Mx0), My0), cy = one(Mx0, Math.max((Pc * e) / 100, My0)); // K3
    const g = cy.util > cx.util + 1e-12 ? { ...cy, eminAxis: "y" } : { ...cx, eminAxis: "x" }, r = g.r;
    const sOk = lv.s * 100 <= r.sTie + 1e-6;
    // K5 bar spacing on each face (nx bars on the two x-faces = nx/2 per face, corners shared)
    const bar = BARS[lv.mainBar] ?? BARS[String(lv.mainBar).replace(/\s+/, " ")], tie = BARS[lv.tieBar] ?? BARS[String(lv.tieBar).replace(/\s+/, " ")];
    const db = bar?.d ?? 1.2, dt = tie?.d ?? 0.6, dp = (mat.coverCol ?? mat.cover ?? 3) + dt + db / 2;
    const clearOf = (side, nFace) => (nFace > 1 ? (side - 2 * dp) / (nFace - 1) - db : Infinity);
    const clear = Math.min(clearOf(lv.Bx, nx / 2), clearOf(lv.By, ny / 2)), clearReq = Math.max(1.5 * db, 4), fitOk = clear >= clearReq - 1e-9;
    // K6 tension
    let tension = null;
    if (P < -1) { const As = r.Ast, fs = allowableFs(mat.fy, mat.F), cap = As * fs; tension = { T: -P, As, fs, cap, ok: -P <= cap, util: -P / cap, fsAct: -P / As, half: -P / As <= 0.5 * mat.fy }; }
    const util = tension ? Math.max(tension.util, g.util) : g.util;
    return { r, e, eminAxis: g.eminAxis, sOk, slenderOk: g.slenderOk, fit: { clear, clearReq, ok: fitOk }, tension, slender, util,
      ok: r.ok && r.pgOk && g.slenderOk && sOk && fitOk && (!tension || tension.ok), utilX: cx.util, utilY: cy.util };
  } catch (err) { return { error: err.message, ok: false, util: 9 }; }
}

// Pile caps under the base columns: lightest option (pile count, pile size) that passes, with the pile safe load from the drawings
export const DEFAULT_FOOTING = { t: 0.4, Df: 1.2, cover: 7.5, fy: 4000, fcPile: 350, pileL: 6, Psafe: 18000, bar: "DB 12", spacing: 3,
  options: [[1, "I-18"], [1, "I-22"], [1, "I-26"], [2, "I-18"], [2, "I-22"], [2, "I-26"], [3, "I-22"], [4, "I-22"]] };
// a cap on one pile carries the column straight into the pile (no bending, no bond / anchorage demand; the bars are minimum steel
// with standard hooks) — the reference sheet checks pile load + minimum steel only, so bond and anchorage are not counted there
// Pile-cap bar anchorage with 90° hooks (user 2026-12-01, option 2 for the standard F4): the frozen pileCap asks for the straight development
// length (bar stress fs) in both directions. The bars ARE hooked (drawings: 90° hooks up / basket). Per direction (outside the frozen file):
//  · no pile centre beyond the pier face in that direction → no moment at the face, nothing to develop (ACI 318-11 12.10.2: development is needed
//    where the bar stress is computed) → anchorage not required;
//  · else straight ld (sheet) OR hooked ldh = max(0.075·fy·db/√f′c × 0.7 (side cover ≥ 6.5 cm, cover on the extension ≥ 5 cm, 12.5.3a), 8db, 15 cm)
//    ≤ the length available beyond the pier face (12.5.1–12.5.3, kgf/cm² form). Clauses UNVERIFIED against the ว.ส.ท. text.
function capAnchorage(r, inp) {
  const sq = Math.sqrt(inp.fcPrime), cov = inp.cover ?? 7.5, piles = r.piles ?? [];
  const dir = (axis, bar, avail, ld) => {
    const face = (axis === 0 ? r.bx : r.by) / 2, loaded = piles.some((p) => Math.abs(p[axis]) > face + 1e-9), db = BARS[bar]?.d ?? 1.2;
    const ldh = Math.max(0.075 * inp.fy * db / sq * (cov >= 6.5 ? 0.7 : 1), 8 * db, 15);
    return { loaded, ldh, straight: avail >= ld, hook: avail >= ldh, ok: !loaded || avail >= ld || avail >= ldh };
  };
  const L = dir(0, inp.longBar, r.ancAvailL, r.ancL), S = dir(1, inp.shortBar, r.ancAvailS, r.ancS);
  r.ancOkSheet = r.ancOk; r.ancHook = { L, S };
  r.ancOk = L.ok && S.ok;
  return r;
}
const capOk = (r, n) => r.edgeOk !== false && r.pileOk && r.dOk && r.vOk && r.vpOk && r.vppOk && r.AsOkL && r.AsOkS && (n === 1 || (r.perimOk && r.ancOk)) && r.bearingOk;
// typical safe loads per pile (kg) — the default of every project (user standard 2026-11-04: I-18 = 18 t, I-22 = 22 t, I-26 = 26 t; the
// rest are starting values); the engineer enters the values of the pile maker / load test (frame.pileLoads)
export const PILE_SAFE = { "I-18": 18000, "I-22": 22000, "I-26": 26000, "I-30": 45000, "I-35": 55000, "I-40": 70000, "S-16": 14000, "S-18": 18000,
  "S-22": 22000, "S-26": 26000, "S-30": 45000, "S-35": 60000, "S-40": 80000, "SO-40": 70000, "SO-525": 120000, "HP-15": 12000,
  "Ø0.35": 30000, "Ø0.40": 40000, "Ø0.50": 60000, "Ø0.60": 85000, "Ø0.80": 150000, "Ø1.00": 230000 };
// footing type (step 8, like the drawings' F1, F2…): { name, n piles, pile, t cap (m), Df (m), k pile spacing (× pile width), w cap width
// (m, 1–2 piles; 0 = smallest), bar / s long bars, barS / sS short bars }. fo.fixed = the type picked for this column; fo.types = auto
// among the types (lightest first: piles × pile area, then cap thickness); neither = the built-in options (as before 2026-11-03).
// spread footing on soil (footing type kind "spread"): every check of the diff-tested engine; Bx/By 0 = sized from qa in 0.10 m steps
const spreadOk = (r) => r.qOk && r.qminOk && r.dOk && r.vOk && r.vpOk && r.AsOkL && r.AsOkS && r.perimOkL && r.perimOkS && r.ancOkL && r.ancOkS && r.perimOkD && r.bearingOk;
// thinnest spread footing allowed: depth above the bottom bars ≥ 15 cm (ACI 318-11 15.7) → t ≥ 15 + cover + 2·db, in 0.05 m steps, ≥ 0.20 m
export const spreadTMin = (mat, bar = "DB 12") => Math.max(0.2, Math.round(Math.ceil((15 + (mat?.coverFoot ?? 7.5) + 2 * (BARS[bar]?.d ?? 1.2)) / 5 - 1e-9) * 5) / 100);
function designSpread(tt, P, pier, mat, fo, Mx, My) {
  // soil: one value for the site (frame.soil → fo.soil); a per-type qa / gamma of older files is used only when no site value is set
  // tt.tAuto (auto sizes, user 2026-11-24 "ความหนาทำไมเป็น 30 เท่ากันหมด ทำไมไม่ออกแบบเอาประหยัดที่สุดและปลอดภัย"): start from the thinnest
  // footing the code allows instead of the type's t, and keep the CHEAPEST passing (concrete + steel) at the smallest plan size that works
  const t0 = tt.tAuto ? spreadTMin(mat, tt.bar ?? "DB 12") : tt.t ?? 0.4, qa = fo.soil?.qa ?? tt.qa ?? 10000, gamma = fo.soil?.gamma ?? tt.gamma ?? 1800, Df0 = Math.max(tt.Df ?? 1.2, t0), r10 = (x) => Math.ceil(x * 10 - 1e-9) / 10;
  // first size: soil pressure of P + footing + soil above on a square, then grow both sides until every check passes (or +1.5 m);
  // at each size the thickness may grow from the type's t in 0.05 m steps (+0.40 m) when depth / shear governs, and bars given by
  // spacing may close up to @0.125 / @0.10 (minimum steel grows with d) — auto size only
  const B0 = r10(Math.sqrt(P / Math.max(qa * (fo.utilMax ?? 1) - (t0 * 2400 + (Df0 - t0) * gamma), 1)));
  const fixed = tt.Bx > 0 && tt.By > 0, ts = Array.from({ length: 9 }, (_, i) => Math.round((t0 + i * 0.05) * 100) / 100);
  // tt.growT (a footing squeezed into a rectangle by its neighbours, 2026-11-24): fixed plan size, but the thickness may grow and the bars close
  // up like the auto size — the long cantilever of a narrow strip needs more depth than the type's square did
  // spacings tried: the type's own, then closer (as before); the economical search (tAuto) also tries WIDER ones — the checks below
  // (strength, development, minimum and shrinkage steel, ≤ min(3h, 45 cm)) decide; the cost picks among the passing ones
  const KS = tt.tAuto ? [0.25, 0.2, 0.175, 0.15, 0.125, 0.1] : [1, 0.125, 0.1];
  const sizes = fixed ? (tt.growT ? ts.flatMap((t) => KS.map((k) => [tt.Bx, tt.By, t, k])) : [[tt.Bx, tt.By, t0]]) : Array.from({ length: 16 }, (_, i) => Math.round((Math.max(B0, 0.6) + i / 10) * 10) / 10).flatMap((b) => ts.flatMap((t) => KS.map((k) => [b, b, t, k])));
  let best = null, pick = null, pickB = null;
  const cheapest = !!(tt.tAuto || tt.growT);
  for (const [Bx, By, t, sk = 1] of sizes) {
    if (pickB != null && Bx * By > pickB + 1e-9) break; // a bigger plan only costs more concrete
    const Df = Math.max(tt.Df ?? 1.2, t);
    const bar = tt.bar ?? "DB 12", barS = tt.barS ?? bar;
    // bar count ("6-DB 12"): the engine counts floor(B/s + 1) bars over the full width
    const okS = (x) => (x > 0.03 ? x : 0.15); // a spacing typed as 0 / left empty (user 2026-11-04: page crashed) → 0.15
    const tight = (x) => (tt.tAuto ? sk : sk < 1 ? Math.min(okS(x), sk) : okS(x)); // sk 1 = the type's own spacing; auto: sk is the spacing itself
    const sL = tt.nb > 1 ? (By / (tt.nb - 1)) * (1 - 1e-9) : tight(tt.s ?? 0.15), sS = tt.nbS > 1 ? (Bx / (tt.nbS - 1)) * (1 - 1e-9) : tight(tt.sS ?? tt.s ?? 0.15);
    const inp = { fcPrime: mat.fcFoot ?? mat.fcPrime, F: mat.F ?? 0.45, capFc: mat.capFc, Es: esFor(mat, "fcFoot"), fy: tt.fy ?? fo.fy, cover: mat.coverFoot ?? fo.cover, t, Bx, By, Df, P, Mx, My, qa, gamma,
      pier: "rect", bx: pier.Bx / 100, by: pier.By / 100, D: 0.3, longBar: bar, shortBar: barS, sLong: sL, sShort: sS, dowelBar: pier.mainBar ?? "DB 12", dowelN: pier.n ?? 4 };
    try {
      // fo.utilMax: the engineer's limit on soil use (e.g. 0.9 = q ≤ 90 % of qa)
      const r = spreadFooting(inp);
      // soil pressure with BOTH base moments at once (review 2026-11-04): the frozen sheet checks each axis on its own; the corner
      // takes gross + 6Mx/(Bx·By²) + 6My/(By·Bx²). Kept outside spreadFooting (diff-tested); load parts kept for the report.
      const A = Bx * By, Wf = t * A * 2400, Ws = Math.max(0, Df - t) * gamma * A, gross = (P + Wf + Ws) / A, mY = (6 * Math.abs(Mx)) / (Bx * By ** 2), mX = (6 * Math.abs(My)) / (By * Bx ** 2);
      Object.assign(r, { Wf, Ws, A, gross, mX, mY, qCorner: gross + mX + mY, qCornerMin: gross - mX - mY, qCornerOk: gross + mX + mY <= qa + 1e-6 });
      Object.assign(r, punchingFull(r, P, A)); // conventional punching (engine/footingExtra.js), stricter than the sheet
      const util = Math.max(Math.max(r.qmaxX, r.qmaxY, r.qCorner) / qa, r.vpFull / r.vcp);
      r.limOk = Math.max(r.qmaxX, r.qmaxY, r.qCorner) / qa <= (fo.utilMax ?? 1) + 1e-9;
      // outside the frozen sheet (ACI 318-11, ว.ส.ท. text not checked): depth above the bottom bars ≥ 15 cm (15.7); footings of uniform
      // thickness: As ≥ shrinkage steel ρ·b·h by grade (10.5.4 → 7.12.2.1; SR24 0.0025 · SD30 0.0020 · SD40 0.0018 as the slabs) and bar
      // spacing ≤ min(3h, 45 cm) each way — these matter once the auto size may go thinner than 0.30 m
      const rho = (b) => (String(b).startsWith("RB") ? 0.0025 : (inp.fy ?? mat.fy ?? 4000) >= 4000 ? 0.0018 : 0.002);
      r.d15Ok = Math.min(r.dLong, r.dShort) >= 15 - 1e-9;
      r.AsTempL = rho(bar) * By * 100 * t * 100; r.AsTempS = rho(barS) * Bx * 100 * t * 100;
      r.AsTempOk = r.AsProvL >= r.AsTempL - 1e-9 && r.AsProvS >= r.AsTempS - 1e-9;
      r.sMaxF = Math.min(3 * t, 0.45); r.sMaxOk = sL <= r.sMaxF + 1e-9 && sS <= r.sMaxF + 1e-9;
      const ok = spreadOk(r) && r.qCornerOk && r.vpFullOk && r.limOk && r.d15Ok && r.AsTempOk && r.sMaxOk;
      r.Bx = Bx; r.By = By; r.piles = [];
      if (tt.nb > 1) r.longText = `${r.nLong}-${bar} @ ${sL.toFixed(3)}`;
      if (tt.nbS > 1) r.shortText = `${r.nShort}-${barS} @ ${sS.toFixed(3)}`;
      const out = { n: 0, pile: "ฐานแผ่", kind: "spread", r, ok, util, inp, type: tt.name ?? null };
      if (ok) {
        if (!cheapest) return out; // the type's own thickness / spacing: the first that passes, as before
        // auto: concrete 2,500 ฿/m³ + steel 28 ฿/kg; every thickness / spacing at this plan size, then stop at the next size
        out.cost = Bx * By * t * 2500 + (((BARS[bar]?.A ?? 0) * (r.nLong ?? 0) * Bx + (BARS[barS]?.A ?? 0) * (r.nShort ?? 0) * By) * 7850 / 1e4) * 28;
        if (!pick || out.cost < pick.cost - 1e-6) pick = out;
        pickB ??= Bx * By;
        continue;
      }
      best ??= out;
    } catch (e) { best ??= { n: 0, pile: "ฐานแผ่", kind: "spread", error: e.message, ok: false, util: 9, type: tt.name ?? null }; }
  }
  return pick ?? best;
}

export function designFooting(P, pier, mat, fo = DEFAULT_FOOTING, Mx = 0, My = 0) { mat = designMat(mat);
  let best = null;
  const safe = (pile) => fo.pileLoads?.[pile] ?? PILE_SAFE[pile] ?? fo.Psafe;
  const T = (n, pile, s, w, bar, extra = {}) => ({ n, pile, s, w, bar, ...extra });
  // auto order: spread footings first (no piles, by concrete volume), then pile caps by pile count × pile area, then thickness
  const weight = (t) => (t.kind === "spread" ? (t.Bx > 0 ? t.Bx * t.By * (t.t ?? 0.4) : 50) : 1e4 + t.n * (PILES[t.pile]?.A ?? 1e9) * 1e3 + (t.t ?? fo.t));
  const tries = fo.fixed ? [T(fo.fixed.n, fo.fixed.pile, fo.fixed.s ?? 0.15, fo.fixed.w ?? 0, fo.fixed.bar ?? fo.bar, fo.fixed)]
    : fo.types?.length ? [...fo.types].sort((a, b) => weight(a) - weight(b)).map((t) => T(t.n, t.pile, t.s ?? 0.15, t.w ?? 0, t.bar ?? fo.bar, t))
      // per option: bars @0.15 then @0.10; 1–2 pile caps may be widened (bar anchorage, minimum steel)
      : fo.options.flatMap(([n, pile]) => [fo.bar, "DB 16"].flatMap((bar) => [0.15, 0.1].flatMap((bs) => (n <= 2 ? [0, 0.8, 0.9, 1.0] : [0]).map((w) => T(n, pile, bs, w, bar)))));
  for (const tt of tries) {
    if (tt.kind === "spread") {
      const f = designSpread(tt, P, pier, mat, fo, Mx, My);
      if (f.ok) return f;
      if (!best || f.util < best.util) best = f;
      continue;
    }
    const { n, pile, s: bs, w: capWidth, bar } = tt, b = PILES[pile]?.b ?? Number(String(pile).split("-")[1]) / 100, s = Math.max(0.6, (tt.k ?? fo.spacing) * b);
    const inp = { fcPrime: mat.fcFoot ?? mat.fcPrime, F: mat.F ?? 0.45, capFc: mat.capFc, Es: esFor(mat, "fcFoot"), fy: fo.fy, cover: mat.coverFoot ?? fo.cover, t: tt.t ?? fo.t, Df: Math.max(tt.Df ?? fo.Df, tt.t ?? fo.t), P, Mx, My, gamma: 1800, pier: "rect",
      bx: pier.Bx / 100, by: pier.By / 100, longBar: bar, shortBar: tt.barS ?? fo.bar, sLong: bs > 0.03 ? bs : 0.15, sShort: tt.sS > 0.03 ? tt.sS : bs > 0.03 ? bs : 0.15, dowelBar: pier.mainBar ?? "DB 12", dowelN: pier.n ?? 4, n, pile,
      pileL: tt.L ?? fo.pileL, fcPile: fo.fcPile, Ptest: safe(pile), sx: s, sy: s, capWidth, capLength: n <= 2 ? tt.len ?? 0 : 0, capExact: true,
      // one-pile cap: basket คว่ำ (default, user 2026-12-01: top bars = bottom bars, bent down) or หงาย (bottom only) — detailing, not in the checks
      capTop: n === 1 && (tt.cap ?? "down") === "down" };
    try {
      // bars given as a count (schedule "5-DB 12"): spacing from the cap width — the engine counts floor((B − 2c)/s + 1) on 1–2 pile caps, floor(B/s + 1) otherwise
      if (tt.nb > 1 || tt.nbS > 1) {
        const r0 = pileCap(inp), c2 = n <= 2 ? (inp.cover * 2) / 100 : 0, sp = (B, k) => ((B - c2) / (k - 1)) * (1 - 1e-9);
        if (tt.nb > 1) inp.sLong = sp(r0.By, tt.nb);
        if (tt.nbS > 1) inp.sShort = sp(r0.Bx, tt.nbS);
      }
      const r = capAnchorage(pileCap(inp), inp), u = r.Ptmax / r.Pallow;
      // typed cap sizes win (user 2026-12-22): pile face to the cap edge ≥ 15 cm both ways (common practice, UNVERIFIED vs ว.ส.ท.)
      // only the 2-pile length typed shorter than the sheet rule (capExact) is checked; 1-pile caps / widths keep the sheet sizing (user 2026-12-22: F2 1×S-22 0.50 passed before)
      if (n === 2) { r.edgeX = r.Bx / 2 - s / 2 - b / 2; r.edgeOk = r.edgeX >= 0.15 - 1e-9; }
      // one-pile basket คว่ำ (2026-12-22): the sheet's minimum 0.002·B·t is a gross-section (shrinkage) ratio, which may be split
      // between the faces (ACI 318-11 7.12.2.1 → 10.5.4) → top + bottom layers count for it; steel needed for bending stays the bottom layer
      if (inp.capTop) for (const d of ["L", "S"]) {
        const min = r[`AsMin${d}`], req = r[`AsReq${d}`], prov = r[`AsProv${d}`];
        if (min > 0 && prov > 0 && !(req > min + 1e-9)) { r[`AsOk${d}Sheet`] = r[`AsOk${d}`]; r[`AsProv${d}Both`] = 2 * prov; r[`AsOk${d}`] = 2 * prov >= min - 1e-9; }
      }
      r.limOk = u <= (fo.utilMax ?? 1) + 1e-9; // pile load ≤ the engineer's limit of the safe load
      const ok = capOk(r, n) && r.limOk;
      if (tt.nb > 1) r.longText = `${r.nLong}-${inp.longBar} @ ${inp.sLong.toFixed(3)}`;
      if (tt.nbS > 1) r.shortText = `${r.nShort}-${inp.shortBar} @ ${inp.sShort.toFixed(3)}`;
      // bored pile: reinforcement inside the pile for its largest load (engine/borePile.js; soil capacity = the safe load given)
      const bore = PILES[pile]?.bored ? borePileRebar({ D: PILES[pile].b, P: r.Ptmax, fc: fo.fcBore ?? 240, fy: fo.fy ?? 4000, L: tt.L ?? fo.pileL }) : null;
      if (bore) { r.bore = bore; r.boreOk = bore.ok; }
      const ok2 = ok && (!bore || bore.ok);
      if (ok2) return { n, pile, r, ok: ok2, util: u, inp, type: tt.name ?? null };
      if (!best || u < best.util) best = { n, pile, r, ok: ok2, util: u, inp, type: tt.name ?? null };
    } catch (e) { best ??= { n, pile, error: e.message, ok: false, util: 9, type: tt.name ?? null }; }
  }
  // auto with a type list and no type passes (user 2026-11-04: "F4 had one footing, after enlarging it many columns became F4"):
  // the closest type is shown, flagged noType, with the cap the program would design without the list as a suggestion
  if (best && !fo.fixed && fo.types?.length) {
    best = { ...best, noType: true };
    try {
      const alt = designFooting(P, pier, mat, { ...DEFAULT_FOOTING, ...fo, types: undefined, fixed: undefined }, Mx, My);
      if (alt?.ok && alt.r) best.suggest = `${alt.n} × ${alt.pile} ฐาน ${alt.r.Bx.toFixed(2)} × ${alt.r.By.toFixed(2)} × ${(alt.inp?.t ?? 0).toFixed(2)} ม. ${alt.inp?.longBar ?? ""} @${(alt.inp?.sLong ?? 0).toFixed(2)}`;
    } catch { /* no suggestion */ }
  }
  return best;
}

// one footing sized on its own (user 2026-11-06: "ปุ่มปรับขนาดฐานรากและระยะเหล็กอัตโนมัติ ของแต่ละฐาน"): the cheapest footing of the same
// kind and pile that passes this column's governing forces — pile caps: pile count from the current one up, cap thickness, width and length
// (1–2 piles), bar size and spacing each way; spread footings: the engine's own size search. Bearing under the pier cannot be fixed by the
// footing (bigger pier / f′c) → reported in `note`, the rest still sized. Returns { type, f, note } or null.
export function autoFootingFor(frame, res, stack, start = null) { frame = lawFrame(frame);
  const f = res.footings?.find((x) => x.stack === stack), c = res.columns?.find((x) => x.floor === 0 && x.stack === stack);
  if (!f || !c) return null;
  const mat = frame.mat, fo = { ...(frame.footing ?? DEFAULT_FOOTING), soil: frame.soil, utilMax: frame.footUtil, ...(frame.pileLoads ? { pileLoads: frame.pileLoads } : {}) };
  const cur = start ?? frame.footTypes?.[frame.footPick?.[stack]] ?? null;
  const run = (tt) => { try { return designFooting(Math.max(f.P, 1), c.lv, mat, { ...fo, fixed: tt }, f.Mx ?? 0, f.My ?? 0); } catch { return null; } };
  if (f.kind === "spread") {
    const tt = { kind: "spread", t: cur?.t ?? f.inp?.t ?? 0.3, tAuto: true, Df: cur?.Df ?? f.inp?.Df ?? 1.2, bar: cur?.bar ?? "DB 12", barS: cur?.barS ?? cur?.bar ?? "DB 12", s: 0.15, sS: 0.15, Bx: 0, By: 0 };
    const d = run(tt);
    if (!d?.r) return { type: null, f: d, note: d?.error ?? "หาขนาดไม่ได้" };
    const { tAuto, ...keep } = tt; // the type keeps the thickness found (fixed from now on)
    return { type: { ...keep, Bx: d.r.Bx, By: d.r.By, t: d.inp?.t ?? tt.t, nb: d.r.nLong, nbS: d.r.nShort }, f: d, note: d.ok ? "" : "ยังไม่ผ่าน" };
  }
  return capSearch(frame, [{ P: f.P, Mx: f.Mx, My: f.My, lv: c.lv }], { ...cur, pile: cur?.pile ?? f.pile ?? "I-18", Df: cur?.Df ?? f.inp?.Df ?? 1.2, n: Math.max(1, cur?.n ?? f.n ?? 1) });
}

// the cheapest pile cap passing EVERY demand in dems [{ P, Mx, My, lv (pier level) }] with pile cur.pile — pile count from cur.n up, thickness,
// width / length (1–2 piles), bars each way (cost: concrete 2,500 ฿/m³ + steel 28 ฿/kg + piles 3,000 ฿ × (b / 0.18)²); bearing under the pier
// is not a reason to grow the cap (reported in note). Used per footing (autoFootingFor) and per group (generatePileTypes).
export function capSearch(frame, dems0, cur) { frame = lawFrame(frame);
  const mat = frame.mat, fo = { ...(frame.footing ?? DEFAULT_FOOTING), soil: frame.soil, utilMax: frame.footUtil, ...(frame.pileLoads ? { pileLoads: frame.pileLoads } : {}) };
  const dems = [...dems0].sort((a, b) => b.P - a.P);
  const runD = (tt, dm) => { try { return designFooting(Math.max(dm.P, 1), dm.lv, mat, { ...fo, fixed: tt }, dm.Mx ?? 0, dm.My ?? 0); } catch { return null; } };
  const kg = (bar, n, L) => ((BARS[bar]?.A ?? 0) * n * L * 7850) / 1e4;
  const pile = cur.pile, pb = PILES[pile]?.b ?? 0.18, cost = (d) => d.r.Bx * d.r.By * (d.inp?.t ?? 0.4) * 2500 + (kg(d.inp.longBar, d.r.nLong ?? 0, d.r.Bx) + kg(d.inp.shortBar, d.r.nShort ?? 0, d.r.By)) * 28 * (d.inp?.capTop ? 2 : 1) + (d.n ?? 0) * 3000 * (pb / 0.18) ** 2;
  const Df = cur.Df ?? 1.2, k = cur.k ?? 3, n0 = Math.max(1, cur.n ?? 1);
  const bars = ["DB 12", "DB 16", "DB 20"].flatMap((bar) => [0.2, 0.175, 0.15, 0.125, 0.1].map((s) => ({ bar, s, w: (BARS[bar]?.A ?? 1) / s }))).sort((a, b) => a.w - b.w);
  const combos = bars.flatMap((L) => bars.map((S) => ({ L, S, w: L.w + S.w }))).sort((a, b) => a.w - b.w);
  const probes = [["DB 12", "DB 12"], ["DB 16", "DB 12"], ["DB 16", "DB 16"], ["DB 20", "DB 16"], ["DB 20", "DB 20"]].map(([a, b]) => ({ L: { bar: a, s: 0.1 }, S: { bar: b, s: 0.1 } }));
  // pass test; bearing under the pier ignored here (reported)
  const pass1 = (d) => d?.r && !d.error && (d.ok || (d.r.bearingOk === false && capOk({ ...d.r, bearingOk: true }, d.n) && d.r.limOk !== false && (!d.r.bore || d.r.bore.ok)));
  // one type for every demand: the heaviest decides the cost (same geometry and bars), any failing demand rejects it
  const run = (tt) => { let gov = null; for (const dm of dems) { const d = runD(tt, dm); if (!pass1(d)) return d ? { ...d, _fail: true } : null; gov ??= d; } return gov; };
  const pass = (d) => d && !d._fail && pass1(d);
  const mk = (n, t, w, len, cb) => ({ n, pile, t, Df: Math.max(Df, t), k, w, len, bar: cb.L.bar, s: cb.L.s, barS: cb.S.bar, sS: cb.S.s, nb: 0, nbS: 0 });
  const ts = []; for (let t = 0.3; t <= 1.2 + 1e-9; t = Math.round((t + 0.05) * 100) / 100) ts.push(t);
  let best = null;
  for (let n = n0; n <= 9 && !best; n++) {
    const a0 = run(mk(n, 0.5, 0, 0, combos[0])); if (!a0?.r) continue;
    const Bx0 = a0.r.Bx, By0 = a0.r.By, ws = n <= 2 ? [0, ...Array.from({ length: 15 }, (_, i) => Math.round((0.6 + 0.1 * i) * 10) / 10).filter((w) => w > By0 + 1e-9 || n === 1)] : [0];
    const lens = n === 2 ? [0, ...[0.1, 0.2, 0.3, 0.4, 0.5, 0.6].map((x) => Math.round((Bx0 + x) * 10) / 10)] : [0];
    const geoms = ts.flatMap((t) => ws.flatMap((w) => lens.map((len) => ({ t, w, len, vol: (n === 1 && w ? w : len || Bx0) * (w || By0) * t })))).sort((a, b) => a.vol - b.vol);
    for (const g of geoms) {
      if (best && g.vol * 2500 >= best.cost) break;
      if (!probes.some((cb) => pass(run(mk(n, g.t, g.w, g.len, cb))))) continue;
      for (const cb of combos) { const tt = mk(n, g.t, g.w, g.len, cb), d = run(tt); if (pass(d)) { const cst = cost(d); if (!best || cst < best.cost) best = { tt, d, cost: cst }; break; } }
    }
  }
  if (!best) return { type: null, f: null, note: "ไม่พบขนาดที่ผ่าน (เข็ม ≤ 9 ต้น, หนา ≤ 1.20 ม.) — เปลี่ยนขนาดเข็ม" };
  const note = best.d.r.bearingOk === false ? `แรงแบกทานใต้เสาเกิน (${best.d.r.bearing.toFixed(1)} > ${best.d.r.fnb1.toFixed(1)} กก./ซม.²) — ขยายตอม่อ หรือเพิ่ม f′c` : "";
  return { type: best.tt, f: best.d, note, cost: best.cost };
}

// the floor the roof loads go to: frame.roofLink.floor, or — when that index no longer exists (a floor was deleted / the frame re-imported
// after linking) or was never set — the top floor (user 2026-11-21: a link to a deleted floor dropped 13.75 t of roof load without a word)
export function roofLinkFloor(frame) {
  const L = frame?.roofLink, n = frame?.floors?.length ?? 0;
  if (!L?.on || !n) return null;
  return Number.isInteger(L.floor) && L.floor >= 0 && L.floor < n ? L.floor : n - 1;
}

// roof points that bear on floor k: a roof part with its own floor (multi-level roofs, p.floor) there, every other point on the roof's
// linked floor (a part floor that no longer exists falls back to the linked floor, never dropped)
export function roofPointsOn(frame, k) {
  const roofK = roofLinkFloor(frame), n = frame?.floors?.length ?? 0;
  if (roofK === null) return [];
  return (frame.roofPoints ?? []).filter((p) => (Number.isInteger(p.floor) && p.floor >= 0 && p.floor < n ? p.floor : roofK) === k);
}

// gravity analysis of every floor (continuous beams, top down) with column loads accumulated floor by floor
function gravity(frame, minTypes) {
  const { floors, beamTypes, colTypes } = frame, mat = { ...frame.mat, beamPick: frame.beamAutoMode === "cost" ? "cost" : "steel", widenTypes: frame.widenTypes ?? DEFAULT_WIDEN_TYPES }, n = floors.length, an = new Array(n), cols = [], warnings = [];
  let above = []; // columns of the floor above: { p, Pbot, stack }
  let downLines = []; // stair bottoms handed to the floor below
  const roofK = roofLinkFloor(frame);
  for (let k = n - 1; k >= 0; k--) {
    // roof module reactions linked to this floor (frame.roofPoints, recomputed by the app whenever the roof changes)
    const fl0 = floors[k].walls?.some((w) => w.hAuto || w.gable || w.openings?.length) ? { ...floors[k], walls: floors[k].walls.map((w) => resolveWall(w, frame, k)) } : floors[k]; // auto height / doors / windows
    const rpK = roofPointsOn(frame, k), fl = rpK.length ? { ...fl0, pointLoads: [...(fl0.pointLoads ?? []), ...rpK] } : fl0;
    if (roofK === k && frame.roofLink.floor !== k && (frame.roofPoints ?? []).length) warnings.push(`หลังคาเชื่อมกับชั้นที่ไม่มีอยู่แล้ว (ลำดับ ${frame.roofLink.floor ?? "-"}) — แรงหลังคาจึงลงที่ชั้นบนสุด ${floors[k].name} แทน ตรวจที่ขั้น 4 การ์ด "หลังคา → โครงสร้าง"`);
    for (const p of rpK) if (String(p.name).includes("ย้าย")) warnings.push(`${floors[k].name}: แรง${p.name} ${Math.round(p.P)} กก. — แก้: ขั้น 4 / 5 การ์ด "หลังคา → เสา" → ตารางจุดถ่ายแรง กด "เพิ่มคานรับ" หรือ "เพิ่มเสา" (หรือวาดคาน / เสาผ่านจุดนั้นในขั้น 2)`);
    // columns of the floor above with no column right under them stand on this floor's beams
    const extra = above.filter((c) => !fl.columns.some((q) => near(q, c.p))).map((c) => ({ p: c.p, P: c.Pbot, from: `เสา ${c.stack} (${floors[k + 1].name})` }));
    // column size under a point of this floor (step joints: can the beam bars be hooked in it?) — the picked type, else the first (as the self weight)
    // joint size = the column ABOVE the beam when there is one (user 2026-12-04: "ตอม่อสิ้นสุดที่ท้องคานตัวต่ำสุด" — the pier stops at the lowest
    // beam soffit, the joint belongs to the column above); else the column below
    const colSize = (p) => { const t = colTypes[frame.colPick?.[stackKey(p)] ?? 0] ?? colTypes[0], up = (frame.floors[k + 1]?.columns ?? []).some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.01);
      const lv = t?.levels?.[Math.min(up ? k + 1 : k, (t?.levels?.length ?? 1) - 1)]; return lv ? { Bx: lv.Bx / 100, By: lv.By / 100 } : null; };
    an[k] = analyzeFloor(fl, beamTypes, mat, extra, frame.wallTypes ?? DEFAULT_WALL_TYPES, downLines, minTypes?.[k], colSize);
    downLines = an[k].down;
    // where the bottom of each stair of the floor above ended up (an[k + 1].stairs[si].foot): beam / panel / ground / none — the worst piece
    if (k + 1 < n) for (const st of an[k + 1].stairs ?? []) { const xs = (an[k].downOn ?? []).filter((x) => x.si === st.i);
      if (xs.length) st.foot = ["none", "ground", "panel", "beam"].find((w) => xs.some((x) => x.on === w)); }
    if (k === 0) { for (const d of downLines) warnings.push(`${fl.name}: ${d.from} ปลายล่างลงฐานราก/พื้นดิน (ไม่เข้าคาน)`); for (const st of an[0].stairs ?? []) if (st.foot === "pending") st.foot = "ground"; }
    an[k].warnings.forEach((w) => warnings.push(`${fl.name}: ${w}`));
    above = fl.columns.map((p, i) => {
      const up = above.find((c) => near(c.p, p)), R = an[k].columns[i]?.R ?? 0, Ptop = R + (up?.Pbot ?? 0);
      // a short post (floor.colTop, e.g. ends at the stair landing beam): its height is that level, its top beams are the beams at that level
      const top = colTopOf(fl, p), atTop = topBeamsOf(an[k], p, top);
      if (top != null && up) warnings.push(`${fl.name}: เสา ${stackKey(p)} สิ้นสุดที่ +${top.toFixed(2)} ม. แต่มีเสาชั้นบนตั้งอยู่ — คิดเป็นแรงกดบนยอดเสาสั้น ตรวจแบบ`);
      if (top != null && !an[k].spans.some(atTop)) warnings.push(`${fl.name}: เสาสั้น ${stackKey(p)} (ยอด ${top.toFixed(2)} ม. เหนือพื้นล่าง) ไม่มีคานระดับนั้นรับยอดเสา — วาดคานที่ระดับ ${top.toFixed(2)} (เช่นคานชานพัก) ให้ปลายอยู่บนเสา`);
      // clear height (drawings: top of the beam below to the soffit of the beam above) = storey height − deepest beam at the top
      const H = top ?? fl.h, dTop = Math.max(0, ...an[k].spans.filter(atTop).map((sp) => sp.type.h));
      const c = { floor: k, i, p, stack: stackKey(p), R, Ptop, L: H, Lu: Math.max(0.3, H - dTop), dTop, ...(top != null ? { top } : {}) };
      cols.push(c);
      return c;
    });
    // self weight and type are set below once the type is known; Pbot = Ptop + weight (first guess: the chosen type's level section)
    for (const c of above) {
      const t = colTypes[frame.colPick?.[c.stack] ?? 0] ?? colTypes[0], lv = t.levels[Math.min(k, t.levels.length - 1)];
      c.W = (CONC * lv.Bx * lv.By * c.L) / 1e4; c.Pbot = c.Ptop + c.W;
      c.free = !an[k].spans.some(topBeamsOf(an[k], c.p, c.top ?? null)); // no beam at its top: nothing holds the top sideways
    }
  }
  // a column whose top has no beam is a cantilever from the last level below that has one (user's Yasothon: posts above the last
  // beam level; a porch column with no beam at two levels): effective length 2·Lc, Lc = from that level up to the free tip.
  // tiedColumn (diff-tested) applies k = 1 in its axial mode whatever the frame case, so the effective length is passed as L
  // frame.freeTop (user 2026-11-03: default "braced" = the roof framing holds those tops, k = 1 on the clear height; selectable):
  // "cantilever" = checked as above (2·Lc)
  if (frame.freeTop === "cantilever") for (const key of new Set(cols.map((c) => c.stack))) {
    const st = cols.filter((c) => c.stack === key).sort((a, b) => a.floor - b.floor);
    st.forEach((c, i) => {
      if (!c.free) return;
      let lo = i, hi = i;
      while (lo > 0 && st[lo - 1].free && st[lo - 1].floor === st[lo].floor - 1) lo--;
      while (hi + 1 < st.length && st[hi + 1].free && st[hi + 1].floor === st[hi].floor + 1) hi++;
      c.Lc = st.slice(lo, hi + 1).reduce((s, x) => s + x.L, 0); c.Leff = 2 * c.Lc;
      if (i === hi) warnings.push(`เสา ${key} ไม่มีคานยึดปลายบน${hi > lo ? ` ${hi - lo + 1} ชั้นติดกัน` : ""} — ตรวจเป็นเสายื่นยาว ${c.Lc.toFixed(2)} ม. (ความยาวประสิทธิผล 2·L = ${c.Leff.toFixed(2)} ม.) · ถ้ามีคาน/โครงหลังคายึดหัวเสา ให้วาดคานที่หัวเสา หรือเลือก "ยึดด้วยโครงหลังคา k = 1" ในเกณฑ์การออกแบบ (ขั้น 0)`);
    });
  }
  return { an, cols, warnings };
}

// load sets of one column: gravity design forces, a 3D tension case (K6: the frame can pull a column the accumulated reactions push),
// the lateral combinations
const loadSets = (c) => [{ name: "D+L", P: c.Pd ?? c.Pbot, M: c.M3 ?? {} }, ...(c.f3 && c.f3.N < -1 && !c.sets ? [{ name: "D+L แรงดึง (3D)", P: c.f3.N, M: {} }] : []),
  ...(c.sets ?? []).map((x) => ({ name: x.name, P: x.N, M: { Mx: x.Mx, My: x.My } })),
  ...(c.combos ?? []).map((x) => ({ name: x.name, P: x.N, M: { Mx: x.Mx, My: x.My } }))];
// slenderness context per analysed column (WeakMap: not part of the results, nothing circular is saved)
const STAB = new WeakMap();
// frame.colSlender (user 2026-12-02, option ข): "aci" (default) = storey stability index Q decides sway → k from the alignment chart (colStability.js) |
// "wsd" = the Excel / ว.ส.ท. rule only (Lu/B ≤ 15 = short column, else the sheet's case 2; the storey is taken as braced — the engineer confirms it)
const slenderOf = (frame, c, lv) => { if (frame.colSlender === "wsd") return null; const ctx = STAB.get(c); return ctx ? columnSlender(frame, ctx.res, ctx.stab, { ...c, lv }) : null; };

// column types per stack: fixed (frame.colPick) or the lightest type whose sections pass at every level
// one column (a result of analyzeFrame) checked with a level section lv under every load combination: the governing check
export function columnLevelCheck(frame, lv, c) { frame = lawFrame(frame);
  const mat = frame.mat;
  let worst = null;
  for (const q of loadSets(c)) {
    const chk = { ...checkColumn(lv, q.P, c.Leff ?? c.Lu ?? c.L, c.floor === 0 && mat.coverPier > 0 ? { ...mat, coverCol: mat.coverPier } : mat, q.M, slenderOf(frame, c, lv)), combo: q.name, tension: q.P < 0, ...(c.Leff ? { cantilever: true, Lc: c.Lc } : {}) };
    if (!worst || (worst.ok && !chk.ok) || (chk.ok === worst.ok && chk.util > worst.util)) worst = chk;
  }
  return worst;
}
function designColumns(frame, cols) {
  const { colTypes, mat } = frame;
  const stacks = [...new Set(cols.map((c) => c.stack))].map((key) => ({ key, list: cols.filter((c) => c.stack === key).sort((a, b) => a.floor - b.floor) }));
  const weight = (t) => t.levels.reduce((s, lv) => s + lv.Bx * lv.By, 0);
  const order = colTypes.map((t, i) => ({ t, i })).sort((a, b) => weight(a.t) - weight(b.t));
  // every load combination of the column (gravity design forces first); the governing check is kept with its combination name
  // ตอม่อ (columns under the lowest floor, in the ground) take their own cover mat.coverPier (user 2026-11-04) when given
  const check = (lv, c) => {
    let worst = null;
    for (const q of loadSets(c)) {
      const chk = { ...checkColumn(lv, q.P, c.Leff ?? c.Lu ?? c.L, c.floor === 0 && mat.coverPier > 0 ? { ...mat, coverCol: mat.coverPier } : mat, q.M, slenderOf(frame, c, lv)), combo: q.name, tension: q.P < 0, ...(c.Leff ? { cantilever: true, Lc: c.Lc } : {}) };
      if (!worst || (worst.ok && !chk.ok) || (chk.ok === worst.ok && chk.util > worst.util)) worst = chk;
    }
    return worst;
  };
  const run = (t, list) => list.map((c) => { const lv = t.levels[Math.min(c.floor, t.levels.length - 1)]; return { lv, chk: check(lv, c) }; });
  for (const st of stacks) {
    const fixed = frame.colPick?.[st.key];
    let pick = null;
    if (fixed != null && colTypes[fixed]) pick = { i: fixed, res: run(colTypes[fixed], st.list) };
    else for (const { t, i } of order) {
      const res = run(t, st.list), u = Math.max(...res.map((x) => x.chk.util));
      if (res.every((x) => x.chk.ok)) { pick = { i, res }; break; }
      if (!pick || u < pick.u) pick = { i, res, u };
    }
    st.typeIdx = pick.i; st.own = fixed != null;
    st.list.forEach((c, j) => Object.assign(c, { typeIdx: pick.i, lv: pick.res[j].lv, check: pick.res[j].chk, ok: pick.res[j].chk.ok }));
    st.ok = st.list.every((c) => c.ok);
  }
  return stacks;
}

const steelA = (s) => { const x = parseBars(s); return x ? x.n * BARS[x.bar].A : 0; };
const tWeight = (t) => t.b * t.h * 1e4 + (steelA(t.top) + steelA(t.bot) + steelA(t.topX) + steelA(t.botX)) / 100;
// a span checked with its design forces and its deflection scaled to another type: δ · I(span type) / I(t)
export function checkEnv(t, sp, mat) { mat = designMat(mat);
  const c = checkSpan(t, sp, mat), d = sp.defl, tc = cutType(t, sp.hCut), sc = cutType(sp.type, sp.hCut), f = (sc.b * sc.h ** 3) / (tc.b * tc.h ** 3);
  const dd = d ? { ...d, dL: d.dL * f, dT: d.dT * f, ok: d.dL * f <= d.limL + 1e-9 && d.dT * f <= d.limT + 1e-9 } : { ok: true };
  return { ...c, defl: dd, ok: c.ok && dd.ok, util: Math.max(c.util, d ? Math.max(dd.dT / d.limT, dd.dL / d.limL) : 0) };
}

// wind / earthquake (frame.lateral, engine/lateral.js): floor forces as load cases of the 3D frame and the combinations.
// Seismic weight per floor = the floor's load groups except live load (beams, slabs, walls, point loads incl. those straight
// on its columns) without columns of the floor above standing on its beams (counted on their own floor) + half the columns
// below and above it. Needs the 3D frame (frame.analysis "envelope").
function lateralLoads(frame, g) {
  const L = frame.lateral, wOn = !!L?.wind?.on, eOn = !!L?.seismic?.on;
  if (!wOn && !eOn) return null;
  const n = frame.floors.length, colW = (k) => g.cols.filter((c) => c.floor === k).reduce((s, c) => s + (c.W ?? 0), 0);
  const weights = g.an.map((an, k) => Object.entries(an.groups ?? {}).reduce((s, [gk, v]) => s + (gk === "LL" ? 0 : v), 0)
    - an.lines.reduce((s, ln) => s + (ln.extra ?? []).filter((e) => String(e.from ?? "").startsWith("เสา")).reduce((t, e) => t + e.P, 0), 0)
    + colW(k) / 2 + (k + 1 < n ? colW(k + 1) / 2 : 0));
  const wind = wOn ? windForces(frame) : null, seismic = eOn ? seismicForces(frame, weights) : null, cases = [];
  if (wind) cases.push({ key: "Wx", F: wind.x.floors.map((f) => [f.F, 0]) }, { key: "Wy", F: wind.y.floors.map((f) => [0, f.F]) });
  if (seismic) cases.push({ key: "Ex", F: seismic.floors.map((f) => [f.F, 0]) }, { key: "Ey", F: seismic.floors.map((f) => [0, f.F]) });
  return { wind, seismic, weights, cases, combos: expandCombos(frame) };
}
// storey drift of the unfactored lateral cases: wind ≤ h/400, earthquake Cd·δ/I ≤ 0.02·h
function lateralChecks(frame, lat, f3) {
  const Z = levels(frame), rows = [];
  for (const [key, d] of Object.entries(f3.drifts ?? {})) d.forEach((r) => {
    const k = Z.findIndex((z) => Math.abs(z - r.z) < 1e-6), h = Z[k] - (k ? Z[k - 1] : 0), wind = key[0] === "W";
    const s = lat.seismic, dd = wind ? r.dd : (s.Cd * r.dd) / s.I, lim = wind ? h / 400 : 0.02 * h;
    rows.push({ key, floor: k, h, d: r.d, dd, lim, ok: dd <= lim + 1e-9 });
  });
  return { ...lat, drift: rows, ok: rows.every((r) => r.ok) };
}

// frame.analysis: "envelope" (default) = design forces are the larger of the continuous beams and the 3D rigid-joint frame
// (gravity, P-Delta); "continuous" = continuous beams only (as before 2026-11-02)
export function analyzeFrame(frame) { frame = lawFrame(frame);
  const { beamTypes, mat } = frame, envelope = (frame.analysis ?? "envelope") === "envelope";
  let g, stacks, f3 = null, minTypes = null, lat = null, stability = null, f3fail = null;
  for (let it = 0; it < 4; it++) {
    g = gravity(frame, minTypes);
    stacks = designColumns(frame, g.cols);
    if (!envelope) {
      if (frame.lateral?.wind?.on || frame.lateral?.seismic?.on) g.warnings.push("เปิดแรงลม / แผ่นดินไหวไว้ แต่วิธีวิเคราะห์เป็น \"คานต่อเนื่อง\" — แรงด้านข้างไม่ได้ถูกวิเคราะห์ ให้ตั้งแรงที่ใช้ออกแบบเป็นค่ามากสุดของสองวิธี (ขั้น 6)");
      break;
    }
    lat = lateralLoads(frame, g);
    f3 = frame3dModel(frame, { floors: g.an, columns: g.cols }, lat ? { lateral: { cases: lat.cases, combos: lat.combos } } : {});
    if (f3.error) { g.warnings.push(`โครง 3 มิติ: ${f3.error} — ใช้ผลคานต่อเนื่อง`); f3fail = f3.error; f3 = null; break; }
    // beam types: each drawn (auto) beam must pass with the envelope forces on all its spans
    const next = g.an.map(() => ({}));
    let changed = false;
    g.an.forEach((an, k) => {
      for (const sp of an.spans) {
        const fr = f3.spans.find((x) => x.floor === k && x.id === sp.id);
        sp.f3 = fr ?? null;
        // shear: at d from the supports where the rule allows it (vAtD / Vd), the largest of the methods
        sp.envF = { Mpos: Math.max(sp.Mpos, fr?.Mpos ?? 0), Mneg: Math.max(sp.Mneg, fr?.Mneg ?? 0), V: Math.max(vAtD(sp, sp.type.h, mat), fr?.Vd ?? fr?.V ?? 0), Mt: Math.max(sp.Mt ?? 0, fr?.T ?? 0), MtEq: sp.MtEq ?? sp.Mt ?? 0 }; // MtEq: equilibrium torsion (continuous model, cantilever slabs) — the rest may be compatibility torsion
        // load combinations with wind / earthquake: the largest of every combination, with the name of the one that governs
        sp.gov = {};
        for (const cb of f3.combos ?? []) {
          const c = cb.spans.find((x) => x.floor === k && x.id === sp.id);
          if (!c) continue;
          for (const [key, v] of [["Mpos", c.Mpos], ["Mneg", c.Mneg], ["V", c.Vd ?? c.V], ["Mt", c.T]]) if (v > sp.envF[key] + 1e-6) { sp.envF[key] = v; sp.gov[key] = cb.name; }
        }
      }
      const order = autoOrder(beamTypes, tWeight); // hand-made types (t.manual) only where the user put them
      frame.floors[k].beams.forEach((b, m) => {
        if (b.type != null) return;
        const sps = an.spans.filter((sp) => (sp.members ?? [sp.member]).includes(m));
        if (!sps.length) return;
        const cur = sps[0].typeIdx, ok = (t) => sps.every((sp) => checkEnv(t, robustSpan({ ...sp, ...sp.envF, vDone: true }), mat).ok); // choice with the 1e-9 margin
        if (ok(beamTypes[cur])) { if (minTypes?.[k]?.[m] != null) next[k][m] = minTypes[k][m]; return; }
        const pick = order.find((o) => tWeight(o.t) > tWeight(beamTypes[cur]) && ok(o.t));
        if (!pick) return; // nothing heavier passes: keep the type, the span shows NG with its reason
        next[k][m] = pick.i; changed = true;
      });
    });
    minTypes = next;
    if (!changed) break;
  }
  // final checks of every span with its design forces (envelope when the frame ran)
  for (const an of g.an) {
    for (const sp of an.spans) {
      const F = sp.envF ?? { Mpos: sp.Mpos, Mneg: sp.Mneg, V: vAtD(sp, cutType(sp.type, sp.hCut).h, mat), Mt: sp.Mt ?? 0, MtEq: sp.MtEq ?? sp.Mt ?? 0 };
      sp.cont = { Mpos: sp.Mpos, Mneg: sp.Mneg, V: sp.V, Mt: sp.Mt ?? 0 };
      sp.Vmax = Math.max(sp.V, sp.f3?.V ?? 0); // largest shear (the design value F.V may be the one at d)
      const vc = vAtD(sp, cutType(sp.type, sp.hCut).h, mat), src = (k) => (sp.gov?.[k] ? "LAT" : F[k] > (k === "V" ? vc : sp[k]) + 1e-6 ? "3D" : "ต่อเนื่อง"); // LAT = a combination with wind / earthquake governs
      sp.src = { Mpos: src("Mpos"), Mneg: src("Mneg"), V: src("V") };
      Object.assign(sp, F, { vDone: true, vAtD: F.V < sp.Vmax - 1e-6 });
      sp.check = checkEnv(sp.type, sp, mat);
      // near a limit (user 2026-11-05): passes with the full-precision forces but not with them × (1 + 1e-6) → flagged, the result is not changed
      if (sp.check.ok && !checkEnv(sp.type, robustSpan(sp, 1 + 1e-6), mat).ok) { sp.nearLimit = true; sp.check.nearLimit = true; }
      // bar cut-offs and development (audit F4): lengths of the extra bars from the envelope, NG on the minimum continuous steel
      const cut = cutoffs(sp, an.lines.find((l) => l.id === sp.line), cutType(sp.type, sp.hCut), mat, F, sp.check);
      if (cut) { sp.cut = cut; sp.check.cut = cut; if (!cut.ok) sp.check.ok = false; if (cut.topFull && !sp.topFull) sp.topFull = { bars: [sp.type.top, sp.type.topX].filter(Boolean).join(" + "), cut: true }; }
      sp.ok = sp.check.ok;
    }
    an.ok = an.spans.every((x) => x.ok) && !an.lines.some((l) => l.error);
    // a beam with a type fixed by hand / locked that fails: the lightest type passing all its spans with these forces (offered as a one-click
    // change, never applied by itself — user 2026-11-19; the forces carry the current type's self weight, the next analysis confirms it)
    an.suggest = {};
    { const k = g.an.indexOf(an), byW = beamTypes.map((t, i) => ({ t, i })).sort((x, y) => tWeight(x.t) - tWeight(y.t) || x.i - y.i);
      (frame.floors[k]?.beams ?? []).forEach((b, m) => {
        if (b.type == null) return;
        const sps = an.spans.filter((sp) => (sp.members ?? [sp.member]).includes(m));
        if (!sps.length || sps.every((sp) => sp.ok)) return;
        const pick = byW.find(({ t }) => sps.every((sp) => checkEnv(t, sp, mat).ok));
        if (pick && pick.i !== b.type) an.suggest[m] = pick.i;
      }); }
    const near = an.spans.filter((x) => x.nearLimit); if (near.length) g.warnings.push(`${frame.floors[g.an.indexOf(an)]?.name ?? ""}: ช่วงคานผ่านแบบเฉียดขีดจำกัด (ห่างไม่ถึง 1 ส่วนในล้าน) ${near.length} ช่วง — ${near.slice(0, 6).map((x) => `${x.id} ${x.typeName ?? ""}`).join(", ")}${near.length > 6 ? " …" : ""}: ผลอาจพลิกได้จากการปัดเศษของเครื่องคำนวณ ควรใช้ type ที่ใหญ่ขึ้นหนึ่งขั้น`);
  }
  // columns, frame.colMethod:
  //   "axial" (default, as the reference sheets / usual practice): accumulated axial load + minimum eccentricity only;
  //           the 3D-frame forces are kept on c.f3 for information (lateral combinations, when on, are still checked)
  //   "frame": axial load = larger of the accumulated reactions and the frame; moments from the frame (both axes)
  const colFrame = frame.colMethod === "frame";
  if (f3) {
    for (const c of g.cols) {
      const fc = f3.columns.find((x) => x.floor === c.floor && x.ci === c.i);
      c.f3 = fc ?? null; c.Pd = colFrame ? Math.max(c.Pbot, fc?.N ?? 0) : c.Pbot; c.M3 = colFrame ? { Mx: fc?.Mx ?? 0, My: fc?.My ?? 0 } : {};
      if (fc && fc.N < -10) g.warnings.push(`เสา ${c.stack} (${frame.floors[c.floor].name}) รับแรงดึง ${Math.round(-fc.N).toLocaleString()} กก. ในโครง 3 มิติ (D+L) — ปลายคานยกหัวเสา: ต่อทาบเหล็กเสา/ยึดคานให้รับแรงดึง`);
      c.combos = (f3.combos ?? []).filter((cb) => cb.W || cb.E || cb.Wx || cb.Wy || cb.Ex || cb.Ey).map((cb) => ({ name: cb.name, ...cb.columns.find((x) => x.floor === c.floor && x.ci === c.i) }));
    }
    // slenderness at ONE place (engine/colStability.js): storey stability index Q, k per direction, R → tiedColumn once
    const ctxRes = { floors: g.an, columns: g.cols };
    try { stability = storeyStability(frame, ctxRes); } catch (err) { stability = null; g.warnings.push(`ตรวจเสถียรภาพชั้นไม่ได้: ${err.message} — ใช้เกณฑ์ความชะลูดเดิม`); }
    if (stability) {
      for (const c of g.cols) STAB.set(c, { res: ctxRes, stab: stability });
      // sway storeys: the R of column.js covers the sway effect, so the column moments it reduces must be FIRST-order (the 3D moments
      // above include P-Delta) — no double counting; non-sway storeys keep the P-Delta moments (R there is the member effect only)
      const swayFl = new Set(stability.storeys.filter((s) => s.sway).map((s) => s.floor));
      if (swayFl.size && g.cols.some((c) => swayFl.has(c.floor) && (colFrame || c.combos?.length))) {
        const f1 = frame3dModel(frame, ctxRes, { pDelta: false, ...(lat ? { lateral: { cases: lat.cases, combos: lat.combos } } : {}) });
        if (!f1.error) for (const c of g.cols) {
          if (!swayFl.has(c.floor)) continue;
          const fc = f1.columns.find((x) => x.floor === c.floor && x.ci === c.i);
          if (colFrame && fc) c.M3 = { Mx: fc.Mx, My: fc.My, firstOrder: true };
          if (c.combos?.length) c.combos = (f1.combos ?? []).filter((cb) => cb.W || cb.E || cb.Wx || cb.Wy || cb.Ex || cb.Ey).map((cb) => ({ name: cb.name, ...cb.columns.find((x) => x.floor === c.floor && x.ci === c.i), firstOrder: true }));
        }
      }
      // live-load patterns (frame method): consistent (N, Mx, My) per pattern, first order
      if (colFrame) { try { const ps = columnPatternSets(f3); for (const c of g.cols) c.sets = ps.get(`${c.floor}|${c.i}`) ?? null; } catch (err) { g.warnings.push(`pattern น้ำหนักจรของเสา: ${err.message}`); } }
      if (frame.colSlender === "wsd") { for (const s of stability.storeys) if (s.sway) g.warnings.push(`${s.name}: ดัชนีเสถียรภาพ Q = ${s.Q.toFixed(3)} > 0.05 — ชั้นเซได้ตาม ACI แต่ตั้งค่าความชะลูดเสาแบบ Excel / ว.ส.ท. (Lu/B ≤ 15 = เสาสั้น) ไว้ — วิศวกรยืนยันว่าอาคารมีส่วนยึดด้านข้างพอ`); }
      else for (const s of stability.storeys) if (s.sway) g.warnings.push(`${s.name}: ดัชนีเสถียรภาพ Q = ${s.Q.toFixed(3)} > 0.05 (${s.combo}) — ชั้นเซได้ (sway): เสาลดกำลังด้วย R ตามความยาวประสิทธิผล k·Lu (วิธี UNVERIFIED)`);
    }
    stacks = designColumns(frame, g.cols);
  }
  const base = (c, list = f3?.base) => list?.find((b) => near(b.p, c.p));
  let footings = g.cols.filter((c) => c.floor === 0).map((c) => {
    const b = base(c), P = Math.max(c.Pbot, b?.R[2] ?? 0), Mx = Math.abs(b?.R[3] ?? 0), My = Math.abs(b?.R[4] ?? 0);
    const ft = frame.footTypes?.[frame.footPick?.[c.stack]], fo = { ...(frame.footing ?? DEFAULT_FOOTING), soil: frame.soil, utilMax: frame.footUtil, ...(frame.pileLoads ? { pileLoads: frame.pileLoads } : {}), ...(ft ? { fixed: ft } : frame.footTypes?.length ? { types: frame.footTypes } : {}) }, grav = { p: c.p, stack: c.stack, P, Mx, My, combo: "D+L", ...designFooting(P, c.lv, mat, fo, Mx, My) };
    const lc = (f3?.combos ?? []).filter((cb) => cb.Wx || cb.Wy || cb.Ex || cb.Ey).map((cb) => ({ name: cb.name, R: base(c, cb.base)?.R })).filter((x) => x.R);
    if (!lc.length) return grav;
    // lateral combinations: the one with the largest axial load and the ones with the largest base moments are designed too
    const pick = [...new Set([lc.reduce((a, x) => (x.R[2] > a.R[2] ? x : a)), lc.reduce((a, x) => (Math.abs(x.R[3]) > Math.abs(a.R[3]) ? x : a)), lc.reduce((a, x) => (Math.abs(x.R[4]) > Math.abs(a.R[4]) ? x : a))])];
    const minP = Math.min(...lc.map((x) => x.R[2]));
    let worst = grav;
    for (const x of pick) {
      const r = { p: c.p, stack: c.stack, P: Math.max(x.R[2], 0), Mx: Math.abs(x.R[3]), My: Math.abs(x.R[4]), combo: x.name, ...designFooting(Math.max(x.R[2], 1), c.lv, mat, fo, Math.abs(x.R[3]), Math.abs(x.R[4])) };
      if ((worst.ok && !r.ok) || (r.ok === worst.ok && (r.util ?? 0) > (worst.util ?? 0))) worst = r;
    }
    if (minP < 0) g.warnings.push(`ฐานราก ${c.stack}: แรงถอน ${Math.round(-minP)} กก. (ชุด ${lc.find((x) => x.R[2] === minP).name}) — ตรวจแรงถอนเข็ม`);
    return { ...worst, minP };
  });
  // spread footings that overlap / sit too close (user 2026-11-04: "ออกแบบให้ฐานรากไม่ซ้อนกัน … อันเล็กเป็นสี่เหลี่ยมผืนผ้า"):
  // the lighter one (then the other) becomes a rectangle — short side across the clash, sized to keep 0.10 m clear, the long side
  // grown in 0.10 m steps until every check passes again (designSpread with a fixed size). Pile caps are left as they are.
  {
    const gapMin = 0.1, foS = { ...(frame.footing ?? DEFAULT_FOOTING), soil: frame.soil, utilMax: frame.footUtil };
    const gapOf = (a, b) => { const gx = Math.abs(a.p[0] - b.p[0]) - (a.r.Bx + b.r.Bx) / 2, gy = Math.abs(a.p[1] - b.p[1]) - (a.r.By + b.r.By) / 2; return { gap: Math.max(gx, gy), ax: gx >= gy ? 0 : 1 }; };
    const clear = (f, i) => footings.every((g, j) => j === i || !g.r?.Bx || gapOf(f, g).gap >= gapMin - 1e-9);
    // squeeze footing i along axis ax so it clears EVERY footing it clashes with along that axis (both sides — a column between two close
    // neighbours, user 2026-11-24 "ทำไมฐานรากยังซ้อนกัน"), then lengthen the other side until every check passes; the thickness may grow
    // (tt.growT) because a narrow strip cantilevers further than the type's square
    const reshape = (i, ax) => {
      const f = footings[i]; if (f.kind !== "spread" || !f.inp) return false;
      let Lmax = Infinity;
      footings.forEach((g, j) => { if (j === i || !g.r?.Bx) return; const o = gapOf(f, g); if (o.gap >= gapMin - 1e-9 || o.ax !== ax) return;
        const half = ax ? g.r.By / 2 : g.r.Bx / 2; Lmax = Math.min(Lmax, 2 * (Math.abs(f.p[ax] - g.p[ax]) - half - gapMin)); });
      if (!Number.isFinite(Lmax)) return false;
      Lmax = Math.floor(Lmax * 10 + 1e-9) / 10;
      const pierDim = (ax ? f.inp.by : f.inp.bx) + 0.2; if (Lmax < pierDim) return false;
      const A = f.r.Bx * f.r.By, w0 = Math.max(ax ? f.r.Bx : f.r.By, Math.ceil((A / Lmax) * 10 - 1e-9) / 10);
      for (let w = w0; w <= w0 + 2.0 + 1e-9; w = Math.round((w + 0.1) * 10) / 10) {
        const Bx = ax ? w : Lmax, By = ax ? Lmax : w;
        if (Math.max(Bx, By) / Math.min(Bx, By) > 3) break; // a strip, not a footing any more
        const tt = { name: f.type, t: f.inp.t, Df: f.inp.Df, bar: f.inp.longBar, barS: f.inp.shortBar, s: f.inp.sLong, sS: f.inp.sShort, Bx, By, growT: true };
        const r = designSpread(tt, f.inp.P, { Bx: f.inp.bx * 100, By: f.inp.by * 100, mainBar: f.inp.dowelBar, n: f.inp.dowelN }, mat, foS, f.inp.Mx ?? 0, f.inp.My ?? 0);
        const cand = { ...f, ...r, p: f.p, stack: f.stack, P: f.P, Mx: f.Mx, My: f.My, combo: f.combo, minP: f.minP, reshaped: true, type: null, typeFrom: f.type ?? null }; // not the type's size any more → its own mark on the plan
        if (!r.ok) continue;
        if (clear(cand, i)) { footings[i] = cand; return true; }
        // passes but still too close to a neighbour on the OTHER side: a wider strip only makes it worse there
        const other = footings.some((g, j) => j !== i && g.r?.Bx && gapOf(cand, g).gap < gapMin - 1e-9 && gapOf(cand, g).ax !== ax);
        if (other) break;
      }
      return false;
    };
    for (let pass = 0; pass < 4; pass++) {
      let moved = false;
      for (let i = 0; i < footings.length; i++) for (let j = i + 1; j < footings.length; j++) {
        const a = footings[i], b = footings[j]; if (!a.r?.Bx || !b.r?.Bx) continue;
        const { gap, ax } = gapOf(a, b); if (gap >= gapMin - 1e-9) continue;
        const [lo, hi] = (a.P ?? 0) <= (b.P ?? 0) ? [i, j] : [j, i];
        if (reshape(lo, ax) || reshape(hi, ax)) moved = true;
      }
      if (!moved) break;
    }
    const nRe = footings.filter((f) => f.reshaped).length;
    if (nRe) g.warnings.push(`ฐานแผ่ ${nRe} ฐานปรับเป็นสี่เหลี่ยมผืนผ้าอัตโนมัติ เพราะชิด/ซ้อนกับฐานข้างเคียง (เว้นระยะ ≥ ${gapMin.toFixed(2)} ม.) — ดูแปลนฐานราก`);
  }
  let cfNote = null;
  // COMBINED FOOTINGS (2026-11-24, user "ทำเลย" after "ทำไมฐานรากยังซ้อนกัน"): two spread footings still closer than 0.10 m after the reshape
  // → one rectangular footing under both columns (engine/combinedFooting.js), when they stand on one line (≤ 0.15 m off) and the result clears
  // every other footing; frame.combineFootings === false keeps them separate (flagged). Both column entries carry the same design:
  // kind "combined", combined = the design, center = the rectangle's centre, dup = the second entry (drawn / counted once).
  {
    const gapMin = 0.1, rectOf = (f) => ({ c: f.center ?? f.p, Bx: f.r?.Bx ?? 0, By: f.r?.By ?? 0 });
    const gapR = (a, b) => { const A = rectOf(a), B = rectOf(b); return Math.max(Math.abs(A.c[0] - B.c[0]) - (A.Bx + B.Bx) / 2, Math.abs(A.c[1] - B.c[1]) - (A.By + B.By) / 2); };
    const foS = { soil: frame.soil, utilMax: frame.footUtil };
    let made = 0;
    for (let i = 0; i < footings.length && frame.combineFootings !== false; i++) for (let j = i + 1; j < footings.length; j++) {
      const a = footings[i], b = footings[j];
      if (a.kind !== "spread" || b.kind !== "spread" || !a.inp || !b.inp || a.combined || b.combined) continue;
      if (gapR(a, b) >= gapMin - 1e-9) continue;
      const ax = Math.abs(a.p[0] - b.p[0]) >= Math.abs(a.p[1] - b.p[1]) ? 0 : 1, ay = 1 - ax, across = (a.p[ay] + b.p[ay]) / 2;
      // design free first; a footing it then hits along the line limits that end (lo / hi) and the design is redone (≤ 4 tries);
      // a footing hit from the side cannot be cleared by shortening → keep them separate
      const col = (f) => ({ p: f.p, P: f.P ?? f.inp.P, Mx: f.Mx ?? 0, My: f.My ?? 0, bx: f.inp.bx, by: f.inp.by, stack: f.stack, dowelBar: f.inp.dowelBar, dowelN: f.inp.dowelN });
      const entry = (f, dup, C) => ({ ...f, kind: "combined", pile: "ฐานร่วม", n: 0, ok: C.ok, util: C.util, combined: C, center: C.center, dup, type: null, typeFrom: f.type ?? null, reshaped: false,
        r: { Bx: C.Bx, By: C.By, piles: [], longText: cfBarText(C.bot, C.barL), shortText: cfBarText(C.trans[0], C.barT), topText: cfBarText(C.top, C.barL) },
        inp: { ...f.inp, t: C.t, Df: C.Df, Bx: C.Bx, By: C.By }, clash: undefined });
      let lo = null, hi = null, wMax = null, cand = null, why = "", mid = (a.p[ax] + b.p[ax]) / 2;
      for (let tries = 0; tries < 4; tries++) {
        const C = combinedFooting([col(a), col(b)], { mat, qa: foS.soil?.qa ?? 10000, gamma: foS.soil?.gamma ?? 1800, Df: Math.max(a.inp.Df ?? 1.2, b.inp.Df ?? 1.2), utilMax: foS.utilMax ?? 1, lo, hi, wMax, tMin: spreadTMin(mat) });
        if (!C || !C.ok || !C.center) { why = C?.error ?? "ไม่อยู่ในแนวเดียวกัน"; break; }
        const c0 = [entry(a, false, C), entry(b, true, C)];
        const hits = footings.filter((g, k) => k !== i && k !== j && g.r?.Bx && !g.dup && gapR(c0[0], g) < gapMin - 1e-9);
        if (!hits.length) { cand = c0; break; }
        let side = false;
        for (const g of hits) { const R = rectOf(g), half = ax ? R.By / 2 : R.Bx / 2, gx = Math.abs(R.c[ay] - C.center[ay]) - ((ax ? R.Bx : R.By) + (ax ? C.Bx : C.By)) / 2;
          // beside the footing (it overlaps along the line): the width across is limited to clear it, and the footing grows longer instead
          const along = Math.abs(R.c[ax] - C.center[ax]) - ((ax ? R.By : R.Bx) + (ax ? C.By : C.Bx)) / 2;
          if (along < gapMin - 1e-9) { const room = 2 * (Math.abs(R.c[ay] - across) - (ax ? R.Bx : R.By) / 2 - gapMin); if (room <= 0) side = true; else wMax = Math.min(wMax ?? Infinity, Math.floor(room * 20 + 1e-9) / 20); void gx; continue; }
          if (R.c[ax] < mid) lo = Math.max(lo ?? -Infinity, R.c[ax] + half + gapMin); else hi = Math.min(hi ?? Infinity, R.c[ax] - half - gapMin); }
        if (side) { why = "ชิดฐานอื่นด้านข้าง"; break; }
        why = "ฐานข้างเคียงไม่เหลือที่พอ";
      }
      if (!cand) { g.warnings.push(`ฐานรากร่วม ${a.stack} + ${b.stack}: ทำไม่ได้ (${why}) — คงเป็นฐานแยกที่ชิดกัน`); continue; }
      footings[i] = cand[0]; footings[j] = cand[1]; made++;
    }
    if (made) cfNote = `ฐานแผ่ที่ชิด/ซ้อนกัน ${made} คู่ ออกแบบเป็นฐานรากร่วมอัตโนมัติ (ปิดได้ที่ขั้นฐานราก)`;
  }
  // footings overlapping or too close (user 2026-11-04: "ฐานรากเดี่ยวไม่ค่อยติดหรือซ้อนกัน"): clear gap between plan rectangles
  // < 0.10 m (room for the formwork / excavation) → combined footing or resize; each pair flagged on the footing plan (f.clash)
  const gapMin = 0.1, clash = [];
  for (let i = 0; i < footings.length; i++) for (let j = i + 1; j < footings.length; j++) {
    const a = footings[i], b = footings[j]; if (!a.r?.Bx || !b.r?.Bx || (a.combined && a.combined === b.combined)) continue;
    const ca = a.center ?? a.p, cb = b.center ?? b.p;
    const gx = Math.abs(ca[0] - cb[0]) - (a.r.Bx + b.r.Bx) / 2, gy = Math.abs(ca[1] - cb[1]) - (a.r.By + b.r.By) / 2, gap = Math.max(gx, gy);
    if (gap < gapMin - 1e-6) { clash.push(`(${a.p[0].toFixed(2)}, ${a.p[1].toFixed(2)})–(${b.p[0].toFixed(2)}, ${b.p[1].toFixed(2)}) ${gap < 0 ? `ซ้อนกัน ${(-gap).toFixed(2)}` : `ห่าง ${gap.toFixed(2)}`} ม.`); (a.clash ??= []).push(j); (b.clash ??= []).push(i); }
  }
  if (clash.length) g.warnings.push(`ฐานรากซ้อน/ชิดกันเกินไป ${clash.length} คู่ (ระยะห่างน้อยกว่า ${gapMin.toFixed(2)} ม.): ${clash.slice(0, 3).join(" · ")}${clash.length > 3 ? " …" : ""} — ใช้ฐานรากร่วม หรือปรับขนาด / ตำแหน่งฐาน`);
  const lateral = lat && f3?.combos ? lateralChecks(frame, lat, f3) : null;
  // "beam end lifted" (floor.js, continuous model: pinned joints) checked in the 3D frame (user 2026-11-20): when every column under that
  // point is still in compression in the monolithic frame (D + L), the end is not pulled up for real — the warning becomes a note (anchor
  // the short span's top bars into the column); still in tension → the warning stays. Continuous mode: one gravity 3D solve just for this.
  const notes = cfNote ? [cfNote] : [];
  const upl = g.an.flatMap((an, k) => (an.lines ?? []).flatMap((ln) => (ln.uplift ?? []).map((u) => ({ k, ln, u }))));
  if (upl.length) {
    let m3 = f3;
    if (!m3) { try { m3 = frame3dModel(frame, { floors: g.an, columns: g.cols }, {}); if (m3.error) m3 = null; } catch { m3 = null; } }
    if (m3) for (const { k, ln, u } of upl) {
      const at = (q) => Math.hypot(q[0] - u.p[0], q[1] - u.p[1]) < 0.01, cs = g.cols.filter((c) => c.floor <= k && at(frame.floors[c.floor].columns[c.i]));
      const ns = cs.map((c) => m3.columns.find((x) => x.floor === c.floor && x.ci === c.i)?.N).filter(Number.isFinite);
      if (!cs.some((c) => c.floor === k) || ns.length !== cs.length || !(Math.min(...ns) > 10)) continue;
      const xy = `(${u.p[0].toFixed(2)}, ${u.p[1].toFixed(2)})`, head = `${frame.floors[k].name}: แนวคาน ${ln.id + 1} ที่ ${xy}: ปลายคานถูกยก`;
      const i = g.warnings.findIndex((w) => w.startsWith(head)); if (i < 0) continue;
      g.warnings.splice(i, 1); u.real = false; u.N3 = Math.min(...ns);
      const fw = g.an[k].warnings, j = fw.findIndex((w) => w.startsWith(`แนวคาน ${ln.id + 1} ที่ ${xy}: ปลายคานถูกยก`));
      const note = `แนวคาน ${ln.id + 1} ที่ ${xy}: แบบคานต่อเนื่อง (จุดต่อเป็นหมุด) ให้ปลายคานยก ${Math.round(-u.R).toLocaleString()} กก. แต่ในโครง 3 มิติ เสาตรงนี้ยังรับแรงอัด ${Math.round(u.N3).toLocaleString()} กก. — ไม่ถอนจริง · ให้เหล็กบนของช่วงสั้นต่อเนื่องจากช่วงยาวและงอขอยึดเข้าเสา`;
      if (j >= 0) fw[j] = `หมายเหตุ: ${note}`; // the floor's list (report appendix) says it as a note too
      notes.push(`${frame.floors[k].name}: ${note}`);
    }
  }
  // information only, not a problem to fix (user 2026-12-02 "อันไหนที่แจ้งให้ทราบ ทำไมต้องขึ้นสีแดง") → notes (grey): the storey stability index (the
  // columns are already reduced for it; a failing column has its own warning) and a beam corner without a column when the 3D frame (rigid corner)
  // takes part in the design
  const info = (w) => /ดัชนีเสถียรภาพ Q/.test(w) || (f3 && /มุมคานไม่มีเสา/.test(w));
  for (let i = g.warnings.length - 1; i >= 0; i--) if (info(g.warnings[i])) { const w = g.warnings.splice(i, 1)[0]; if (!notes.includes(w)) notes.unshift(w); }
  if (f3) for (const an of g.an) an.warnings = (an.warnings ?? []).map((w) => (/^มุมคานไม่มีเสา/.test(w) ? `หมายเหตุ: ${w}` : w));
  // beams of different depth meeting at a column with level tops (2026-11-20): with lateral loads the deep beam's bottom bars must develop
  // fy at the face (ACI 318-11 12.11.2) — a hook that does not fit in the column is a real problem (engine/levelDetail.js depthJoints)
  const depthJ = depthJoints(frame, { floors: g.an, columns: g.cols, lateral });
  for (const r of levelJoints(frame, { floors: g.an, columns: g.cols })) if (!r.lapOk) g.warnings.push(`${r.floorName}: คานต่างระดับที่ (${r.p[0].toFixed(2)}, ${r.p[1].toFixed(2)}) ต่าง ${Math.round(r.dz * 100)} ซม. — เหล็กบนที่ระดับคานตัวต่ำทาบกับเหล็กบนคานตัวสูงแบบไม่สัมผัส ต้องห่างกัน ≤ 15 ซม. และ ≤ ระยะทาบ/5 (ACI 318-11 12.14.2.3): ลดความต่างระดับ`);
  for (const r of depthJ) if (!r.jointOk) g.warnings.push(`${r.floorName}: คานลึกต่างกันที่เสา (${r.p[0].toFixed(2)}, ${r.p[1].toFixed(2)}) ${r.deep?.name}/${r.sh?.name} — มีแรงด้านข้าง เหล็กล่าง ${r.deep?.name} ต้องงอขอยึดในเสา ldh ${r.hook?.ldh ?? "-"} > ${r.hook?.avail ?? 0} ซม. (ACI 318-11 12.11.2): ขยายเสาตามแนวคาน หรือใช้เหล็กล่างเล็กลง`);
  // columns standing on a beam (2026-11-21): width / bars inside the beam cage, anchorage of the column bars in the beam, bearing, carrying
  // span (engine/plantedCol.js) — the point load itself is already in the beam design
  const planted = plantedColumns(frame, { floors: g.an, columns: g.cols });
  for (const r of planted) if (!r.ok) g.warnings.push(`เสาตั้งบนคาน ${r.stack} (${r.floorName}) บน${r.hostName}${r.beamName ? ` คาน ${r.beamName}` : ""}: ${r.why.join(" · ")}`);
  // a type whose bars cannot be read would be checked with no steel at all: say so instead of a silent NG
  for (const t of beamTypes) for (const k of ["top", "bot", "topX", "botX"]) if (t[k] && !parseBars(t[k])) g.warnings.push(`Type คาน ${t.name}: อ่านเหล็ก "${t[k]}" ไม่ได้ (ใช้รูปแบบ เช่น 2-DB12, 3-RB9) — คิดเป็นไม่มีเหล็ก`);
  // results that are NOT complete (2026-12-02, user's file: a floating landing beam made the 3D frame unstable → the app showed every member
  // passing on the continuous model alone, and the landing load was dropped): StatusSummary marks them INCOMPLETE, the status bar says so
  const incomplete = [...(f3fail ? [`โครง 3 มิติคำนวณไม่ได้ (${f3fail}) — ผลออกแบบยังไม่รวมแรงจากโครง 3 มิติ`] : []),
    ...g.an.flatMap((an, k) => (an.warnings ?? []).filter((w) => /ไม่ได้ส่งลงเสา|ไม่ได้เข้าโครงสร้าง/.test(w)).map((w) => `${frame.floors[k]?.name ?? k}: ${w.split(" · ")[0]}`))];
  return { incomplete, floors: g.an, columns: g.cols, stacks, footings, frame3d: f3, lateral, depthJoints: depthJ, planted, stability: stability ? { storeys: stability.storeys } : null, analysis: f3 ? "envelope" : "continuous", notes, warnings: [...new Set(g.warnings)],
    ok: g.an.every((a) => a.ok) && stacks.every((s) => s.ok) && footings.every((f) => f.ok) && (!lateral || lateral.ok) && planted.every((r) => r.ok) };
}
