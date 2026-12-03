// Lattice truss engine checks (2026-12-03): node cli/truss-check.mjs
import { allowFa, checkMember, designTruss, solveTruss2D, trussGeometry, trussShape } from "../web/engine/roofTruss.js";
import { post } from "../web/engine/roofMembers.js";
import { findSection } from "../web/engine/steelSections.js";
import { trussSheetsDxf } from "../web/src/beamDetailDxf.js";
let n = 0, fail = 0; const ok = (c, m) => { n++; if (!c) { fail++; console.log("FAIL", m); } };
const near = (a, b, tol) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
// 1. pin-jointed (all bars), loads at the top joints: chord forces by the method of sections, deflection by virtual work
const sh = trussShape(6, { depth: 0.6, panels: 4 }), geo = trussGeometry(sh), E = 2.1e10, A = 5e-4;
const loads = geo.nodes.map((nd, i) => ({ n: i, P: nd.top && nd.x > 1e-6 && nd.x < 6 - 1e-6 ? 1000 : 0 })).filter((l) => l.P);
const bars = geo.members.map(() => ({ E, A, I: 0, beam: false, w: 0 }));
const r = solveTruss2D(geo, bars, loads), W = 3000;
ok(near(r.R[0] + r.R[1], W, 1e-9) && near(r.R[0], 1500, 1e-9), `reactions ${r.R}`);
// bottom chord member between B(i), B(i+1): section at x = (i+1)·p through the top joint → N = M(x)/depth (tension)
const M = (x) => 1500 * x - loads.reduce((s, l) => s + (geo.nodes[l.n].x < x - 1e-9 ? l.P * (x - geo.nodes[l.n].x) : 0), 0);
r.members.filter((m) => m.g === "bot").forEach((m, i) => ok(near(m.N, M((i + 1) * sh.p) / sh.depth, 1e-6), `bot chord ${i}: ${m.N} vs ${M((i + 1) * sh.p) / sh.depth}`));
// top chord member T(i)-T(i+1): section through B(i) at x = (i + ½)p → N = −M/depth
r.members.filter((m) => m.g === "top").forEach((m, i) => ok(near(m.N, -M((i + 0.5) * sh.p) / sh.depth, 1e-6), `top chord ${i}`));
// virtual work: δ at midspan joint = Σ N·n·L/(EA), n from a unit load there
const mid = geo.nodes.findIndex((nd) => nd.top && Math.abs(nd.x - 3) < 1e-9), u = solveTruss2D(geo, bars, [{ n: mid, P: 1 }]);
const vw = r.members.reduce((s, m, i) => s + (m.N * u.members[i].N * m.L) / (E * A), 0);
ok(near(-r.U[mid * 3 + 1], vw, 1e-6), `virtual work δ ${-r.U[mid * 3 + 1]} vs ${vw}`);
// webs: |N| = V / sinα in each panel
const sin = sh.depth / Math.hypot(sh.depth, sh.p / 2);
r.members.filter((m) => m.g === "web").forEach((m, k) => { const i = Math.floor(k / 2), V = 1500 - loads.filter((l) => geo.nodes[l.n].x < i * sh.p + sh.p / 2 - 1e-9).reduce((s, l) => s + l.P, 0);
  ok(near(Math.abs(m.N), Math.abs(V) / sin, 1e-6), `web ${k}: ${m.N} vs ${V / sin}`); });
