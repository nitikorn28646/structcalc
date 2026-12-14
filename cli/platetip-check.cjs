// อะเสวางบนปลายอะเสยื่น (user 2026-12-14): two cantilever wall plates meeting at a corner with no column — the one on the line with more
// columns carries the other. Browser test (dev server :5180): node ../cli/platetip-check.cjs (from web/)
const { chromium } = require("playwright");
(async () => { const b = await chromium.launch(); const p = await b.newPage(); p.on("pageerror", (e) => console.log("ERR", e.message));
  await p.goto("http://localhost:5180/"); await p.waitForTimeout(2500);
  const out = await p.evaluate(async () => { const m = await import("/src/RoofPage.jsx"); const sk = await m.loadSkeleton();
    const run = (columns) => { const roof = { ...m.DEFAULT_ROOF, pts: [[0, 0], [8, 0], [8, 6], [0, 6]], edges: Array(4).fill({ type: "hip" }), columns, plates: [], innerPlates: [], dang: null, supports: null,
      design: { ...m.DEFAULT_ROOF.design, roofing: "cpac", wind: 0, plateSupport: "cont" } };
      const { dz } = m.runRoof(roof, sk), pl = dz.members.filter((x) => x.group === "plate" && !x.inner);
      const sum = (a) => a.reduce((t, x) => t + (x.P ?? 0), 0);
      return { pl: pl.map((x) => ({ id: x.id, tag: x.tag, label: x.label, restsOn: x.restsOn, tipR: x.tipR, tipEst: x.tipEst, free: x.free, L: x.span ?? x.r.Ld ?? x.r.L, w: x.r.w, Mx: x.r.Mx, R: x.r.R, Rl: x.r.Rl, Rr: x.r.Rr, cant: x.r.cant, loads: (x.loads ?? []).map((l) => ({ a: l.a, P: l.P, from: l.from })), bear: (x.bear ?? []).map((q) => ({ p: q.p, P: q.P })) })),
        down: sum(dz.members.flatMap((x) => x.bear ?? [])) + sum(dz.bearLoose ?? []) + sum(dz.bearDirect ?? []), warn: dz.warnings };
    };
    return { tip: run([[0, 0], [0, 6], [8, 6], [8, 1]]), col: run([[0, 0], [0, 6], [8, 6], [8, 1], [8, 0]]) };
  });
  let n = 0, bad = 0; const ok = (c, msg) => { n++; if (!c) { bad++; console.log("FAIL", msg); } };
  const T = out.tip, car = T.pl.find((x) => x.restsOn), hostM = car && T.pl.find((x) => x.id === car.restsOn);
  ok(car && hostM, "one plate rests on the other's tip");
  if (car && hostM) {
    ok(Math.abs(car.Mx - car.w * 8 ** 2 / 8) < 0.5, `carried = simple span 8 m: M ${car.Mx.toFixed(1)} = wL²/8 ${(car.w * 8).toFixed(1)}`);
    ok(Math.abs(car.tipR - car.w * 4) < 0.5 && car.tipEst >= car.tipR - 0.5, `tip reaction ${car.tipR.toFixed(1)} = wL/2, estimate ${car.tipEst.toFixed(1)} ≥ real`);
    ok(car.bear.length === 1 && Math.hypot(car.bear[0].p[0] - 0, car.bear[0].p[1] - 0) < 0.02, "carried plate sends down only at its column");
    const tl = hostM.loads.find((l) => l.from === car.tag); ok(tl && Math.abs(tl.P - car.tipEst) < 1e-6, `carrier tip load from ${car.tag}`);
    ok(hostM.cant && Math.abs(hostM.Mx - (car.tipEst * 1 + hostM.w * 0.5)) < 1, `carrier cantilever 1 m: M ${hostM.Mx.toFixed(1)} = P·1 + w/2`);
    ok(!/อะเสยื่น/.test(car.label), "label no longer cantilever");
    // statics: everything on the x = 8 line + the carried plate goes down at the columns
    const line = T.pl.filter((x) => x.id.startsWith(hostM.id.replace(/-\d+$/, "-")));
    const R = line.concat([car]).flatMap((x) => x.bear).reduce((t, q) => t + q.P, 0), W = line.reduce((t, x) => t + x.w * x.L, 0) + car.w * 8;
    ok(Math.abs(R - W) < 1, `ΣR ${R.toFixed(1)} = loads ${W.toFixed(1)}`);
  }
  ok(!out.col.pl.some((x) => x.restsOn), "column at the corner → no resting");
  ok(!T.warn.some((w) => /มากกว่าที่ใช้ออกแบบ/.test(w)), "no estimate warning");
  console.log(`platetip-check: ${n - bad}/${n} ${bad ? "FAILED" : "all ok"}`);
  await b.close(); })();
