// Short posts (floor.colTop): a column that ends at a beam inside the storey (stair landing beam). Checks: the landing beam is carried
// (no dropped load, 3D frame solves), the post supports only its level, its length = its top, the load reaches the beam below it.
// usage: node cli/shortpost-check.mjs
import { analyzeFrame } from "../web/engine/frame.js";
import { DEFAULT_BEAM_TYPES, DEFAULT_COLUMN_TYPES } from "../web/engine/floor.js";
let n = 0, bad = 0;
const ok = (name, c, info = "") => { n++; if (!c) bad++; console.log(`${c ? "ok  " : "FAIL"} ${name}${info ? ` — ${info}` : ""}`); };
const grid = (xs, ys) => xs.flatMap((x) => ys.map((y) => [x, y]));
const box = (xs, ys) => [...xs.slice(0, -1).flatMap((x, i) => ys.map((y) => ({ a: [x, y], b: [xs[i + 1], y] }))), ...ys.slice(0, -1).flatMap((y, i) => xs.map((x) => ({ a: [x, y], b: [x, ys[i + 1]] })))];
const mk = (posts) => {
  const xs = [0, 4, 8], ys = [0, 4], cols = grid(xs, ys);
  const gb = { name: "GB", h: 1.5, t: 0.1, finish: 0, live: 0, columns: cols, beams: [...box(xs, ys), { a: [4, 4], b: [4, 5.2] }, { a: [8, 4], b: [8, 5.2] }], panels: {}, walls: [], stairs: [], cants: [], lineLoads: [], pointLoads: [] };
  const f2 = { name: "F2", h: 3, t: 0.12, finish: 100, live: 200, columns: [...cols, ...(posts ? [[4, 5.2], [8, 5.2]] : [])], colTop: posts ? { "4.00,5.20": 1.5, "8.00,5.20": 1.5 } : undefined,
    beams: [...box(xs, ys), { a: [4, 5.2], b: [8, 5.2], lvl: 1.5 }], panels: {}, walls: [], stairs: [], cants: [], lineLoads: [], pointLoads: [] };
  const roof = { name: "R", h: 3, t: 0, finish: 0, live: 0, columns: cols, beams: box(xs, ys), panels: {}, walls: [], stairs: [], cants: [], lineLoads: [], pointLoads: [] };
  return { mat: { fcPrime: 240, F: 0.45, capFc: true, fy: 4000, fys: 2400, Es: 2040000, cover: 3 }, floors: [gb, f2, roof], beamTypes: DEFAULT_BEAM_TYPES, colTypes: DEFAULT_COLUMN_TYPES, lateral: { asked: true } };
};
const r0 = analyzeFrame(mk(false)), r1 = analyzeFrame(mk(true));
ok("without posts: landing beam load flagged as dropped + result incomplete", r0.incomplete.length >= 1 && r0.incomplete.some((w) => /ไม่ได้ส่งลงเสา/.test(w)));
ok("with short posts: nothing incomplete, 3D frame solved", r1.incomplete.length === 0 && !!r1.frame3d);
const posts = r1.columns.filter((c) => c.top != null);
ok("two posts, length 1.50 = their top", posts.length === 2 && posts.every((c) => c.L === 1.5 && c.Lu <= 1.5));
const sp = r1.floors[1].spans.find((s) => r1.floors[1].lines[s.line]?.lvl), q = 2400 * sp.type.b * sp.type.h * 4, Ptop = posts.reduce((s, c) => s + c.Ptop, 0);
ok("posts carry exactly the landing beam (its self weight here), not the floor beams", Math.abs(Ptop - q) < 0.02 * q, `${Math.round(Ptop)} vs ${Math.round(q)}`);
const f3 = r1.frame3d?.base ?? [], Rz = f3.reduce((s, b) => s + (b.R?.[2] ?? 0), 0), R0 = (r0.frame3d?.base ?? []).reduce((s, b) => s + (b.R?.[2] ?? 0), 0);
ok("3D frame solves only with the posts", !!r1.frame3d && Rz > 0);
ok("posts stand on the ground beam stubs (checked as planted columns)", (r1.planted ?? []).filter((x) => posts.some((c) => c.stack === x.stack)).length === 2);
ok("floor beam ending at the post is not supported by it (stub = cantilever)", r1.floors[1].spans.every((s) => !(s.kind !== "cantilever" && (Math.hypot(s.b[0] - 4, s.b[1] - 5.2) < 0.01 || Math.hypot(s.a[0] - 4, s.a[1] - 5.2) < 0.01) && !(r1.floors[1].lines[s.line]?.lvl))));
{ // a wall on the landing beam loads that beam (no "not on a beam" warning); posts follow the landing beam when its level moves (1.50 → 1.60)
  const fr = mk(true); fr.floors[1].walls = [{ a: [4, 5.2], b: [8, 5.2], kind: "brick", h: 2, hAuto: false, open: 0, layers: 1 }]; fr.floors[1].beams.find((b) => b.lvl).lvl = 1.6;
  const r = analyzeFrame(fr), ln = r.floors[1].lines.find((l) => l.lvl), q = ln.slab.filter((x) => String(x.from).startsWith("ผนัง")).reduce((t, x) => t + x.wa * (x.b - x.a), 0);
  ok("wall on the landing beam: whole wall load on that beam, no warning", q > 0 && Math.abs(q - r.floors[1].walls[0].q * 4) < 1e-6 && !r.warnings.some((w) => /ไม่อยู่บนคาน/.test(w)), `${Math.round(q)} kg`);
  ok("landing beam moved to 1.60: short posts follow (top 1.60), nothing incomplete", r.columns.filter((c) => c.top != null).every((c) => c.top === 1.6) && r.incomplete.length === 0);
}
console.log(`shortpost-check: ${n - bad}/${n}${bad ? ` · ${bad} FAILED` : " all ok"}`);
process.exit(bad ? 1 : 0);
