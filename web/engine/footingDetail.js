// Footing details (plan + section, 1:25) as primitives for the SVG (src/stairSvg.js) and the DXF (src/beamDetailDxf.js emitModel). Units METRES, plan
// centre at x = 0. Bar positions follow engine/footing.js: "long" bars run along X (spaced across By, bottom layer), "short" bars along Y above
// them. Drawing only — nothing here changes a check.
import { BARS } from "./tables.js";
import { PILES } from "./footing.js";
import { faceBars } from "./floor.js";
import { dimItem, dimBox } from "./dimParts.js";

const BD = (bar, def = 0.012) => (BARS[bar]?.d ?? def * 100) / 100;
const f2 = (v) => Number(v).toFixed(2);
const barTxt = (b) => String(b ?? "").replace(/^(RB|DB)\s*/, "$1 ");

// Detail in the user's own drafting style (user 2026-12-24, their new_block.dxf "F1 / CROSS SECTION"): PLAN on top (outline, half / overall
// chains with centre lines, perimeter tie as a double line, the hooked bar ends as dots round it, pier cage), mark bubble + "CROSS SECTION",
// SECTION (bars drawn at their real thickness with rounded bends, sand / earth hatches, "+0.00 ม." / "ระดับดินเดิม", 45° leaders to the left)
// and the pile / soil / cover notes under it. One-pile caps คว่ำ: the pile runs 0.20 m into the cap, the mat (เหล็กตะแกรง) sits on the pile head
// and the basket (เหล็กตะกร้อ) covers it, as on that sheet; every other footing keeps its mat at the cover — where the design puts it.
// Every item carries `dl` = the user's layer (Layer1 red, Layer2 yellow, Layer3 green, Layer7 grey, สัญลักษณ์, TEXT), colours by layer.
const USER_LAYER = { "C-CONC": "Layer1", "C-STIRRUP": "Layer2", "C-BAR": "Layer3", "C-BAR-EXTRA": "Layer3", "C-DIM": "Layer1", "C-TEXT": "สัญลักษณ์", "C-TITLE": "สัญลักษณ์", "C-HATCH": "Layer7", "C-PILE": "Layer7", "C-TAG": "TEXT" };
// bar outline of thickness d along a centre line with bends of radius r (closed polyline, bulges at the bends)
export function barOutline(pts, d, r = 0) {
  const n = pts.length, h = d / 2, L = [], R = [], rr = Math.max(r, h);
  const u = (i) => { const a = pts[i], b = pts[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
  const put = (p, v, b) => { L.push([p[0] - v[1] * h, p[1] + v[0] * h, b]); R.push([p[0] + v[1] * h, p[1] - v[0] * h, b]); };
  put(pts[0], u(0), 0);
  for (let i = 1; i < n - 1; i++) {
    const a = u(i - 1), b = u(i), th = Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]), T = rr * Math.tan(Math.abs(th) / 2), p = pts[i];
    if (Math.abs(th) < 1e-6) continue;
    put([p[0] - a[0] * T, p[1] - a[1] * T], a, Math.tan(th / 4)); put([p[0] + b[0] * T, p[1] + b[1] * T], b, 0);
  }
  put(pts[n - 1], u(n - 2), 0);
  // back along the right side: the bulge belongs to the segment that starts at the vertex → shifted by one and reversed in sign
  const back = R.map((q, i) => [q[0], q[1], i ? -R[i - 1][2] : 0]).reverse();
  return [...L, ...back].map(([x, y, b]) => [x, y, b || 0]);
}
const pileText = (inp, pile, n) => { const b = f2(pile.b), L = inp.pileL ? +Number(inp.pileL).toFixed(2) : null, bored = PILES[pile.name]?.bored;
  return `${bored ? "เสาเข็มเจาะ" : "เสาเข็มตอก"}${/^I/.test(pile.name) ? "รูปตัว I " : ""}ขนาด ${bored || /^SO/.test(pile.name) ? `Ø ${b}` : `${b} x ${b}`}${L ? ` x ${L}` : ""} ม. จำนวน ${n} ต้น`; };

