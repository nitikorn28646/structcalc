// Wall-plate (อะเส) tab: plan with every span coloured by its section, span table with own sizes, per-wall column count.
import { useEffect, useRef, useState } from "react";
import { Columns3, Plus, Ruler, Trash2, Wand2 } from "lucide-react";
import { Badge, Field, NumberInput, Select } from "./ui.jsx";
import { List, Note, Panel, Row, Section, SetRow, btnCls, btnGhost } from "./PanelKit.jsx";
import { fmt } from "./beamModel.js";
import { plateSizes, plateText } from "./drawings.js";
import { SectionSelect } from "./RoofPage.jsx";
import { SECTIONS, SECTION_TYPES, SYM } from "../engine/steelSections.js";
import { DEFAULT_TRUSS, TRUSS_GROUPS, trussText } from "../engine/roofTruss.js";
import { downloadText, trussSheetsDxf } from "./beamDetailDxf.js";
import { inputCls } from "./ui.jsx";

const sizeOf = (sizes, m) => sizes.find((s) => s.k === `${m.count}|${m.r.section.type}|${m.r.section.name}`);
// plate members with their size colour, for the plan, the legend and the 3D view
// how a span was analysed (user 2026-12-14 "ผมจะรู้ได้ไงว่าโปรแกรมคิดช่วงเดียว หรือต่อเนื่อง")
export const calcText = (m) => m.truss ? "โครงถัก ช่วงเดี่ยว" : m.restsOnTag ? `ช่วงเดี่ยว (wL²/8) · ปลายวางบนปลายอะเสยื่น ${m.restsOnTag} (มุมไม่มีเสา)` : m.r?.cant ? "ยื่น (ปลายอิสระ)" : m.run && m.run.n > 1 ? `ต่อเนื่อง ${m.run.tags.join("–")} (ช่วง ${m.run.j + 1}/${m.run.n}) · เหล็กขนาดเดียวทั้งแนว` : m.r?.mode === "beam" ? "วางบนคาน คสล." : "ช่วงเดี่ยว (wL²/8)";
export const calcShort = (m) => m.truss ? "ถัก" : m.restsOnTag ? `วางบน ${m.restsOnTag}` : m.r?.cant ? "ยื่น" : m.run && m.run.n > 1 ? `ต่อเนื่อง ${m.run.j + 1}/${m.run.n}` : m.r?.mode === "beam" ? "บนคาน" : "ช่วงเดี่ยว";
export const setJoints = (d, setD, keys, v) => { const o = { ...(d.plateJoint ?? {}) }; for (const k of keys) { if (v) o[k] = v; else delete o[k]; } setD("plateJoint", o); };

export const platesOf = (dz) => {
  const plates = dz?.members.filter((x) => x.group === "plate") ?? [], sizes = plateSizes(plates);
  return { plates: plates.map((m) => ({ ...m, color: sizeOf(sizes, m).color })), sizes };
};

