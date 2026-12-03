// Lattice (truss) wall plates in the roof design (2026-12-03). Needs the dev server on :5180. node cli/roof-truss.cjs
// Yasothon roof: trusses on every span > 3 m (d.trussOver) and per span; load down = load down with rolled sections (± truss weight);
// truss members pass, each truss ΣR = its loads, cont lines rebuilt without the truss spans.
const { chromium } = require("playwright"); const fs = require("fs");
const y = JSON.parse(fs.readFileSync("public/projects/yasothon.json"));
const mod = (fn) => { const c = JSON.parse(JSON.stringify(y)); fn(c.roof.design); return c; };
const cases = [["base", y], ["truss > 3 m", mod((d) => { d.trussOver = 3; })], ["truss > 3 m, L/240", mod((d) => { d.trussOver = 3; d.plateDefl = 240; })],
  ["auto, weak C fixed", mod((d) => { d.plateKind = "auto"; d.pick.plate = "C:100x50x20x2.3"; d.counts.plate = 1; d.plateTypes = []; })],
  ["weak C fixed (no truss)", mod((d) => { d.pick.plate = "C:100x50x20x2.3"; d.counts.plate = 1; d.plateTypes = []; })],
  ["truss every span", mod((d) => { d.plateKind = "truss"; })],
  ["truss fixed SHS 50 everywhere", mod((d) => { d.trussOver = 3; d.truss = { top: "SHS:50x50x2.3", bot: "SHS:50x50x2.3", web: "SHS:25x25x1.6" }; })]];
let fail = 0; const ok = (c, m) => { if (!c) { fail++; console.log("FAIL", m); } };
(async () => { const b = await chromium.launch(), p = await b.newPage(); await p.goto("http://localhost:5180/"); await p.waitForTimeout(3000);
  const out = [];
  for (const [name, pj] of cases) out.push(await p.evaluate(async ({ name, pj }) => {
    const R = await import("/src/RoofPage.jsx"), sk = await R.loadSkeleton(), { dz, error } = R.runRoof(pj.roof, sk); if (error) return { name, error };
    const sum = (a) => (a ?? []).reduce((s, x) => s + (x.P ?? 0), 0);
    const pl = dz.members.filter((m) => m.group === "plate");
    const down = pl.reduce((s, m) => s + sum(m.bear), 0) + sum(dz.bearLoose) + sum(dz.bearDirect);
    const tr = pl.filter((m) => m.truss).map((m) => { const t = m.r.truss, applied = m.r.truss.w * m.span + sum(t.loads) + t.weight;
      return { id: m.id, L: m.span, ok: m.r.ok, depth: t.shape.depth, n: t.shape.n, eq: Math.abs(t.R[0] + t.R[1] - applied), util: t.util, defl: t.defl, wt: t.weight,
        groups: Object.fromEntries(Object.entries(t.groups).map(([g, x]) => [g, x.section.name])), memOk: t.members.every((q) => q.chk.ok) }; });
    return { name, allOk: pl.every((m) => m.r.ok), cFail: pl.filter((m) => !m.truss && !m.r.ok).length, nCant: pl.filter((m) => m.free || m.r.cant).length, down, steel: dz.weight, plateW: pl.reduce((s, m) => s + m.weight, 0), tr, nPlates: pl.length, warn: dz.warnings };
  }, { name, pj }));
  await b.close();
  const base = out[0];
  for (const o of out) {
    if (o.error) { fail++; console.log(o.name, "ERROR", o.error); continue; }
    console.log(`${o.name.padEnd(30)} down ${o.down.toFixed(0)} · plates ${o.nPlates} weight ${o.plateW.toFixed(0)} kg · trusses ${o.tr.length}`);
    for (const t of o.tr) {
      ok(t.eq < 0.5, `${o.name} ${t.id} ΣR ≠ loads (${t.eq})`);
      ok(t.ok === (t.memOk && t.defl <= 1 + 1e-9), `${o.name} ${t.id} ok flag`);
      if (o.name.startsWith("truss >") || o.name.startsWith("auto")) ok(t.ok, `${o.name} ${t.id} auto truss fails (util ${t.util.toFixed(2)}, defl ${t.defl.toFixed(2)})`);
      if (o.name.startsWith("truss >")) ok(t.L > 3, `${o.name} ${t.id} span ≤ 3 m made a truss`);
    }
    if (o !== base) ok(Math.abs(o.down - o.plateW - (base.down - base.plateW)) < 0.02 * base.down, `${o.name} load down differs: ${o.down.toFixed(0)} vs ${base.down.toFixed(0)}`);
  }
  ok(out[1].tr.length > 0, "no truss made with trussOver 3");
  const A = out.find((o) => o.name.startsWith("auto")), W = out.find((o) => o.name.startsWith("weak")), T = out.find((o) => o.name === "truss every span");
  ok(W.cFail > 0 && A.cFail === 0 && A.tr.length >= W.cFail, `auto: weak C fails ${W.cFail} → trusses ${A.tr.length}, C still failing ${A.cFail}`);
  ok(T.tr.length === T.nPlates - T.nCant, `truss every span: ${T.tr.length} of ${T.nPlates} (cantilevers ${T.nCant})`);
  console.log(out[1].tr.slice(0, 3).map((t) => `${t.id} L ${t.L.toFixed(2)} d ${t.depth} n ${t.n} ${JSON.stringify(t.groups)} util ${t.util.toFixed(2)} δ ${t.defl.toFixed(2)} ${t.wt.toFixed(1)} kg`).join("\n"));
  console.log(fail ? `${fail} FAIL` : "roof-truss ALL OK"); process.exit(fail ? 1 : 0); })();