// f = a footing result (res.footings[i]: r, inp, n, pile, kind), o = { mark, lv (column level: Bx, By cm, n, mainBar, tieBar, s),
//   cover (cm, default inp.cover), lean 0.05, sand 0.05, ring "RB 9" }
export function footingDetailModel(f, o = {}) {
  const r = f.r, inp = f.inp; if (!r || !inp) return null;
  const P = [], TH = 0.0383, DH = 0.045;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const ext = (x, y) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); };
  const add = (q, dl) => P.push({ ...q, dl: dl ?? USER_LAYER[q.layer] ?? q.layer });
  const line = (xa, ya, xb, yb, layer = "C-CONC", dl) => { add({ t: "line", x1: xa, y1: ya, x2: xb, y2: yb, layer }, dl); ext(xa, ya); ext(xb, yb); };
  const centre = (xa, ya, xb, yb) => { add({ t: "line", x1: xa, y1: ya, x2: xb, y2: yb, layer: "C-HATCH", dash: true, lt: "CENTER2", lts: 0.1 }); ext(xa, ya); ext(xb, yb); };
  const poly = (pts, layer = "C-CONC", closed = false, dl, o2 = {}) => { add({ t: "poly", pts, layer, closed, ...o2 }, dl); pts.forEach((p) => ext(p[0], p[1])); };
  const rect = (xa, ya, xb, yb, layer = "C-CONC", dl) => poly([[xa, ya], [xb, ya], [xb, yb], [xa, yb]], layer, true, dl);
  const bar = (pts, d, layer = "C-BAR", rad = 0.016, dl, o2 = {}) => poly(barOutline(pts, d, rad), layer, true, dl, { solid: true, ...o2 });
  const rrect = (hx, hy, rad, layer, dl) => { const k = Math.SQRT2 - 1; poly([[-hx + rad, -hy], [hx - rad, -hy, k], [hx, -hy + rad], [hx, hy - rad, k], [hx - rad, hy], [-hx + rad, hy, k], [-hx, hy - rad], [-hx, -hy + rad, k]], layer, true, dl); };
  const dot = (x, y, rr, layer = "C-BAR", o2 = {}) => { add({ t: "disk", x, y, r: Math.max(rr, 0.0045), layer, ...o2 }, "Layer1"); ext(x - rr, y - rr); ext(x + rr, y + rr); };
  const hatch = (xa, ya, xb, yb, pat) => add({ t: "hatch", pts: [[xa, ya], [xb, ya], [xb, yb], [xa, yb]], pat, layer: "C-HATCH" });
  const tw = (s, h) => String(s).length * h * 0.46; let sx0 = Infinity, sx1 = -Infinity; // AngsanaUPC in the DXF; the web font is wider (svgBox)
  const text = (x, y, h, s, layer = "C-TEXT", ha = 0, va = 0) => { add({ t: "text", x, y, h, s, layer, ha, va, rot: 0 }); const w = tw(s, h), xa = ha === 1 ? x - w / 2 : ha === 2 ? x - w : x; ext(xa, y - h * (va === 2 ? 0.8 : 0.3)); ext(xa + w, y + h * 1.2); const v = w * 0.36; sx0 = Math.min(sx0, xa - (ha === 0 ? 0 : v)); sx1 = Math.max(sx1, xa + w + (ha === 2 ? 0 : v)); };
  const dimPush = (q0) => { const q = { ...q0, cd: 1, ce: 8, ct: 3 }; add(q); const [a, b, c2, e] = dimBox(q); ext(a, b); ext(c2, e); };
  const dimH = (xa, xb, yObj, y, label) => dimPush(dimItem(xa, yObj, xb, yObj, y - yObj, label, DH));
  const dimV = (ya, yb, xObj, x, label) => dimPush(dimItem(xObj, ya, xObj, yb, xObj - x, label, DH));
  const chainH = (xs, yObj, y) => { for (let i = 1; i < xs.length; i++) if (xs[i] - xs[i - 1] > 1e-6) dimH(xs[i - 1], xs[i], yObj, y, f2(xs[i] - xs[i - 1])); };
  const chainV = (ys, xObj, x) => { for (let i = 1; i < ys.length; i++) if (ys[i] - ys[i - 1] > 1e-6) dimV(ys[i - 1], ys[i], xObj, x, f2(ys[i] - ys[i - 1])); };
  // leader: arrow at the object → knee → level run to the text (one LEADER entity in the DXF)
  const leader = (pts) => { add({ t: "leader", pts, layer: "C-DIM" }); pts.forEach((p) => ext(p[0], p[1])); };

  // ---- data
  const Bx = r.Bx, By = r.By, t = inp.t ?? 0.4, Df = Math.max(inp.Df ?? 1.2, t), c = (o.cover ?? inp.cover ?? 7.5) / 100;
  const lv = o.lv, bx = inp.bx ?? (lv ? lv.Bx / 100 : 0.2), by = inp.by ?? (lv ? lv.By / 100 : 0.2), round = inp.pier === "circle";
  const dL = BD(inp.longBar), dS = BD(inp.shortBar), nL = r.nLong ?? Math.max(2, Math.floor((By - 2 * c) / (inp.sLong || 0.15)) + 1), nS = r.nShort ?? Math.max(2, Math.floor((Bx - 2 * c) / (inp.sShort || 0.15)) + 1);
  const ccol = (o.coverCol ?? 3) / 100, tieBar = lv?.tieBar ?? "RB 6", dt = BD(tieBar, 0.006), sTie = lv?.s ?? 0.15;
  const nDw = inp.dowelN ?? lv?.n ?? 4, ddw = BD(inp.dowelBar ?? lv?.mainBar ?? "DB 12"), ring = o.ring ?? "RB 9", dr = BD(ring, 0.009);
  const n = f.kind !== "spread" ? f.n ?? 0 : 0, pile = n > 0 ? { name: f.pile, b: PILES[f.pile]?.b ?? 0.2, round: !!PILES[f.pile]?.bored || /^(SO|BP|D)/.test(f.pile ?? "") } : null;
  const piles = pile ? r.piles ?? [[0, 0]] : [], lean = o.lean ?? 0.05, sand = o.sand ?? 0.05, cTxt = String(+c.toFixed(3));
  const basket = !!inp.capTop, emb = basket ? Math.max(0.05, Math.min(0.2, +(t - 0.3).toFixed(3))) : 0.05; // pile length inside the cap
  const at = (s, v) => (basket ? "" : ` @ ${f2(v ?? s)} ม.`), sL = inp.sLong ?? 0, sS = inp.sShort ?? 0;
  // spacing as in the design text (r.longText "5-DB 12 @0.15")
  const spc = (txt, v) => { const m = /@\s*([\d.]+)/.exec(txt ?? ""); return m ? +m[1] : v; };
  const vL = spc(r.longText, sL), vS = spc(r.shortText, sS), same = inp.longBar === inp.shortBar && (basket || (f2(vL) === f2(vS)));
  const both = `${nL}+${nS} ${barTxt(inp.longBar)} มม.${at(vL)}`, tX = `แนว X ${nL}-${barTxt(inp.longBar)} มม.${at(vL)}`, tY = `แนว Y ${nS}-${barTxt(inp.shortBar)} มม.${at(vS)}`;
  const mix = same ? both : `${nL}-${barTxt(inp.longBar)} + ${nS}-${barTxt(inp.shortBar)} มม.`; // basket / mat of a one-pile cap in one line
  const across = (a, b, k) => (k <= 1 ? [(a + b) / 2] : Array.from({ length: k }, (_, i) => a + ((b - a) * i) / (k - 1)));
  const ringT = `1 ปลอก ${barTxt(ring)} มม. (รัดรอบ)`;

  // ================= PLAN (centre 0, 0)
  const X0 = -Bx / 2, X1 = Bx / 2, Y0 = -By / 2, Y1 = By / 2;
  const dxC = [...new Set(piles.map((p) => +p[0].toFixed(3)))].sort((a, b) => a - b), dyC = [...new Set(piles.map((p) => +p[1].toFixed(3)))].sort((a, b) => a - b);
  const mX = dxC.length > 1, mY = dyC.length > 1, sh = mY ? 0.16 : 0; // pile-spacing chains below / on the right
  rect(X0, Y0, X1, Y1);
  // centre lines carried out to the dimension chains
  const yc = Y1 + 0.161, xc = X0 - 0.132; for (const x of [X0, 0, X1]) centre(x, x ? Y0 : Math.min(Y0, 0), x, yc); for (const y of [Y0, 0, Y1]) centre(xc, y, X1, y);
  // tie round the bars + the hooked ends as dots outside it
  const ox = Bx / 2 - c - dL, oy = By / 2 - c - dS; rrect(ox, oy, 0.0125, "C-STIRRUP"); rrect(ox - dr, oy - dr, 0.0085, "C-STIRRUP");
  const xS = across(-(ox - 0.022), ox - 0.022, nS), yL = across(-(oy - 0.022), oy - 0.022, nL);
  for (const x of xS) for (const s of [1, -1]) dot(x, s * (oy + dS / 2), dS / 2, "C-BAR-EXTRA", { at: "planY" });
  for (const y of yL) for (const s of [1, -1]) dot(s * (ox + dL / 2), y, dL / 2, "C-BAR", { at: "planX" });
  // piles (hidden) — one centred pile is not drawn, as on the sheet
  if (n > 1) for (const [px, py] of piles) { const h = pile.b / 2, dashO = { lt: "HIDDEN2", lts: 0.4 };
    if (pile.round) { add({ t: "circle", x: px, y: py, r: h, layer: "C-PILE", ...dashO }); ext(px - h, py - h); ext(px + h, py + h); } else poly([[px - h, py - h], [px + h, py - h], [px + h, py + h], [px - h, py + h]], "C-PILE", true, undefined, dashO); }
  // pier: outline, tie, bars (faceBars layout of the dowels)
  if (round) add({ t: "circle", x: 0, y: 0, r: bx / 0.886 / 2, layer: "C-PILE" }); else rect(-bx / 2, -by / 2, bx / 2, by / 2, "C-PILE");
  { const ix = bx / 2 - ccol, iy = by / 2 - ccol; rrect(ix, iy, 0.01, "C-STIRRUP", "Layer7"); rrect(ix - dt, iy - dt, 0.008, "C-STIRRUP", "Layer7");
    const [fx, fy] = faceBars(nDw).map((v) => Math.max(2, v / 2)), ax = ix - dt - ddw / 2, ay = iy - dt - ddw / 2, pts = new Set();
    for (const x of across(-ax, ax, fx)) for (const y of [-ay, ay]) pts.add(`${x.toFixed(4)},${y.toFixed(4)}`);
    for (const y of across(-ay, ay, fy)) for (const x of [-ax, ax]) pts.add(`${x.toFixed(4)},${y.toFixed(4)}`);
    for (const s of pts) { const [x, y] = s.split(",").map(Number); add({ t: "circle", x, y, r: ddw / 2, layer: "C-BAR" }, "Layer2"); } }
  // dimensions: halves from the column centre (circle mark at the centre) + overall, cover at the top left
  chainH([X0, 0, X1], yc, yc); dimH(X0, X1, yc, yc + 0.135, f2(Bx)); chainV([Y0, 0, Y1], xc, xc); dimV(Y0, Y1, xc, xc - 0.143, f2(By));
  for (const [x, y] of [[0, yc], [xc, 0]]) add({ t: "circle", x, y, r: 0.0125, layer: "C-DIM" });
  dimH(X0, X0 + c, Y1 - c, Y1 + 0.044, cTxt);
  if (mX) chainH([X0, ...dxC, X1], Y0, Y0 - 0.13); if (mY) chainV([Y0, ...dyC, Y1], X1, X1 + 0.13);
  { // leaders to the right, rows from the top; objects taken in the same order → no crossing
    const near = (v) => yL.reduce((a, y) => (Math.abs(y - v) < Math.abs(a - v) ? y : a), yL[0]), yTop = Y1 - 0.071, step = 0.112, rows = [];
    const dy = 0.17, xR = ox + dL;
    if (same || basket) rows.push([`${mix} (${basket ? "เหล็กตะกร้อ" : "เหล็กตะแกรง"})`, [xR, near(yTop - dy)]]);
    else rows.push([tY, [xS.at(-1) + dS / 2, oy + dS / 2]], [tX, [xR, near(yTop - step - 0.1)]]);
    rows.push([ringT, [ox, Math.max(-oy + 0.03, Math.min(rows.at(-1)[1][1] - 0.03, yTop - step * rows.length - dy) - (rows.at(-1)[1][1] - (yTop - step * rows.length - dy) > 0.02 ? 0 : 0.02))]]);
    if (n > 1) { const p = piles.reduce((a, q) => (q[0] > a[0] + 1e-6 || (Math.abs(q[0] - a[0]) < 1e-6 && q[1] < a[1]) ? q : a)); rows.push([`เสาเข็ม ${pile.name} (เส้นประ)`, [p[0] + pile.b / 2, Math.min(p[1], rows.at(-1)[1][1] - 0.03)]]); }
    rows.forEach(([s, q], i) => { const y = yTop - i * step, xk = X1 + 0.1 + sh; leader([q, [xk, y], [xk + 0.08, y]]); text(xk + 0.095, y, TH, s, "C-TEXT", 0, 2); });
  }

  // ================= mark bubble + CROSS SECTION, then the section
  const yB = Y0 - (mX ? 0.2 : 0), gh = pile ? 0.4 : Math.max(0.15, Df - t); // spread: true depth; pile caps: "Vary"
  { const m = o.mark ?? "F", rb = Math.max(0.0735, m.length * 0.02 + 0.03); add({ t: "circle", x: 0, y: yB - 0.315, r: rb, layer: "C-TAG", c: 5 }, "0"); ext(rb, yB - 0.315 - rb); text(0, yB - 0.315, 0.045, m, "C-TAG", 1, 2); text(0, yB - 0.481, TH, "CROSS SECTION", "C-TEXT", 1, 0); }
  const colTop = yB - 0.741, yg = colTop - 0.096, yt = yg - gh, yb = yt - t, yl = yb - lean, ys = yl - sand;
  const zig = (w, y, layer, over = 0.025) => poly([[-w / 2 - over, y], [-0.025, y], [-0.012, y - 0.034], [0.013, y + 0.034], [0.025, y], [w / 2 + over, y]].map(([x, v]) => [x, v]), layer);
  // concrete: footing (open where the piles enter), pier + column broken above the ground
  const secX = pile ? dxC : [], pb = pile?.b ?? 0;
  poly([[secX.length ? secX.at(-1) + pb / 2 : X0, yb], [X1, yb], [X1, yt], [X0, yt], [X0, yb], ...(secX.length ? [[secX[0] - pb / 2, yb]] : [])]);
  for (let i = 1; i < secX.length; i++) line(secX[i - 1] + pb / 2, yb, secX[i] - pb / 2, yb);
  line(-bx / 2, yt, -bx / 2, colTop); line(bx / 2, yt, bx / 2, colTop); zig(bx, colTop, "C-CONC");
  // lean concrete (sand hatch) + compacted soil (earth hatch) beside the piles
  { const cuts = [X0, ...secX.flatMap((x) => [x - pb / 2, x + pb / 2]), X1]; for (let i = 0; i < cuts.length; i += 2) { const a = cuts[i], b = cuts[i + 1]; if (b - a < 0.01) continue;
    hatch(a, yl, b, yb, "AR-SAND"); hatch(a, ys, b, yl, "EARTH"); line(a, yl, b, yl, "C-STIRRUP"); } }
  // piles, broken below; their main bars as lines
  const yp = ys - 0.18; for (const px of secX) { const h = pb / 2; poly([[px - h, yp], [px - h, yb + emb], [px + h, yb + emb], [px + h, yp]], "C-PILE");
    for (const s of [-1, 1]) line(px + s * (h - 0.015), yp, px + s * (h - 0.015), yb + emb, "C-PILE");
    const z = [[-h - 0.035, 0], [-0.025, 0], [-0.012, -0.034], [0.013, 0.034], [0.025, 0], [h + 0.035, 0]].map(([x, y]) => [px + x, yp + y]); poly(z, "C-PILE"); }
  // reinforcement
  const xo = Bx / 2 - c, xi = xo - dL, dots = (y, d, k) => { for (const x of xS) dot(x, y, d / 2, "C-BAR-EXTRA", { at: k }); };
  let yMat, yRing, yTopBar = null;
  if (basket) { // mat on the pile head inside the basket; basket = inverted U down to the cover with the feet turned in; tie round its legs
    yMat = yb + Math.max(emb, c) + dL / 2; const m = xi - 0.007; bar([[-m, yMat + 0.027], [-m, yMat], [m, yMat], [m, yMat + 0.027]], dL); dots(yMat + dL / 2 + dS / 2, dS, "mat");
    yTopBar = yt - c - dL / 2; const x = xo - dL / 2, yf = yb + c + dL / 2; bar([[-x + 0.05, yf], [-x, yf], [-x, yTopBar], [x, yTopBar], [x, yf], [x - 0.05, yf]], dL); dots(yTopBar - dL / 2 - dS / 2, dS, "top");
    yRing = yb + Math.max(c + dL + 0.02 + dr / 2, Math.min(0.12, emb - 0.03));
  } else { // mat at the cover with hooks up; tie round the hooks near the top
    yMat = yb + c + dL / 2; const x = xo - dL / 2, hk = Math.max(0.05, Math.min(Math.max(12 * dL, 0.15), t - c - 0.06)); bar([[-x, yMat + hk], [-x, yMat], [x, yMat], [x, yMat + hk]], dL); dots(yMat + dL / 2 + dS / 2, dS, "mat");
    yRing = yMat + hk - 0.02;
  }
  { const e = xi - dr / 2, seg = basket && secX.length ? [[-e, secX[0] - pb / 2], [secX.at(-1) + pb / 2, e]] : [[-e, e]]; const inPile = basket && yRing < yb + emb; // hidden behind the pile
    for (const [a, b] of inPile ? seg : [[-e, e]]) for (const s of [-1, 1]) line(a, yRing + (s * dr) / 2, b, yRing + (s * dr) / 2, "C-STIRRUP"); for (const s of [-1, 1]) dot(s * e, yRing, dr / 2, "C-STIRRUP"); }
  // pier bars down to the mat, foot bent out with a short return; ties at their spacing
  const xb = bx / 2 - ccol - dt - ddw / 2, yF = yMat + dL / 2 + dS + ddw / 2, foot = Math.max(0.05, Math.min(Math.max(12 * ddw, 0.25), xi - 0.02 - xb));
  for (const s of [-1, 1]) bar([[s * (xb + foot), yF + 0.026], [s * (xb + foot), yF], [s * xb, yF], [s * xb, colTop]], ddw, "C-BAR", 0.016, "Layer2");
  const txx = bx / 2 - ccol; for (let y = yF + 0.045; y < colTop - 0.05; y += sTie) if (!basket || Math.abs(y - yTopBar) > 0.012) bar([[-txx, y], [txx, y]], dt, "C-STIRRUP", 0.016, "Layer1");
  // ground line, levels
  const xD1 = X1 + 0.126, xD2 = X1 + 0.292, xD3 = X1 + 0.389;
  line(X0 - 0.33, yg, -bx / 2, yg, "C-STIRRUP"); line(bx / 2, yg, xD2 + 0.03, yg, "C-STIRRUP"); text(X0 - 0.19, yg + 0.012, TH, "ระดับดินเดิม", "C-TEXT", 1, 0); text(X1 + 0.05, yg + 0.012, TH, "+0.00 ม.", "C-TEXT", 0, 0);
  centre(bx / 2, yt, xD2, yt); centre(X1, yb, xD3, yb);
  // dimensions on the right: pile inside the cap / rest, thickness, lean concrete, depth to the ground, cover
  if (pile) { if (emb < 0.1) dimV(yb, yb + emb, X1, xD1, f2(emb)); else chainV([yb, yb + emb, yt], X1, xD1); } dimV(yb, yt, xD2, xD2, f2(t)); dimV(yt, yg, xD2, xD2, pile ? "Vary" : f2(Df - t)); dimV(yl, yb, X1, xD3, f2(lean)); dimH(X1 - c, X1, yt - c, yt + 0.101, cTxt);
  // leaders to the left, texts right-aligned beside the footing
  { const kx = X0 - 0.09, ex = X0 - 0.2, L = (q, y, s) => { leader([q, [kx, y], [ex, y]]); text(ex - 0.015, y, TH, s, "C-TEXT", 2, 2); };
    if (basket) { const a = -xo + 0.07; L([a, yTopBar + dL / 2], yt + 0.13, `${mix} (เหล็กตะกร้อ)`); L([a, yMat + dL / 2], yMat + 0.275, `${mix} (เหล็กตะแกรง)`); L([-xo + 0.05, yRing + dr / 2], yMat + 0.145, ringT); }
    else { L([-xi, yRing], yt + 0.07, ringT); if (same) L([-xo, yMat + 0.03], Math.min(yt - 0.05, yMat + 0.11), `${both} (เหล็กตะแกรง)`);
      else { L([-xo, yMat + 0.05], yt - 0.04, tX); L([xS[0] - dS / 2, yMat + dL / 2 + dS / 2], Math.min(yt - 0.13, yMat + 0.02), tY); } }
    text(X0 - 0.03, yb - lean / 2 - 0.008, TH, "คอนกรีตหยาบ", "C-TEXT", 2, 2); text(X0 - 0.03, yl - sand / 2 - 0.022, TH, "ดินอัดแน่น", "C-TEXT", 2, 2); }
  // notes under the section
  { const cov = `(ระยะหุ้มคอนกรีต ไม่น้อยกว่า ${+(c * 100).toFixed(1)} ซม.)`, ton = (v) => +(v / 1000).toFixed(2);
    if (pile) { const x = secX[0] - pb / 2 - 0.17, y = yp - 0.17, safe = inp.Ptest > 0 ? inp.Ptest : r.Pallow; leader([[secX[0] - 0.039, yp + 0.057], [x, yp + 0.057], [x, y]]);
      [pileText(inp, pile, n), `รับน้ำหนักบรรทุกปลอดภัยได้ไม่น้อยกว่า ${ton(safe)} ตัน/ต้น`, cov].forEach((s, i) => text(x - 0.33 + (i === 2 ? 0.17 : 0), y - 0.072 - i * 0.112, TH, s)); }
    else [`ฐานแผ่ ขนาด ${f2(Bx)} x ${f2(By)} x ${f2(t)} ม.`, `ดินรับน้ำหนักบรรทุกปลอดภัยได้ไม่น้อยกว่า ${ton(inp.qa ?? 0)} ตัน/ตร.ม.`, cov].forEach((s, i) => text(0, ys - 0.13 - i * 0.112, TH, s, "C-TEXT", 1, 0)); }
  const pad = 0.05;
  return { items: P, box: [x0 - pad, y0 - pad, x1 + pad, y1 + pad], svgBox: [Math.min(x0, sx0) - pad, y0 - pad, Math.max(x1, sx1) + pad, y1 + pad] };
}