export function PlateInputs({ d, setD, g, plates, sizes, setInner, onAutoInner, drawn, cols }) {
  const div = (i) => d.plateDiv?.[i];
  const setDiv = (i, v) => { const p = { ...d.plateDiv }; if (v) p[i] = Math.max(1, Math.round(v)); else delete p[i]; setD("plateDiv", p); };
  const inner = plates.filter((m) => m.inner), innerList = () => inner.map((x) => ({ a: [x.p[0], x.p[1]], b: [x.q[0], x.q[1]] }));
  return (<>
    <TrussInputs d={d} setD={setD} plates={plates} />
    <Panel title="อะเส — ค่าตั้งต้น" icon={Ruler} hint="อะเสส่วนใหญ่ถูกบังคับด้วยระยะแอ่นตัว · ต่อเนื่อง = แนวที่ต่อเต็มหน้าตัดผ่านหัวเสา วิเคราะห์เป็นคานต่อเนื่องจริง (แนวที่มีช่วงเดียวคิดช่วงเดี่ยว) · วางบนคาน คสล. = รับแรงข้ามแค่ระยะพุก">
      <div className="grid grid-cols-2 gap-3">
        <div className="col-span-2"><Field label="การรองรับอะเส"><Select value={d.plateSupport ?? "cont"} onChange={(v) => setD("plateSupport", v)}
          options={[["cont", "คานต่อเนื่องผ่านเสา (วิเคราะห์จริง)"], ["span", "ช่วงเดี่ยวระหว่างเสา (wL²/8)"], ["beam", "วางบนคาน คสล. ตลอดแนว (ช่วง = ระยะพุก)"], ["rc", "ไม่มีอะเสเหล็ก — จันทันวางบนคาน RB โดยตรง"]]} /></Field></div>
        {d.plateSupport === "beam" && <Field label="ระยะพุกยึด" unit="m"><NumberInput value={d.plateAnchor ?? 1.0} step="0.1" onChange={(v) => setD("plateAnchor", v)} /></Field>}
        <Field label="ระยะแอ่นตัวยอมให้"><Select value={d.plateDefl ?? 360} onChange={(v) => setD("plateDefl", Number(v))} options={[[360, "L/360"], [240, "L/240 (ไม่มีฝ้าแขวน)"]]} /></Field>
        {/* only used when neither columns nor plates are drawn: each wall edge is cut into equal spans ≤ this (an assumed column spacing) */}
        {!drawn && !cols ? <Field label="ระยะเสาสมมติ (ยังไม่วางเสา)" unit="m"><NumberInput value={d.plateSpan} step="0.1" onChange={(v) => setD("plateSpan", v)} /></Field> : null}
        <Field label="เดี่ยว / คู่"><Select value={d.counts.plate} onChange={(v) => setD("counts", { ...d.counts, plate: Number(v) })} options={[[1, "เดี่ยว"], [2, "คู่"]]} /></Field>
        <div className="col-span-2"><Field label="หน้าตัดตั้งต้นทุกช่วง"><SectionSelect value={d.pick.plate} onChange={(v) => setD("pick", { ...d.pick, plate: v })} /></Field></div>
      </div>
      {sizes.length > 0 && <Section title="ขนาดที่ใช้ในแปลน" className="!mt-4"><List>
        {sizes.map((s) => (
          <Row key={s.k} lead={<i className="h-1.5 w-6 shrink-0 rounded-full" style={{ background: s.color }} />} title={plateText(s)}
            sub={plates.filter((m) => sizeOf(sizes, m) === s).map((m) => m.tag).join(", ")} />
        ))}
      </List></Section>}
    </Panel>
    <Panel title="ไทป์อะเส" icon={Ruler} hint={d.plateTypes?.length ? "แต่ละช่วงเลือกไทป์ในตาราง · อัตโนมัติ = ไทป์ที่เบาที่สุดที่ผ่าน" : "ยังไม่มีไทป์: แต่ละช่วงเลือกหน้าตัดเองได้ทุกขนาด"}
      action={<button onClick={() => { const n = (d.plateTypes ?? []).length; setD("plateTypes", [...(d.plateTypes ?? []), { name: `AS${n + 1}`, pick: n ? "C:125x50x20x2.3" : "C:150x50x20x2.3", count: 2 }]); }} className={btnCls}><Plus className="h-3.5 w-3.5" />เพิ่มไทป์</button>}>
      {(d.plateTypes ?? []).length > 0 && <List>
        {(d.plateTypes ?? []).map((t, i) => {
          const upd = (patch) => setD("plateTypes", d.plateTypes.map((x, j) => (j === i ? { ...x, ...patch } : x)));
          return (
            <li key={i} className="grid grid-cols-[52px_1fr_62px_18px] items-center gap-1.5 px-2.5 py-1.5">
              <input value={t.name} onChange={(e) => upd({ name: e.target.value })} className={`${inputCls} !h-8 !px-1.5 text-center font-semibold`} />
              <select value={t.pick} onChange={(e) => upd({ pick: e.target.value })} className={`${inputCls} !h-8 !px-1.5 text-[12px]`}>
                {Object.entries(SECTION_TYPES).map(([ty, label]) => (
                  <optgroup key={ty} label={label}>{SECTIONS[ty].map((s) => <option key={s.name} value={`${ty}:${s.name}`}>{SYM[ty]} {s.name}</option>)}</optgroup>
                ))}
              </select>
              <select value={t.count} onChange={(e) => upd({ count: Number(e.target.value) })} className={`${inputCls} !h-8 !px-1 text-[12px]`}><option value={1}>เดี่ยว</option><option value={2}>คู่</option></select>
              <button title="ลบไทป์" className="text-gray-400 hover:text-red-500" onClick={() => {
                const left = d.plateTypes.filter((_, j) => j !== i), mt = {};
                for (const [id, v] of Object.entries(d.memberType ?? {})) if (v !== i) mt[id] = v > i ? v - 1 : v; // keep assignments pointing at the right type
                setD({ plateTypes: left, memberType: mt });
              }}><Trash2 className="h-3.5 w-3.5" /></button>
            </li>
          );
        })}
      </List>}
    </Panel>
    <Panel title="อะเสช่วงใน (รับดั้ง)" icon={Columns3} hint={'วาด / แก้ง่ายกว่าในแท็บ "วาดแปลน" · รับน้ำหนักดั้งเป็นแรงจุด'}>
      {inner.length > 0 && <List>
        <li className="grid grid-cols-[28px_1fr_1fr_1fr_1fr_18px] gap-1 px-2.5 py-1 text-[11px] text-gray-400"><span /><span>X1</span><span>Y1</span><span>X2</span><span>Y2</span><span /></li>
        {inner.map((m, k) => {
          const ln = { a: [m.p[0], m.p[1]], b: [m.q[0], m.q[1]] };
          const edit = (end, i, v) => setInner(inner.map((x, j) => {
            const o = { a: [x.p[0], x.p[1]], b: [x.q[0], x.q[1]] };
            if (j === k) o[end] = end === "a" ? (i ? [o.a[0], v] : [v, o.a[1]]) : (i ? [o.b[0], v] : [v, o.b[1]]);
            return o;
          }));
          return (
            <li key={m.id} className="grid grid-cols-[28px_1fr_1fr_1fr_1fr_18px] items-center gap-1 px-2.5 py-1.5">
              <span className="text-[12px] font-semibold" style={{ color: m.color }}>{m.tag}</span>
              {[["a", 0], ["a", 1], ["b", 0], ["b", 1]].map(([e, i]) => (
                <NumberInput key={e + i} className="compact-num !h-8 text-[12px]" value={+ln[e][i].toFixed(2)} step="0.1" onChange={(v) => edit(e, i, v)} />
              ))}
              <button title="ลบ" className="text-gray-400 hover:text-red-500"
                onClick={() => setInner(inner.filter((x) => x.id !== m.id).map((x) => ({ a: [x.p[0], x.p[1]], b: [x.q[0], x.q[1]] })))}><Trash2 className="h-3.5 w-3.5" /></button>
            </li>
          );
        })}
      </List>}
      <div className={`${inner.length ? "mt-3 " : ""}grid grid-cols-2 gap-2`}>
        <button onClick={() => { const c = g.pts.reduce((s, p) => [s[0] + p[0] / g.pts.length, s[1] + p[1] / g.pts.length], [0, 0]);
          setInner([...innerList(), { a: [+(c[0] - 1).toFixed(2), +c[1].toFixed(2)], b: [+(c[0] + 1).toFixed(2), +c[1].toFixed(2)] }]); }} className={`${btnCls} justify-center py-1.5`}><Plus className="h-3.5 w-3.5" />เพิ่ม</button>
        <button onClick={onAutoInner} className={`${btnGhost} py-1.5`}><Wand2 className="h-3.5 w-3.5" />วางตามดั้งอัตโนมัติ</button>
      </div>
    </Panel>
    {drawn ? <Note className="px-1">อะเสแบ่งช่วงตามเสาที่วาดในแท็บ "วาดแปลน"</Note> : <Panel title="จำนวนช่วงต่อแนวผนัง" icon={Columns3} hint="ใส่จำนวนช่วงตามตำแหน่งเสาจริง · ลบค่า (0) เพื่อกลับไปแบ่งตามระยะเสา">
      <List>
        {g.pts.map((p, k) => {
          const q = g.pts[(k + 1) % g.pts.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]), n = plates.filter((m) => m.edge === k + 1).length;
          return (
            <SetRow key={k} label={`ขอบ ${k + 1}`} sub={`${fmt(L, 2)} ม. · ${n} × ${fmt(L / n, 2)} ม.`} unit="ช่วง">
              <NumberInput className="compact-num !h-8" value={div(k + 1) ?? n} step="1" min="1" onChange={(v) => setDiv(k + 1, v)} />
            </SetRow>
          );
        })}
      </List>
    </Panel>}
  </>);
}

