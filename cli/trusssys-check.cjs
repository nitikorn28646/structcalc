// Trussed roof (ระบบโครงถัก) layout + load path, in the browser (needs the dev server on :5180). node cli/trusssys-check.cjs
const { chromium } = require("playwright"); const DBG = process.env.DBG;
const rect = (w, h, edges) => ({ pts: [[0, 0], [w, 0], [w, h], [0, h]], edges, slope: 30, overhang: 1.0, H: 3, frame: { rafterSp: 1, purlinSp: 1, maxSpan: 2.5, postSp: 2.5 }, columns: [], plates: [], innerPlates: [] });
const cases = [["hip 10×6", rect(10, 6)], ["gable 10×6", rect(10, 6, [{ t: "hip" }, { t: "gable" }, { t: "hip" }, { t: "gable" }])], ["hip 12×8 tile", { ...rect(12, 8), design: { roofing: "cpac" } }], ["hip+gable 9×7", rect(9, 7, [{ t: "hip" }, { t: "gable" }, { t: "hip" }, { t: "hip" }])],
  // roofs with valleys (L / T / narrow wing / L gable)
  ["L hip", { ...rect(1, 1), pts: [[0, 0], [10, 0], [10, 12], [4, 12], [4, 6], [0, 6]] }],
  ["T hip", { ...rect(1, 1), pts: [[0, 0], [14, 0], [14, 6], [9, 6], [9, 12], [5, 12], [5, 6], [0, 6]] }],
  ["L narrow wing", { ...rect(1, 1), pts: [[0, 0], [12, 0], [12, 7], [9, 7], [9, 12], [5, 12], [5, 7], [0, 7]] }],
  ["L gable", { ...rect(1, 1), pts: [[0, 0], [10, 0], [10, 12], [4, 12], [4, 6], [0, 6]], edges: [{ t: "hip" }, { t: "hip" }, { t: "gable" }, { t: "hip" }, { t: "hip" }, { t: "gable" }] }]];
