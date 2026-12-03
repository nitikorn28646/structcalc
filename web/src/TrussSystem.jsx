// Roof system choice (user 2026-12-03): conventional framing (rafters, purlins, hips, ridge, supports, posts) or a trussed roof
// (ระบบโครงถัก: commons / girders / gable / hip / jack trusses, engine/roofTrussSystem.js). Shown in roof tab 4 โครงหลังคา.
import { useState } from "react";
import { Triangle } from "lucide-react";
import { Select, NumberInput } from "./ui.jsx";
import { List, Note, Notice, Panel, Row, Section, SetRow } from "./PanelKit.jsx";
import { SectionSelect } from "./RoofPage.jsx";
import { TrussElevation } from "./PlateView.jsx";
import { DEFAULT_TRUSS_SYS, KIND_TH, trussSpacing } from "../engine/roofTrussSystem.js";
import { TRUSS_GROUPS } from "../engine/roofTruss.js";
import { fmt } from "./beamModel.js";
import { downloadText, roofTrussSheetsDxf } from "./beamDetailDxf.js";
import { btnCls } from "./PanelKit.jsx";

export function TrussSystemPanel({ d, setD, dz }) {
  const on = d.roofSystem === "truss", t = { ...DEFAULT_TRUSS_SYS, ...(d.trussSys ?? {}) }, TR = dz?.trussRoof;
  const upd = (o) => setD("trussSys", { ...(d.trussSys ?? {}), ...o });
  const [pick, setPick] = useState(0);
  const types = TR?.types ?? [], ty = types[Math.min(pick, types.length - 1)], rep = ty?.list[0];
  const err = on && !TR ? (dz?.warnings ?? []).find((w) => w.startsWith("ระบบโครงถัก")) : null;
  return (
    <Panel title="ระบบโครงหลังคา" icon={Triangle} hint="ธรรมดา = จันทัน แป ตะเข้ อกไก่ สะพาน ดั้ง · ระบบโครงถัก = โครงถักสำเร็จทั้งหลัง (โครงถักหลัก, girder, หน้าจั่ว, ตะเข้, ขาเดียว)">
      <List>
        <SetRow label="ระบบ">
          <Select className="!h-8 !w-[150px] !px-2 text-[12px]" value={on ? "truss" : "conventional"} onChange={(v) => setD("roofSystem", v === "truss" ? "truss" : null)}
            options={[["conventional", "ธรรมดา (จันทัน / แป)"], ["truss", "ระบบโครงถัก"]]} />
        </SetRow>
        {on && <>
          <SetRow label="ระยะโครงถัก" sub={`0 = ตามวัสดุมุง (${fmt(trussSpacing({ ...d, trussSp: 0 }), 2)} ม.)`} unit="ม.">
            <NumberInput className="!h-8 !w-[90px]" step="0.05" value={d.trussSp ?? 0} onChange={(v) => setD("trussSp", v > 0.3 ? v : null)} />
          </SetRow>
          {["top", "bot", "web"].map((g) => { const ck = `c${g[0].toUpperCase()}${g.slice(1)}`;
            return (<li key={g} className="flex min-h-[44px] items-center gap-2 px-2.5 py-1.5">
              <span className="w-16 shrink-0 text-[13px] font-medium text-gray-800">{TRUSS_GROUPS[g]}</span>
              <div className="min-w-0 flex-1"><SectionSelect className="!h-8 w-full text-[12px]" value={t[g]} onChange={(v) => upd({ [g]: v })} /></div>
              <Select className="!h-8 !w-[68px] !px-2 text-[12px]" value={t[ck]} onChange={(v) => upd({ [ck]: Number(v) })} options={[[1, "เดี่ยว"], [2, "คู่"]]} />
            </li>); })}
          <SetRow label="ช่องโครงถัก" sub="ระยะจุดต่อคอร์ดล่างโดยประมาณ" unit="ม."><NumberInput className="!h-8 !w-[90px]" step="0.1" value={t.panel} onChange={(v) => upd({ panel: v > 0.4 ? v : 1.2 })} /></SetRow>
          <SetRow label="ยึดคอร์ดล่างทุก" sub="ระยะค้ำข้างคอร์ดล่าง (ตัวยึด / ฝ้า)" unit="ม."><NumberInput className="!h-8 !w-[90px]" step="0.1" value={t.braceBot} onChange={(v) => upd({ braceBot: v })} /></SetRow>
          <SetRow label="ฝ้าแขวนคอร์ดล่าง" unit="กก./ม²"><NumberInput className="!h-8 !w-[90px]" step="5" value={t.ceiling} onChange={(v) => upd({ ceiling: v >= 0 ? v : 0 })} /></SetRow>
          <SetRow label="หนาขั้นต่ำ" unit="มม."><NumberInput className="!h-8 !w-[90px]" step="0.1" value={t.minT} onChange={(v) => upd({ minT: v })} /></SetRow>
          <SetRow label="ระยะแอ่นยอมให้">
            <Select className="!h-8 !w-[90px] !px-2 text-[12px]" value={d.trussDefl === 240 ? 240 : 360} onChange={(v) => setD("trussDefl", Number(v))} options={[[360, "L/360"], [240, "L/240"]]} />
          </SetRow>
        </>}
      </List>
      {err && <div className="mt-2"><Notice kind="warn">{err}</Notice></div>}
      {on && TR && <>
        <Section title={`ชนิดโครงถัก ${types.length} แบบ · ${TR.trusses.length} ตัว · ${fmt(TR.weight, 0)} กก.`} className="!mt-3">
          <List>
            {types.map((y, i) => { const r = y.list[0].r, u = r ? Math.max(r.util, r.defl) : 9;
              return <Row key={y.tag} active={i === pick} onClick={() => setPick(i)} lead={<span className="w-8 shrink-0 text-[11px] font-semibold text-gray-500">{y.tag}</span>}
                title={`${KIND_TH[y.kind]} × ${y.list.length}`} sub={r?.groups ? Object.entries(r.groups).map(([g, x]) => `${TRUSS_GROUPS[g]} ${x.count > 1 ? "2" : ""}${x.section.type ?? "C"}${x.section.name}`).join(" · ") : r?.error}
                value={fmt(y.list[0].S, 2)} unit="ม." tail={<span className={`text-[11px] font-semibold ${u <= 1 ? "text-emerald-600" : "text-red-600"}`}>{(u * 100).toFixed(0)}%</span>} />; })}
          </List>
        </Section>
        {rep?.r && !rep.r.error && <div className="mt-2 rounded-lg border border-gray-200 p-2">
          <div className="mb-1 text-[12px] font-medium text-gray-700">{ty.tag} · ช่วง {fmt(rep.S, 2)} ม. · ลึก {fmt(rep.r.shape.depth, 2)} ม. · แอ่น {fmt(rep.r.d, 2)} / {fmt(rep.r.dAllow, 2)} ซม. · R {fmt(rep.r.R[0], 0)} / {fmt(rep.r.R[1], 0)} กก.</div>
          <TrussElevation tr={rep.r} height={110} />
        </div>}
        <button onClick={() => { const o = roofTrussSheetsDxf([TR]); if (o.dxf) downloadText(o.dxf, "แบบขยายโครงถักหลังคา.dxf"); }} className={`${btnCls} mt-2`}>ส่งออก DXF รูปด้านโครงถัก</button>
        <Note className="mt-2">น้ำหนักลงโครงถัก {fmt(TR.q, 1)} กก./ม² (แปลน) · แป/แปสำเร็จช่วง {fmt(TR.D, 2)} ม. · ปลายโครงถักลงอะเส/เสาเป็นแรงจุด · ไม่ได้ตรวจรอยต่อ / สกรู / แรงลมยก</Note>
      </>}
    </Panel>
  );
}