// Plan of the wall plates: each span drawn in its size colour with its tag and size, columns at span ends.
// lattice wall plates (user 2026-12-03: long C sections are not sold): which spans, sections per member group, depth / panels
export function TrussInputs({ d, setD, plates = [] }) {
  const t = { ...DEFAULT_TRUSS, ...(d.truss ?? {}) }, upd = (patch) => setD("truss", { ...(d.truss ?? {}), ...patch });
  const n = plates.filter((m) => m.truss).length;
  const num = (v) => (v === "" || v == null || Number.isNaN(Number(v)) ? undefined : Number(v));
  return (
    <Panel title="อะเสโครงถัก (Warren)" icon={Ruler} hint="ใช้แทนเหล็กตัว C ในช่วงที่ยาวเกินความยาวที่มีขาย · คอร์ดบนอยู่ที่ระดับอะเส จันทันวางบนคอร์ดบน วางบนหัวเสาที่คอร์ดบน · คิดเป็นช่วงเดี่ยวระหว่างเสา">
      <div className="grid grid-cols-2 gap-3">
        <div className="col-span-2"><Field label="ชนิดอะเสทั้งหลัง"><Select value={d.plateKind ?? "c"} onChange={(v) => setD("plateKind", v)}
          options={[["c", "เหล็ก C / กล่อง ทุกช่วง"], ["auto", "อัตโนมัติ — เหล็ก C ถ้าผ่านและยาวไม่เกินที่มีขาย ไม่งั้นโครงถัก"], ["truss", "โครงถักทุกช่วง"]]} /></Field></div>
        {(d.plateKind ?? "c") === "auto" && <div className="col-span-2"><Field label="ความยาวเหล็กที่มีขาย" unit="m"><NumberInput value={d.stockLen ?? 6} step="0.5" onChange={(v) => setD("stockLen", num(v) ?? 6)} /></Field></div>}
        {(d.plateKind ?? "c") === "c" && <div className="col-span-2"><Field label="หรือใช้โครงถักเฉพาะช่วงที่ยาวเกิน (ว่าง = เลือกเองทีละช่วง)" unit="m"><NumberInput value={d.trussOver ?? ""} step="0.5" onChange={(v) => setD("trussOver", num(v))} /></Field></div>}
        {["top", "bot", "web"].map((g) => (
          <div key={g} className="col-span-2 grid grid-cols-[1fr_76px] items-end gap-2">
            <Field label={TRUSS_GROUPS[g]}><SectionSelect className="h-8 w-full text-[12px]" value={t[g]} onChange={(v) => upd({ [g]: v })} /></Field>
            <Select className="!h-8 !px-2 text-[12px]" value={t[`c${g[0].toUpperCase()}${g.slice(1)}`] ?? 1} onChange={(v) => upd({ [`c${g[0].toUpperCase()}${g.slice(1)}`]: Number(v) })} options={[[1, "เดี่ยว"], [2, "คู่"]]} />
          </div>
        ))}
        <Field label="ความลึก (ว่าง = L/10)" unit="m"><NumberInput value={t.depth ?? ""} step="0.05" onChange={(v) => upd({ depth: num(v) })} /></Field>
        <Field label="ความลึกต่ำสุด" unit="m"><NumberInput value={t.minDepth ?? 0.3} step="0.05" onChange={(v) => upd({ minDepth: num(v) ?? 0.3 })} /></Field>
        <Field label="จำนวนช่อง (ว่าง = มุม ≈ 45°)"><NumberInput value={t.panels ?? ""} step="1" onChange={(v) => upd({ panels: num(v) })} /></Field>
        <Field label="ค้ำยันคอร์ดล่างทุก (ว่าง = ไม่มี)" unit="m"><NumberInput value={t.braceBot ?? ""} step="0.5" onChange={(v) => upd({ braceBot: num(v) })} /></Field>
      </div>
      {n > 0 && <button onClick={() => { const o = trussSheetsDxf(plates); if (o.dxf) downloadText(o.dxf, "แบบขยายอะเสโครงถัก.dxf"); }} className={`${btnCls} mt-3`}>ส่งออก DXF รูปด้านโครงถัก</button>}
      <Note>{n ? `ใช้โครงถัก ${n} ช่วง` : "ยังไม่มีช่วงที่เป็นโครงถัก"} · ตรวจ ASD: แรงดึง, แรงอัด (KL/r ≤ 200), คอร์ดบนรับแรงอัดร่วมแรงดัดจากจันทันระหว่างจุดต่อ, ระยะแอ่นทั้งโครง · ไม่ตรวจรอยเชื่อม / จุดต่อ (ผู้ออกแบบต้องออกแบบเอง)</Note>
    </Panel>
  );
}