// one line per mark for the schedule (plan sheet / UI)
export function footingScheduleRow(f, mark, count) {
  const r = f.r ?? {}, inp = f.inp ?? {};
  const pile = f.kind === "combined" ? "ฐานร่วม 2 เสา" : f.kind !== "spread" && (f.n ?? 0) > 0 ? `${f.n} × ${f.pile}` : "ฐานแผ่";
  const bt = (s) => barTxt(s ?? "").replace(/@\s*([\d.]+)/, (_, v) => `@ ${f2(v)}`);
  return [mark, String(count), `${f2(r.Bx ?? 0)} × ${f2(r.By ?? 0)} × ${f2(inp.t ?? 0)}`, f2(Math.max(inp.Df ?? 0, inp.t ?? 0)), pile,
    f.kind === "combined" ? `ล่าง ${bt(r.longText)} · บน ${bt(r.topText)}` : `${bt(r.longText ?? `${inp.longBar} @${inp.sLong}`)}${inp.capTop ? " + บนเท่ากัน (คว่ำ)" : ""}`, bt(r.shortText ?? `${inp.shortBar} @${inp.sShort}`), `${f2(inp.bx ?? 0)} × ${f2(inp.by ?? 0)}`, `${inp.dowelN ?? "-"}-${barTxt(inp.dowelBar ?? "")}`];
}

