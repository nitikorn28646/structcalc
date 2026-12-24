// Beam type details as a DXF file for drafting (user 2026-11-18: "export เป็นไฟล์ cad เพื่อเขียนแบบได้").
// One row per beam type in use: support section ("ช่วงหัวเสา") and mid-span section ("ช่วงกลางคาน") drawn at true size in METRES
// (1 unit = 1 m, $INSUNITS 6), with the same bars / notes as the app and the report (engine/beamDetail.js), dimensions, titles and a
// type tag. Written by hand as DXF R12 (AC1009) so the file opens in AutoCAD / ZWCAD / GstarCAD / LibreCAD:
//   layers C-CONC (outline) · C-STIRRUP · C-BAR · C-BAR-EXTRA · C-DIM · C-TEXT · C-TITLE,
//   text style T5 written like AutoCAD does (AngsanaUPC.ttf + ACAD xdata family AngsanaUPC, Thai charset; user 2026-11-18);, the same name / font as the user's drawings — user 2026-11-18), every non-ASCII character written as \U+XXXX (Thai shows correctly whatever the code page).
import { saveFile } from "./saveFile.js";
import { barLayout } from "./drawings.js";
import { barLayers, parseBars } from "../engine/floor.js";
import { STIRRUPS } from "../engine/tables.js";
import { sectionBarSpec, sectionNotes, extraFootnote, beamSections, cantNote } from "../engine/beamDetail.js";
import { ELEVATION_SAMPLE } from "./elevationSample.js";
import { DXF2010 } from "./dxfTemplate2010.js";
import { dimItem, dimParts, dimText } from "../engine/dimParts.js";
import { trussDetailModel } from "../engine/roofTruss.js";

// sheets (user 2026-11-18, their A3 sheet EN-08 "แบบขยายคาน" as the model): A3 at 1:25 drawn in metres = 10.50 × 7.425, drawing area
// inside the red border, title column on the right (fields filled from the project data, logo area left empty, Dwg / Sheet No. empty —
// user), one panel per beam type with a tag bubble, sheet 1 also carries the typical beam elevation (L, 1/4L, 3/5L) and the notes
const f = (v) => (Math.abs(v) < 1e-9 ? 0 : v).toFixed(4);

