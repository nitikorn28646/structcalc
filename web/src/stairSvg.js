// Primitives of engine/stairDetail.js → one SVG string (app panel, report, tests). Model units = metres, y up; SVG y down.
// poly points may carry a DXF bulge as the third value (arc to the next point, + = counter-clockwise in y-up).
import { dimParts } from "../engine/dimParts.js";
const COL = {
  "C-CONC": "#1f2937", "C-STIRRUP": "#0f766e", "C-BAR": "#b91c1c", "C-BAR-EXTRA": "#1d4ed8", "C-DIM": "#4b5563",
  "C-TEXT": "#111827", "C-TITLE": "#111827", "C-ELEV": "#6b7280", "C-FRAME2": "#9ca3af",
};
const W = { "C-CONC": 1.4, "C-STIRRUP": 1.0, "C-BAR": 1.6, "C-BAR-EXTRA": 1.6, "C-DIM": 0.6, "C-TEXT": 0.6, "C-TITLE": 0.9, "C-ELEV": 0.6, "C-FRAME2": 0.6 };
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// noDims (report figures, user 2026-12-22 "บันไดในรายการคำนวณไม่ต้องใส่ระยะ"): dimensions left out, box fitted to what is left
function fitBox(items, pad = 0.08) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; const add = (x, y) => { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y); };
  for (const p of items) {
    if (p.t === "line") { add(p.x1, p.y1); add(p.x2, p.y2); }
    else if (p.t === "poly") p.pts.forEach((q) => add(q[0], q[1]));
    else if (p.t === "circle" || p.t === "disk") { add(p.x - p.r, p.y - p.r); add(p.x + p.r, p.y + p.r); }
    else if (p.t === "text") { const wd = String(p.s).length * p.h * 0.62, l = (p.ha ?? 0) === 0 ? 0 : p.ha === 1 ? wd / 2 : wd; add(p.x - l, p.y - p.h); add(p.x - l + wd, p.y + p.h * 1.2); }
    else if (p.x != null) add(p.x, p.y);
  }
  return [a - pad, b - pad, c + pad, d + pad];
}
export function stairSvgString(model0, { px = 190, mono = false, noDims = false } = {}) {
  const model = noDims ? (() => { const items = model0.items.filter((q) => q.t !== "dim" && q.layer !== "C-DIM"); return { ...model0, items, box: fitBox(items), svgBox: null }; })() : model0;
  const [x0, y0, x1, y1] = model.svgBox ?? model.box, k = px, X = (x) => ((x - x0) * k).toFixed(2), Y = (y) => ((y1 - y) * k).toFixed(2);
  const col = (l) => (mono ? "#111" : COL[l] ?? "#111"), sw = (l, bar) => (bar ? Math.max(1.3, bar * k * 0.9) : W[l] ?? 0.8);
  const out = [];
  const path = (pts, closed) => {
    let d = `M${X(pts[0][0])} ${Y(pts[0][1])}`;
    for (let i = 1; i < pts.length + (closed ? 1 : 0); i++) {
      const p = pts[i - 1], q = pts[i % pts.length], b = p[2] ?? 0;
      if (Math.abs(b) > 1e-9) {
        const ch = Math.hypot(q[0] - p[0], q[1] - p[1]), ang = 4 * Math.atan(Math.abs(b)), r = ch / (2 * Math.sin(ang / 2));
        d += ` A${(r * k).toFixed(2)} ${(r * k).toFixed(2)} 0 ${ang > Math.PI ? 1 : 0} ${b > 0 ? 0 : 1} ${X(q[0])} ${Y(q[1])}`;
      } else d += ` L${X(q[0])} ${Y(q[1])}`;
    }
    return d + (closed ? " Z" : "");
  };
  const hatchId = "sh" + Math.random().toString(36).slice(2, 7);
  out.push(`<defs><pattern id="${hatchId}" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="7" stroke="#9ca3af" stroke-width="0.6"/></pattern><pattern id="${hatchId}s" width="6" height="6" patternUnits="userSpaceOnUse"><circle cx="1.2" cy="1.4" r="0.5" fill="#6b7280"/><circle cx="4.1" cy="2.6" r="0.4" fill="#6b7280"/><circle cx="2.4" cy="4.8" r="0.5" fill="#6b7280"/></pattern><pattern id="${hatchId}e" width="10" height="10" patternUnits="userSpaceOnUse"><path d="M0 1.2H5M0 3H5M0 4.8H5M6.2 5V10M8 5V10M9.6 5V10" stroke="#6b7280" stroke-width="0.6"/></pattern></defs>`);
  for (const p of model.items.flatMap((q) => (q.t === "dim" ? dimParts(q) : [q]))) { // dimensions drawn from their parts (engine/dimParts.js)
    const c = col(p.layer);
    if (p.t === "line") out.push(`<line x1="${X(p.x1)}" y1="${Y(p.y1)}" x2="${X(p.x2)}" y2="${Y(p.y2)}" stroke="${c}" stroke-width="${sw(p.layer)}"${p.dash ? ' stroke-dasharray="6 3 1.5 3"' : ""}/>`);
    else if (p.t === "poly") {
      const fill = p.solid ? c : p.fill ? `url(#${hatchId})` : "none";
      out.push(`<path d="${path(p.pts, p.closed)}" fill="${fill}" stroke="${c}" stroke-width="${p.solid ? 0.5 : sw(p.layer, p.bar)}" stroke-linejoin="round" stroke-linecap="round"${p.lt ? ' stroke-dasharray="4 2.5"' : ""}/>`);
    } else if (p.t === "circle") out.push(`<circle cx="${X(p.x)}" cy="${Y(p.y)}" r="${Math.max(1.6, p.r * k).toFixed(2)}" fill="none" stroke="${c}" stroke-width="1"${p.lt ? ' stroke-dasharray="4 2.5"' : ""}/>`);
    else if (p.t === "disk") out.push(`<circle cx="${X(p.x)}" cy="${Y(p.y)}" r="${Math.max(1.5, p.r * k).toFixed(2)}" fill="${c}"/>`);
    else if (p.t === "hatch") out.push(`<path d="${path(p.pts, true)}" fill="url(#${hatchId}${p.pat === "EARTH" ? "e" : "s"})" stroke="none"/>`);
    else if (p.t === "leader") { const [a, b] = p.pts, L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L, q = [a[0] + ux * 0.03, a[1] + uy * 0.03];
      out.push(`<path d="${path(p.pts, false)}" fill="none" stroke="${c}" stroke-width="0.6"/><path d="M${X(a[0])} ${Y(a[1])} L${X(q[0] - uy * 0.005)} ${Y(q[1] + ux * 0.005)} L${X(q[0] + uy * 0.005)} ${Y(q[1] - ux * 0.005)} Z" fill="${c}"/>`); }
    else if (p.t === "arrow") { const nx = -p.dy, ny = p.dx, bx = p.x + p.dx * p.L, by = p.y + p.dy * p.L, h = p.w / 2;
      out.push(`<path d="M${X(p.x)} ${Y(p.y)} L${X(bx + nx * h)} ${Y(by + ny * h)} L${X(bx - nx * h)} ${Y(by - ny * h)} Z" fill="${c}"/>`); }
    else if (p.t === "tri") out.push(`<path d="M${X(p.x)} ${Y(p.y)} l${(-p.s * k * 0.6).toFixed(2)} ${(-p.s * k).toFixed(2)} h${(p.s * k * 1.2).toFixed(2)} Z" fill="${c}"/>`);
    else if (p.t === "text") {
      const anchor = ["start", "middle", "end"][p.ha ?? 0], base = ["alphabetic", "text-after-edge", "central", "hanging"][p.va ?? 0];
      out.push(`<text x="${X(p.x)}" y="${Y(p.y)}" font-size="${(p.h * k * 1.25).toFixed(2)}" text-anchor="${anchor}" dominant-baseline="${base}" fill="${c}" stroke="#fff" stroke-width="${(p.h * k * 0.22).toFixed(2)}" paint-order="stroke" stroke-linejoin="round"${p.rot ? ` transform="rotate(${(-p.rot).toFixed(2)} ${X(p.x)} ${Y(p.y)})"` : ""}${p.layer === "C-TITLE" ? ' font-weight="700"' : ""}>${esc(p.s)}</text>`);
    }
  }
  const w = ((x1 - x0) * k).toFixed(0), h = ((y1 - y0) * k).toFixed(0);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="100%" style="max-width:${w}px;font-family:Sarabun,Tahoma,sans-serif" role="img">${out.join("")}</svg>`;
}