// per-span member kind: default (d.trussOver) / rolled section / lattice truss
export function TrussPick({ m, d, setD, className = "" }) {
  const v = d.memberTruss?.[m.id] === false ? "c" : d.memberTruss?.[m.id] ? "t" : "";
  return (
    <select className={`${inputCls} !h-8 !px-2 text-[12px] ${className}`} value={v} disabled={!!m.free || !!m.r?.cant}
      title={m.free || m.r?.cant ? "อะเสยื่นใช้โครงถักไม่ได้" : ""}
      onChange={(e) => { const t = { ...d.memberTruss }; if (e.target.value === "") delete t[m.id]; else t[m.id] = e.target.value === "t"; setD("memberTruss", t); }}>
      <option value="">{m.truss ? "ตั้งต้น → โครงถัก" : "ตั้งต้น → เหล็ก C"}</option><option value="c">เหล็ก C / กล่อง</option><option value="t">โครงถัก</option>
    </select>
  );
}

// elevation of one truss: chords, webs coloured by utilisation, joint loads
export function TrussElevation({ tr, height = 120, className = "" }) {
  if (!tr || tr.error) return null;
  // bounds from the nodes (wall-plate trusses hang below the plate, roof trusses stand above their bottom chord, eave tips past the supports)
  const { geo, shape } = tr, xs = geo.nodes.map((n) => n.x), ys = geo.nodes.map((n) => -n.y), pad = 0.15 * shape.depth + 0.1;
  const X0 = Math.min(...xs) - pad, Y0 = Math.min(...ys) - pad, W = Math.max(...xs) - X0 + pad, H = Math.max(...ys) - Y0 + pad + shape.depth * 0.2, Y0b = Y0 - (tr.loads?.some((l) => l.P > 0) ? shape.depth * 0.35 : 0), k = 1 / W;
  const col = (u) => (u > 1 ? "#f04438" : u > 0.8 ? "#f79009" : "#12b76a");
  return (
    <svg viewBox={`${X0} ${Y0b} ${W} ${H + Y0 - Y0b}`} className={className} style={{ width: "100%", height }} preserveAspectRatio="xMidYMid meet">
      {tr.members.map((m, i) => { const a = geo.nodes[m.i], b = geo.nodes[m.j], u = Math.max(m.chk.util, m.chk.slender);
        return <line key={i} x1={a.x} y1={-a.y} x2={b.x} y2={-b.y} stroke={col(u)} strokeWidth={(m.g === "web" ? 2 : 3.5) * k * W / 300} strokeLinecap="round"><title>{`${TRUSS_GROUPS[m.g]} N ${fmt(m.N, 0)} กก.${m.chk.M ? ` · M ${fmt(m.chk.M, 1)} กก.-ม.` : ""} · ${fmt(u * 100, 0)}%`}</title></line>; })}
      {[geo.sup[0], geo.sup[1]].map((n, i) => { const p = geo.nodes[n], s = shape.depth * 0.18; return <path key={i} d={`M${p.x} ${-p.y}l${-s} ${s * 1.2}h${2 * s}z`} fill="#667085" />; })}
      {tr.loads.filter((l) => l.P > 0).map((l, i) => { const q = geo.topList?.reduce((a, b) => (Math.abs(b.x - l.a) < Math.abs(a.x - l.a) ? b : a)), y = q ? -geo.nodes[q.n].y : 0, h = shape.depth;
        return <path key={i} d={`M${l.a} ${y}v${-h * 0.35}M${l.a} ${y}l${-h * 0.06} ${-h * 0.1}M${l.a} ${y}l${h * 0.06} ${-h * 0.1}`} stroke="#2e90fa" strokeWidth={W / 250} fill="none" />; })}
    </svg>
  );
}