// R2010 writer (user 2026-11-18: R12 could not carry the AngsanaUPC font family → Thai showed ???): entities with handles and the
// modelspace owner, appended to the ezdxf-made skeleton (src/dxfTemplate2010.js); text in UTF-8 as is
const OWNER = "17";
const EXTRA_LAYERS = [["C-HATCH", 8], ["C-PILE", 4], ["C-GRID", 1], ["C-COL", 7]];
// layers of the user's own drawings (footing details, user 2026-12-24) — added only when a file uses them
const USER_LAYERS = [["Layer1", 1], ["Layer2", 2], ["Layer3", 3], ["Layer7", 8], ["TEXT", 3], ["สัญลักษณ์", 3]];
// AutoCAD hatch patterns at the user's scales (AR-SAND 0.005, EARTH 0.1): [angle, base x, y, offset x, y, dashes…]
const HATCHES = {
  "AR-SAND": { scale: 0.005, lines: [[37.5, 0, 0, -0.000314966790548, 0.0096341188450658, 0, -0.0076, 0, -0.0085, 0, -0.008125], [7.5, 0, 0, 0.0088488835263386, 0.0141107303261487, 0, -0.0041, 0, -0.00685, 0, -0.002625],
    [327.5, -0.00615, 0, 0.0155707093087575, 0.0000282952676848, 0, -0.0025, 0, -0.009, 0, -0.01175], [317.5, -0.00615, 0, 0.0150306330228615, 0.0043883778246712, 0, -0.00125, 0, -0.0059, 0, -0.00675]] },
  EARTH: { scale: 0.1, lines: [[0, 0, 0, 0.025, 0.025, 0.025, -0.025], [0, 0, 0.009375, 0.025, 0.025, 0.025, -0.025], [0, 0, 0.01875, 0.025, 0.025, 0.025, -0.025],
    [90, 0.003125, 0.021875, -0.025, 0.025, 0.025, -0.025], [90, 0.0125, 0.021875, -0.025, 0.025, 0.025, -0.025], [90, 0.021875, 0.021875, -0.025, 0.025, 0.025, -0.025]] },
};
// line types appended to the LTYPE table (AutoCAD acad.lin patterns, drawing units): one dashed entity instead of dash pieces
const EXTRA_LTYPES = [["CENTER2", "Center (.5x) ____ _ ____ _ ____", [0.75, -0.125, 0.125, -0.125]], ["HIDDEN2", "Hidden (.5x) _ _ _ _ _ _ _ _ _", [0.125, -0.0625]]];
export class Dxf {
  constructor() { this.e = []; this.h = 0x1000; this.own = OWNER; this.brec = []; this.blocks = []; this.dstyles = new Map(); }
  // this.lt = { name, scale } while drawing a dashed entity (one entity with a line type, user 2026-11-24 "ให้เส้นเป็นเส้นเดียวกัน")
  head(type, l, color) { const lt = this.lt; return `0\n${type}\n5\n${(this.h++).toString(16).toUpperCase()}\n330\n${this.own}\n100\nAcDbEntity\n8\n${l}${lt ? `\n6\n${lt.name}` : ""}${color ? `\n62\n${color}` : ""}${lt && lt.scale !== 1 ? `\n48\n${f(lt.scale)}` : ""}`; }
  withLt(name, scale, fn) { const o = this.lt; this.lt = name ? { name, scale } : null; try { fn(); } finally { this.lt = o; } }
  line(x1, y1, x2, y2, l, color = 0) { this.e.push(`${this.head("LINE", l, color)}\n100\nAcDbLine\n10\n${f(x1)}\n20\n${f(y1)}\n30\n0\n11\n${f(x2)}\n21\n${f(y2)}\n31\n0`); }
  arc(x, y, r, a0, a1, l, color = 0) { this.e.push(`${this.head("ARC", l, color)}\n100\nAcDbCircle\n10\n${f(x)}\n20\n${f(y)}\n30\n0\n40\n${f(r)}\n100\nAcDbArc\n50\n${f(a0)}\n51\n${f(a1)}`); }
  circle(x, y, r, l, color = 0) { this.e.push(`${this.head("CIRCLE", l, color)}\n100\nAcDbCircle\n10\n${f(x)}\n20\n${f(y)}\n30\n0\n40\n${f(r)}`); }
  // polyline; pts [[x, y, bulge]]
  poly(pts, l, closed = true, w = 0, color = 0) {
    this.e.push(`${this.head("LWPOLYLINE", l, color)}\n100\nAcDbPolyline\n90\n${pts.length}\n70\n${closed ? 1 : 0}\n43\n${w ? f(w) : 0}${pts.map(([x, y, b = 0]) => `\n10\n${f(x)}\n20\n${f(y)}${b ? `\n42\n${f(b)}` : ""}`).join("")}`);
  }
  // filled arrowhead: a 2-vertex LWPOLYLINE whose width tapers from w at the tail to 0 at the tip (x, y); (dx, dy) = unit tip → tail
  arrow(x, y, dx, dy, L, w, l, color = 0) {
    this.e.push(`${this.head("LWPOLYLINE", l, color)}\n100\nAcDbPolyline\n90\n2\n70\n0\n10\n${f(x + dx * L)}\n20\n${f(y + dy * L)}\n40\n${f(w)}\n41\n0\n10\n${f(x)}\n20\n${f(y)}`);
  }
  // pattern hatch (AR-SAND / EARTH) of a polygon, no boundary drawn
  hatch(pts, pat, l, color = 0) { // group order and flags exactly as AutoCAD writes them (92 = 7, 75 = 1, one seed point) — it refused a file with a looser record (2026-12-24)
    const H = HATCHES[pat], g = (v) => { const t = v.toFixed(16).replace(/0+$/, ""); return t.endsWith(".") ? `${t}0` : t; }, cx = pts.reduce((a, q) => a + q[0], 0) / pts.length, cy = pts.reduce((a, q) => a + q[1], 0) / pts.length;
    this.e.push(`${this.head("HATCH", l, color)}\n100\nAcDbHatch\n10\n0.0\n20\n0.0\n30\n0.0\n210\n0.0\n220\n0.0\n230\n1.0\n2\n${pat}\n70\n0\n71\n0\n91\n1\n92\n7\n72\n0\n73\n1\n93\n${pts.length}${pts.map(([x, y]) => `\n10\n${f(x)}\n20\n${f(y)}`).join("")}\n97\n0\n75\n1\n76\n1\n52\n0.0\n41\n${H.scale}\n77\n0\n78\n${H.lines.length}${H.lines.map(([a, bx, by, ox, oy, ...ds]) => `\n53\n${g(a)}\n43\n${g(bx)}\n44\n${g(by)}\n45\n${g(ox)}\n46\n${g(oy)}\n79\n${ds.length}${ds.map((v) => `\n49\n${g(v)}`).join("")}`).join("")}\n47\n0.0005\n98\n1\n10\n${f(cx)}\n20\n${f(cy)}`);
  }
  // real LEADER entity (arrow at the first point), own dim style with a closed filled arrow; only the groups AutoCAD itself writes
  leader(pts, l, color = 0) {
    this.dstyles.set("LEADER25", { th: 0.045, cd: 256, ce: 256, ct: 256, asz: 0.03 });
    this.e.push(`${this.head("LEADER", l, color)}\n100\nAcDbLeader\n3\nLEADER25\n76\n${pts.length}${pts.map(([x, y]) => `\n10\n${f(x)}\n20\n${f(y)}\n30\n0.0`).join("")}`);
  }
  // h = text height (m); ha 0 left / 1 centre / 2 right, va 0 baseline / 1 bottom / 2 middle / 3 top
  text(x, y, h, s, l = "C-TEXT", ha = 0, va = 0, rot = 0, color = 0, at = null, wf = 1) {
    const al = ha || va ? `\n72\n${ha}\n11\n${f(at ? at[0] : x)}\n21\n${f(at ? at[1] : y)}\n31\n0` : "";
    const txt = String(s).replace(/[\r\n]+/g, " ");
    this.e.push(`${this.head("TEXT", l, color)}\n100\nAcDbText\n10\n${f(x)}\n20\n${f(y)}\n30\n0\n40\n${f(h)}\n1\n${txt}${rot ? `\n50\n${f(rot)}` : ""}${wf !== 1 ? `\n41\n${f(wf)}` : ""}\n7\nT5${al}\n100\nAcDbText${va ? `\n73\n${va}` : ""}`);
  }
  // dimension (x1, y1 → x2, y2 measured, dimension line `off` away): a REAL DIMENSION entity (user 2026-11-24 "ไดเมนชั่นต้องเป็นไดเมนชั่นจริงๆ")
  dim(x1, y1, x2, y2, off, label, h) {
    const vert = Math.abs(x1 - x2) < 1e-9;
    this.dimension(vert ? dimItem(x1, Math.min(y1, y2), x1, Math.max(y1, y2), -off, label, h) : dimItem(Math.min(x1, x2), y1, Math.max(x1, x2), y1, off, label, h));
  }
  // p = engine/dimParts.js item (+ offset ox, oy): DIMENSION (rotated 0° / 90°, else aligned) + its anonymous block *Dn with the drawn lines / text
  // + a dim style per text height and colours (tick marks DIMTSZ, text style T5, 2 decimals, "." separator, text above the line)
  dimension(p0, ox = 0, oy = 0) {
    const p = { ...p0, x1: p0.x1 + ox, y1: p0.y1 + oy, x2: p0.x2 + ox, y2: p0.y2 + oy, ax: p0.ax + ox, ay: p0.ay + oy, bx: p0.bx + ox, by: p0.by + oy };
    const col = (c) => (c ? c : 256), sname = `SD${Math.round(p.th * 10000)}_${col(p.cd)}_${col(p.ce)}_${col(p.ct)}`;
    if (!this.dstyles.has(sname)) this.dstyles.set(sname, { th: p.th, cd: col(p.cd), ce: col(p.ce), ct: col(p.ct) });
    const n = this.brec.length + 1, name = `*D${n}`, hR = (this.h++).toString(16).toUpperCase(), hB = (this.h++).toString(16).toUpperCase();
    // block content = the same parts the SVG draws
    const keep = this.e, ownKeep = this.own; this.e = []; this.own = hR;
    let tpos = null;
    for (const q of dimParts(p)) { if (q.t === "line") this.line(q.x1, q.y1, q.x2, q.y2, q.layer, q.c); else { this.text(q.x, q.y, q.h, q.s, q.layer, q.ha, q.va, q.rot, q.c); const r = (q.rot * Math.PI) / 180; tpos = [q.x - Math.sin(r) * q.h / 2, q.y + Math.cos(r) * q.h / 2]; } }
    const body = this.e.join("\n"); this.e = keep; this.own = ownKeep;
    const hE = (this.h++).toString(16).toUpperCase();
    this.brec.push(`  0\nBLOCK_RECORD\n  5\n${hR}\n330\n9\n100\nAcDbSymbolTableRecord\n100\nAcDbBlockTableRecord\n  2\n${name}\n340\n0\n 70\n0\n280\n1\n281\n0\n`);
    this.blocks.push(`  0\nBLOCK\n  5\n${hB}\n330\n${hR}\n100\nAcDbEntity\n  8\n0\n100\nAcDbBlockBegin\n  2\n${name}\n 70\n1\n 10\n0.0\n 20\n0.0\n 30\n0.0\n  3\n${name}\n  1\n\n${body ? `${body}\n` : ""}  0\nENDBLK\n  5\n${hE}\n330\n${hR}\n100\nAcDbEntity\n  8\n0\n100\nAcDbBlockEnd\n`);
    const L = Math.hypot(p.bx - p.ax, p.by - p.ay), ux = (p.bx - p.ax) / (L || 1), uy = (p.by - p.ay) / (L || 1);
    const rotd = Math.abs(uy) < 1e-9 ? 0 : Math.abs(ux) < 1e-9 ? 90 : null, typ = rotd == null ? 1 : 0, s = dimText(p), meas = L;
    const over = s === meas.toFixed(2) ? "" : s;
    this.e.push(`${this.head("DIMENSION", p.layer ?? "C-DIM", 0)}\n100\nAcDbDimension\n280\n0\n2\n${name}\n10\n${f(p.bx)}\n20\n${f(p.by)}\n30\n0\n11\n${f(tpos[0])}\n21\n${f(tpos[1])}\n31\n0\n70\n${typ + 32 + 128}\n71\n5\n42\n${f(meas)}\n1\n${over}\n3\n${sname}\n100\nAcDbAlignedDimension\n13\n${f(p.x1)}\n23\n${f(p.y1)}\n33\n0\n14\n${f(p.x2)}\n24\n${f(p.y2)}\n34\n0${rotd == null ? "" : `\n50\n${rotd}\n100\nAcDbRotatedDimension`}`);
  }
  toString() {
    const ents = this.e.join("\n");
    // layers the skeleton does not have (footing sheets 2026-11-24): records appended to the LAYER table with fresh handles
    const used = USER_LAYERS.filter(([n]) => ents.includes(`\n8\n${n}\n`) || this.blocks.some((b) => b.includes(`\n8\n${n}\n`))), LAYERS = [...EXTRA_LAYERS, ...used];
    const lay = LAYERS.map(([n, col]) => `  0\nLAYER\n  5\n${(this.h++).toString(16).toUpperCase()}\n330\n1\n100\nAcDbSymbolTableRecord\n100\nAcDbLayerTableRecord\n  2\n${n}\n 70\n0\n 62\n${col}\n  6\nContinuous\n370\n-3\n390\n13\n347\n21\n`).join("");
    const dsts = [...this.dstyles].map(([n, o]) => { const z = { tsz: o.asz ? 0 : 0.28 * o.th, exo: 0.3 * o.th, exe: 0.6 * o.th, dle: 0.6 * o.th, gap: 0.28 * o.th };
      return `  0\nDIMSTYLE\n105\n${(this.h++).toString(16).toUpperCase()}\n330\n4\n100\nAcDbSymbolTableRecord\n100\nAcDbDimStyleTableRecord\n  2\n${n}\n 70\n0\n 40\n1.0\n 41\n${f(o.asz ?? z.tsz)}\n 42\n${f(z.exo)}\n 44\n${f(z.exe)}\n 46\n${f(z.dle)}\n140\n${f(o.th)}\n142\n${f(z.tsz)}\n147\n${f(z.gap)}\n 73\n0\n 74\n0\n 77\n1\n 78\n0\n176\n${o.cd}\n177\n${o.ce}\n178\n${o.ct}\n271\n2\n277\n2\n278\n46\n279\n2\n340\n3A\n`; }).join("");
    const lts = EXTRA_LTYPES.map(([n, desc, pat]) => `  0\nLTYPE\n  5\n${(this.h++).toString(16).toUpperCase()}\n330\n2\n100\nAcDbSymbolTableRecord\n100\nAcDbLinetypeTableRecord\n  2\n${n}\n 70\n0\n  3\n${desc}\n 72\n65\n 73\n${pat.length}\n 40\n${f(pat.reduce((a, v) => a + Math.abs(v), 0))}${pat.map((v) => `\n 49\n${f(v)}\n 74\n0`).join("")}\n`).join("");
    // opening view = the drawing (the skeleton's view is 1000 units high → the sheets were a dot on a black screen, 2026-12-24)
    const vx = [], vy = []; for (const e of this.e) { if (!/^0\n(LINE|LWPOLYLINE)\n/.test(e)) continue; for (const m of e.matchAll(/\n10\n(-?[\d.]+)\n20\n(-?[\d.]+)/g)) { vx.push(+m[1]); vy.push(+m[2]); } }
    const mm = (a) => a.reduce(([p, q], v) => [Math.min(p, v), Math.max(q, v)], [Infinity, -Infinity]), [ax, bx] = vx.length ? mm(vx) : [0, 10], [ay, by] = vy.length ? mm(vy) : [0, 10], vh = Math.max(by - ay, (bx - ax) / 1.8, 1) * 1.08;
    const sk = DXF2010.replace(/(\nVPORT\n[\s\S]*?\n\s*2\n\*Active[\s\S]*?\n\s*12\n)[^\n]+(\n\s*22\n)[^\n]+([\s\S]*?\n\s*40\n)[^\n]+/, (_, a, b, c) => `${a}${f((ax + bx) / 2)}${b}${f((ay + by) / 2)}${c}${f(vh)}`);
    return sk.replace(/(\n  2\nLTYPE\n  5\n2\n330\n0\n100\nAcDbSymbolTable\n 70\n)(\d+)/, (_, a, n) => `${a}${+n + EXTRA_LTYPES.length}`)
      .replace(/(  0\nENDTAB\n  0\nTABLE\n  2\nLAYER)/, `${lts}$1`)
      .replace(/(\n  2\nBLOCK_RECORD\n  5\n9\n330\n0\n100\nAcDbSymbolTable\n 70\n)(\d+)/, (_, a, n) => `${a}${+n + this.brec.length}`)
      .replace("  0\nENDTAB\n  0\nENDSEC\n  0\nSECTION\n  2\nBLOCKS", `${this.brec.join("")}  0\nENDTAB\n  0\nENDSEC\n  0\nSECTION\n  2\nBLOCKS`)
      .replace("  0\nENDSEC\n  0\nSECTION\n  2\nENTITIES", `${this.blocks.join("")}  0\nENDSEC\n  0\nSECTION\n  2\nENTITIES`)
      .replace(/(\n  2\nDIMSTYLE\n  5\n4\n330\n0\n100\nAcDbSymbolTable\n 70\n)(\d+)([\s\S]*?)(  0\nENDTAB)/, (_, a, n, mid, end) => `${a}${+n + this.dstyles.size}${mid}${dsts}${end}`)
      .replace("  0\nENDTAB\n  0\nTABLE\n  2\nSTYLE", `${lay}  0\nENDTAB\n  0\nTABLE\n  2\nSTYLE`).replace(/(\n  2\nLAYER\n  5\n1\n330\n0\n100\nAcDbSymbolTable\n 70\n)(\d+)/, (_, a, n) => `${a}${+n + LAYERS.length}`).replace("\n  0\nSECTION\n  2\nENTITIES\n  0\nENDSEC\n", `\n  0\nSECTION\n  2\nENTITIES\n${ents}\n  0\nENDSEC\n`)
      .replace(/(\$HANDSEED\n\s*5\n)[0-9A-F]+/, `$1${this.h.toString(16).toUpperCase()}`);
  }
}