// 2. chords as beams + UDL on the top chord: equilibrium, local chord bending ≈ wp²/12…wp²/8, chord axial ≈ M/depth at midspan
const geo2 = trussGeometry(sh), w = 500, props = geo2.members.map((m) => ({ E, A, I: 2e-7, beam: m.g !== "web", w: m.g === "top" ? w : 0 }));
const r2 = solveTruss2D(geo2, props, []);
ok(near(r2.R[0] + r2.R[1], w * 6, 1e-9), `UDL ΣR ${r2.R[0] + r2.R[1]}`);
const topMax = Math.max(...r2.members.filter((m) => m.g === "top").map((m) => m.Mmax)), wp = w * sh.p ** 2;
ok(topMax > wp / 16 && topMax < wp / 6, `top chord local M ${topMax} vs wp² ${wp}`);
const botMid = r2.members.filter((m) => m.g === "bot")[1], Mm = (w * 6 * 6) / 8;
ok(near(botMid.N, (w * 3 * 3 - (w * 3 * 3) / 2 + 0) / sh.depth, 0.05) || near(botMid.N, Mm / sh.depth, 0.08), `bottom chord near mid ${botMid.N} vs ${Mm / sh.depth}`);
// 3. allowable Fa = post() Fa (same AISC formula), slenderness limits
const s = findSection("SHS", "50x50x2.3");
const pr = post({ section: s, grade: "Fe-24", E: 2100000, P: 1000, L: 2 });
ok(near(allowFa((2 * 100) / Math.min(s.rx, s.ry), 2400, 2100000), pr.Fa, 1e-12), "Fa = post Fa");
const c1 = checkMember({ N: -1000, Mmax: 0, L: 2 }, s, 1, 2, 2, 2400, 2100000);
ok(near(c1.util, 1000 / s.A / pr.Fa, 1e-12) && c1.limit === 200, "compression util");
const c2 = checkMember({ N: 1000, Mmax: 0, L: 2 }, s, 1, 2, 2, 2400, 2100000);
ok(near(c2.util, 1000 / s.A / 1440, 1e-12) && c2.limit === 300, "tension util");
const c3 = checkMember({ N: -100, Mmax: 50, L: 1 }, s, 1, 1, 1, 2400, 2100000);
ok(c3.eq === "H1-3" && near(c3.util, 100 / s.A / c3.Fa + 5000 / s.Sx / 1440, 1e-12), "H1-3 small axial");
// 4. design: every member passes, ΣR = loads + weight, deflection ≤ allowed, point load joint added, depth rules
const d = designTruss(8, 400, [{ a: 3, P: 500 }], { braceTop: 1 });
ok(d.ok && d.members.every((m) => m.chk.ok) && d.d <= d.dAllow, "design 8 m passes");
ok(near(d.R[0] + d.R[1], 400 * 8 + 500 + d.weight, 1e-9), "design ΣR");
ok(d.geo.nodes.some((nd) => nd.top && Math.abs(nd.x - 3) < 1e-9), "joint under the point load");
ok(trussShape(2).depth === 0.3 && trussShape(8).depth === 0.8 && trussShape(8.3).depth === 0.85 && trussShape(6, { depth: 0.5 }).n === 6, "depth / panels");
const lighter = designTruss(8, 400, [], { top: "SHS:25x25x1.6", bot: "SHS:25x25x1.6", web: "SHS:25x25x1.6" });
ok(!lighter.ok && lighter.groups.top.fixed, "fixed tiny sections fail");
const both = designTruss(6, 300, [], { top: "auto:C", bot: "auto:RHS", web: "auto:SHS", cTop: 2 });
ok(both.groups.top.section.type === "C" && both.groups.bot.section.type === "RHS" && both.groups.top.count === 2, "section type per group");
// 5. DXF elevation: identical trusses drawn once, every member a line, no NaN
const pl = [3.5, 4.5, 3.5].map((L, i) => ({ tag: `A${i + 1}`, r: { truss: designTruss(L, 350, []) } }));
const dx = trussSheetsDxf(pl, {});
ok(dx.types === 2 && dx.sheets >= 1 && !/NaN|undefined/.test(dx.dxf), `DXF types ${dx.types}`);
const nLines = (dx.dxf.match(/\nLINE\n/g) ?? []).length, nMem = pl[0].r.truss.members.length + pl[1].r.truss.members.length;
ok(nLines >= nMem, `DXF lines ${nLines} ≥ members ${nMem}`);
ok(trussSheetsDxf([], {}).error, "DXF without trusses says so");
console.log(fail ? `${fail}/${n} FAIL` : `truss-check ${n}/${n} ok`); process.exit(fail ? 1 : 0);