export function PlatePlan({ g, plates, posts = [], loose = [], columns, hover, setHover, dark, picked = null, onPick = null, joints = [], onJoint = null }) {
  const xs = g.eave.map((p) => p[0]), ys = g.eave.map((p) => p[1]), pad = 1.2;
  const x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad, w = Math.max(...xs) - x0 + pad, h = Math.max(...ys) - y0 + pad;
  // zoom (wheel, about the pointer) and pan (drag); double-click = fit (user 2026-11-04: the plan was too small to read)
  const [vb, setVb] = useState(null), [drag, setDrag] = useState(null), ref = useRef(null), V = vb ?? [x0, y0, w, h];
  const Y = (y) => y0 + h - (y - y0), sc = (Math.max(w, h) / 48) * Math.max(0.35, Math.min(1, V[2] / w)), ring = (P) => P.map(([x, y]) => `${x},${Y(y)}`).join(" ");
  const toSvg = (e) => { const r = ref.current.getBoundingClientRect(), k = Math.max(V[2] / r.width, V[3] / r.height); return [V[0] + (e.clientX - r.left - (r.width - V[2] / k) / 2) * k, V[1] + (e.clientY - r.top - (r.height - V[3] / k) / 2) * k, k]; };
  useEffect(() => { const el = ref.current; if (!el) return; const f = (e) => { e.preventDefault(); const [mx, my] = toSvg(e), z = e.deltaY > 0 ? 1.15 : 1 / 1.15;
    setVb([mx - (mx - V[0]) * z, my - (my - V[1]) * z, V[2] * z, V[3] * z]); }; el.addEventListener("wheel", f, { passive: false }); return () => el.removeEventListener("wheel", f); });
  return (
    <svg ref={ref} viewBox={V.join(" ")} className={`h-full w-full select-none ${drag ? "cursor-grabbing" : ""}`}
      onPointerDown={(e) => { if (e.button === 0 || e.button === 1) setDrag({ x: e.clientX, y: e.clientY, V, k: toSvg(e)[2] }); }}
      onPointerMove={(e) => { if (drag) setVb([drag.V[0] - (e.clientX - drag.x) * drag.k, drag.V[1] - (e.clientY - drag.y) * drag.k, drag.V[2], drag.V[3]]); }}
      onPointerUp={() => setDrag(null)} onPointerLeave={() => setDrag(null)} onDoubleClick={() => setVb(null)}>
      <polygon points={ring(g.eave)} fill={dark ? "#7b8cff10" : "#465fff08"} stroke="#8b8d98" strokeWidth={sc * 0.08} strokeDasharray={`${sc * 0.5} ${sc * 0.3}`} />
      {plates.map((m) => {
        const L = Math.hypot(m.q[0] - m.p[0], m.q[1] - m.p[1]), nx = (m.q[1] - m.p[1]) / L, ny = -(m.q[0] - m.p[0]) / L;
        const mx = (m.p[0] + m.q[0]) / 2 - nx * sc * 1.9, my = (m.p[1] + m.q[1]) / 2 - ny * sc * 1.9, vert = Math.abs(nx) > 0.7, on = hover?.id === m.id;
        return (
          <g key={m.id} onMouseEnter={() => setHover(m)} onMouseLeave={() => setHover(null)} onClick={(e) => { e.stopPropagation(); onPick?.(m); }} className="cursor-pointer">
            {!m.r.ok && <line x1={m.p[0]} y1={Y(m.p[1])} x2={m.q[0]} y2={Y(m.q[1])} stroke="#f04438" strokeOpacity={0.3} strokeWidth={sc * 1.6} strokeLinecap="round" />}
            {picked?.id === m.id && <line x1={m.p[0]} y1={Y(m.p[1])} x2={m.q[0]} y2={Y(m.q[1])} stroke="#f79009" strokeOpacity={0.55} strokeWidth={sc * 1.3} strokeLinecap="round" />}
            <line x1={m.p[0]} y1={Y(m.p[1])} x2={m.q[0]} y2={Y(m.q[1])} stroke="transparent" strokeWidth={sc * 2} />
            <line x1={m.p[0]} y1={Y(m.p[1])} x2={m.q[0]} y2={Y(m.q[1])} stroke={m.color} strokeWidth={sc * (on ? 0.75 : 0.45)} strokeLinecap="butt" />
            <text x={mx} y={Y(my)} fontSize={sc * 0.72} textAnchor="middle" fill={m.r.ok ? (dark ? "#e3e6f0" : "#344054") : "#f04438"}
              transform={vert ? `rotate(-90 ${mx} ${Y(my)})` : undefined} fontWeight={on ? 700 : 500} stroke={dark ? "#0f1222" : "#f9fafb"} strokeWidth={sc * 0.22} paintOrder="stroke" strokeLinejoin="round">
              <tspan x={mx} dy={-sc * 0.15} fontWeight={700} fill={m.color}>{m.tag}{m.typeName ? ` · ${m.typeName}` : ""}</tspan>
              <tspan x={mx} dy={sc * 0.85}>{plateText({ count: m.count, type: m.r.section.type, name: m.r.section.name })}</tspan>
            </text>
            {!m.r.ok && (() => { const bx = (m.p[0] + m.q[0]) / 2 + nx * sc * 1.6, by = (m.p[1] + m.q[1]) / 2 + ny * sc * 1.6; return <g pointerEvents="none"><rect x={bx - sc * 1.3} y={Y(by) - sc * 0.55} width={sc * 2.6} height={sc * 1.1} rx={sc * 0.3} fill="#f04438" /><text x={bx} y={Y(by)} dy="0.35em" fontSize={sc * 0.72} textAnchor="middle" fill="#fff" fontWeight={700}>✕ NG</text></g>; })()}
          </g>
        );
      })}
      {posts.filter((p) => p.kind === "ตุ๊กตา").map((p, i) => ( // short posts under rafter supports: small purple diamond
        <rect key={`t${i}`} x={p.x - sc * 0.45} y={Y(p.y) - sc * 0.45} width={sc * 0.9} height={sc * 0.9} fill="#7a5af8" transform={`rotate(45 ${p.x} ${Y(p.y)})`} />
      ))}
      {posts.filter((p) => p.kind === "ดั้ง").map((p, i, all) => {
        const isBad = (q) => loose.some((l) => Math.abs(l[0] - q.x) < 0.01 && Math.abs(l[1] - q.y) < 0.01), bad = isBad(p), c = bad ? "#f04438" : "#12b76a";
        // one label for loose ดั้ง standing close together (they overlapped on near-square hip roofs)
        const near = all.filter((q) => isBad(q) && Math.hypot(q.x - p.x, q.y - p.y) < 0.8), first = bad && !all.slice(0, i).some((q) => isBad(q) && Math.hypot(q.x - p.x, q.y - p.y) < 0.8);
        return (
          <g key={`d${i}`}>
            {bad && <circle cx={p.x} cy={Y(p.y)} r={sc * 0.8} fill="#f0443833" stroke={c} strokeWidth={sc * 0.08} />}
            <circle cx={p.x} cy={Y(p.y)} r={sc * 0.5} fill={bad ? c : dark ? "#0f1222" : "#fff"} stroke={c} strokeWidth={sc * 0.14} />
            <path d={`M${p.x - sc * 0.3} ${Y(p.y)}H${p.x + sc * 0.3}M${p.x} ${Y(p.y) - sc * 0.3}V${Y(p.y) + sc * 0.3}`} stroke={bad ? "#fff" : c} strokeWidth={sc * 0.12} />
            <text x={p.x + sc * 0.7} y={Y(p.y) + sc * 0.9} fontSize={sc * 0.6} fill={c}>{first ? `ดั้ง ! ไม่มีอะเสรับ${near.length > 1 ? ` (${near.length} ต้น)` : ""}` : ""}</text>
          </g>
        );
      })}
      {(columns ?? plates.filter((m) => !m.inner).flatMap((m) => [m.p, m.q])).map((p, i) => (
        <rect key={i} x={p[0] - sc * 0.4} y={Y(p[1]) - sc * 0.4} width={sc * 0.8} height={sc * 0.8} fill={dark ? "#cdd1e2" : "#1d2939"} />
      ))}
      {joints.map((j) => { // plate joint over a column: ● continuous (bending carried through) / ┤├ cut (simple spans); click toggles
        const x = j.p[0], y = Y(j.p[1]), r = sc * 0.75, c = j.cont ? "#0e9384" : "#f79009";
        return (
          <g key={j.key} className="cursor-pointer" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onJoint?.(j); }}>
            <title>{`จุดต่อ${{ B: "อะเสใน", S: "สะพานรับจันทัน (บนตุ๊กตา)", R: "อกไก่ (บนดั้ง)" }[j.kind] ?? "อะเส"} ${j.tags?.join(" / ") ?? ""} — ${j.cont ? (j.kind === "S" || j.kind === "R" ? "ต่อเนื่อง (เหล็กต่อเนื่องข้ามหัวดั้ง/ตุ๊กตา)" : "ต่อเนื่อง (เหล็กต่อเต็มหน้าตัดผ่านหัวเสา)") : "ตัดต่อ (คิดช่วงเดี่ยว)"}${j.set ? " · กำหนดเอง" : ""} · คลิกเพื่อสลับ`}</title>
            <circle cx={x} cy={y} r={r * 1.35} fill="transparent" />
            {(j.kind === "S" || j.kind === "R") ? (<g>
              <path d={`M${x} ${y - r}L${x + r} ${y}L${x} ${y + r}L${x - r} ${y}Z`} fill={j.cont ? c : dark ? "#0f1222" : "#fff"} stroke={c} strokeWidth={sc * 0.12} strokeDasharray={j.cont ? undefined : `${sc * 0.2} ${sc * 0.12}`} />
              <text x={x} y={y + r * 0.35} fontSize={r} textAnchor="middle" fontWeight="700" fill={j.cont ? "#fff" : c} style={{ pointerEvents: "none" }}>{j.kind}</text>
            </g>) : j.cont ? <circle cx={x} cy={y} r={r * 0.7} fill={c} stroke={dark ? "#0f1222" : "#fff"} strokeWidth={sc * 0.12} />
              : <g stroke={c} strokeWidth={sc * 0.22} fill="none"><circle cx={x} cy={y} r={r * 0.9} fill={dark ? "#0f1222" : "#fff"} strokeWidth={sc * 0.1} /><path d={`M${x - r * 0.35} ${y - r * 0.55}V${y + r * 0.55}M${x + r * 0.35} ${y - r * 0.55}V${y + r * 0.55}`} /></g>}
            {j.set && <circle cx={x + r * 0.8} cy={y - r * 0.8} r={sc * 0.18} fill="#7a5af8" />}
          </g>
        );
      })}
    </svg>
  );
}