let fail = 0; const ok = (c, m) => { if (!c) { fail++; console.log("FAIL", m); } };
(async () => { const b = await chromium.launch(), p = await b.newPage(); if (DBG) p.on("console", (m) => console.log(m.text())); await p.goto("http://localhost:5180/"); await p.waitForTimeout(2500);
  const out = await p.evaluate(async (cases) => {
    const R = await import("/src/RoofPage.jsx"), M = await import("/engine/roofMembers.js"), T = await import("/engine/roofTrussSystem.js"), G = await import("/engine/roof.js");
    const sk = await R.loadSkeleton(), res = [];
    for (const [name, rf] of cases) {
      const d = { ...M.DEFAULT_DESIGN, ...(rf.design ?? {}) }, roof = { ...rf, design: d };
      roof.edges = (rf.edges ?? rf.pts.map(() => ({ t: "hip" }))).map((e) => ({ type: e.t }));
      const r0 = R.runRoof(roof, sk); if (r0.error) { res.push({ name, error: r0.error }); continue; }
      const g = r0.g, q = 100, tr = T.designTrussRoof(g, d, q, 1.0);
      if (tr.error) { res.push({ name, error: tr.error }); continue; }
      const A = Math.abs(g.eave.reduce((s, a, i) => { const c = g.eave[(i + 1) % g.eave.length]; return s + a[0] * c[1] - c[0] * a[1]; }, 0)) / 2;
      const down = tr.bear.reduce((s, x) => s + x.P, 0);
      const kinds = tr.trusses.reduce((o, t) => ((o[t.kind] = (o[t.kind] ?? 0) + 1), o), {});
      const eq = tr.trusses.filter((t) => t.r && !t.r.error).map((t) => Math.abs(t.r.R[0] + t.r.R[1] - t.r.applied)); window.__eq = tr.trusses.filter((t) => t.r && Math.abs(t.r.R[0] + t.r.R[1] - t.r.applied) > 0.5).map((t) => [t.id, t.kind, t.S.toFixed(3), JSON.stringify(t.loads.map((l) => [l.s.toFixed(3), Math.round(l.P)])), (t.r.R[0] + t.r.R[1] - t.r.applied).toFixed(1)].join(" ")); if (window.__eq.length) console.log("EQ", name, window.__eq.join(" | "));
      const inside = tr.bear.every((x) => g.pts.some((a, i) => { const c = g.pts[(i + 1) % g.pts.length], L = Math.hypot(c[0] - a[0], c[1] - a[1]); return Math.abs((x.p[0] - a[0]) * (c[1] - a[1]) - (x.p[1] - a[1]) * (c[0] - a[0])) / L < 0.02 && (x.p[0] - a[0]) * (c[0] - a[0]) + (x.p[1] - a[1]) * (c[1] - a[1]) > -0.02 * L && (x.p[0] - c[0]) * (a[0] - c[0]) + (x.p[1] - c[1]) * (a[1] - c[1]) > -0.02 * L; }));
      // full designRoof with the truss system: load handed down (plates' bear + direct + loose) = trusses' bear + plates' own weight
      const r1 = R.runRoof({ ...roof, design: { ...d, roofSystem: "truss" } }, sk), dz = r1.dz;
      const handed = dz.members.filter((m) => m.group === "plate").reduce((s, m) => s + (m.bear ?? []).reduce((t, b) => t + b.P, 0), 0) + dz.bearDirect.reduce((s, b) => s + b.P, 0) + dz.bearLoose.reduce((s, b) => s + b.P, 0);
      const plateW = dz.members.filter((m) => m.group === "plate").reduce((s, m) => s + (m.r.w ?? 0) * m.span, 0);
      const trussIn = dz.trussRoof ? dz.trussRoof.bear.reduce((s, b) => s + b.P, 0) : NaN;
      const X = await import("/src/beamDetailDxf.js"), dx = X.roofTrussSheetsDxf([dz.trussRoof]);
      if (name === "hip 10×6") window.__dxf = dx.dxf;
      const sys = { dxfOk: !!dx.dxf && !/NaN|undefined|Infinity/.test(dx.dxf), dxfTypes: dx.types, system: dz.system, rows: dz.rows.map((x) => `${x.key}:${x.ok ? "ok" : "NG"}`).join(" "), handed, plateW, trussIn, nTr: dz.members.filter((m) => m.group === "truss").length, warn1: dz.warnings.slice(0, 3) };
      res.push({ name, sys, kinds, down, roofLoad: q * A, weight: tr.weight, eqMax: Math.max(...eq), allOk: tr.ok, inside, warn: tr.warnings, types: tr.types.map((x) => `${x.tag}×${x.list.length}`).join(" "),
        fails: tr.trusses.filter((t) => !t.r?.ok).map((t) => `${t.id} ${t.r?.error ?? (t.r.util.toFixed(2) + "/" + t.r.defl.toFixed(2))}`).slice(0, 4) });
    }
    return res;
  }, cases);
  if (process.env.DXF) require("fs").writeFileSync(process.env.DXF, await p.evaluate(() => window.__dxf));
  await b.close();
  for (const o of out) {
    if (o.error) { fail++; console.log(o.name, "ERROR", o.error); continue; }
    console.log(`${o.name.padEnd(16)} ${JSON.stringify(o.kinds)} down ${o.down.toFixed(0)} = roof ${o.roofLoad.toFixed(0)} + steel ${o.weight.toFixed(0)} (${((o.down / (o.roofLoad + o.weight) - 1) * 100).toFixed(2)} %) · ${o.types}${o.fails.length ? " · NG " + o.fails.join(", ") : ""}`);
    ok(Math.abs(o.down - o.roofLoad - o.weight) < 0.03 * o.roofLoad, `${o.name}: load down ≠ roof load + steel`);
    ok(o.eqMax < 0.5, `${o.name}: truss equilibrium ${o.eqMax}`);
    ok(o.inside, `${o.name}: a bearing point is not on a wall`);
    ok(o.allOk, `${o.name}: a truss fails`);
    console.log(`   designRoof: ${o.sys.system} · ${o.sys.rows} · trusses ${o.sys.nTr} · down ${o.sys.handed.toFixed(0)} = trusses ${o.sys.trussIn.toFixed(0)} + plates ${o.sys.plateW.toFixed(0)}${o.sys.warn1.length ? " · " + o.sys.warn1.join(" | ") : ""}`);
    ok(o.sys.dxfOk && o.sys.dxfTypes === o.types.split(" ").length, `${o.name}: truss DXF`);
        ok(o.sys.system === "truss", `${o.name}: designRoof did not use the truss system`);
    ok(Math.abs(o.sys.handed - o.sys.trussIn - o.sys.plateW) < 0.01 * o.sys.trussIn + 5, `${o.name}: designRoof load down ≠ trusses + plates`);
  }
  console.log(fail ? `${fail} FAIL` : "trusssys-check ALL OK"); process.exit(fail ? 1 : 0); })();