// one section at (ox, oy) = bottom-left corner of the concrete (m)
// group width of one section with its notes (m): section + leader gap + the longest note (AngsanaUPC ≈ 0.42·h per character)
const groupW = (t, at, ext, th) => t.b + 0.09 + Math.max(...sectionNotes(t, at, ext).map((n) => n.text.length)) * th * 0.42;
function section(d, t, mat, at, ext, ox, oy, title, th = 0.035, sub = "") {
  const B = t.b * 100, H = t.h * 100, cover = mat.cover ?? 3, sd = STIRRUPS[t.st]?.d ?? 0.6, m = (v) => v / 100;
  const lay = (a, b) => barLayers(t.b, mat, t.st, parseBars(a), parseBars(b));
  const bs = sectionBarSpec(t, at, ext), top = lay(...bs.top), bot = lay(...bs.bot); // "cant" = cantilever root; full-length extras in both sections
  const bars = [...barLayout(B, H, cover, sd, top, true), ...barLayout(B, H, cover, sd, bot, false)];
  d.poly([[ox, oy], [ox + t.b, oy], [ox + t.b, oy + t.h], [ox, oy + t.h]], "C-CONC");
  // stirrup centre line with rounded corners (bulge = tan(90°/4)) and 90° hooks at the top-left corner
  const ins = m(cover + sd / 2), r = Math.min(m(2), (t.b - 2 * ins) / 4), x0 = ox + ins, y0 = oy + ins, x1 = ox + t.b - ins, y1 = oy + t.h - ins, k = 0.41421356;
  d.poly([[x0 + r, y0], [x1 - r, y0, k], [x1, y0 + r], [x1, y1 - r, k], [x1 - r, y1], [x0 + r, y1, k], [x0, y1 - r], [x0, y0 + r, k]], "C-STIRRUP");
  for (let s = 0; s < (t.stSets ?? 1) - 1; s++) { const g = m(sd * 1.1) * (s + 1); d.poly([[x0 + g, y0 + g], [x1 - g, y0 + g], [x1 - g, y1 - g], [x0 + g, y1 - g]], "C-STIRRUP"); }
  // 90° hooks (user): the two ends overlap the other leg by the hook extension 6·db, at least 7.5 cm
  const hk = Math.max(m(6 * sd), 0.075), g = m(sd); d.line(x0 + g, y1 - r, x0 + g, y1 - r - hk, "C-STIRRUP"); d.line(x0 + r, y1 - g, x0 + r + hk, y1 - g, "C-STIRRUP");
  for (const b of bars) d.circle(ox + m(b.x), oy + m(b.y), m(b.d) / 2, b.special ? "C-BAR-EXTRA" : "C-BAR");
  // notes with leaders (as on the screen / report)
  const notes = sectionNotes(t, at, ext), tx = ox + t.b + 0.09, lh = th * 1.7;
  const topBars = bars.filter((b) => b.y > H / 2), botBars = bars.filter((b) => b.y <= H / 2);
  const pick = (list, extra, outer) => { const c = list.filter((b) => !!b.special === extra), k = c.length ? c : list; return k.reduce((a, b) => (Math.abs(b.y - outer) < Math.abs(a.y - outer) - 0.1 || (Math.abs(b.y - a.y) < 0.1 && b.x > a.x) ? b : a), k[0]); };
  const tops = notes.filter((n) => n.side === "top"), bots = notes.filter((n) => n.side === "bot"), st = notes.find((n) => n.side === "st");
  // leaders never cross (user 2026-11-20): on each face the note of the INNER bar (extra bars, picked further from the corner) takes the
  // outer row — above the top face / below the bottom face — so its leader climbs over the corner bar instead of running past it
  const outerFirst = (list) => [...list.filter((n) => n.extra), ...list.filter((n) => !n.extra)];
  const rows = [...outerFirst(tops).map((n, i) => ({ n, y: oy + t.h + th * 1.3 - i * lh })), ...(st ? [{ n: st, y: oy + t.h / 2 }] : []), ...outerFirst(bots).map((n, i) => ({ n, y: oy - th * 1.3 + i * lh }))];
  for (const { n, y } of rows) {
    const b = n.side === "st" ? null : pick(n.side === "top" ? topBars : botBars, n.extra, n.side === "top" ? H : 0);
    const from = b ? [ox + m(b.x), oy + m(b.y)] : [x1, oy + t.h / 2];
    if (n.side !== "st" && !b) continue;
    d.line(from[0], from[1], tx - 0.03, y, "C-TEXT"); d.line(tx - 0.03, y, tx - 0.01, y, "C-TEXT");
    d.text(tx, y, th, n.text, "C-TEXT", 0, 2);
  }
  d.dim(ox, oy + t.h, ox + t.b, oy + t.h, 0.08, t.b.toFixed(2), th);
  d.dim(ox, oy, ox, oy + t.h, -0.09, t.h.toFixed(2), th);
  const gc = ox + groupW(t, at, ext, th) / 2; // titles centred under the section + its notes
  d.text(gc, oy - 0.15, th * 1.6, title, "C-TITLE", 1, 0);
  const foot = [sub, top.odd || bot.odd ? "⚠ ชั้น 2 เหลือเส้นเดียว เสริมจริงไม่ได้" : "", extraFootnote(at, ext, true)].filter(Boolean);
  foot.forEach((x, i) => d.text(gc, oy - 0.22 - i * th * 1.3, th * 0.85, x, "C-TEXT", 1, 0));
}