export function PlateTable({ plates, d, setD, setHover, warnings = [], looseN = 0, onCarriers = null }) {
  const th = "sticky top-0 bg-white px-2 py-1.5 text-left text-[11px] font-medium text-gray-400";
  const pct = (v) => <span className={v > 1 ? "font-semibold text-red-600" : ""}>{fmt(v * 100, 0)}%</span>;
  const setPick = (id, v) => { const p = { ...d.memberPick }; if (v) p[id] = v; else delete p[id]; setD("memberPick", p); };
  return (<>
    {warnings.map((w) => <p key={w} className="mb-1 rounded-lg bg-red-50 px-2 py-1 text-[12px] font-medium text-red-600">⚠ {w}</p>)}
    {looseN > 0 && onCarriers && <button onClick={onCarriers} className="mb-2 rounded-md bg-brand-500 px-3 py-1.5 text-[12px] font-medium text-[#fff] hover:bg-brand-600">เพิ่มอะเสรับ ({looseN} จุดที่ไม่มีอะเสรับ) — ผ่านแต่ละจุดตามแนว X / Y ที่สั้นกว่า ระหว่างอะเส/ผนัง</button>}
    <table className="w-full text-[13px] tabular-nums">
      <thead className="border-b border-gray-200"><tr>
        {["", "ช่วง", "ยาว (ม.)", "การคิด", "ชนิด", "หน้าตัด", "เดี่ยว/คู่", "M (กก.-ม.)", "หน่วยแรง", "ระยะแอ่น", ""].map((t, i) => <th key={i} className={th}>{t}</th>)}
      </tr></thead>
      <tbody>
        {plates.map((x) => (
          <tr key={x.id} className="border-b border-gray-100" onMouseEnter={() => setHover(x)} onMouseLeave={() => setHover(null)}>
            <td className="pl-2"><i className="block h-3 w-1.5 rounded-full" style={{ background: x.color }} /></td>
            <td className="px-2 py-1"><span className="font-semibold">{x.tag}</span> <span className="text-gray-500">{x.label.replace("อะเส ", "")}</span></td>
            <td className="px-2">{fmt(x.span, 2)}</td>
            <td className="whitespace-nowrap px-2 text-[12px] text-gray-600" title={calcText(x)}>{calcShort(x)}</td>
            <td className="px-2 py-1"><TrussPick m={x} d={d} setD={setD} className="!w-[150px]" /></td>
            {x.truss ? <td className="px-2 py-1 text-[12px]" title={trussText(x.r.truss)}>โครงถัก ลึก {fmt(x.r.truss.shape.depth, 2)} · {x.r.truss.shape.n} ช่อง</td> : d.plateTypes?.length ? <td className="px-2 py-1"><select className={`${inputCls} !h-8 !w-[190px] !px-2 text-[12px]`} value={d.memberType?.[x.id] ?? ""}
              onChange={(e) => { const m = { ...d.memberType }; if (e.target.value === "") delete m[x.id]; else m[x.id] = Number(e.target.value); setD("memberType", m); }}>
              <option value="">อัตโนมัติ → {x.own ? "" : x.typeName}</option>{d.plateTypes.map((t, i) => <option key={i} value={i}>{t.name} · {plateText({ count: t.count, type: t.pick.split(":")[0], name: t.pick.split(":")[1] })}</option>)}</select></td> :
            <td className="px-2 py-1"><SectionSelect className="h-8 w-[190px] text-[12px]" value={d.memberPick?.[x.id] ?? ""} onChange={(v) => setPick(x.id, v)}
              inherit={x.own ? "ตามค่าตั้งต้น" : `ตามค่าตั้งต้น → ${plateText({ count: 1, type: x.r.section.type, name: x.r.section.name })}`} /></td>}
            <td className="px-2">{x.truss ? <span className="text-[12px] text-gray-500">{trussText(x.r.truss).replace(/คอร์ดบน |คอร์ดล่าง |ตัวเอียง /g, "")}</span> : <Select className="!h-8 !w-[70px] !px-2 text-[12px]" value={x.count} onChange={(v) => setD("memberCount", { ...d.memberCount, [x.id]: Number(v) })} options={[[1, "เดี่ยว"], [2, "คู่"]]} />}</td>
            <td className="px-2">{fmt(x.r.Mx, 1)}</td>
            <td className="px-2">{pct(x.stress)}</td>
            <td className="px-2">{pct(x.defl)}</td>
            <td className="px-2"><Badge ok={x.r.ok} /></td>
          </tr>
        ))}
      </tbody>
    </table></>
  );
}

