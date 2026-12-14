// Wall-plate joints over columns (2026-12-14): continuous / cut per joint (design.plateJoint) — browser test (dev server on :5180).
// node ../cli/platejoint-check.cjs [project.json]   (run from web/; default Yasothon)
// 1 every A joint "cut" = plateSupport "span" exactly · 2 "span" + every joint "cont" = default exactly
// 3 total load sent down − plate self weight is the same in every mode (no load lost at a joint)
// 4 interior plates (B) continuous over a column: each group's end shears = its point loads + self weight
// 5 every member has its "การคิด": continuous members carry run {tags, j, n}, joints list their keys
const { chromium } = require("playwright"); const fs = require("fs"); const path = require("path");
(async () => {
  const b = await chromium.launch(); const p = await b.newPage();
  await p.goto("http://localhost:5180/"); await p.waitForTimeout(2500);
  const roof = JSON.parse(fs.readFileSync(process.argv[2] ?? path.join("public", "projects", "yasothon.json"))).roof;
  const out = await p.evaluate(async (roof) => {
    const m = await import("/src/RoofPage.jsx"); const sk = await m.loadSkeleton();
    const run = (d) => { const r = m.runRoof({ ...roof, design: { ...roof.design, ...d } }, sk); const pl = r.dz.members.filter((x) => x.group === "plate");
      return { pl: pl.map((x) => ({ id: x.id, tag: x.tag, sec: x.r.section.name, count: x.count, Mx: x.r.Mx, d: x.r.d, Rl: x.r.Rl, Rr: x.r.Rr, cont: !!x.r.cont, run: x.run, chain: x.chainKeys,
        P: (x.loads ?? []).filter((l) => l.P > 0).reduce((a, l) => a + l.P, 0), sw: x.r.section.w * x.count * (x.span ?? x.len), inner: !!x.inner, truss: !!x.truss, cant: !!x.r.cant })),
        bear: [...r.dz.members.flatMap((q) => q.bear ?? []), ...(r.dz.bearLoose ?? []), ...(r.dz.bearDirect ?? [])].reduce((a, x) => a + (x.P ?? 0), 0), joints: r.dz.plateJoints ?? [] }; };
    const base = run({}), keysA = base.joints.filter((j) => j.kind === "A").map((j) => j.key), keysB = base.joints.filter((j) => j.kind === "B").map((j) => j.key);
    const all = (ks, v) => Object.fromEntries(ks.map((k) => [k, v]));
    return { base, keysA, keysB, cutA: run({ plateJoint: all(keysA, "cut") }), span: run({ plateSupport: "span" }), spanCont: run({ plateSupport: "span", plateJoint: all(keysA, "cont") }),
      bCont: run({ plateJoint: all(keysB, "cont") }) };
  }, roof);
  await b.close();
  let n = 0, bad = 0; const ok = (c, msg) => { n++; if (!c) { bad++; console.log("FAIL", msg); } };
  const same = (A, B, name) => { ok(A.pl.length === B.pl.length, `${name}: member count`);
    A.pl.forEach((x, i) => { const y = B.pl[i]; ok(y && x.id === y.id && x.sec === y.sec && x.count === y.count && Math.abs(x.Mx - y.Mx) < 1e-6 && Math.abs(x.d - y.d) < 1e-6 && Math.abs(x.Rl - y.Rl) < 1e-6 && Math.abs(x.Rr - y.Rr) < 1e-6, `${name}: ${x.tag}`); }); };
  ok(out.keysA.length > 0, "project has A joints");
  same(out.cutA, out.span, "all A joints cut = span");
  same(out.spanCont, out.base, "span + all joints cont = default");
  const net = (r) => r.bear - r.pl.reduce((a, x) => a + x.sw, 0);
  for (const k of ["cutA", "span", "spanCont", "bCont"]) ok(Math.abs(net(out[k]) - net(out.base)) < 0.5, `${k}: load sent down − plate weight ${net(out[k]).toFixed(2)} vs ${net(out.base).toFixed(2)}`);
  // B groups: statics per continuous run
  const groups = new Map(); out.bCont.pl.filter((x) => x.inner && x.run).forEach((x) => { const k = x.run.tags.join("-"); groups.set(k, [...(groups.get(k) ?? []), x]); });
  for (const [k, ms] of groups) { const R = ms.reduce((a, x) => a + x.Rl + x.Rr, 0), W = ms.reduce((a, x) => a + x.P + x.sw, 0); ok(Math.abs(R - W) < 0.5, `B run ${k}: ΣR ${R.toFixed(2)} = loads ${W.toFixed(2)}`); }
  // labels
  for (const x of out.base.pl) { if (x.run) ok(x.run.n === x.run.tags.length && x.run.j >= 0 && x.run.j < x.run.n && x.run.tags[x.run.j] === x.tag, `run label ${x.tag}`);
    if (!x.inner && !x.truss && x.chain) ok(x.chain.every((c) => out.keysA.includes(c)), `chain keys ${x.tag}`); }
  ok(out.base.pl.some((x) => x.run && x.run.n > 1), "default has continuous runs");
  ok(out.cutA.pl.every((x) => x.inner || !x.run || x.run.n <= 1), "all cut → no A runs");
  console.log(`platejoint-check: ${n - bad}/${n} ${bad ? "FAILED" : "all ok"} (A joints ${out.keysA.length}, B joints ${out.keysB.length}, B runs ${groups.size})`);
  process.exit(bad ? 1 : 0);
})();