// ---------------------------------------------------------------- sheet frame (A3 1:25 in metres) — the user's title block layout
export const SW = 10.5, SH = 7.425, BX0 = 0.407, BX1 = 10.15, BY0 = 0.225, BY1 = 7.2, TX = 9.057;
const TB_LINES = [0.95, 0.957, 1.207, 1.332, 1.34, 1.715, 1.84, 1.847, 2.097, 2.222, 2.23, 2.48, 2.605, 2.612, 2.737, 3.112, 3.237, 3.245, 3.37,
  3.745, 3.87, 3.877, 4.002, 4.377, 4.502, 4.51, 4.635, 5.135, 5.26, 5.267, 5.767, 5.892, 5.9];
const thDate = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? ""); return m ? `${m[3]} / ${m[2]} / ${+m[1] + 543}` : (iso || ""); };
// split a long Thai line in two at a space near the middle
const split2 = (s, max) => { s = String(s ?? "").trim(); if (s.length <= max) return [s]; const sp = [...s.matchAll(/\s+/g)].map((m) => m.index); if (!sp.length) return [s];
  const k = sp.reduce((a, b) => (Math.abs(b - s.length / 2) < Math.abs(a - s.length / 2) ? b : a)); return [s.slice(0, k).trim(), s.slice(k).trim()]; };