// the wall plate picked on the plan (user 2026-11-04: click a plate → its details and an easy type change)
export function PlatePick({ m, d, setD, onClose }) {
  if (!m) return null;
  const ok = m.r.ok, types = d.plateTypes ?? [];
  const setType = (v) => { const t = { ...d.memberType }; if (v === "") delete t[m.id]; else t[m.id] = Number(v); setD("memberType", t); };
  return (
    <div className="absolute left-2 top-7 z-20 w-[300px] rounded-xl border border-gray-200 bg-white/95 p-3 text-[12px] shadow-lg backdrop-blur" onClick={(e) => e.stopPropagation()}>
      <div className="mb-1 flex items-center gap-2"><b className="text-[13px]" style={{ color: m.color }}>{m.tag}</b><span className="text-gray-500">{m.label ?? ""}</span>
        <span className={`ml-auto rounded px-1.5 py-0.5 text-[11px] font-semibold ${ok ? "bg-green-50 text-green-700" : "bg-red-50 text-red-600"}`}>{ok ? "ผ่าน" : "ไม่ผ่าน"}</span>
        <button onClick={onClose} className="text-gray-400 hover:text-gray-700">✕</button></div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 tabular-nums text-gray-600">
        <span>การคิด</span><b>{calcText(m)}</b>
        {m.run?.n > 1 && <><span>ยาวรวมทั้งแนว</span><b>{fmt(m.run.L, 2)} ม.</b></>}
        <span>ช่วงพาด</span><b>{fmt(m.span ?? m.len, 2)} ม.</b>
        <span>หน้าตัด</span><b>{plateText({ count: m.count, type: m.r.section.type, name: m.r.section.name })}</b>
        <span>โมเมนต์ M</span><b>{fmt(m.r.Mx ?? 0, 1)} กก.-ม.</b>
        <span>หน่วยแรง</span><b className={m.stress > 1 ? "text-red-600" : ""}>{fmt(m.stress * 100, 0)} %</b>
        <span>ระยะแอ่น</span><b className={m.defl > 1 ? "text-red-600" : ""}>{fmt(m.defl * 100, 0)} %</b>
      </div>
      {m.chainKeys?.length > 0 && !m.truss && <div className="mt-2 grid grid-cols-[auto_1fr] items-center gap-2">
        <span className="text-gray-500">จุดต่อทั้งแนว</span>
        <select className={`${inputCls} !h-8 !px-2 text-[12px]`} value={(() => { const v = m.chainKeys.map((k) => d.plateJoint?.[k] ?? ""); return v.every((x) => x === v[0]) ? v[0] : "mix"; })()}
          onChange={(e) => e.target.value !== "mix" && setJoints(d, setD, m.chainKeys, e.target.value)}>
          <option value="">ตามค่าตั้งต้น ({m.inner ? "อะเสใน = ช่วงเดี่ยว" : (d.plateSupport ?? "cont") === "cont" ? "ต่อเนื่อง" : "ช่วงเดี่ยว"})</option>
          <option value="cont">ต่อเนื่องผ่านหัวเสา ({m.chainKeys.length} จุด)</option>
          <option value="cut">ตัดต่อทุกจุด (ช่วงเดี่ยว)</option>
          <option value="mix" disabled>กำหนดรายจุด (คลิกจุดบนแปลน)</option>
        </select>
      </div>}
      <div className="mt-2 grid grid-cols-[auto_1fr] items-center gap-2">
        <span className="text-gray-500">ชนิด</span>
        <TrussPick m={m} d={d} setD={setD} />
      </div>
      {m.truss && <div className="mt-2"><TrussElevation tr={m.r.truss} height={70} />
        <p className="text-[11px] text-gray-500">ลึก {fmt(m.r.truss.shape.depth, 2)} ม. · {m.r.truss.shape.n} ช่อง · {trussText(m.r.truss)} · {fmt(m.r.truss.weight, 1)} กก.</p></div>}
      {!ok && <p className="mt-1 text-[11px] text-red-600">{[m.stress > 1 ? "หน่วยแรงเกินค่ายอมให้" : "", m.defl > 1 ? "ระยะแอ่นเกินค่ายอมให้" : ""].filter(Boolean).join(" · ") || "ไม่ผ่านการตรวจ"} — เลือกไทป์ที่ใหญ่ขึ้น เปลี่ยนเป็นคู่ หรือเปลี่ยนชนิดเป็นโครงถัก</p>}
      {!m.truss && <div className="mt-2 grid grid-cols-[1fr_auto] gap-2">
        {types.length ? <select className={`${inputCls} !h-8 !px-2 text-[12px]`} value={d.memberType?.[m.id] ?? ""} onChange={(e) => setType(e.target.value)}>
          <option value="">อัตโนมัติ (เบาสุดที่ผ่าน)</option>{types.map((t, i) => <option key={i} value={i}>{t.name} · {plateText({ count: t.count, type: t.pick.split(":")[0], name: t.pick.split(":")[1] })}</option>)}</select>
          : <SectionSelect className="h-8 w-full text-[12px]" value={d.memberPick?.[m.id] ?? ""} onChange={(v) => { const p = { ...d.memberPick }; if (v) p[m.id] = v; else delete p[m.id]; setD("memberPick", p); }}
              inherit={m.own ? "ตามค่าตั้งต้น" : `ตามค่าตั้งต้น → ${plateText({ count: 1, type: m.r.section.type, name: m.r.section.name })}`} />}
        <Select className="!h-8 !w-[76px] !px-2 text-[12px]" value={m.count} onChange={(v) => setD("memberCount", { ...d.memberCount, [m.id]: Number(v) })} options={[[1, "เดี่ยว"], [2, "คู่"]]} />
      </div>}
    </div>
  );
}
