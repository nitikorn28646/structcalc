// Step 8 tab "ฐานราก" — as an engineer sets up pile caps:
// 1 pile catalogue: every pile size of the engine (I, square, hollow, H, bored) with its safe load (maker / load test, editable)
// 2 footing types F1, F2… (piles, pile size, cap thickness, depth, pile spacing, cap width, long / short bars and spacings)
// 2b spread footings on soil (kind "spread"): Bx × By (0 = sized from qa), t, Df, qa, soil weight, bars by count or spacing
// 3 each column: a type or auto (= the lightest type that passes, like the roof wall-plate types; no types = built-in options)
// 4 drawings (plan + section) of the governing footing of every type in use, and of the selected column.
import { useState } from "react";
import { Plus, Trash2, Download } from "lucide-react";
import { footingSheetsDxf } from "./footingDxf.js";
import { downloadText } from "./beamDetailDxf.js";
import { fmt } from "./beamModel.js";
import Drawing from "./Drawing.jsx";
import { footingModel, pileCapModel } from "./drawings.js";
import { PILES } from "../engine/footing.js";
import { DEFAULT_FOOTING, PILE_SAFE, designFooting, autoFootingFor } from "../engine/frame.js";
import FootingPlan, { FootingLegend, footingMarks } from "./FootingPlan.jsx";
import { FootingDrawing } from "./FootingDrawing.jsx";
import { FootingCage3D } from "./Cage3D.jsx";
import { SLAB_BARS } from "../engine/tables.js";
import { PILE_AUTO, applyPileTypes, generatePileTypes } from "../engine/pileTypes.js";

const th = "px-1 py-1 text-left text-[11px] font-medium text-gray-500", td = "px-1 py-0.5 tabular-nums";
const box = "h-7 rounded border border-gray-300 bg-transparent px-1 text-[12px]";
const KIND = (p) => (p.startsWith("I-") ? "ไอ (I)" : p.startsWith("SO-") ? "สี่เหลี่ยมกลวง" : p.startsWith("S-") ? "สี่เหลี่ยมตัน" : p.startsWith("HP") ? "เหล็ก H" : "เข็มเจาะ");
const BARS = Object.keys(SLAB_BARS).filter((b) => b.startsWith("DB"));
// the pile-cap checks that failed, in words (engine/footing.js flags)
const WHY = { boreOk: "เหล็กเสริมในเข็มเจาะไม่พอ (เพิ่มขนาดเข็ม)", pileOk: "แรงต่อเข็มเกินค่าปลอดภัย", dOk: "ฐานบางไป (ความลึกประสิทธิผล)", vOk: "แรงเฉือนทางเดียว", vpOk: "แรงเฉือนทะลุรอบเสา", vppOk: "แรงเฉือนทะลุรอบเข็ม",
  AsOkL: "เหล็กแนวยาวไม่พอ", AsOkS: "เหล็กแนวสั้นไม่พอ", perimOk: "แรงยึดเหนี่ยวเหล็ก", ancOk: "ระยะฝังเหล็กไม่พอ (ขยายฐาน / ใช้เหล็กเล็กลง)", bearingOk: "แรงแบกทานใต้เสา", limOk: "แรงต่อเข็มเกินขีดที่กำหนด", edgeOk: "ผิวเข็มชิดขอบฐานเกินไป (< 15 ซม.) — ขยายฐาน / ลดระยะเข็ม" };
const WHY_S = { vpFullOk: "เฉือนทะลุ (แรงเต็ม) เกิน — เพิ่มความหนาฐาน", qOk: "แรงดันดินเกิน qa (ขยายฐาน)", qminOk: "แรงดันดินติดลบ — ฐานยก (ขยายฐาน)", dOk: "ฐานบางไป (ความลึกประสิทธิผล)", vOk: "แรงเฉือนทางเดียว", vpOk: "แรงเฉือนทะลุรอบเสา",
  AsOkL: "เหล็กแนวยาวไม่พอ", AsOkS: "เหล็กแนวสั้นไม่พอ", perimOkL: "แรงยึดเหนี่ยวเหล็กแนวยาว", perimOkS: "แรงยึดเหนี่ยวเหล็กแนวสั้น", ancOkL: "ระยะฝังเหล็กแนวยาวไม่พอ",
  ancOkS: "ระยะฝังเหล็กแนวสั้นไม่พอ", perimOkD: "เหล็กเดือยไม่พอ", bearingOk: "แรงแบกทานใต้เสา", limOk: "แรงดันดินเกินขีดที่กำหนด" };
const why = (f) => f.kind === "spread" ? (f.error ?? Object.keys(WHY_S).filter((k) => f.r?.[k] === false).map((k) => WHY_S[k]).join(" · ")) : (f.error ? f.error : f.r ? Object.keys(WHY).filter((k) => f.r[k] === false && !(f.n === 1 && (k === "ancOk" || k === "perimOk"))).map((k) => WHY[k]).join(" · ") : "");
const Num = ({ v, on, step = "0.05", w = "w-16" }) => <input type="number" step={step} value={v} onChange={(e) => on(Number(e.target.value))} className={`${box} ${w}`} />;