export function frame(d, X, p, title) {
  const L = (x1, y1, x2, y2, l = "C-FRAME2") => d.line(X + x1, y1, X + x2, y2, l), T = (x, y, h, s, ha = 0) => s && d.text(X + x, y, h, s, "C-TEXT", ha, ha ? 2 : 0);
  d.poly([[X, 0], [X + SW, 0], [X + SW, SH], [X, SH]], "Defpoints"); // sheet edge (not plotted, as in the user's frame)
  d.poly([[X + BX0, BY0], [X + BX1, BY0], [X + BX1, BY1], [X + BX0, BY1]], "C-FRAME");
  L(TX, BY0, TX, BY1, "C-FRAME");
  for (const y of TB_LINES) L(TX, y, BX1, y, y === 0.957 || y === 1.34 || y === 1.847 || y === 2.23 || y === 2.612 || y === 3.245 || y === 3.877 || y === 4.51 || y === 5.267 || y === 5.9 ? "C-FRAME" : "C-FRAME2");
  L(9.605, BY0, 9.605, 0.95); L(9.605, 0.35, BX1, 0.35); L(9.605, 0.357, BX1, 0.357, "C-FRAME"); L(9.605, 0.357, BX1, 0.825);
  L(9.75, 3.245, 9.75, 3.37); L(9.75, 2.612, 9.75, 2.737);
  const H = 0.048;
  T(9.112, 6.222, H, "PROJECT"); split2(p.name, 30).forEach((s, i) => T(9.6, 6.1 - i * 0.12, H, s, 1));
  T(9.114, 5.807, H, "LOCATION"); split2(p.location, 30).forEach((s, i) => T(9.6, 5.56 - i * 0.135, H, s, 1));
  T(9.114, 5.175, H, "OWNER"); T(9.6, 4.572, H, p.owner, 1);
  T(9.114, 4.417, H, "DRAWING"); T(9.6, 3.94, H, p.drafter, 1);
  T(9.114, 3.785, H, "STRUCTURAL ENGINEER"); T(9.4, 3.307, H, p.engineer, 1); T(9.95, 3.307, H, p.license, 1);
  T(9.114, 3.152, H, "ARCHITECT"); T(9.114, 2.52, H, "ELECTRICAL ENGINEER"); T(9.114, 2.137, H, "SANITARY ENGINEER");
  T(9.114, 1.755, H, "TITLE :"); T(9.6, 1.5, 0.065, title, 1);
  T(9.114, 1.247, H, "DATE :"); T(9.6, 1.08, 0.0525, thDate(p.date), 1);
  T(9.114, 0.865, H, "Dwg. No."); T(9.661, 0.865, H, "Sheet No."); T(9.792, 0.265, H, "Total.");
}

// typical beam elevation (sheet 1) = the user's own drawing, line for line (src/elevationSample.js); (x0, y0) = its bottom-left
function elevation(d, X, x0, y0) {
  const E = ELEVATION_SAMPLE, P = (x, y) => [X + x0 + x, y0 + y];
  // dashed line types of the original (HIDDEN2, CENTER2) drawn as dash pieces; PHANTOM2 there has 15.9 m dashes = continuous at this size
  const pat = (lt) => (lt === "HIDDEN2" || lt === "CENTER2" ? E.ltypes?.[lt]?.pattern : null);
  for (const [a, b, c, e, col, lt] of E.lines) {
    const [p1x, p1y] = P(a, b), [p2x, p2y] = P(c, e), pp = pat(lt);
    d.withLt(pp ? lt : null, 1, () => d.line(p1x, p1y, p2x, p2y, "C-ELEV", col));
  }
  for (const [x, y, r, col] of E.circles) { const [px, py] = P(x, y); d.circle(px, py, r, "C-ELEV", col); }
  for (const [x, y, r, a0, a1, col] of E.arcs) { const [px, py] = P(x, y); d.arc(px, py, r, a0, a1, "C-ELEV", col); }
  for (const [x, y, h, t, rot, ha, va, ax, ay, col, wf] of E.texts) { const [px, py] = P(x, y); d.text(px, py, h, t, "C-ELEV", ha, va, rot, col, P(ax, ay), wf); }
  return x0 + E.w;
}