// ---------------------------------------------------------------- combined footing (2026-11-24)
// Drawn with the long side horizontal whatever the plan direction: PLAN (outline, both piers, bottom bars along the length, top bars dashed,
// transverse bands under the columns + distribution bars, dims: chain end / column / column / end, width, cover) and SECTION ก–ก along
// the length (footing, both piers broken above ground, bottom bars hooked up at the ends, top bars hooked down at the ends, transverse bars
// as dots, lean concrete + sand, ground, ▼ ±0.00 / VARY, dims, leaders straight up as on the user's sheet). Colours as the single footing.
export function combinedDetailModel(f, o = {}) {
  const C = f.combined; if (!C?.ok) return null;
  const P = [], TH = 0.05, DH = 0.05;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const ext = (x, y) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); };
  const line = (xa, ya, xb, yb, layer = "C-CONC", o2 = {}) => { P.push({ t: "line", x1: xa, y1: ya, x2: xb, y2: yb, layer, ...o2 }); ext(xa, ya); ext(xb, yb); };
  const poly = (pts, layer = "C-CONC", closed = false, o2 = {}) => { P.push({ t: "poly", pts, layer, closed, ...o2 }); pts.forEach((p) => ext(p[0], p[1])); };
  const rect = (xa, ya, xb, yb, layer = "C-CONC", o2) => poly([[xa, ya], [xb, ya], [xb, yb], [xa, yb]], layer, true, o2);
  const bar = (pts, d, layer = "C-BAR", o2 = {}) => { P.push({ t: "poly", pts, layer, closed: false, bar: d, ...o2 }); pts.forEach((p) => ext(p[0], p[1])); };
  const disk = (x, y, rr, layer = "C-BAR-EXTRA") => { P.push({ t: "disk", x, y, r: Math.max(rr, 0.005), layer }); ext(x - rr, y - rr); ext(x + rr, y + rr); };
  const tw = (s, h) => String(s).length * h * 0.52;
  const text = (x, y, h, s, layer = "C-TEXT", ha = 0, va = 0, rot = 0) => { P.push({ t: "text", x, y, h, s, layer, ha, va, rot }); const w = tw(s, h), xa = ha === 1 ? x - w / 2 : ha === 2 ? x - w : x; ext(xa, y - h * 0.3); ext(xa + w, y + h * 1.2); };
  const dimPush = (q) => { P.push(q); const [a, b, c2, e] = dimBox(q); ext(a, b); ext(c2, e); };
  const dimH = (xa, xb, yObj, y, label) => dimPush(dimItem(xa, yObj, xb, yObj, y - yObj, label, DH));
  const dimV = (ya, yb, xObj, x, label) => dimPush(dimItem(xObj, ya, xObj, yb, xObj - x, label, DH));
  const arrow = (x, y, ux, uy) => { const L = Math.hypot(ux, uy) || 1; P.push({ t: "arrow", x, y, dx: -ux / L, dy: -uy / L, L: 0.045, w: 0.016, layer: "C-TEXT" }); };
  const upLeader = (bx, by, ty, s) => { const w = tw(s, TH) + 0.05; arrow(bx, by, 0, -1); poly([[bx, by], [bx, ty], [bx + w, ty]], "C-TEXT"); text(bx + 0.02, ty + 0.012, TH, s, "C-TEXT", 0, 1); };
  const sideLeader = (bx, by, kx, ry, LX, s) => { const w = tw(s, TH) + 0.04; arrow(bx, by, bx - kx, by - ry || 0); if (Math.abs(by - ry) < 1e-9) Object.assign(P.at(-1), { dx: 1, dy: 0 });
    poly([[bx, by], [kx, ry], [LX + w, ry]], "C-TEXT"); text(LX + 0.02, ry + 0.012, TH, s, "C-TEXT", 0, 1); };
  const bubble = (x, y, s) => { P.push({ t: "circle", x, y, r: 0.075, layer: "C-TAG" }); ext(x - 0.08, y - 0.08); ext(x + 0.08, y + 0.08); text(x, y, 0.065, s, "C-TAG", 1, 2); };
  const f2c = (v) => Number(v).toFixed(2), bt = (b) => String(b).replace(/^(RB|DB)\s*/, "$1 ");
  const [A, B] = C.cols, L = C.L, Bw = C.B, t = C.t, Df = Math.max(C.Df, t), c = 0.075, cTop = 0.05;
  const uA = -C.uL, uB = uA + C.s, cu = (k) => (C.ax ? k.by : k.bx), cv = (k) => (C.ax ? k.bx : k.by);
  const dbL = (BARS[C.barL]?.d ?? 1.2) / 100, dbT = (BARS[C.barT]?.d ?? 1.2) / 100;
  // ===== PLAN (x along the footing 0..L, y across −B/2..B/2)
  rect(0, -Bw / 2, L, Bw / 2);
  const yBars = (n) => Array.from({ length: n }, (_, i) => -Bw / 2 + c + ((Bw - 2 * c) * i) / Math.max(1, n - 1));
  yBars(C.bot.n).forEach((y) => bar([[c, y], [L - c, y]], dbL));
  yBars(C.top.n).forEach((y, i) => { if (i % 2 === 0) { bar([[c, y + 0.01], [L - c, y + 0.01]], dbL, "C-BAR"); Object.assign(P.at(-1), { lt: "HIDDEN2", lts: 0.4, c: 1 }); } });
  const transX = [];
  C.trans.forEach((tb) => { for (let i = 0; i < tb.n; i++) transX.push(tb.u0 + tb.w * (i + 0.5) / tb.n); });
  const bandEnds = C.trans.map((tb) => [tb.u0, tb.u0 + tb.w]);
  for (let x = c + 0.05; x < L - c; x += C.sDist) if (!bandEnds.some(([a, b]) => x > a - 0.02 && x < b + 0.02)) transX.push(x);
  transX.sort((a, b) => a - b).forEach((x) => bar([[x, -Bw / 2 + c], [x, Bw / 2 - c]], dbT, "C-BAR-EXTRA"));
  for (const [k, u] of [[A, uA], [B, uB]]) { rect(u - cu(k) / 2, -cv(k) / 2, u + cu(k) / 2, cv(k) / 2); P.at(-1).c = 2; }
  for (const [a, b] of bandEnds) { line(a, -Bw / 2 - 0.05, a, Bw / 2 + 0.05, "C-DIM", { dash: true, lt: "CENTER2", lts: 0.18 }); line(b, -Bw / 2 - 0.05, b, Bw / 2 + 0.05, "C-DIM", { dash: true, lt: "CENTER2", lts: 0.18 }); }
  // dims: chain along, overall, width, cover
  const chain = [0, uA - cu(A) / 2, uA + cu(A) / 2, uB - cu(B) / 2, uB + cu(B) / 2, L];
  for (let i = 1; i < chain.length; i++) if (chain[i] - chain[i - 1] > 1e-6) dimH(chain[i - 1], chain[i], Bw / 2, Bw / 2 + 0.16, f2c(chain[i] - chain[i - 1]));
  dimH(0, L, Bw / 2, Bw / 2 + 0.32, f2c(L)); dimH(uA, uB, -Bw / 2, -Bw / 2 - 0.16, `ศูนย์เสา ${f2c(C.s)}`);
  dimV(-Bw / 2, Bw / 2, 0, -0.18, f2c(Bw));
  C.trans.forEach((tb, i) => dimH(tb.u0, tb.u0 + tb.w, -Bw / 2, -Bw / 2 - 0.32 - (i % 2) * 0.0, `แถบ ${f2c(tb.w)}`));
  // leaders (right side), rows evenly spread, level from the object to a knee then along the text
  const LX = L + 0.3, kx = L + 0.2, labels = [
    [L - c - 0.08, yBars(C.bot.n).reduce((a, v) => (Math.abs(v - (Bw / 2 - 0.05)) < Math.abs(a - (Bw / 2 - 0.05)) ? v : a)), `ล่างแนวยาว ${C.bot.n}-${bt(C.barL)} มม. @ ${f2c(C.bot.s)} ม.`],
    [L - c - 0.16, Bw / 2 - 0.2, `บนแนวยาว ${C.top.n}-${bt(C.barL)} มม. @ ${f2c(C.top.s)} ม. (เส้นประ)`],
    [transX.filter((x) => x > L / 2).slice(-1)[0] ?? L - 0.2, -Bw / 2 + 0.25, `ตามขวางในแถบใต้เสา ${C.trans.map((x) => `${x.n}-${bt(C.barT)}`).join(" / ")} มม.`],
    [transX.filter((x) => !bandEnds.some(([a, b]) => x > a && x < b)).slice(-1)[0] ?? L - 0.3, -Bw / 2 + 0.12, `ตามขวางนอกแถบ ${bt(C.barT)} มม. @ ${f2c(C.sDist)} ม.`]];
  const gap = Math.max(0.14, (Bw - 0.1) / (labels.length - 1));
  labels.forEach(([bx, by, s], i) => { const ry = Bw / 2 - 0.05 - i * gap; sideLeader(bx, Math.abs(by - ry) < 0.3 ? ry : by, kx, ry, LX, s); });
  // section cut
  for (const [x, sgn] of [[-0.5, -1], [L + 0.08, 1]]) { line(x - sgn * 0.08, 0, x, 0, "C-TITLE"); line(x, 0, x, 0.06, "C-TITLE"); poly([[x, 0.11], [x - 0.02, 0.06], [x + 0.02, 0.06]], "C-TITLE", true); text(x - sgn * 0.01, -0.03, 0.065, "ก", "C-TITLE", 1, 3); }
  const yTitle = -Bw / 2 - 0.55;
  bubble(L / 2 - 0.6, yTitle, o.mark ?? "F"); text(L / 2 - 0.48, yTitle, 0.075, `แปลนฐานรากร่วม ${o.mark ?? ""} (เสา ${A.stack} + ${B.stack})`, "C-TITLE", 0, 2);
  // ===== SECTION ก–ก along the length
  const yg = yTitle - 0.5 - 0.45 - 0.6, yb = yg - Df, yt = yb + t, colTop = yg + 0.45;
  rect(0, yb, L, yt);
  for (const [k, u] of [[A, uA], [B, uB]]) { const h = cu(k) / 2;
    poly([[u - h, yt], [u - h, colTop]]); poly([[u + h, yt], [u + h, colTop]]);
    poly([[u - h - 0.03, colTop], [u - 0.03, colTop], [u, colTop + 0.04], [u + 0.02, colTop - 0.04], [u + 0.05, colTop], [u + h + 0.03, colTop]]);
    const xb = h - 0.03 - 0.006 - dbL / 2; for (const sg of [-1, 1]) { bar([[u + sg * (xb + 0.25), yb + c + dbL + dbT + dbL / 2], [u + sg * xb, yb + c + dbL + dbT + dbL / 2], [u + sg * xb, colTop - 0.02]], dbL); P.at(-1).c = 1; }
    for (let y = yt + 0.05; y < colTop - 0.03; y += 0.15) line(u - h + 0.03, y, u + h - 0.03, y, "C-STIRRUP"); }
  const lean = 0.05, sand = 0.05, yl = yb - lean, ys = yl - sand;
  rect(-0.05, yl, L + 0.05, yb, "C-HATCH"); P.at(-1).c = 1; rect(-0.05, ys, L + 0.05, yl, "C-HATCH"); P.at(-1).c = 1;
  { let k = 0; for (let x = -0.03; x < L + 0.04; x += 0.045, k++) { disk(x, yl + 0.012 + ((k * 37) % 7) * 0.004, 0.003, "C-HATCH"); } }
  for (let x = 0; x < L + 0.03; x += 0.08) { line(x, ys + 0.008, x - 0.03, ys + 0.04, "C-HATCH"); line(x + 0.025, ys + 0.008, x - 0.005, ys + 0.04, "C-HATCH"); }
  const gl = [[-0.45, uA - cu(A) / 2], [uA + cu(A) / 2, uB - cu(B) / 2], [uB + cu(B) / 2, L + 0.45]];
  for (const [xa, xb] of gl) { if (xb - xa < 0.02) continue; line(xa, yg, xb, yg); for (let x = xa + 0.05; x < xb - 0.04; x += 0.1) line(x, yg, x - 0.05, yg - 0.05, "C-HATCH"); }
  const yBot = yb + c + dbL / 2, yTop = yt - cTop - dbL / 2, hk = Math.min(Math.max(12 * dbL, 0.15), t - c - cTop - 0.02);
  bar([[c, yBot + hk], [c, yBot], [L - c, yBot], [L - c, yBot + hk]], dbL);
  bar([[c, yTop - hk], [c, yTop], [L - c, yTop], [L - c, yTop - hk]], dbL); P.at(-1).c = 3;
  transX.forEach((x) => disk(x, yBot + dbL / 2 + dbT / 2, dbT / 2));
  // dims + levels
  for (let i = 1; i < chain.length; i++) if (chain[i] - chain[i - 1] > 1e-6) dimH(chain[i - 1], chain[i], ys, ys - 0.14, f2c(chain[i] - chain[i - 1]));
  dimH(0, L, ys, ys - 0.28, f2c(L));
  dimV(yb, yt, 0, -0.16, f2c(t)); dimV(yt, yg, 0, -0.16, f2c(Df - t)); dimV(yb, yg, 0, -0.32, f2c(Df));
  const lvl = (y, s) => { const w = tw(s, DH) + 0.08, x = -0.45 - w; P.push({ t: "tri", x: x + 0.04, y, s: 0.04, layer: "C-DIM" }); line(x, y, -0.4, y, "C-DIM"); text(x + 0.09, y + 0.012, DH, s, "C-DIM", 0, 1); };
  lvl(yg, "±0.00 ระดับดิน"); lvl(yb, "VARY ท้องฐานราก");
  // leaders straight up, inside the right half, the top row leftmost
  const xa = uB + cu(B) / 2 + 0.08 < L - 0.2 ? uB + cu(B) / 2 + 0.08 : L * 0.6, xc = L - c - 0.04, row = (i) => yt + 0.1 + i * 0.13;
  upLeader(xa, yTop, row(2), `บนแนวยาว ${C.top.n}-${bt(C.barL)} มม. @ ${f2c(C.top.s)} ม.`);
  upLeader((xa + xc) / 2, yBot + dbL / 2 + dbT, row(1), `ตามขวาง ${bt(C.barT)} มม. (แถบใต้เสา / @ ${f2c(C.sDist)} ม.)`);
  upLeader(xc, yBot, row(0), `ล่างแนวยาว ${C.bot.n}-${bt(C.barL)} มม. @ ${f2c(C.bot.s)} ม.`);
  for (const [y, ty, s] of [[yb - lean / 2, yb - lean / 2 + 0.035, `คอนกรีตหยาบ หนา ${f2c(lean)} ม.`], [yl - sand / 2, yl - sand / 2 - 0.045, `ทรายอัดแน่น หนา ${f2c(sand)} ม.`]]) {
    const w = tw(s, TH * 0.9) + 0.04; arrow(L + 0.05, y, -1, 0); poly([[L + 0.05, y], [L + 0.38, ty], [L + 0.42 + w, ty]], "C-TEXT"); text(L + 0.44, ty + 0.01, TH * 0.9, s, "C-TEXT", 0, 1); }
  const yST = ys - 0.5;
  bubble(L / 2 - 0.6, yST, o.mark ?? "F"); text(L / 2 - 0.48, yST, 0.075, "รูปตัด ก–ก (ตามยาว)", "C-TITLE", 0, 2);
  text(L / 2 - 0.48, yST - 0.11, DH, `มาตราส่วน 1:25 · ระยะหุ้มล่าง 7.5 ซม. บน 5 ซม. · เหล็กแนวยาวยาวตลอดฐาน งอฉากที่ปลาย`, "C-DIM", 0, 2);
  const COL = { "C-CONC": 2, "C-STIRRUP": 2, "C-BAR": 3, "C-BAR-EXTRA": 3, "C-DIM": 1, "C-TEXT": 2, "C-TITLE": 3, "C-HATCH": 8, "C-PILE": 2, "C-TAG": 5 };
  for (const p of P) if (p.t === "dim") Object.assign(p, { cd: p.cd ?? 1, ce: p.ce ?? 8, ct: p.ct ?? 3 });
  for (const p of P) if (p.c == null && p.t !== "dim") p.c = p.t === "text" ? (p.layer === "C-TAG" ? 4 : 3) : p.t === "disk" && p.layer !== "C-TEXT" ? 8 : p.t === "tri" ? 3 : COL[p.layer] ?? 7;
  // the same layers as the single footings (the bubble keeps the title layer)
  for (const p of P) { p.dl = USER_LAYER[p.layer] ?? p.layer; if (p.layer === "C-TAG" && p.t === "circle") p.dl = "0"; else delete p.c; }
  return { items: P, box: [x0 - 0.05, y0 - 0.05, x1 + 0.05, y1 + 0.05] };
}
