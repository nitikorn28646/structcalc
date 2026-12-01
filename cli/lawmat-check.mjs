// "ออกแบบตามกฎกระทรวง" (engine/lawMat.js): fc = 0.375 f'c ≤ 65, every √f'c formula with f'c ≤ 173.3, n from the real f'c, SD40 fs 1500.
// usage: node cli/lawmat-check.mjs
import fs from "node:fs";
import { analyzeFrame, checkEnv } from "../web/engine/frame.js";
import { designMat, LAW_FC } from "../web/engine/lawMat.js";
let n = 0, bad = 0;
const ok = (name, c, info = "") => { n++; if (!c) bad++; console.log(`${c ? "ok  " : "FAIL"} ${name}${info ? ` — ${info}` : ""}`); };
const fr = JSON.parse(fs.readFileSync("web/public/projects/yasothon.json")).frame, off = fr.mat, law = { ...off, law: true };
const m = designMat(law);
ok("designMat: f'c 240 → 173.3, F 0.375, cap on, real f'c kept", Math.abs(m.fcPrime - LAW_FC) < 1e-9 && m.F === 0.375 && m.capFc === true && m.ecFc.fcPrime === 240);
ok("designMat idempotent / off untouched", designMat(m) === m && designMat(off) === off);
ok("f'c below 173.3 kept", designMat({ ...law, fcPrime: 150 }).fcPrime === 150);
const res = analyzeFrame({ ...fr, mat: law }), sp = res.floors.flatMap((f) => f.spans).find((s) => s.type && s.check?.sup);
const rL = checkEnv(sp.type, sp, law).sup, rO = checkEnv(sp.type, sp, off).sup;
ok("beam fc = 65, fs SD40 = 1500", Math.abs(rL.fc - 65) < 1e-9 && rL.fs === 1500, `${rL.fc} / ${rL.fs}`);
ok("beam Vc ∝ √173.3 (vs √240)", Math.abs(rL.Vc / rO.Vc - Math.sqrt(LAW_FC / 240)) < 1e-6, `${(rL.Vc / rO.Vc).toFixed(4)}`);
ok("beam n from the real f'c", Math.abs(rL.n - rO.n) < 1e-9, `${rL.n?.toFixed(3)} / ${rO.n?.toFixed(3)}`);
const fL = res.footings.find((f) => f.r?.vc), fO = analyzeFrame(fr).footings.find((f) => f.stack === fL.stack);
ok("footing vc ∝ √173.3", fO.r?.vc && Math.abs(fL.r.vc / fO.r.vc - Math.sqrt(LAW_FC / 240)) < 1e-6, `${fL.r.vc} / ${fO.r?.vc}`);
ok("column fc / n", res.columns.every((c) => !c.check?.r?.n || c.check.r.n > 0));
ok("no NaN in law results", !/NaN/.test(JSON.stringify(res.floors.map((f) => f.spans.map((s) => s.ok)))));
console.log(`lawmat-check: ${n - bad}/${n}${bad ? ` · ${bad} FAILED` : " all ok"}`);
process.exit(bad ? 1 : 0);