// items: [{ t, ext }] = the types in use (ext from extraSpec); project = name / location / owner / engineer / license / date
// standard ground beams printed on sheet 1 (user 2026-11-18: "GB กับ GB-A ใส่มาด้วย ไว้แค่แผ่นแรก"), as on the user's sheet EN-08:
// not from the analysis — a project type with the same name replaces them
export const STD_GROUND_BEAMS = [
  { name: "GB", b: 0.2, h: 0.2, top: "2-RB 9", topX: "", bot: "2-RB 9", botX: "", st: "RB 6", stSets: 1, sSup: 0.2, sMid: 0.2 },
  { name: "GB-A", b: 0.2, h: 0.2, top: "5-RB 9", topX: "", bot: "2-RB 9", botX: "", st: "RB 6", stSets: 1, sSup: 0.2, sMid: 0.2 },
];
export function beamSheetsDxf(itemsIn, mat, project = {}, title = "แบบขยายคาน", extra = {}) {
  const own = new Set(itemsIn.map((x) => x.t.name)), std = STD_GROUND_BEAMS.filter((t) => !own.has(t.name)).map((t) => ({ t, ext: { spans: 1, cant: 0 }, std: true }));
  const items = [...std, ...itemsIn]; // first → on sheet 1
  const d = new Dxf(), th = 0.035, cellW = (t) => Math.max(1.2, t.b + 1.0), pad = 0.18, tagH = 0.15;
  // panels: cells = sections of one type (one "ตลอดคาน" when it has no extra bars; + the cantilever "A")
  let panels = items.map(({ t, ext, std }) => {
    const cells = [];
    if (ext.spans > 0 || !ext.cant) beamSections(t, ext).forEach(([at, w]) => cells.push({ at, title: `${t.name} ${w}`, tag: t.name }));
    if (ext.cant > 0) cells.push({ at: "cant", title: `${t.name}A ตลอดคาน`, tag: `${t.name}A`, sub: cantNote(ext) });
    const w = cells.reduce((s) => s + cellW(t), 0) + 2 * pad;
    return { t, ext, cells: cells.map((c) => ({ ...c, t, ext })), w, h: t.h + 0.8, std };
  }).filter((x) => x.cells.length);
  // side widening sections (พอกข้างคาน, user 2026-11-20 "เอามาใส่ในแผ่นเดียวกับแบบขยายหน้าตัดคาน"): one panel per widening type × beam type,
  // placed after the beam types in the same rows (the drawing = engine/widenDetail.js model, its own title + sub under it)
  for (const g of extra.widens ?? []) { const [a, b, c, e] = g.model.box; panels.push({ t: null, model: g.model, cells: [{ model: g.model, tag: g.tag ?? "W" }], w: c - a + 2 * pad, h: e - b + 0.1, std: false }); }
  // joint details (level steps, depth changes) and their tables (2026-11-20, user "จัดหน้าอย่าให้เปลืองแผ่น ใช้ที่ว่างให้คุ้ม"): panels in the
  // same packed rows as the sections — no separate sheets; a long table is cut into pieces that each fit a sheet
  for (const g of [...(extra.groups ?? []), ...(extra.depthGroups ?? []), ...(extra.plantedGroups ?? [])]) { const [a, b, c, e] = g.model.box; panels.push({ t: null, cells: [{ model: g.model, tag: null }], w: c - a + 2 * pad, h: e - b + 0.05, std: false }); }
  const tables = [];
  if (extra.depth?.length) tables.push({ title: "ตารางจุดคานลึกต่างกันที่หัวเสา (หลังคานเท่ากัน)", cols: [0, 0.9, 1.9, 2.9, 3.6, 4.3, 5.3, 6.1], head: ["ชั้น", "ตำแหน่ง", "คานลึก", "คานตื้น", "ท้องต่าง", "เสา (ซม.)", "ldh ต้อง / มี", "วิธี"],
    rows: extra.depth.map((r) => [r.floorName ?? "", `(${r.p[0].toFixed(2)}, ${r.p[1].toFixed(2)})`, `${r.deep?.name ?? ""} ${Math.round((r.deep?.b ?? 0) * 100)}x${Math.round((r.deep?.h ?? 0) * 100)}`, `${r.sh?.name ?? ""} ${Math.round((r.sh?.b ?? 0) * 100)}x${Math.round((r.sh?.h ?? 0) * 100)}`,
      `${Math.round(r.dh * 100)} ซม.`, r.along ? (r.along * 100).toFixed(0) : "-", r.hook?.ldh ? `${r.hook.ldh} / ${r.hook.avail}` : "-", r.modeShort ?? r.mode]),
    ref: "อ้างอิง ACI 318-11 (ฐานของ ว.ส.ท.): 12.12.1 เหล็กบนต่อเนื่อง · 12.11.1 เหล็กล่างเข้าจุดรองรับ ≥ 15 ซม. · 12.11.2 มีแรงด้านข้าง เหล็กล่างยึดเต็มกำลัง · 12.5 ขอมาตรฐาน" });
  if (extra.planted?.length) tables.push({ title: "ตารางเสาตั้งบนคาน", cols: [0, 1.1, 2.4, 3.3, 4.3, 5.3, 6.3], head: ["เสา (ชั้น)", "บนคาน", "แรง P (กก.)", "เสา", "ฝังได้ / ldc (ซม.)", "แรงกด / 0.25f'c", "ผล"],
    rows: extra.planted.map((r) => [`${r.stack} (${r.floorName})`, r.beamName ? `${r.beamName} ${Math.round((r.beam?.b ?? 0) * 100)}x${Math.round((r.beam?.h ?? 0) * 100)}` : "ไม่มีคานรับ", Math.round(r.P).toLocaleString(),
      r.lv ? `${r.lv.Bx}x${r.lv.By} ${r.lv.n}-${r.lv.mainBar}` : "-", r.beam ? `${r.avail.toFixed(1)} / ${r.ldc.toFixed(1)}` : "-", r.beam ? `${r.fbr.toFixed(1)} / ${r.fAllow.toFixed(1)}` : "-", r.ok ? "ผ่าน" : "ไม่ผ่าน"]),
    ref: "อ้างอิง ACI 318-11 (ฐานของ ว.ส.ท.): 12.3.2 ระยะฝังรับแรงอัด ldc · 12.5 ขอมาตรฐานเมื่อเสามีแรงดึง · 7.8.1 ดัดเยื้อง 1:6 · 7.10.5.4 ปลอกเสาตัวแรก ≤ s/2 · แรงกด ≤ 0.25f'c (WSD)" });
  if (extra.joints?.length) tables.push({ title: "ตารางจุดคานต่างระดับ", cols: [0, 0.9, 1.8, 2.4, 3.4, 4.4, 5.2, 6.3], head: ["ชั้น / แนว", "ตำแหน่ง", "ต่าง (ซม.)", "คานตัวสูง", "คานตัวต่ำ", "เสา (ซม.)", "ldh ต้อง / มี (ซม.)", "วิธี / เหล็กผ่านรอยต่อ"],
    rows: extra.joints.map((r) => [`${r.floorName} / ${r.line + 1}`, `(${r.p[0].toFixed(2)}, ${r.p[1].toFixed(2)})`, (r.dz * 100).toFixed(0), r.hi?.name ?? "", r.lo?.name ?? "", r.along ? (r.along * 100).toFixed(0) : "-", r.hook?.ldh ? `${r.hook.ldh} / ${r.hook.avail}` : "-", r.needCut ? `ผ่านรอยต่อ ${r.lo?.top ?? ""}${r.addBar ? ` + ${r.addBar}` : ""}` : r.mode]),
    ref: (extra.joints.some((r) => r.hook?.ties) ? "ldh × 0.8: ปลอกเสา @ ≤ 3db ตลอดส่วนงอ + ปลายขอ ปลอกแรกห่างขอบงอ ≤ 2db (ACI 318-11 12.5.3b) · " : "") + "เสาสั้นกว่า ldh: เหล็กบนที่ระดับคานตัวต่ำ (รวมตัวเสริมผ่านรอยต่อ) = เหล็กที่ใช้ตรวจหัวเสาที่ h − Δ, ทาบกับเหล็กบนคานตัวสูง ≥ 1.3ld (ไม่สัมผัส Δ ≤ 15 ซม.), ในคานตัวต่ำ ≥ ld · อ้างอิง ACI 318-11 (ฐานของ ว.ส.ท.): 12.5 ขอมาตรฐาน ldh · 12.12.1 เหล็กโมเมนต์ลบยึดผ่านจุดรองรับ · 12.11.1 เหล็กล่างเข้าจุดรองรับ" });
  const RH = 0.085, maxRows = Math.floor((BY1 - BY0 - 0.6) / RH) - 6;
  for (const tb of tables) for (let k = 0; k < tb.rows.length; k += maxRows) { const part = tb.rows.slice(k, k + maxRows), last = k + maxRows >= tb.rows.length;
    panels.push({ t: null, cells: [{ table: { ...tb, title: k ? `${tb.title} (ต่อ)` : tb.title, rows: part, ref: last ? tb.ref : null }, tag: null }], w: TX - BX0, h: 0.22 + RH * (part.length + 1) + (last ? 0.12 : 0) + 0.06 - tagH, std: false }); }
  // the standard ground beams share one box (as on the user's sheet)
  const sp = panels.filter((x) => x.std); if (sp.length > 1) panels = [{ ...sp[0], cells: sp.flatMap((x) => x.cells), w: sp.reduce((a, x) => a + x.w, 0) - 2 * pad * (sp.length - 1), h: Math.max(...sp.map((x) => x.h)) }, ...panels.filter((x) => !x.std)];
  // rows: as few as the greedy packing needs, then the panels split over them so the row widths are as even as possible (order kept);
  // every row is stretched to the full width and each section sits in the middle of its equal slot (user 2026-11-18: "จัดให้สมมาตร")
  const AW = TX - BX0, sheets = [];
  let nRows = 0; { let w = Infinity; for (const pn of panels) { if (w + pn.w > AW + 1e-9) { nRows++; w = pn.w; } else w += pn.w; } }
  const splitRows = (list, n) => { // linear partition: minimise the widest row
    const N = list.length, pre = [0]; list.forEach((p, k) => pre.push(pre[k] + p.w));
    const best = Array.from({ length: n + 1 }, () => Array(N + 1).fill(Infinity)), cut = Array.from({ length: n + 1 }, () => Array(N + 1).fill(0)); best[0][0] = 0;
    for (let r = 1; r <= n; r++) for (let e = 1; e <= N; e++) for (let s0 = r - 1; s0 < e; s0++) { const v = Math.max(best[r - 1][s0], pre[e] - pre[s0]); if (v < best[r][e] - 1e-12) { best[r][e] = v; cut[r][e] = s0; } }
    const out = []; let e = N; for (let r = n; r >= 1; r--) { const s0 = cut[r][e]; out.unshift(list.slice(s0, e)); e = s0; }
    return out.filter((x) => x.length);
  };
  const rows = splitRows(panels, Math.max(1, Math.min(nRows, panels.length))).map((ps) => { const w = ps.reduce((a, p) => a + p.w, 0); return { panels: ps.map((p) => ({ ...p, w: (p.w * AW) / w })), h: Math.max(...ps.map((p) => p.h)) }; });
  let sheet = null;
  const newSheet = () => { sheet = { rows: [], bottom: sheets.length === 0 ? BY0 + 2.1 : BY0 }; sheets.push(sheet); };
  newSheet();
  for (const r of rows) { const used = sheet.rows.reduce((a, x) => a + x.h + tagH, 0); if (BY1 - used - r.h - tagH < sheet.bottom - 1e-9 && sheet.rows.length) newSheet(); sheet.rows.push(r); }
  for (const sh of sheets) { // spare height shared by the rows (≤ 0.5 m each), so a part-filled sheet is not all at the top
    const used = sh.rows.reduce((a, x) => a + x.h + tagH, 0), add = Math.min(0.5, (BY1 - sh.bottom - used) / sh.rows.length);
    let y = BY1; for (const r of sh.rows) { r.h += Math.max(0, add); r.y1 = y; r.y0 = y - r.h - tagH; y = r.y0; }
  }
  sheets.forEach((sh, k) => {
    const X = k * (SW + 0.5);
    frame(d, X, project, sheets.length > 1 ? `${title} (${k + 1}/${sheets.length})` : title);
    for (const row of sh.rows) {
      let x = BX0;
      for (const pn of row.panels) {
        const yb = row.y0 + tagH, slot = pn.w / pn.cells.length, tags = {};
        pn.cells.forEach((c, n) => {
          if (c.table) { const tb = c.table, X0 = X + x + 0.15, th = 0.045; let y = row.y1 - 0.12; // a table across the row
            d.text(X0, y, 0.06, tb.title, "C-TITLE", 0, 0); y -= 0.12;
            tb.head.forEach((t, i) => d.text(X0 + tb.cols[i], y, th, t, "C-TEXT", 0, 0)); d.line(X0 - 0.05, y - 0.03, X + x + pn.w - 0.15, y - 0.03, "C-FRAME2"); y -= 0.1;
            for (const r of tb.rows) { r.forEach((t, i) => d.text(X0 + tb.cols[i], y, th, t, "C-TEXT", 0, 0)); y -= RH; }
            if (tb.ref) d.text(X0, y - 0.04, 0.04, tb.ref, "C-TEXT", 0, 0); return; }
          if (c.model) { const [a, b, cc, e] = c.model.box, xc = x + slot * (n + 0.5); // a widening section: centred in its slot and in the row height
            emitModel(d, c.model, X + xc - (a + cc) / 2, yb + (row.h - (e - b)) / 2 - b); if (c.tag) (tags[c.tag] ??= []).push(xc); return; }
          const xc = x + slot * (n + 0.5), gw = groupW(c.t, c.at, c.ext, th), csy = yb + 0.42 + (row.h - 0.8 - c.t.h) / 2;
          section(d, c.t, mat, c.at, c.ext, X + xc - gw / 2, csy, c.title, th, c.sub); (tags[c.tag] ??= []).push(xc);
        });
        for (const [tag, xs] of Object.entries(tags)) { const xm = xs.reduce((s, v) => s + v, 0) / xs.length; d.circle(X + xm, row.y0 + tagH / 2, 0.055, "C-TAG"); d.text(X + xm, row.y0 + tagH / 2, 0.05, tag, "C-TAG", 1, 2); }
        x += pn.w;
        if (x < TX - 1e-6) d.line(X + x, row.y0, X + x, row.y1, "C-FRAME2");
      }
      d.line(X + BX0, row.y0, X + TX, row.y0, "C-FRAME2"); d.line(X + BX0, row.y0 + tagH, X + TX, row.y0 + tagH, "C-FRAME2");
    }
    if (k === 0) {
      const ew = ELEVATION_SAMPLE.w, nw = 2.75, ex0 = BX0 + Math.max(0.2, (AW - ew - 0.45 - nw) / 2), xe = elevation(d, X, ex0, BY0 + 0.15), nx = X + xe + 0.45; // elevation + notes centred in the width
      const notes = ["หมายเหตุ", `1. ระยะหุ้มคอนกรีตของคานไม่น้อยกว่า ${mat.cover ?? 3} ซม.`, "2. L = ระยะศูนย์ถึงศูนย์ของที่รองรับ เหล็กเสริมพิเศษบนวัดจากศูนย์เสาแต่ละข้าง เหล็กเสริมพิเศษล่างวางกึ่งกลางช่วง",
        "3. ความยาวเหล็กเสริมพิเศษตามที่ระบุในรูปตัดของแต่ละ type (L/4, L/3, 3L/5, 4L/5 หรือยาวตลอดช่วง ตามผลตรวจระยะตัดเหล็ก)",
        "4. คานยื่น (A) เหล็กบนทั้งหมดยาวตลอดคานยื่น งอขอที่ปลาย และฝากเข้าช่วงหลังตามที่ระบุใต้รูปตัด", "5. เหล็กปลอกงอขอ 90° ยาว 6 เท่าของขนาดเหล็ก ไม่น้อยกว่า 7.5 ซม. · ทุกชั้นของเหล็กเสริมมีอย่างน้อย 2 เส้น",
        ...(extra.widens?.length ? ["5. พอกข้างคาน (W) หล่อพร้อมคานเต็มความลึก ปลอกส่วนพอกโอบเหล็กมุมของคาน ผิวนอกผนังเสมอผิวนอกส่วนพอก (ACI 318-11 11.6 μ = 1.4 · 11.5.2.1 · 12.13.3)"] : [])];
      notes.forEach((s, i) => { const parts = split2(s, 62); parts.forEach((q, j) => d.text(nx, BY0 + 1.85 - i * 0.16 - j * 0.07, i ? 0.042 : 0.056, q, i ? "C-TEXT" : "C-TITLE", 0, 0)); });
    }
  });
  return { dxf: d.toString(), sheets: sheets.length };
}