export function FootingTypes({ frame, set, res, project = {} }) {
  const types = frame.footTypes ?? [], pick = frame.footPick ?? {}, fo = frame.footing ?? {}, loads = frame.pileLoads;
  const [selStack, setSelStack] = useState(null);
  const safe = (p) => loads?.[p] ?? PILE_SAFE[p] ?? fo.Psafe ?? 18000;
  const setSafe = (p, t) => set("pileLoads", { ...Object.fromEntries(Object.keys(PILES).map((k) => [k, safe(k)])), [p]: Math.round(t * 1000) });
  // site soil: one value for every spread footing (older files: taken from the first spread type that had its own)
  const t0s = types.find((t) => t.kind === "spread" && t.qa), soil = { qa: frame.soil?.qa ?? t0s?.qa ?? 10000, gamma: frame.soil?.gamma ?? t0s?.gamma ?? 1800 };
  const setSoil = (k, v) => set("soil", { ...soil, [k]: v });
  const put = (i, k, v) => set("footTypes", types.map((t, j) => (j === i ? { ...t, [k]: v } : t)));
  const add = () => set("footTypes", [...types, (types.length ? { name: `F${types.length + 1}`, n: Math.min(9, types[types.length - 1].n + 1), pile: "I-18", t: 0.4, Df: 1.2, k: 3, w: 0, bar: "DB 12", s: 0.15, barS: "DB 12", sS: 0.15 }
    : { name: "F1", n: 1, pile: "I-18", t: 0.5, Df: 1.2, k: 3, w: 0.5, bar: "DB 12", nb: 5, s: 0.15, barS: "DB 12", nbS: 5, sS: 0.15 })]);
  // spread types filled from the real column loads: each column's smallest passing square size (engine auto size); every press of
  // the auto button adds one type and re-spreads all of them: columns sorted by size split into k groups of about equal count,
  // each type = the largest size of its group, with the bar counts of that size → editable like any type
  // tAuto (2026-11-24): the size search starts at the thinnest footing the code allows and keeps the cheapest passing one — the type gets that t
  const spreadBase = () => { const t0 = types.find((t) => t.kind === "spread"); return { kind: "spread", t: t0?.t ?? 0.3, tAuto: true, Df: t0?.Df ?? 1.2, bar: t0?.bar ?? "DB 12", s: 0.15, barS: t0?.barS ?? t0?.bar ?? "DB 12", sS: 0.15 }; };
  const sizeRun = (f, tt) => { const c = (res.columns ?? []).find((x) => x.floor === 0 && x.stack === f.stack); return c ? designFooting(f.P, c.lv, frame.mat, { ...(frame.footing ?? DEFAULT_FOOTING), soil: frame.soil, utilMax: frame.footUtil, fixed: tt }, f.Mx ?? 0, f.My ?? 0) : null; };
  const needed = (base) => foots.map((f) => ({ f, d: sizeRun(f, { ...base, Bx: 0, By: 0 }) })).filter((x) => x.d?.ok).map((x) => ({ ...x, B: x.d.r.Bx })).sort((a, b) => a.B - b.B);
  // the group's governing column already passed at this size: its thickness and bar counts become the type
  const typeAt = ({ tAuto, ...base }, x, name) => ({ ...base, name, Bx: x.B, By: x.B, t: x.d.inp?.t ?? base.t, nb: x.d.r.nLong, nbS: x.d.r.nShort });
  const nextName = (k = 0) => { let i = types.length + 1 + k; while (types.some((t) => t.name === `F${i}`)) i++; return `F${i}`; };
  const firstSpread = () => { if (!spreadRows.length && frame.baseFixity == null) set("baseFixity", "fixed"); };
  const addSpread = () => { firstSpread(); const base = spreadBase(), list = needed(base), big = list.at(-1);
    set("footTypes", [...types, big ? typeAt(base, big, nextName()) : { ...base, name: nextName(), Bx: 0, By: 0 }]); };
  const autoSpread = (add = 1) => { firstSpread();
    const base = spreadBase(), list = needed(base), nSizes = new Set(list.map((x) => x.B)).size;
    const k = Math.max(1, Math.min(spreadRows.length + add, nSizes)), groups = [...new Set(Array.from({ length: k }, (_, g) => list[Math.ceil(((g + 1) * list.length) / k) - 1].B))];
    const keep = types.map((t, i) => [t, i]).filter(([t]) => t.kind !== "spread"), map = Object.fromEntries(keep.map(([, i], j) => [i, j]));
    const made = groups.map((B, g) => typeAt(base, list.filter((x) => x.B === B).at(-1), `F${keep.length + g + 1}`));
    set("footTypes", [...keep.map(([t]) => t), ...made]);
    set("footPick", Object.fromEntries(Object.entries(pick).filter(([, v]) => map[v] != null).map(([s, v]) => [s, map[v]])));
  };
  const pileRows = types.map((t, i) => [t, i]).filter(([t]) => t.kind !== "spread"), spreadRows = types.map((t, i) => [t, i]).filter(([t]) => t.kind === "spread");
  const barCells = (t, i) => <>
    <td className={td}><select value={t.bar ?? "DB 12"} onChange={(e) => put(i, "bar", e.target.value)} className={box}>{BARS.map((b) => <option key={b}>{b}</option>)}</select></td>
    <td className={td}><Num v={t.nb ?? 0} on={(v) => put(i, "nb", v)} step="1" w="w-12" /></td>
    <td className={td}>{t.nb > 1 ? <span className="text-gray-400">ตามจำนวน</span> : <Num v={t.s ?? 0.15} on={(v) => put(i, "s", v)} step="0.025" w="w-14" />}</td>
    <td className={td}><select value={t.barS ?? t.bar ?? "DB 12"} onChange={(e) => put(i, "barS", e.target.value)} className={box}>{BARS.map((b) => <option key={b}>{b}</option>)}</select></td>
    <td className={td}><Num v={t.nbS ?? 0} on={(v) => put(i, "nbS", v)} step="1" w="w-12" /></td>
    <td className={td}>{t.nbS > 1 ? <span className="text-gray-400">ตามจำนวน</span> : <Num v={t.sS ?? t.s ?? 0.15} on={(v) => put(i, "sS", v)} step="0.025" w="w-14" />}</td>
    <td className={td}>{foots.filter((f) => f.type === t.name).length} ฐาน</td>
    <td className={td}><button onClick={() => del(i)} title="ลบ type" className="text-gray-400 hover:text-red-500"><Trash2 className="h-3.5 w-3.5" /></button></td></>;
  const del = (i) => { set("footTypes", types.filter((_, j) => j !== i)); set("footPick", Object.fromEntries(Object.entries(pick).filter(([, v]) => v !== i).map(([k, v]) => [k, v > i ? v - 1 : v]))); };
  const foots = res.footings ?? [], shown = foots.find((f) => f.stack === selStack);
  const governing = [...new Set(foots.map((f) => f.type ?? null))].map((ty) => foots.filter((f) => (f.type ?? null) === ty).reduce((a, f) => ((f.util ?? 0) > (a.util ?? 0) ? f : a)));
  // construction-drawing detail (plan + section) and a 3D cage on demand (one at a time)
  const draw = (f) => f?.inp && f.r ? (cage3 === f.stack && f.kind !== "combined" ? <FootingCage3D f={f} className="h-[260px] overflow-hidden rounded-lg" /> : <FootingDrawing frame={frame} res={res} f={f} mark={marks?.mark?.(f) ?? ""} className="h-[110mm]" />) : <p className="text-gray-400">ไม่มีรูป ({f?.error ?? "ยังไม่ได้ออกแบบ"})</p>;
  const marks = footingMarks(res.footings);
  // per footing auto size (user 2026-11-06): the cheapest passing footing for this column → its own type (the picked type is changed in place
  // when no other column uses it, else a new type F… is added and picked for this column only)
  const [autoMsg, setAutoMsg] = useState({});
  const autoOne = (f) => {
    const o = autoFootingFor(frame, res, f.stack);
    if (!o?.type) { setAutoMsg((m) => ({ ...m, [f.stack]: { ok: false, text: o?.note || "หาขนาดที่ผ่านไม่ได้" } })); return; }
    const pi = pick[f.stack], own = pi != null && foots.filter((g) => pick[g.stack] === pi).length === 1;
    const d = o.f, txt = `ปรับแล้ว: ${d.n ? `${d.n} × ${d.pile} · ` : ""}${fmt(d.r.Bx, 2)} × ${fmt(d.r.By, 2)} × ${fmt(d.inp?.t ?? 0, 2)} ม. · ${o.type.bar}${o.type.s ? ` @${o.type.s}` : ""} / ${o.type.barS}${o.type.sS ? ` @${o.type.sS}` : ""}${o.note ? ` · ${o.note}` : ""}`;
    if (own) set("footTypes", types.map((t, j) => (j === pi ? { ...o.type, name: t.name } : t)));
    else { set("footTypes", [...types, { ...o.type, name: nextName() }]); set("footPick", { ...pick, [f.stack]: types.length }); }
    setAutoMsg((m) => ({ ...m, [f.stack]: { ok: !o.note, text: txt } }));
  };
  const [cage3, setCage3] = useState(null), [dxfMsg, setDxfMsg] = useState("");
  // automatic pile-cap types (engine/pileTypes.js): the engineer types the number of types; piles chosen from the ticked sizes
  const [pk, setPk] = useState(""), [pStd, setPStd] = useState(true), [pPiles, setPPiles] = useState(PILE_AUTO), [pMsg, setPMsg] = useState(null), [scan, setScan] = useState(null);
  const applyGen = (g) => { const a = applyPileTypes(frame, g); set("footTypes", a.footTypes); set("footPick", a.footPick);
    setPMsg({ ok: g.ok, text: `${g.types.length} type${g.nStd ? ` (มาตรฐาน ${g.types.filter((t) => t.std).length})` : ""} · เข็มรวม ${g.piles} ต้น · ประมาณ ฿${Math.round(g.cost).toLocaleString()}${g.fails.length ? ` · หาไม่ได้: เสา ${g.fails.join(", ")}` : ""}` }); };
  const genPile = () => { const k = Number(pk); if (!(k >= 1)) { setPMsg({ ok: false, text: "ใส่จำนวน type ก่อน" }); return; }
    setPMsg({ ok: true, text: "กำลังคำนวณ…" }); setTimeout(() => { const g = generatePileTypes(frame, res, k, pPiles, { std: pStd }); if (g.error) setPMsg({ ok: false, text: g.error }); else applyGen(g); }, 30); };
  const scanPile = () => { const rows = []; setScan({ rows, busy: true });
    const step = (k) => { const g = generatePileTypes(frame, res, k, pPiles, { std: pStd }); if (!g.error) rows.push(g); if (k < 6 && !g.error) setTimeout(() => step(k + 1), 30); else { const min = Math.min(...rows.map((r) => r.cost)), rec = rows.filter((r) => r.ok && r.cost <= min * 1.03).sort((a, b) => a.types.length - b.types.length)[0]; setScan({ rows: [...rows], busy: false, rec }); } };
    setTimeout(() => step(1), 30); };
  return (
    <div className="max-w-[1500px] space-y-5 text-[12px]">
      <section className="rounded-xl border border-gray-200 bg-white p-3 dark:bg-white/[0.03]">
        <div className="mb-1 flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold text-gray-800">แปลนฐานราก (ใต้ {frame.floors[0]?.name}) — ขนาดจริง สีตามแบบฐาน</h3>
          <button onClick={() => { const o = footingSheetsDxf(frame, res, project); setDxfMsg(o.error ?? `${o.sheets} แผ่น · แปลน 1:${o.scale} + แบบขยาย 1:25`); if (o.dxf) downloadText(o.dxf, "แปลนและแบบขยายฐานราก.dxf"); }}
            title="แผ่นที่ 1 แปลนฐานราก (กริด ขนาด ป้าย F/C ตารางฐานราก) · แผ่นต่อไป แบบขยายแต่ละฐาน (แปลน + รูปตัด) มาตราส่วน 1:25"
            className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[12px] font-medium text-brand-600 ring-1 ring-brand-300 hover:bg-brand-50"><Download className="h-3.5 w-3.5" />ส่งออก DXF แปลน + แบบขยายฐานราก</button>
          {dxfMsg && <span className="text-[11px] text-gray-500">{dxfMsg}</span>}
        </div>
        <FootingPlan floor={frame.floors[0]} footings={res.footings} columns={res.columns.filter((c) => c.floor === 0)} colTypes={frame.colTypes} marks={marks} className="h-[520px] w-full" />
        <FootingLegend footings={res.footings} marks={marks} />
      </section>
      <section>
        <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:bg-white/[0.03]">
          <label className="flex items-center gap-2 font-medium text-gray-600"><input type="checkbox" checked={frame.combineFootings !== false} onChange={(e) => set("combineFootings", e.target.checked)} />ฐานแผ่ที่ชิด/ซ้อนกันจนแยกไม่ได้ → ออกแบบเป็นฐานรากร่วม</label>
          <span className="text-[11px] text-gray-400">ทำหลังจากปรับเป็นผืนผ้าแล้วยังห่างกันไม่ถึง 0.10 ม. · เสา 2 ต้นในแนวเดียวกัน · ฐานยาวตามแนวเสา วางกึ่งกลางแรงลัพธ์ (ถ้าฐานข้างเคียงยอม) · ตรวจแรงดันดิน โมเมนต์/แรงเฉือนตามยาว แรงเฉือนทะลุ เหล็กบน-ล่าง และแถบตามขวางใต้เสา</span>
        </div>
        <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:bg-white/[0.03]">
          <span className="font-medium text-gray-600">ใช้กำลังรับไม่เกิน</span>
          <Num v={Math.round((frame.footUtil ?? 1) * 100)} on={(v) => set("footUtil", Math.min(100, Math.max(50, v)) / 100)} step="5" w="w-16" /><span>%</span>
          <span className="text-[11px] text-gray-400">ของแรงแบกทานดิน qa (ฐานแผ่) / น้ำหนักปลอดภัยของเข็ม (ฐานเข็ม) — เช่น 80–90 % เผื่อไว้ · ใช้ทั้งการเลือก type อัตโนมัติ การหาขนาด และการตรวจผ่าน</span>
        </div>
        <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:bg-white/[0.03]">
          <span className="font-medium text-gray-600">โมเมนต์ที่ฐาน Mx / My</span>
          <select value={frame.baseFixity ?? "pinned"} onChange={(e) => set("baseFixity", e.target.value)} className={box}>
            <option value="fixed">ฐานเสายึดแน่น — โมเมนต์จากโครง 3 มิติลงฐานราก (ฐานแผ่ / เข็มกลุ่ม)</option>
            <option value="pinned">ฐานเสาเป็นหมุด — ไม่มีโมเมนต์ลงฐาน (เข็ม 1–2 ต้น)</option></select>
          <span className="text-[11px] text-gray-400">ค่าเดียวกับขั้น 6 · ฐานตรวจแรงดันดิน / แรงต่อเข็มด้วย P + Mx + My ทั้งสองแกน และทุกชุดผสมแรงด้านข้างเมื่อเปิดใช้{frame.analysis === "continuous" ? " · ต้องใช้แรงออกแบบแบบค่ามากสุด (โครง 3 มิติ) ในขั้น 7 จึงมีโมเมนต์" : ""}</span>
        </div>
        <p className="mb-1 text-sm font-semibold text-gray-800">1 · Type ฐานรากเสาเข็ม</p>
        <table className="w-full"><thead><tr>{["ชื่อ", "เข็ม (ต้น)", "ขนาดเข็ม", "หนาฐาน t (ม.)", "ลึก Df (ม.)", "ระยะเข็ม (ม.)", "กว้างฐาน (ม.) 1–2 ต้น", "ยาวฐาน (ม.) 1–2 ต้น", "ตะกร้อ (1 ต้น)", "เหล็กแนวยาว", "จำนวน (เส้น)", "@ (ม.)", "เหล็กแนวสั้น", "จำนวน (เส้น)", "@ (ม.)", "ใช้", ""].map((h, i) => <th key={i} className={th}>{h}</th>)}</tr></thead>
          <tbody>{pileRows.map(([t, i]) => <tr key={i} className="border-t border-gray-100">
            <td className={td}><input value={t.name} onChange={(e) => put(i, "name", e.target.value)} className={`${box} w-14`} />{t.autoPile && <span title="สร้างอัตโนมัติ — กดสร้างใหม่จะถูกแทน (แก้ช่องใดก็ได้)" className="ml-1 text-[10px] text-brand-500">อัตโนมัติ</span>}{t.stdName && <span title="ขนาดและเหล็กเท่ากับ type มาตรฐาน" className="ml-1 text-[10px] text-gray-500">= มาตรฐาน {t.stdName}</span>}</td>
            <td className={td}><select value={t.n} onChange={(e) => put(i, "n", Number(e.target.value))} className={box}>{[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => <option key={n} value={n}>{n}</option>)}</select></td>
            <td className={td}><select value={t.pile} onChange={(e) => put(i, "pile", e.target.value)} className={box}>{Object.keys(PILES).map((p) => <option key={p} value={p}>{p} · {fmt(safe(p) / 1000, 0)} ตัน</option>)}</select></td>
            <td className={td}><Num v={t.t ?? 0.4} on={(v) => put(i, "t", v)} /></td>
            <td className={td}><Num v={t.Df ?? 1.2} on={(v) => put(i, "Df", v)} step="0.1" /></td>
            <td className={td} title={`= ${(t.k ?? 3).toFixed(2)} × ขนาดเข็ม`}>{(() => { const pb = PILES[t.pile]?.b ?? (Number(String(t.pile).split("-")[1]) / 100 || 0.18);
              // metres (user 2026-12-22: CAD gives 0.70 m, not × pile size); stored as k = spacing / pile size, ≥ 0.60 m in the engine
              return <Num v={Math.round((t.k ?? 3) * pb * 1000) / 1000} on={(v) => put(i, "k", v / pb)} step="0.05" w="w-14" />; })()}</td>
            <td className={td}>{t.n <= 2 ? <Num v={t.w ?? 0} on={(v) => put(i, "w", v)} step="0.1" w="w-14" /> : <span className="text-gray-400">ตามระยะเข็ม</span>}</td>
            <td className={td} title="0 = จากระยะเข็ม + ระยะขอบ · ค่าที่พิมพ์ใช้ตามนั้น (ตรวจผิวเข็มถึงขอบฐาน ≥ 15 ซม.)">{t.n === 2 ? <Num v={t.len ?? 0} on={(v) => put(i, "len", v)} step="0.1" w="w-14" /> : t.n === 1 ? <span className="text-gray-400">= กว้าง</span> : <span className="text-gray-400">ตามระยะเข็ม</span>}</td>
            <td className={td} title="คว่ำ = มีเหล็กบนเท่ากับเหล็กล่าง (งอลง) · หงาย = เหล็กล่างอย่างเดียว — เป็นรายละเอียดในแบบ ไม่นับในการตรวจ">{t.n === 1 ? <select value={t.cap ?? "down"} onChange={(e) => put(i, "cap", e.target.value)} className={box}><option value="down">คว่ำ</option><option value="up">หงาย</option></select> : <span className="text-gray-400">-</span>}</td>
            {barCells(t, i)}
          </tr>)}</tbody></table>
        <button onClick={add} className="mt-1 flex items-center gap-1 text-[12px] font-medium text-brand-500"><Plus className="h-3.5 w-3.5" />เพิ่ม type ฐานราก</button>
        <div id="sc-pile-auto" className="mt-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-gray-700">สร้าง type ฐานเข็มอัตโนมัติ</span>
            <span className="text-gray-500">จำนวน</span><input type="number" min="1" step="1" value={pk} placeholder="—" onChange={(e) => setPk(e.target.value)} className={`${box} w-14`} /><span className="text-gray-500">type</span>
            <span className="ml-2 text-gray-500">เข็ม</span>{["S-18", "S-22", "S-26", "I-18", "I-22", "I-26"].map((p) => (
              <label key={p} className="flex items-center gap-1"><input type="checkbox" checked={pPiles.includes(p)} onChange={(e) => setPPiles(e.target.checked ? [...pPiles, p] : pPiles.filter((x) => x !== p))} />{p}<span className="text-[10px] text-gray-400">{fmt(safe(p) / 1000, 0)} ต.</span></label>))}
            <label className="ml-2 flex items-center gap-1" title="F1 1×S-18 0.50 · F2 1×S-22 0.50 · F3 1×S-26 0.70 · F4 2×S-18 1.40×0.70 · F5 2×S-22 1.60×0.80 6 DB16 · 12 DB12 · F6 2×S-26 1.80×0.90 7 DB16 · 14 DB12 (หนา 0.50) — ลองก่อน ไม่ผ่านจึงสร้าง type ใหม่"><input type="checkbox" checked={pStd} onChange={(e) => setPStd(e.target.checked)} />ใช้ type มาตรฐาน F1–F6 ก่อน</label>
            <button disabled={!pPiles.length} onClick={genPile} className="rounded-md bg-brand-500 px-2.5 py-1 text-[12px] font-medium text-[#fff] disabled:opacity-40">สร้าง / จัดใหม่</button>
            <button disabled={!pPiles.length || scan?.busy} onClick={scanPile} className="rounded-md px-2.5 py-1 text-[12px] font-medium text-brand-600 ring-1 ring-brand-300 hover:bg-brand-50 disabled:opacity-40">{scan?.busy ? `กำลังเทียบ… (${scan.rows.length}/6)` : "เทียบจำนวน type (1–6)"}</button>
            {pMsg && <span className={`text-[11px] ${pMsg.ok ? "text-gray-600" : "text-red-600"}`}>{pMsg.text}</span>}
          </div>
          {scan && !scan.busy && scan.rows.length > 0 && <table className="mt-2 w-auto"><thead><tr>{["ขอ", "ได้ type", "เข็ม", "เข็มรวม (ต้น)", "ประมาณราคา (฿)", "ผ่าน", ""].map((h, i) => <th key={i} className={th}>{h}</th>)}</tr></thead>
            <tbody>{scan.rows.map((g) => <tr key={g.k} className={`border-t border-gray-100 ${g === scan.rec ? "bg-brand-50" : ""}`}>
              <td className={td}>{g.k}</td><td className={td}>{g.types.length}</td><td className={td}>{g.types.map((t, i) => `${t.n}×${t.pile} (${g.stacks[i].length} ฐาน)`).join(" · ")}</td><td className={td}>{g.piles}</td>
              <td className={td}>{Math.round(g.cost).toLocaleString()}</td><td className={td}>{g.ok ? "ทุกฐาน" : `ขาด ${g.fails.length}`}</td>
              <td className={td}>{g === scan.rec && <span className="mr-1 text-[11px] font-medium text-brand-600">แนะนำ</span>}<button onClick={() => { applyGen(g); setScan(null); }} className="rounded px-2 py-0.5 text-[11px] font-medium text-brand-600 ring-1 ring-brand-300">ใช้ชุดนี้</button></td></tr>)}</tbody></table>}
          <p className="mt-1 text-[11px] text-gray-400">เรียงเสาตามแรงที่ฐาน แบ่งเป็นกลุ่มจำนวนเท่าๆ กัน แต่ละกลุ่มได้ฐานที่ถูกที่สุด (ขนาด/จำนวนเข็ม หนา กว้าง ยาว เหล็กสองทาง) ที่ผ่านทุกเสาในกลุ่ม แล้วล็อคเสาไว้กับ type นั้น · type ที่สร้างเอง/เลือกเองไม่ถูกแตะ · กดซ้ำ = จัด type อัตโนมัติชุดเดิมใหม่ · ราคา: คอนกรีต 2,500 ฿/ม³ เหล็ก 28 ฿/กก. เข็ม 3,000 ฿ × (ขนาด/0.18)²</p>
        </div>
        <p className="mt-1 text-[11px] text-gray-400">ฐานเข็ม 1–2 ต้น: เหล็กนับในความกว้างหักระยะหุ้ม · ใส่ "จำนวน" (เช่น 5 = 5-DB 12) แทนระยะ @ ได้ · มี type แล้ว: ฐานที่เลือก "อัตโนมัติ" ใช้ type เบาที่สุดที่ผ่าน (เรียงตามจำนวนเข็ม × พื้นที่เข็ม แล้วความหนาฐาน) · ยังไม่มี type: โปรแกรมเลือกจากตัวเลือกมาตรฐาน · ขนาดฐาน 3 ต้นขึ้นไปคำนวณจากระยะเข็มและระยะขอบ 1.3 × ขนาดเข็ม + ระยะหุ้ม</p>
      </section>
      <section>
        <p className="mb-1 text-sm font-semibold text-gray-800">1b · Type ฐานแผ่ (วางบนดิน)</p>
        <div className="mb-2 flex flex-wrap items-center gap-4 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:bg-white/[0.03]">
          <span className="font-medium text-gray-600">ดินของโครงการ (ใช้กับฐานแผ่ทุก type)</span>
          <label className="flex items-center gap-1">แรงแบกทานที่ยอมให้ qa <Num v={soil.qa / 1000} on={(v) => setSoil("qa", Math.round(v * 1000))} step="0.5" w="w-16" /> ตัน/ม.²</label>
          <label className="flex items-center gap-1">หน่วยน้ำหนักดินถม <Num v={soil.gamma} on={(v) => setSoil("gamma", v)} step="100" w="w-20" /> กก./ม.³</label>
          <span className="text-[11px] text-gray-400">ค่า qa จากผลเจาะสำรวจดิน / ทดสอบแผ่นรับน้ำหนัก</span>
        </div>
        {spreadRows.length > 0 && <table className="w-full"><thead><tr>{["ชื่อ", "กว้าง Bx (ม.)", "ยาว By (ม.)", "หนา t (ม.)", "ลึก Df (ม.)", "เหล็กแนวยาว", "จำนวน (เส้น)", "@ (ม.)", "เหล็กแนวสั้น", "จำนวน (เส้น)", "@ (ม.)", "ใช้", ""].map((h, i) => <th key={i} className={th}>{h}</th>)}</tr></thead>
          <tbody>{spreadRows.map(([t, i]) => <tr key={i} className="border-t border-gray-100">
            <td className={td}><input value={t.name} onChange={(e) => put(i, "name", e.target.value)} className={`${box} w-14`} /></td>
            <td className={td}><Num v={t.Bx ?? 0} on={(v) => put(i, "Bx", v)} step="0.1" /></td>
            <td className={td}><Num v={t.By ?? 0} on={(v) => put(i, "By", v)} step="0.1" /></td>
            <td className={td}><Num v={t.t ?? 0.3} on={(v) => put(i, "t", v)} /></td>
            <td className={td}><Num v={t.Df ?? 1.2} on={(v) => put(i, "Df", v)} step="0.1" /></td>
            {barCells(t, i)}
          </tr>)}</tbody></table>}
        <div className="mt-1 flex gap-4"><button onClick={addSpread} className="flex items-center gap-1 text-[12px] font-medium text-brand-500"><Plus className="h-3.5 w-3.5" />เพิ่ม type ฐานแผ่</button>
          <button onClick={() => autoSpread(1)} title="เพิ่ม 1 type แล้วจัดขนาดทุก type ใหม่ให้จำนวนฐานต่อ type ใกล้กัน (จากแรงที่ฐานเสาจริง) แก้ต่อได้ทุกช่อง" className="flex items-center gap-1 text-[12px] font-medium text-brand-500"><Plus className="h-3.5 w-3.5" />เพิ่ม type อัตโนมัติ (จัดขนาดใหม่เป็น {spreadRows.length + 1} type)</button>
          {spreadRows.length > 0 && <button onClick={() => autoSpread(0)} title="คำนวณขนาดทุก type ใหม่จากแรงล่าสุด (เช่น หลังเปลี่ยน qa / ขีดใช้งาน / ฐานยึดแน่น) จำนวน type เท่าเดิม" className="flex items-center gap-1 text-[12px] font-medium text-brand-500">↻ จัดขนาดใหม่ ({spreadRows.length} type เท่าเดิม)</button>}</div>
        <p className="mt-1 text-[11px] text-gray-400">เพิ่ม type = ขนาดที่ฐานหนักสุดต้องการ · เพิ่มอัตโนมัติ = กดทีละครั้ง เพิ่มทีละ 1 type แล้วจัดขนาดทุก type ใหม่จากแรงจริงให้แต่ละ type มีจำนวนฐานใกล้กัน พร้อมจำนวนเหล็ก (แก้ต่อได้) · Bx / By = 0 → โปรแกรมหาขนาดจาก qa (รวมน้ำหนักฐาน + ดินถม) แล้วขยายทีละ 0.10 ม. จนผ่านทุกข้อ · ตรวจ แรงดันดิน (รวมโมเมนต์ 2 ทาง), ความลึก, เฉือนทางเดียว, เฉือนทะลุ, เหล็ก, แรงยึดเหนี่ยว, ระยะฝัง, เหล็กเดือย, แรงแบกทาน · อัตโนมัติจะลองฐานแผ่ก่อนฐานเข็ม</p>
      </section>
      <section>
        <p className="mb-1 text-sm font-semibold text-gray-800">2 · ฐานรากแต่ละเสา <span className="font-normal text-gray-400">(คลิกแถวเพื่อดูรูป)</span></p>
        <table className="w-full"><thead><tr>{["เสา (X, Y)", "Type", "ใช้ type", "P (ตัน)", "M x / y (กก.-ม.)", "ชุดแรง", "เข็ม", "ฐาน Bx × By × t (ม.)", "แรงต่อเข็ม / ปลอดภัย (ตัน) · ดิน q / qa", "เหล็ก", "ผล", "เหตุผลที่ไม่ผ่าน", ""].map((h, i) => <th key={i} className={th}>{h}</th>)}</tr></thead>
          <tbody>{foots.map((f) => <tr key={f.stack} onClick={() => setSelStack(f.stack)} className={`cursor-pointer border-t border-gray-100 ${selStack === f.stack ? "bg-brand-50" : "hover:bg-gray-50"}`}>
            <td className={td}>{f.stack}</td>
            <td className={td} onClick={(e) => e.stopPropagation()}><select value={pick[f.stack] ?? ""} onChange={(e) => set("footPick", { ...pick, [f.stack]: e.target.value === "" ? undefined : Number(e.target.value) })} className={box}>
              <option value="">อัตโนมัติ</option>{types.map((t, i) => <option key={i} value={i}>{t.name}</option>)}</select></td>
            <td className={td}>{f.reshaped ? <span title={`ปรับจาก ${f.typeFrom ?? "อัตโนมัติ"} เป็นผืนผ้าเพราะชิดฐานข้างเคียง`}>{marks.mark(f)} (ผืนผ้า)</span> : f.type ?? "-"}</td>
            <td className={td}>{fmt(f.P / 1000, 2)}</td><td className={td}>{fmt(f.Mx ?? 0, 0)} / {fmt(f.My ?? 0, 0)}</td><td className={td}>{f.combo ?? "D+L"}</td>
            <td className={td}>{f.kind === "combined" ? <span title="ฐานรากร่วมใต้ 2 เสา — ฐานแยกวางไม่ได้เพราะชิดกัน">ฐานร่วม + {f.combined.cols.find((c) => c.stack !== f.stack)?.stack}</span> : f.kind === "spread" ? "ฐานแผ่" : `${f.n} × ${f.pile}`}</td><td className={td}>{f.r ? `${fmt(f.r.Bx, 2)} × ${fmt(f.r.By, 2)} × ${fmt(f.inp?.t ?? 0.4, 2)}` : "-"}</td>
            <td className={td}>{!f.r ? "-" : f.kind === "combined" ? `q ${fmt(f.combined.qMax / 1000, 2)} / qa ${fmt(f.combined.qa / 1000, 2)} ตัน/ม.²` : f.kind === "spread" ? `q ${fmt(Math.max(f.r.qmaxX, f.r.qmaxY) / 1000, 2)} / qa ${fmt(f.inp.qa / 1000, 2)} ตัน/ม.²` : `${fmt(f.r.Ptmax / 1000, 2)} / ${fmt(f.r.Pallow / 1000, 2)}`}</td>
            <td className={td}>{f.r ? [f.r.longText, f.r.topText && `บน ${f.r.topText}`, f.r.shortText].filter(Boolean).join(" · ") : f.error}{f.r?.bore && <span className="block text-[11px] text-[#0e9384]">เข็มเจาะ: {f.r.bore.text}</span>}</td>
            <td className={`${td} ${f.ok ? "text-green-600" : "font-semibold text-red-600"}`}>{f.ok ? "ผ่าน" : "ไม่ผ่าน"}</td>
            <td className={`${td} text-red-600`}>{f.ok ? "" : <>{f.noType && <b>ไม่มี type ไหนผ่าน — แสดง {f.type ?? "ตัว"}ที่ใกล้ผ่านที่สุด · </b>}{why(f)}{f.suggest && <span className="block text-[#b54708]">แนะนำเพิ่ม type: {f.suggest}</span>}</>}{autoMsg[f.stack] && <span className={`block ${autoMsg[f.stack].ok ? "text-green-600" : "text-[#b54708]"}`}>{autoMsg[f.stack].text}</span>}</td>
            <td className={td} onClick={(e) => e.stopPropagation()}><button disabled={f.kind === "combined"} onClick={() => autoOne(f)} title="หาขนาดฐาน (จำนวนเข็ม หนา กว้าง ยาว) และเหล็ก/ระยะ ที่ประหยัดที่สุดที่ผ่าน สำหรับเสานี้ — สร้าง / แก้ type ของฐานนี้" className="whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-medium text-brand-600 ring-1 ring-brand-300 hover:bg-brand-50">ปรับอัตโนมัติ</button></td>
          </tr>)}</tbody></table>
      </section>
      <section>
        <p className="mb-1 text-sm font-semibold text-gray-800">3 · รูปฐานราก {shown ? `— เสา ${shown.stack}` : "— ฐานวิกฤตของแต่ละ type"}</p>
        <div className="grid gap-3 xl:grid-cols-3 md:grid-cols-2">{(shown ? [shown] : governing).map((f) => (
          <figure key={f.stack} className="relative rounded-xl bg-[#fff] p-2 ring-1 ring-gray-200"><button onClick={() => setCage3(cage3 === f.stack ? null : f.stack)} className={`absolute right-2 top-2 z-10 rounded-md px-2 py-0.5 text-[11px] ring-1 ${cage3 === f.stack ? "bg-brand-500 text-[#fff] ring-brand-500" : "bg-white text-gray-600 ring-gray-300"}`}>3D</button>{draw(f)}
            <figcaption className="mt-1 text-center text-[11px] text-[#667085]">{f.type ?? "อัตโนมัติ"} · เสา {f.stack} · {f.kind === "spread" ? "ฐานแผ่" : `${f.n} × ${f.pile}`} · {f.r ? `${fmt(f.r.Bx, 2)} × ${fmt(f.r.By, 2)} ม.` : ""} · ใช้ {fmt((f.util ?? 0) * 100, 0)}%</figcaption></figure>))}</div>
      </section>
      <section>
        <p className="mb-1 text-sm font-semibold text-gray-800">4 · เสาเข็ม — น้ำหนักบรรทุกปลอดภัยต่อต้น <span className="font-normal text-gray-400">(ใส่ตามผู้ผลิต / ผลทดสอบ / ผลเจาะดิน)</span></p>
        <div className="grid grid-cols-2 gap-x-6 md:grid-cols-4 xl:grid-cols-6">{Object.entries(PILES).map(([p, d]) => (
          <label key={p} className="flex items-center justify-between gap-2 border-b border-gray-100 py-0.5"><span>{p} <span className="text-gray-400">{KIND(p)} {fmt(d.b * 100, 0)} ซม.</span></span>
            <span className="flex items-center gap-1"><Num v={safe(p) / 1000} on={(v) => setSafe(p, v)} step="1" w="w-14" />ตัน</span></label>))}</div>
        {!loads && <p className="mt-1 text-[11px] text-gray-500">ค่ามาตรฐาน: I-18 = 18 ต. · I-22 = 22 ต. · I-26 = 26 ต. (ขนาดอื่นเป็นค่าประมาณ ต้องตรวจกับผู้ผลิต) — แก้ช่องใดก็ได้ แล้ว "บันทึกเป็นค่ามาตรฐานของฉัน" ในขั้น 0</p>}
      </section>
    </div>
  );
}
