// Wall-plate joints over columns (2026-12-14): continuous / cut per joint (design.plateJoint) — browser test (dev server on :5180).
// node ../cli/platejoint-check.cjs [project.json]   (run from web/; default Yasothon)
// 1 every A joint "cut" = plateSupport "span" exactly · 2 "span" + every joint "cont" = default exactly
// 3 total load sent down − plate self weight is the same in every mode (no load lost at a joint)
// 4 interior plates (B) continuous over a column: each group's end shears = its point loads + self weight
// 6 every continuous run = one solve with the final sections (M+, M−, reactions)
// 7 one section along every continuous run; two spans fixed to different sections → the joint between them is cut (sizeCut)
// 5 every member has its "การคิด": continuous members carry run {tags, j, n}, joints list their keys
const { chromium } = require("playwright"); const fs = require("fs"); const path = require("path");
(async () => {
  const b = await chromium.launch(); const p = await b.newPage();
  await p.goto("http://localhost:5180/"); await p.waitForTimeout(2500);
  const roof = JSON.parse(fs.readFileSync(process.argv[2] ?? path.join("public", "projects", "yasothon.json"))).roof;
  const out = await p.evaluate(async (roof) => {
    const m = await import("/src/RoofPage.jsx"); const sk = await m.loadSkeleton();
    const { solveBeam } = await import("/engine/contBeam.js");
    // 6 every continuous run re-solved here with its FINAL sections (one solve): M+ / M− / end shears of every span must match what the program reports
    const consistent = (pl) => { const out = [], runs = new Map();
      pl.filter((x) => x.run && x.run.n > 1 && !x.truss).forEach((x) => { const k = x.run.tags.join("-"); runs.set(k, [...(runs.get(k) ?? []), x]); });
      for (const [k, ms0] of runs) { const ms = [...ms0].sort((a, b) => a.run.j - b.run.j); if (ms.length !== ms[0].run.n || ms.some((x) => x.r.cant)) continue;
        const o = ms[0].p, u0 = [ms[ms.length - 1].q[0] - o[0], ms[ms.length - 1].q[1] - o[1]], L0 = Math.hypot(...u0), u = [u0[0] / L0, u0[1] / L0], t = (pt) => (pt[0] - o[0]) * u[0] + (pt[1] - o[1]) * u[1];
        // first piece's p may be its far end: order by position along the line
        const seg = ms.map((x) => { const a = t(x.p), b = t(x.q); return { x, a: Math.min(a, b), b: Math.max(a, b), flip: b < a }; }).sort((A, B) => A.a - B.a);
        const x0 = seg[0].a, xs = [0, ...seg.map((s2) => s2.b - x0)], E = roof.design?.E ?? 2.04e6;
        const loads = seg.flatMap((s2) => [{ a: s2.a - x0, b: s2.b - x0, wa: s2.x.r.w, wb: s2.x.r.w }, ...(s2.x.loads ?? []).filter((l) => l.P > 0).map((l) => ({ at: (s2.flip ? s2.b - l.a : s2.a + l.a) - x0, P: l.P }))]);
        const EI = seg.map((s2) => (E * s2.x.r.section.Ix * s2.x.count) / 1e4), res = solveBeam({ x: xs, sup: xs.map(() => true), EI, loads });
        if (res.error) { out.push({ k, err: res.error }); continue; }
        seg.forEach((s2, j) => { const el = res.el[j], n = 400, Ms = Array.from({ length: n + 1 }, (_, i) => el.M((el.L * i) / n)).concat(loads.filter((l) => l.at !== undefined && l.at >= xs[j] - 1e-9 && l.at <= xs[j + 1] + 1e-9).map((l) => el.M(Math.min(el.L, Math.max(0, l.at - xs[j]))))),
          R0 = el.V(0), R1 = -el.V(el.L - 1e-9), [Rl, Rr] = s2.flip ? [R1, R0] : [R0, R1];
          out.push({ k, tag: s2.x.tag, Mp: Math.max(0, ...Ms), Mn: Math.max(0, ...Ms.map((v) => -v)), Rl, Rr, pMp: s2.x.r.Mpos, pMn: s2.x.r.Mneg, pRl: s2.x.r.Rl, pRr: s2.x.r.Rr }); }); }
      return out; };
    const run = (d) => { const r = m.runRoof({ ...roof, design: { ...roof.design, ...d } }, sk); const pl = r.dz.members.filter((x) => x.group === "plate");
      return { pl: pl.map((x) => ({ id: x.id, tag: x.tag, sec: x.r.section.name, count: x.count, Mx: x.r.Mx, d: x.r.d, Rl: x.r.Rl, Rr: x.r.Rr, cont: !!x.r.cont, run: x.run, chain: x.chainKeys,
        P: (x.loads ?? []).filter((l) => l.P > 0).reduce((a, l) => a + l.P, 0), sw: x.r.section.w * x.count * (x.span ?? x.len), inner: !!x.inner, truss: !!x.truss, cant: !!x.r.cant })),
        cons: consistent(r.dz.members.filter((x) => x.group === "plate" || x.group === "support" || x.group === "ridge")),
        sr: r.dz.members.filter((x) => x.group === "support" || x.group === "ridge").map((x) => ({ id: x.id, tag: x.label, cont: !!x.r.cont, Mx: x.r.Mx, w: x.r.w, L: x.span ?? x.len, Rl: x.r.Rl ?? x.r.R, Rr: x.r.Rr ?? x.r.R, sec: x.r.section.name, run: x.run })),
        bear: [...r.dz.members.flatMap((q) => q.bear ?? []), ...(r.dz.bearLoose ?? []), ...(r.dz.bearDirect ?? [])].reduce((a, x) => a + (x.P ?? 0), 0), joints: r.dz.plateJoints ?? [] }; };
    const base0 = run({}), r0 = base0.pl.find((x) => !x.inner && x.run && x.run.n > 1 && x.run.j === 0), r1 = r0 && base0.pl.find((x) => !x.inner && x.run && x.run.tags.join() === r0.run.tags.join() && x.run.j === 1);
    const fix = r1 ? run((roof.design?.plateTypes ?? []).length > 1 ? { memberType: { ...(roof.design.memberType ?? {}), [r0.id]: 0, [r1.id]: 1 } } : { memberPick: { [r0.id]: "C:150x50x20x2.3", [r1.id]: "C:100x50x20x2.3" } }) : null;
    const base = base0, keysA = base.joints.filter((j) => j.kind === "A").map((j) => j.key), keysB = base.joints.filter((j) => j.kind === "B").map((j) => j.key);
    const all = (ks, v) => Object.fromEntries(ks.map((k) => [k, v]));
    return { base, keysA, keysB, cutA: run({ plateJoint: all(keysA, "cut") }), span: run({ plateSupport: "span" }), spanCont: run({ plateSupport: "span", plateJoint: all(keysA, "cont") }),
      bCont: run({ plateJoint: all(keysB, "cont") }), srCut: run({ plateJoint: all(base.joints.filter((j) => j.kind === "S" || j.kind === "R").map((j) => j.key), "cut") }), fix, fixIds: r1 ? [r0.id, r1.id] : null };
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
  for (const k of ["base", "bCont", "spanCont"]) for (const c of out[k].cons) {
    if (c.err) { ok(false, `${k} ${c.k}: ${c.err}`); continue; }
    const tol = (a, b) => Math.abs(a - b) <= Math.max(1, 0.01 * Math.abs(b));
    ok(tol(c.pMp, c.Mp) && tol(c.pMn, c.Mn) && tol(c.pRl, c.Rl) && tol(c.pRr, c.Rr), `${k} ${c.tag} (${c.k}) one solve with the final sections: M+ ${c.pMp.toFixed(1)}/${c.Mp.toFixed(1)} M− ${c.pMn.toFixed(1)}/${c.Mn.toFixed(1)} R ${c.pRl.toFixed(1)}/${c.Rl.toFixed(1)} ${c.pRr.toFixed(1)}/${c.Rr.toFixed(1)}`); }
  // 8 สะพาน / อกไก่ over their posts: continuous runs carry w·L in their reactions; every joint cut = simple spans wL²/8 (the old design)
  { const runs = new Map(); out.base.sr.filter((x) => x.run).forEach((x) => { const t = x.run.tags.join("-"); runs.set(t, [...(runs.get(t) ?? []), x]); });
    for (const [t, ms] of runs) { const R = ms.reduce((a, x) => a + x.Rl + x.Rr, 0), W = ms.reduce((a, x) => a + x.w * x.L, 0); ok(Math.abs(R - W) < 0.5, `S/R run ${t}: ΣR ${R.toFixed(1)} = wL ${W.toFixed(1)}`);
      ok(new Set(ms.map((x) => x.sec)).size === 1, `S/R run ${t}: one section`); }
    ok(out.srCut.sr.every((x) => !x.cont && Math.abs(x.Mx - x.w * x.L ** 2 / 8) < 1e-6), "S/R all joints cut = simple spans wL²/8");
    console.log(`  S/R runs ${runs.size}`); }
  // 7 one section per run
  for (const k of ["base", "bCont", "spanCont"]) { const runs = new Map(); out[k].pl.filter((x) => x.run && x.run.n > 1 && !x.truss).forEach((x) => { const t = x.run.tags.join("-"); runs.set(t, [...(runs.get(t) ?? []), x]); });
    for (const [t, ms] of runs) ok(new Set(ms.map((x) => `${x.sec}|${x.count}`)).size === 1, `${k} run ${t}: one section (${[...new Set(ms.map((x) => x.sec))].join(" / ")})`); }
  if (out.fix) { const [a, c] = out.fixIds, jt = out.fix.joints.find((j) => j.ids.includes(a) && j.ids.includes(c)), A = out.fix.pl.find((x) => x.id === a), C = out.fix.pl.find((x) => x.id === c);
    ok(jt && !jt.cont && jt.sizeCut, "fixed different sections → joint cut");
    ok(A.sec !== C.sec && (!A.run || !C.run || A.run.tags.join() !== C.run.tags.join()), `fixed spans not in one run (${A.sec} / ${C.sec})`); }
  // labels
  for (const x of out.base.pl) { if (x.run) ok(x.run.n === x.run.tags.length && x.run.j >= 0 && x.run.j < x.run.n && x.run.tags[x.run.j] === x.tag, `run label ${x.tag}`);
    if (!x.inner && !x.truss && x.chain) ok(x.chain.every((c) => out.keysA.includes(c)), `chain keys ${x.tag}`); }
  ok(out.base.pl.some((x) => x.run && x.run.n > 1), "default has continuous runs");
  ok(out.cutA.pl.every((x) => x.inner || !x.run || x.run.n <= 1), "all cut → no A runs");
  console.log(`platejoint-check: ${n - bad}/${n} ${bad ? "FAILED" : "all ok"} (A joints ${out.keysA.length}, B joints ${out.keysB.length}, B runs ${groups.size})`);
  process.exit(bad ? 1 : 0);
})();