// save a text file: try a download, and always offer the save box of the app (App listens to "structcalc:savefile") because the
// claude.ai frame blocks downloads (user 2026-11-18: "กดส่งออกไม่ได้") — new tab / copy the text
export async function downloadText(text, name, type = "application/dxf") {
  const r = await saveFile(name, text); // claude.ai web copy: the platform's save (DXF goes inside a .zip)
  if (r?.status === "saved" || r?.status === "declined") { window.dispatchEvent(new CustomEvent("structcalc:notice", { detail: r.status === "saved" ? { ok: true, text: `บันทึก ${r.filename} แล้ว${r.filename !== name ? ` (แตกไฟล์ zip จะได้ ${name})` : ""}` } : { ok: false, text: "ยกเลิกการบันทึก" } })); return; }
  const url = URL.createObjectURL(new Blob([text], { type }));
  try { const a = Object.assign(document.createElement("a"), { href: url, download: name }); document.body.appendChild(a); a.click(); a.remove(); } catch { /* blocked */ }
  window.dispatchEvent(new CustomEvent("structcalc:savefile", { detail: { name, url, text } }));
}

// stair detail sheets (user 2026-11-19, their sheet ST-1 as the model): the sections of engine/stairDetail.js at 1:25 (true size in
// metres) on the same A3 frame, packed in rows; a model primitive → DXF entity (dashed lines as dash pieces, no extra LTYPE entries —
// see the beam sheet note; distribution / corner bars as LWPOLYLINE donuts with a constant width, as on the user's drawing)
export function stairSheetsDxf(secs, project = {}, title = "แบบขยายบันได") {
  const d = new Dxf(), n = modelSheets(d, secs, project, title, 0);
  return { dxf: d.toString(), sheets: n };
}
// lattice wall-plate trusses (2026-12-03): one elevation per truss (identical ones once, with their tags), 1:25 (1:50 for spans > 7.5 m)
export function trussSheetsDxf(plates, project = {}, title = "แบบขยายอะเสโครงถัก") {
  const by = new Map();
  for (const m of plates.filter((x) => x.r?.truss)) {
    const t = m.r.truss, key = [t.shape.L.toFixed(2), t.shape.depth, t.shape.n, ...Object.values(t.groups).map((g) => `${g.count}${g.section.name}`)].join("|");
    if (!by.has(key)) by.set(key, { t, tags: [] });
    by.get(key).tags.push(m.tag);
  }
  const secs = [...by.values()].map(({ t, tags }) => ({ model: trussDetailModel(t, { k: t.shape.L > 7.5 ? 0.5 : 1, title: `อะเสโครงถัก ${tags.join(", ")}` }) }));
  if (!secs.length) return { error: "ยังไม่มีช่วงที่เป็นโครงถัก" };
  const d = new Dxf(), n = modelSheets(d, secs, project, title, 0);
  return { dxf: d.toString(), sheets: n, types: secs.length };
}
// trussed roof (ระบบโครงถัก): one elevation per truss type (T1, G1, H1, J1 …) with its count
export function roofTrussSheetsDxf(TRs, project = {}, title = "แบบขยายโครงถักหลังคา") {
  const KIND = { common: "โครงถักหลัก", girder: "โครงถักรับ", gable: "โครงถักหน้าจั่ว", jack: "โครงถักขาเดียว", hip: "โครงถักตะเข้" };
  const secs = TRs.flatMap((TR) => TR.types).filter((y) => y.list[0].r?.geo).map((y) => { const t = y.list[0].r;
    return { model: trussDetailModel(t, { k: 0.5, title: `${y.tag} ${KIND[y.kind]} × ${y.list.length}` }) }; });
  if (!secs.length) return { error: "ยังไม่มีโครงถัก" };
  const d = new Dxf(), n = modelSheets(d, secs, project, title, 0);
  return { dxf: d.toString(), sheets: n, types: secs.length };
}
// models packed in rows on A3 1:25 sheets placed from x = X0 (stairs, footing details); returns the number of sheets
export function modelSheets(d, secs, project, title, X0 = 0, first = 1, total = 0) {
  const AW = TX - BX0 - 0.3, AH = BY1 - BY0 - 0.3, sheets = [];
  let sh = null, y = 0, rowH = 0, x = 0;
  for (const s of secs) {
    const [a, b, c, e] = s.model.box, w = c - a, h = e - b;
    if (!sh || x + w > AW + 1e-9) { // new row
      if (sh && y + rowH + h <= AH + 1e-9) { y += rowH; x = 0; rowH = 0; } else { sh = []; sheets.push(sh); y = 0; x = 0; rowH = 0; }
    }
    sh.push({ s, x, y, w, h }); x += w + 0.25; rowH = Math.max(rowH, h + 0.25);
  }
  const nAll = total || sheets.length;
  sheets.forEach((list, k) => {
    const X = X0 + k * (SW + 0.5);
    frame(d, X, project, nAll > 1 ? `${title} (${first + k}/${nAll})` : title);
    // the sections of a sheet centred in the drawing area (a stair section at 1:25 often fills a sheet alone)
    const usedH = Math.max(...list.map((it) => it.y + it.h)), dy = Math.max(0, (AH - usedH) / 2);
    for (const it of list) {
      const rowW = Math.max(...list.filter((o) => o.y === it.y).map((o) => o.x + o.w)), dx = Math.max(0, (AW - rowW) / 2);
      const [a, , , e] = it.s.model.box, ox = X + BX0 + 0.15 + dx + it.x - a, oy = BY1 - 0.15 - dy - it.y - e;
      emitModel(d, it.s.model, ox, oy);
    }
  });
  return sheets.length;
}
export function emitModel(d, m, ox, oy) {
  const P = (p) => [ox + p[0], oy + p[1], p[2] ?? 0];
  for (const q of m.items) {
    const p = q.dl ? { ...q, layer: q.dl } : q; // dl = the layer name in the file (footing details use the user's own layers)
    const c = p.c ?? 0; // colour per entity (footing sheets, as on the user's drawing); 0 = by layer
    if (p.t === "line") {
      // dashed = ONE line with a line type (dash-dot CENTER2 ≈ 0.2 m pattern at 1:25, or the item's own lt / lts)
      if (!p.dash) { d.line(ox + p.x1, oy + p.y1, ox + p.x2, oy + p.y2, p.layer, c); continue; }
      d.withLt(p.lt ?? "CENTER2", p.lts ?? 0.18, () => d.line(ox + p.x1, oy + p.y1, ox + p.x2, oy + p.y2, p.layer, c));
    } else if (p.t === "poly") d.withLt(p.lt, p.lts ?? 1, () => d.poly(p.pts.map(P), p.layer, !!p.closed, 0, c));
    else if (p.t === "circle") d.withLt(p.lt, p.lts ?? 1, () => d.circle(ox + p.x, oy + p.y, p.r, p.layer, c));
    else if (p.t === "disk") { const r = p.r / 2; d.poly([[ox + p.x - r, oy + p.y, 1], [ox + p.x + r, oy + p.y, 1]], p.layer, true, p.r, c); }
    else if (p.t === "solid") { const w = p.y1 - p.y0, ym = (p.y0 + p.y1) / 2; d.poly([[ox + p.x0, oy + ym], [ox + p.x1, oy + ym]], p.layer, false, w, c); }
    else if (p.t === "dim") d.dimension(p, ox, oy);
    else if (p.t === "hatch") d.hatch(p.pts.map(P), p.pat, p.layer, c);
    else if (p.t === "leader") d.leader(p.pts.map(P), p.layer, c);
    else if (p.t === "arrow") d.arrow(ox + p.x, oy + p.y, p.dx, p.dy, p.L, p.w, p.layer, c);
    else if (p.t === "tri") d.poly([[ox + p.x, oy + p.y], [ox + p.x - p.s * 0.6, oy + p.y + p.s], [ox + p.x + p.s * 0.6, oy + p.y + p.s]], p.layer, true, 0, c);
    else if (p.t === "text") d.text(ox + p.x, oy + p.y, p.h, p.s, p.layer, p.ha ?? 0, p.va ?? 0, p.rot ?? 0, c);
  }
}
