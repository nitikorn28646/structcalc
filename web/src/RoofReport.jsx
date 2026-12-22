// Thai calculation report for the steel roof: geometry, loads, member-by-member ASD checks, framing plan and schedule.
import { Doc, Sub, Figure, Item, Note, Sec, SummaryBox } from "./ReportKit.jsx";
import { MemberDiagram } from "./ReportDiagrams.jsx";
import { RoofSheet } from "./CheckSheets.jsx";
import { fmt } from "./beamModel.js";
import Drawing from "./Drawing.jsx";
import { plateModel, plateText, roofPlanModel } from "./drawings.js";
import { TrussElevation, calcText, platesOf } from "./PlateView.jsx";
import { TRUSS_GROUPS, trussText } from "../engine/roofTruss.js";
import { ROOFINGS } from "../engine/roofMembers.js";
import { SECTION_TYPES, SYM } from "../engine/steelSections.js";
import { runRoof, useSkeleton } from "./RoofPage.jsx";
import { partName, partsOf } from "../engine/roofParts.js";

const ksc = "กก./ซม.²";
const secText = (x) => (x.r.truss ? `โครงถัก ลึก ${fmt(x.r.truss.shape.depth, 2)} ม. (${trussText(x.r.truss)})` : x.r.section.type === "BAT" ? `${x.r.section.name} @${fmt(x.r.s, 2)} ม.` : `${x.count > 1 ? "2-" : ""}${SYM[x.r.section.type] ?? ""} ${x.r.section.name} มม.`);

// Schedule lines: one per group, split by section where spans of a group use different sizes.
function schedule(dz) {
  return dz.rows.flatMap((x) => {
    if (!x.members || !x.mixed) return [{ ...x, key: `${x.part ?? 0}-${x.key}` }];
    const by = new Map();
    for (const m of x.members) {
      if (m.r.truss) { // lattice truss: one line per member group and section
        for (const [g, t] of Object.entries(m.r.truss.groups)) {
          const k = `truss|${g}|${t.count}|${t.section.type}|${t.section.name}`, e = by.get(k) ?? { key: `${x.part ?? 0}-${x.key}-${k}`, label: `${x.key === "truss" ? `${x.label} — ` : `${x.label}โครงถัก — `}${TRUSS_GROUPS[g]}`, count: t.count, r: { section: t.section, ok: true }, len: 0, weight: 0, ok: true };
          e.len += t.len; e.weight += t.weight; e.ok &&= m.r.ok; by.set(k, e);
        }
        continue;
      }
      const k = `${m.count}|${m.r.section.type}|${m.r.section.name}`, e = by.get(k) ?? { key: `${x.part ?? 0}-${x.key}-${k}`, label: x.label, count: m.count, r: m.r, len: 0, weight: 0, ok: true };
      e.len += m.len; e.weight += m.weight; e.ok &&= m.r.ok; by.set(k, e);
    }
    return [...by.values()];
  });
}

// lattice wall plates (2026-12-03): method, then per truss the elevation and the governing member of each group
function TrussSection({ plates, res }) {
  const t0 = plates[0].r.truss;
  return (<>
    <Sub>อะเสโครงถัก (Warren) — แรงในชิ้นส่วนและการตรวจสอบ</Sub>
    <p className="text-[9pt] text-gray-600">โครงถักแบบ Warren คอร์ดบนอยู่ที่ระดับอะเส จันทันวางบนคอร์ดบน วางบนหัวเสาที่ปลายคอร์ดบน คิดเป็นช่วงเดี่ยวระหว่างเสา ·
      วิเคราะห์โครงสร้าง 2 มิติ: คอร์ดบน / ล่างเป็นชิ้นส่วนต่อเนื่องรับแรงดัด ตัวเอียงเป็นชิ้นส่วนปลายหมุน · น้ำหนัก = แรงปฏิกิริยาจันทันแผ่บนคอร์ดบน + แรงจุด (ดั้ง / ตุ๊กตา) + น้ำหนักเหล็ก ·
      ตรวจตาม ASD (AISC 1989): แรงดึง ft = T/A ≤ 0.6Fy, L/r ≤ 300 · แรงอัด fa ≤ Fa (สูตรเสา K = 1), KL/r ≤ 200 · แรงอัดร่วมแรงดัด H1-1 / H1-2 (Cm = 0.85) หรือ H1-3 เมื่อ fa/Fa ≤ 0.15 ·
      คอร์ดบนยึดทางข้างทุกระยะจันทัน คอร์ดล่าง{t0.braceBot < t0.shape.L - 1e-6 ? `ยึดทางข้างทุก ${fmt(t0.braceBot, 2)} ม.` : "ไม่มีค้ำยันทางข้าง (ความยาวยึดรั้ง = ทั้งช่วง)"} · หน้าตัดคู่คิด A, I, S × 2 ใช้รัศมีไจเรชันของตัวเดี่ยว (ปลอดภัย) ·
      ระยะแอ่นตัวทั้งโครงจากการวิเคราะห์ ≤ L/{t0.dAllow ? Math.round((t0.shape.L * 100) / t0.dAllow) : 360} · <b>ไม่ได้ตรวจรอยเชื่อม แผ่นต่อ และจุดต่อ — ผู้ออกแบบต้องออกแบบรอยต่อให้รับแรงในตารางได้</b></p>
    {plates.map((m) => { const tr = m.r.truss;
      return (
        <div key={m.id} className="break-inside-avoid">
          <Figure caption={`${m.tag} ${m.label.replace("อะเส ", "")} — ยาว ${fmt(tr.shape.L, 2)} ม. ลึก ${fmt(tr.shape.depth, 2)} ม. ${tr.shape.n} ช่อง · น้ำหนักเหล็ก ${fmt(tr.weight, 1)} กก. · ระยะแอ่น ${fmt(tr.d, 2)} / ${fmt(tr.dAllow, 2)} ซม.`}>
            <TrussElevation tr={tr} height={90} />
          </Figure>
          <TrussTable tr={tr} res={res} cat="อะเส" />
        </div>); })}
  </>);
}

// one truss: governing member of each group (N, M, KL/r, stresses, equation, ratio) + the whole-truss deflection / reactions
function TrussTable({ tr, res, cat }) {
  return (
    <table className="mt-1 w-full border-collapse text-[9pt]">
            <thead><tr className="border-b border-gray-300 text-left">{["กลุ่ม", "หน้าตัด", "N (กก.)", "M (กก.-ม.)", "KL/r (ใน / นอกระนาบ)", "หน่วยแรง (ksc)", "สมการ", "อัตราส่วน", "ผล"].map((h) => <th key={h} className="py-0.5 pr-2 font-semibold">{h}</th>)}</tr></thead>
            <tbody>{Object.entries(tr.groups).map(([g, x]) => { const c = x.gov.chk;
              return (
                <tr key={g} className="border-b border-gray-100">
                  <td className="py-0.5 pr-2">{TRUSS_GROUPS[g]}</td><td className="pr-2">{x.count > 1 ? "2-" : ""}{SYM[x.section.type] ?? ""} {x.section.name}</td>
                  <td className="pr-2 tabular-nums">{c.comp ? "−" : "+"}{fmt(Math.abs(c.N), 0)}</td><td className="pr-2 tabular-nums">{fmt(c.M, 1)}</td>
                  <td className="pr-2 tabular-nums">{fmt(c.KLrIn, 0)} / {fmt(c.KLrOut, 0)} ≤ {c.limit}</td>
                  <td className="pr-2 tabular-nums">{c.comp ? `fa ${fmt(c.fa, 0)} / Fa ${fmt(c.Fa, 0)}` : `ft ${fmt(c.fa, 0)} / Ft ${fmt(c.Ft, 0)}`}{c.fb ? ` · fb ${fmt(c.fb, 0)} / ${fmt(c.Fb, 0)}` : ""}</td>
                  <td className="pr-2">{c.eq}</td><td className="pr-2 tabular-nums">{fmt(Math.max(c.util, c.slender), 2)}</td><td>{res(cat, x.ok)}</td>
                </tr>); })}
              <tr><td className="py-0.5 pr-2">ทั้งโครง</td><td colSpan={6} className="pr-2">ระยะแอ่นตัว Δ = {fmt(tr.d, 2)} ≤ {fmt(tr.dAllow, 2)} ซม. · แรงปฏิกิริยา {fmt(tr.R[0], 0)} / {fmt(tr.R[1], 0)} กก.</td>
                <td className="pr-2 tabular-nums">{fmt(tr.defl, 2)}</td><td>{res(cat, tr.d <= tr.dAllow)}</td></tr>
            </tbody>
    </table>
  );
}

// trussed roof (ระบบโครงถัก, 2026-12-03): layout, load, method, one table + elevation per truss type
function TrussRoofSection({ TR, res, n, chapter }) {
  const KIND = { common: "โครงถักหลัก", girder: "โครงถักรับ (girder)", gable: "โครงถักหน้าจั่ว", jack: "โครงถักขาเดียว (jack)", hip: "โครงถักตะเข้ (hip)" };
  return (
    <Sec n={n} chapter={chapter} th="โครงถักหลังคา" en="Roof trusses"
      intro={`ระบบโครงถักทั้งหลัง วางโครงถักหลักตั้งฉากกับอกไก่ทุกระยะ ${fmt(TR.s, 2)} ม. พาดจากผนังถึงผนัง ปลายปั้นหยาใช้โครงถักรับ (girder) รับโครงถักขาเดียว (jack) และโครงถักตะเข้ (hip) ปลายจั่ววางโครงถักหน้าจั่วบนผนังจั่ว ทางเดินแรง: jack → hip / girder → ผนัง`}>
      <p className="text-[9pt] text-gray-600">น้ำหนักบนคอร์ดบน = {fmt(TR.q, 1)} กก./ม.² (แปลน: วัสดุมุง + น้ำหนักจร + น้ำหนักเพิ่ม ต่อ cosθ + แป/แปสำเร็จ) × ระยะรับน้ำหนักของแต่ละตัว · แรงปฏิกิริยาของตัวที่ฝากไว้ = แรงจุดบนตัวรับ ·
        วิเคราะห์ 2 มิติ: คอร์ดต่อเนื่องรับแรงดัด ตัวเอียงต่อหมุด · ตรวจตาม ASD (AISC 1989): แรงดึง ≤ 0.6Fy, L/r ≤ 300 · แรงอัด Fa (K = 1), KL/r ≤ 200 · แรงอัดร่วมแรงดัด H1-1 / H1-2 (Cm = 0.85) หรือ H1-3 ·
        คอร์ดบนยึดทางข้างทุกระยะแป คอร์ดล่างยึดทุก {fmt(TR.trusses[0]?.r?.braceBot ?? 0, 2)} ม. · ระยะแอ่น ≤ ช่วง/{TR.trusses[0]?.r?.dAllow ? Math.round((TR.trusses[0].S * 100) / TR.trusses[0].r.dAllow) : 360} ·
        <b> ไม่ได้ตรวจรอยต่อ สกรู / สลัก / แผ่นต่อ และแรงลมยก (ตรวจเฉพาะน้ำหนักบรรทุกในแนวดิ่ง)</b></p>
      <table className="mt-2 w-full border-collapse text-[9pt]">
        <thead><tr className="border-b border-gray-300 text-left">{["ชนิด", "ประเภท", "จำนวน", "ช่วง (ม.)", "ลึก (ม.)", "คอร์ดบน / ล่าง / ตัวเอียง", "อัตราส่วน", "Δ/Δall", "R (กก.)", "ผล"].map((h) => <th key={h} className="py-0.5 pr-2">{h}</th>)}</tr></thead>
        <tbody>{TR.types.map((y) => { const r = y.list[0].r; if (!r || r.error) return <tr key={y.tag}><td>{y.tag}</td><td colSpan={9}>{r?.error}</td></tr>;
          return (<tr key={y.tag} className="border-b border-gray-100">
            <td className="py-0.5 pr-2 font-medium">{y.tag}</td><td className="pr-2">{KIND[y.kind]}</td><td className="pr-2 tabular-nums">{y.list.length}</td>
            <td className="pr-2 tabular-nums">{fmt(y.list[0].S, 2)}</td><td className="pr-2 tabular-nums">{fmt(r.shape.depth, 2)}</td>
            <td className="pr-2">{["top", "bot", "web"].map((g) => r.groups[g] ? `${r.groups[g].count > 1 ? "2-" : ""}${SYM[r.groups[g].section.type] ?? ""}${r.groups[g].section.name}` : "-").join(" / ")}</td>
            <td className="pr-2 tabular-nums">{fmt(r.util, 2)}</td><td className="pr-2 tabular-nums">{fmt(r.defl, 2)}</td><td className="pr-2 tabular-nums">{fmt(r.R[0], 0)} / {fmt(r.R[1], 0)}</td><td>{res("โครงถักหลังคา", r.ok)}</td>
          </tr>); })}
          <tr className="font-semibold"><td className="py-0.5" colSpan={2}>รวม</td><td className="tabular-nums">{TR.trusses.length}</td><td colSpan={7}>น้ำหนักเหล็กโครงถัก {fmt(TR.weight, 0)} กก.</td></tr>
        </tbody>
      </table>
      {TR.types.map((y) => { const t = y.list[0], r = t.r; if (!r || r.error) return null;
        return (<div key={y.tag} className="break-inside-avoid">
          <Sub>{y.tag} — {KIND[y.kind]} {y.list.length} ตัว</Sub>
          <Figure caption={`${y.tag}: ช่วง ${fmt(t.S, 2)} ม.${t.ov[0] + t.ov[1] > 0.01 ? ` ชายคา ${fmt(t.ov[0], 2)} / ${fmt(t.ov[1], 2)} ม.` : ""} ลึก ${fmt(r.shape.depth, 2)} ม. · รับน้ำหนัก ${fmt(t.trib, 2)} ม.${t.loads?.length ? ` + แรงจุด ${t.loads.length} จุด รวม ${fmt(t.loads.reduce((q, l) => q + l.P, 0), 0)} กก.` : ""} · เหล็ก ${fmt(r.weight, 1)} กก./ตัว`}>
            <TrussElevation tr={r} height={90} />
          </Figure>
          <TrussTable tr={r} res={res} cat="โครงถักหลังคา" />
        </div>); })}
    </Sec>
  );
}

// bending members: the standard check sheet (ReportKit CheckSheet via CheckSheets RoofSheet) — section, M, fb ≤ Fb, deflection (มม.)
function Bending({ x, f }) {
  return <RoofSheet f={f} id={`R-${x.part ? `P${x.part + 1}-` : ""}${x.key ?? x.id ?? x.label}`} title={`การตรวจสอบ ${x.label ?? ""}${x.tag ? ` ${x.tag}` : ""}`} x={x} secText={secText(x)} />;
}

export function RoofReport({ roof, project , bare = false, nb = null, mark = () => true, verdict = null, hidden = null }) {
  const sk = useSkeleton(), { g, fr, dz } = runRoof(roof, sk);
  if (!sk) return bare ? <div data-report-loading="1" /> : <div className="report" data-report-loading="1" />;
  if (!dz) return bare ? null : <div className="report">ข้อมูลไม่ถูกต้อง</div>;
  const d = roof.design, row = (k) => dz.rows.find((x) => x.key === k), pu = row("purlin"), ra = row("rafter");
  // result words per member group (project.report.marks, user 2026-11-16: e.g. no ผ่าน/ไม่ผ่าน for the wall plates) — values unchanged
  // failing items the engineer set to "not stated in the summary" (hidden) print "-" in the result cells (user 2026-12-22: permit books)
  const hid = (label, tag) => !!hidden?.size && (tag != null ? hidden.has(`${label} ${tag}`) || hidden.has(label) : [...hidden].some((h) => h === label || h.startsWith(`${label} `)));
  const res = (label, ok, tag) => (!mark("หลังคา", label) ? "-" : ok ? "ผ่าน" : hid(label, tag) && (tag != null || !failLeft(label)) ? "-" : "ไม่ผ่าน");
  const failLeft = (label) => dz.rows.filter((r) => r.label === label).some((r) => r.members.some((m) => m.r && !m.r.ok && !hidden.has(m.tag ? `${label} ${m.tag}` : label)));
  const roofing = ROOFINGS[d.roofing];
  // inside the whole-project book: one chapter (nb), sections nb.1, nb.2 … on from its first page
  const Wrap = bare ? ({ children }) => <>{children}</> : ({ children }) => <div className="report">{children}</div>;
  const roofSummary = [
          ["รูปทรง / ความชัน", `${[roof.edges.some((e) => (e.type ?? "hip") === "hip") && "ปั้นหยา", roof.edges.some((e) => e.type === "gable") && "จั่ว", roof.edges.some((e) => e.type === "manila") && "มนิลา"].filter(Boolean).join(" + ")} · ${roof.slope}°${roof.parts?.length ? ` · หลายระดับ ${roof.parts.length + 1} ผืน` : ""}`],
          ["พื้นที่มุงจริง", `${fmt(g.roofArea, 2)} ม.²`],
          ["วัสดุมุง", `${roofing[0]} (${roofing[1]} กก./ม.²)`],
          dz.trussRoof ? ["แป / ระบบโครงหลังคา", `${pu.r.section.name} / โครงถัก ${dz.trussRoof.trusses.length} ตัว (${dz.trussRoof.types.length} แบบ)`] : ["แป / จันทัน", `${pu.r.section.name} / ${ra?.r.section.name ?? "-"}`],
          ["น้ำหนักโครงเหล็กรวม", `${fmt(dz.weight, 0)} กก. (${fmt(dz.weight / g.roofArea, 2)} กก./ม.²)`],
          verdict ? ["ผลการตรวจสอบรวม", verdict.fail ? "มีรายการไม่ผ่าน" : verdict.acc ? `ผ่าน (วิศวกรพิจารณายอมรับ ${verdict.acc} รายการ)` : "ผ่านทุกข้อ", !verdict.fail] : ["ผลการตรวจสอบรวม", dz.ok ? "ผ่านทุกข้อ" : "มีรายการไม่ผ่าน", dz.ok],
        ];
  const sn = (i) => (nb ? `${nb}.${i}` : i);
  return (
    <Wrap>
      <Doc bare={bare} project={project} title="รายการคำนวณออกแบบโครงหลังคาเหล็ก" subtitle="Steel roof framing design — Allowable Stress Design (ASD)"
        memberLabel="หลังคา" member={roof.roofNo} method="ASD" standard="วิธีหน่วยแรงที่ยอมให้ (ASD) ตาม AISC / ว.ส.ท. มาตรฐานโครงสร้างเหล็ก"
        summary={bare ? null : roofSummary}>
        <Sec n={sn(1)} id="c-roof" th="รูปทรงหลังคาและน้ำหนักบรรทุก" en="Geometry & loads"
          intro="รูปทรงหลังคาสร้างจากแนวผนัง (อะเส) และระยะชายคา โดยทุกด้านของหลังคามีความชันเท่ากัน ด้านที่เป็นจั่วจะตั้งเป็นผนังหน้าจั่ว น้ำหนักบรรทุกคิดต่อพื้นที่ตามแนวเอียงของหลังคา">
          {bare && <SummaryBox summary={roofSummary} />}
          <Item th="ความชันหลังคา" f="θ" v={fmt(roof.slope, 1)} u="องศา" />
          <Item th="ระยะชายคายื่น / ระดับอะเส" v={`${fmt(roof.overhang)} / ${fmt(roof.H)}`} u="ม." />
          <Item th="พื้นที่ใต้หลังคา / พื้นที่มุงจริง" f="A / cosθ" v={`${fmt(g.planArea, 2)} / ${fmt(g.roofArea, 2)}`} u="ม.²" />
          <Item th="ความยาวอกไก่ / ตะเข้สัน / ตะเข้ราง" v={`${fmt(g.ridge, 2)} / ${fmt(g.hip, 2)} / ${fmt(g.valley, 2)}`} u="ม." />
          {roof.parts?.length > 0 && g.parts && (<>
            <Note>หลังคาหลายระดับ {g.parts.length} ผืน — แต่ละผืนมีระดับอะเส ความชัน และชายคาของตัวเอง ออกแบบแยกกัน ขอบ "ติดผนัง" คือด้านที่หลังคาผืนต่ำชนผนังของส่วนที่สูงกว่า: ไม่มีชายคา จันทันวางบนอะเสยึดผนังที่ระดับยอดหลังคาของผืนนั้น แรงจากอะเสยึดผนังลงเสา / คานในแนวนั้น</Note>
            <table className="mt-1 w-full border-collapse text-[9pt]"><thead><tr className="border-b border-gray-300 text-left"><th>ผืน</th><th>ระดับอะเส (ม.)</th><th>ความชัน (°)</th><th>ชายคา (ม.)</th><th>ขอบติดผนัง</th><th>สูงสุด (ม.)</th><th>พื้นที่มุง (ม.²)</th><th>เหล็ก (กก.)</th></tr></thead>
              <tbody>{partsOf(roof).map((p, i) => { const gp = g.parts[i], dp = dz.parts?.[i]; return gp ? (
                <tr key={i} className="border-b border-gray-100"><td>{partName(roof, i)}</td><td>{fmt(p.H)}</td><td>{fmt(p.slope, 1)}</td><td>{fmt(p.overhang)}</td><td>{(gp.wallEdges ?? []).map((k) => `ขอบ ${k + 1}`).join(", ") || "-"}</td><td>{fmt(gp.top)}</td><td>{fmt(gp.roofArea, 2)}</td><td>{fmt(dp?.weight ?? 0, 0)}</td></tr>) : null; })}</tbody></table>
          </>)}
          <Item th="น้ำหนักวัสดุมุง" v={fmt(roofing[1], 0)} u="กก./ม.²" note={roofing[0]} />
          <Item th="น้ำหนักจร / น้ำหนักอื่นๆ" v={`${fmt(d.live, 0)} / ${fmt(d.extra, 0)}`} u="กก./ม.²" />
          <Item th="แรงลม" f="q = p·2sinθ/(1+sin²θ)" v={fmt(d.wind, 0)} u="กก./ม.²"
            note="แรงลมตั้งฉากกับผิวหลังคา เมื่อรวมแรงลมใช้ 75% ของผลรวม (เทียบเท่าเพิ่มหน่วยแรงยอมให้ 1/3)" />
          <Item th={`เหล็ก ${d.grade}: Fy / Fb = 0.6Fy`} v={`${fmt(row("purlin").r.Fb / 0.6, 0)} / ${fmt(row("purlin").r.Fb, 0)}`} u={ksc} />
        </Sec>

        <Sec n={sn(2)} chapter={!bare} th="แปลนโครงหลังคา" en="Roof framing plan"
          intro="แปวางขนานชายคาตามระยะตามแนวเอียง จันทันวางตั้งฉากกับชายคาไปชนอกไก่หรือตะเข้ สะพานรับจันทันวางให้ช่วงจันทันไม่เกินค่าที่กำหนด และมีดั้ง/ตุ๊กตารับ">
          <Figure caption={`แปลนโครงหลังคา — แป @${fmt(roof.frame.purlinSp)} ม. · จันทัน @${fmt(roof.frame.rafterSp)} ม. · สะพาน ${fr.supports.length} เส้น · ดั้ง/ตุ๊กตา ${fr.posts.length} ต้น`}>
            <Drawing model={roofPlanModel(g, fr)} className="mx-auto h-[120mm]" fontSize={9} width={640} />
          </Figure>
        </Sec>

        {pu.r.batten ? (
          <Sec n={sn(3)} chapter={!bare} th="แปสำเร็จรูป" en="Roof battens"
            intro="หลังคากระเบื้องคอนกรีต/เซรามิกใช้แปสำเร็จรูป (เหล็กรีดขึ้นรูปเคลือบกันสนิม) วางตามระยะซ้อนทับของกระเบื้อง ขนาดและความหนาเลือกตามตารางของผู้ผลิตกระเบื้องและแป">
            <Item th="ระยะแป (ตามแนวเอียง)" f="0.30 – 0.33 ม." v={fmt(pu.r.s, 2)} u="ม." ok={pu.r.ok} />
            <Item th="ช่วงแป (ระยะจันทัน)" v={fmt(roof.frame.rafterSp, 2)} u="ม." note="ตรวจกับช่วงสูงสุดที่ผู้ผลิตแปกำหนด" />
            <Item th="น้ำหนักแปที่ใช้คำนวณจันทัน" v={fmt(pu.r.section.w, 2)} u="กก./ม." />
          </Sec>
        ) : (        <Sec n={sn(3)} chapter={!bare} th="แป" en="Purlin"
          intro={`แปเป็นคานต่อเนื่องพาดบนจันทัน ช่วง ${fmt(roof.frame.rafterSp)} ม. ใช้โมเมนต์ wL²/9 รับน้ำหนักตั้งฉากกับหลังคา (แกนแข็ง) และน้ำหนักตามแนวลาด (แกนอ่อน) ${d.sagRows ? `โดยมีเหล็กยึดแป ${d.sagRows} แถวช่วยลดช่วงแกนอ่อน` : ""}`}>
          <Item th="น้ำหนักแผ่ต่อแป" f="Wg = (มุง + จร + อื่นๆ)·s + น้ำหนักแป" v={fmt(pu.r.Wg)} u="กก./ม." />
          <Item th="น้ำหนักตั้งฉากหลังคา / ตามแนวลาด" f="Wy / Wx = Wg·sinθ" v={`${fmt(pu.r.Wy)} / ${fmt(pu.r.Wx)}`} u="กก./ม." />
          <Item th="โมเมนต์แกนแข็ง / แกนอ่อน" f="Mx = Wy·L²/9 , My = Wx·Ly²/9" v={`${fmt(pu.r.Mx)} / ${fmt(pu.r.My)}`} u="กก.-ม." />
          <Bending x={pu} f="fb = Mx/Sx + My/Sy" />
          <Figure caption={`แปต่อเนื่อง 3 ช่วง ช่วงละ ${fmt(roof.frame.rafterSp)} ม. รับ Wy = ${fmt(pu.r.Wy)} กก./ม. — รูปประกอบ (ออกแบบใช้ wL²/9 ซึ่งมากกว่า wL²/10 ของรูป)`}>
            <MemberDiagram x={[0, 1, 2, 3].map((k) => k * roof.frame.rafterSp)} sup={[true, true, true, true]} loads={[{ a: 0, b: 3 * roof.frame.rafterSp, wa: pu.r.Wy, wb: pu.r.Wy }]} />
          </Figure>
          <Item th="ระยะแอ่นแกนอ่อน" f="Δx ≤ Ly/360" v={`${fmt(pu.r.dx, 3)} ≤ ${fmt(pu.r.dxAllow, 3)}`} u="ซม." ok={pu.r.dx <= pu.r.dxAllow} />
          {pu.r.T !== undefined && <Item th="แรงดึงในเหล็กยึดแป" f="T = (น้ำหนักแผ่ + น้ำหนักแป)·sinθ" v={fmt(pu.r.T, 0)} u="กก."
            note={`As ต้องการ ${fmt(pu.r.AsReq, 3)} ซม.² → ใช้ RB 9 (0.636 ซม.²)`} ok={pu.r.AsReq <= 0.636} />}
        </Sec>
        )}

        {dz.trussRoof ? <TrussRoofSection TR={dz.trussRoof} res={res} n={sn(4)} chapter={!bare} /> : (<>
        <Sec n={sn(4)} chapter={!bare} th="จันทัน" en="Rafter"
          intro="จันทันคิดเป็นคานช่วงเดี่ยวมีปลายยื่น รับน้ำหนักจากแปเป็นน้ำหนักแผ่ ใช้ช่วงระหว่างจุดรองรับที่ยาวที่สุดร่วมกับระยะยื่นชายคาที่ยาวที่สุด">
          <Item th="ช่วงจันทัน / ระยะยื่น (ตามแนวเอียง)" f="L / a" v={`${fmt(ra.r.L)} / ${fmt(ra.r.a)}`} u="ม." />
          <Item th="น้ำหนักแผ่บนจันทัน" f="w = Wy·D/s + น้ำหนักจันทัน·cosθ" v={fmt(ra.r.w)} u="กก./ม." />
          <Item th="โมเมนต์ในช่วง / ที่ปลายยื่น" f="w(L+a)²(L−a)²/8L² , wa²/2" v={`${fmt(ra.r.Mspan)} / ${fmt(ra.r.Mcant)}`} u="กก.-ม." />
          <Bending x={ra} f="fb = Mx/Sx + My/Sy" />
          <Item th="แรงปฏิกิริยาตั้งฉากจันทัน ที่อะเส / ที่ปลายบน (ใช้ตรวจจันทัน)" v={`${fmt(ra.r.Rwall)} / ${fmt(ra.r.Rridge)}`} u="กก." />
            {ra.r.RvInt != null && <Item th={roof.design?.rafterCont !== false ? "แรงดิ่งที่สะพาน ต่อจันทัน 1 ตัว (จันทันต่อเนื่องข้ามสะพาน — ค่ามากสุดของทุกตัว; สะพานรับแรงจริงของจันทันแต่ละตัว)" : "แรงดิ่งที่สะพาน ต่อจันทัน 1 ตัว (จันทันตัดต่อบนสะพาน)"} f={roof.design?.rafterCont !== false ? "max(w·L, R ภายในของคานต่อเนื่อง)" : "w·L"} v={fmt(ra.r.RvInt)} u="กก." />}
            {dz.rafLoad && <Item th="การถ่ายน้ำหนักลงอะเส / สะพาน / อกไก่ / ตะเข้ (จันทันทีละตัว)" f="จันทันทุกตัวคิดตามความยาว ช่วง และระยะยื่นจริงของตัวเอง แรงลงตรงจุดที่วาง → แผ่เป็นน้ำหนักแผ่สม่ำเสมอเทียบเท่าต่อช่วง (ผลรวมเท่ากัน โมเมนต์ไม่น้อยกว่า)" v={`${dz.rafLoad.n} ตัว รวม ${fmt(dz.rafLoad.total)} กก. → อะเส ${fmt(dz.rafLoad.plates)} · สะพาน ${fmt(dz.rafLoad.lines.support)} · อกไก่ ${fmt(dz.rafLoad.lines.ridge)} · ตะเข้ ${fmt(dz.rafLoad.lines.hip + dz.rafLoad.lines.valley)}`} u="กก." />}
            {ra.r.RvWall != null && <Item th="แรงดิ่งของจันทันตัวที่ยาวที่สุด ที่อะเส / ที่ปลายบน (D + L ไม่รวมลม; ตัวอื่นคิดตามความยาวของตัวเอง)" f="w = (น้ำหนักมุง + จร + เพิ่ม)·D + แป·D/s + จันทัน" v={`w ${fmt(ra.r.wV)} กก./ม. → ${fmt(ra.r.RvWall)} / ${fmt(ra.r.RvTop)}`} u="กก." />}
          <Figure caption={`จันทัน: ยื่น ${fmt(ra.r.a)} ม. + ช่วง ${fmt(ra.r.L)} ม. (ตามแนวเอียง) รับ w = ${fmt(ra.r.w)} กก./ม.`}>
            <MemberDiagram x={ra.r.a > 0.01 ? [0, ra.r.a, ra.r.a + ra.r.L] : [0, ra.r.L]} sup={ra.r.a > 0.01 ? [false, true, true] : [true, true]} loads={[{ a: 0, b: ra.r.a + ra.r.L, wa: ra.r.w, wb: ra.r.w }]} />
          </Figure>
        </Sec>

        <Sec n={sn(5)} chapter={!bare} th="ตะเข้ อกไก่ และสะพานรับจันทัน" en="Hips, ridge & rafter supports"
          intro="ชิ้นส่วนเหล่านี้รับแรงปฏิกิริยาจากจันทันเป็นน้ำหนักแผ่ต่อเมตร ตะเข้คิดเป็นคานมีปลายยื่น อกไก่และสะพานคิดเป็นคานต่อเนื่องข้ามดั้ง/ตุ๊กตา (เหล็กขนาดเดียวทั้งแนว) ยกเว้นจุดต่อที่ตั้งเป็นตัดต่อหรือแนวที่มีช่วงเดียว ซึ่งคิดเป็นช่วงเดี่ยว wL²/8">
          {dz.rows.filter((x) => ["hip", "valley", "ridge", "support"].includes(x.key)).map((x) => (
            <div key={`${x.part ?? 0}-${x.key}`} className="mb-2">
              <Sub>{x.label} — ช่วง {fmt(x.span)} ม.</Sub>
              <Item th="น้ำหนักแผ่ (รวมน้ำหนักตัวเอง)" f="w" v={fmt(x.r.w)} u="กก./ม." />
              <Item th="โมเมนต์สูงสุด" f={x.key === "hip" || x.key === "valley" ? "max(Mช่วง, Mยื่น)" : x.r?.cont ? "คานต่อเนื่องข้ามดั้ง/ตุ๊กตา: max(M+, M−)" : "M = wL²/8"} v={fmt(x.r.Mx)} u="กก.-ม." />
              <Bending x={x} />
              {x.members.length > 1 && (
                <table className="mt-1 w-full border-collapse text-[9pt]">
                  <thead><tr className="border-b border-gray-300 text-left">{["ช่วง", "ยาว (ม.)", "การคิด", "หน้าตัด", "M (กก.-ม.)", "fb/Fb", "Δ/Δall", "ผล"].map((h) => <th key={h} className="py-0.5 pr-2 font-semibold">{h}</th>)}</tr></thead>
                  <tbody>{x.members.map((m) => (
                    <tr key={m.id} className="border-b border-gray-100">
                      <td className="py-0.5 pr-2">{m.label}</td><td className="pr-2 tabular-nums">{fmt(m.span, 2)}</td><td className="pr-2">{calcText(m)}</td><td className="pr-2">{secText(m)}</td>
                      <td className="pr-2 tabular-nums">{fmt(m.r.Mx, 1)}</td><td className="pr-2 tabular-nums">{fmt(m.stress * 100, 0)}%</td>
                      <td className="pr-2 tabular-nums">{fmt(m.defl * 100, 0)}%</td><td>{res(x.label, m.r.ok, m.tag)}</td>
                    </tr>))}</tbody>
                </table>
              )}
            </div>
          ))}
        </Sec>
        </>)}

        {(() => {
          const { plates, sizes } = platesOf(dz), wall = plates.find((m) => !m.inner), inner = plates.filter((m) => m.inner);
          return (
            <Sec n={sn(6)} chapter={!bare} th="อะเส" en="Wall plate"
              intro={`อะเสวางบนหัวผนังรับแรงปฏิกิริยาจากจันทัน ${fmt(wall?.r.w ?? 0)} กก./ม. (รวมน้ำหนักตัวเอง) ${{ beam: `วางบนคาน คสล. ตลอดแนว รับแรงข้ามช่วงระยะพุก ${fmt(roof.design?.plateAnchor ?? 1, 2)} ม. (wL²/8)` }[roof.design?.plateSupport] ?? ((roof.design?.plateSupport ?? "cont") === "cont" ? "คิดเป็นคานต่อเนื่องผ่านเสา วิเคราะห์ด้วยวิธีสติฟเนส (EI คงที่ตลอดแนว) ตรวจโมเมนต์บวกกลางช่วง โมเมนต์ลบที่หัวเสา และระยะแอ่นจริงของแต่ละช่วง แรงปฏิกิริยาลงเสาจากคานต่อเนื่อง (ต้องต่อเชื่อมเหล็กเต็มหน้าตัดและยึดหัวเสาทุกต้น) · แนวที่มีช่วงเดียวคิดเป็นช่วงเดี่ยว wL²/8" : "คิดเป็นคานช่วงเดี่ยว wL²/8 ระหว่างเสา")}${Object.keys(d?.plateJoint ?? {}).length ? " · บางจุดต่อที่หัวเสากำหนดเองเป็นต่อเนื่อง / ตัดต่อ (อะเสช่วงในที่ต่อเนื่องผ่านเสาคิดเป็นคานต่อเนื่องเช่นกัน)" : ""} · คอลัมน์ \"การคิด\" บอกวิธีของแต่ละช่วง ระยะแอ่นตัวไม่เกิน L/${roof.design?.plateDefl === 240 ? 240 : 360} ส่วนอะเสช่วงใน (B…) รับดั้งเป็นแรงจุดจากอกไก่/ตะเข้ แต่ละช่วงเลือกขนาดเหล็กได้เอง แปลนแสดงรหัสช่วง (A1, A2, …) และสีตามขนาดเหล็ก`}>
              <Figure caption={`แปลนอะเส — ${plates.length} ช่วง · ${sizes.map((x) => plateText(x)).join(" / ")}`}>
                <Drawing model={plateModel(g, plates, fr.posts)} className="mx-auto h-[105mm]" fontSize={10} width={640} />
              </Figure>
              <table className="mt-1 w-full border-collapse text-[9pt]">
                <thead><tr className="border-b border-gray-300 text-left">{["ช่วง", "แนวผนัง", "ยาว (ม.)", "การคิด", "หน้าตัด", "M (กก.-ม.)", "fb / Fb (ksc)", "Δ / Δall (ซม.)", "ผล"].map((h) => <th key={h} className="py-0.5 pr-2 font-semibold">{h}</th>)}</tr></thead>
                <tbody>{plates.map((m) => (
                  <tr key={m.id} className="border-b border-gray-100">
                    <td className="py-0.5 pr-2 font-semibold" style={{ color: m.color }}>{m.tag}{m.typeName ? ` (${m.typeName})` : ""}</td><td className="pr-2">{m.inner ? "ช่วงใน (รับดั้ง)" : m.label.replace("อะเส ", "")}</td>
                    <td className="pr-2 tabular-nums">{fmt(m.span, 2)}</td><td className="pr-2">{secText(m)}</td>
                    <td className="pr-2 tabular-nums">{m.r.truss ? "—" : m.r.cont ? `+${fmt(m.r.Mpos, 0)} / −${fmt(m.r.Mneg, 0)}` : fmt(m.r.Mx, 1)}</td><td className="pr-2 tabular-nums">{m.r.truss ? `อัตราส่วนสูงสุด ${fmt(m.r.truss.util, 2)} (ตารางโครงถัก)` : `${fmt(m.r.fb, 0)} / ${fmt(m.r.Fb, 0)}`}</td>
                    <td className="pr-2 tabular-nums">{fmt(m.r.d, 2)} / {fmt(m.r.dAllow, 2)}</td><td>{res("อะเส", m.r.ok, m.tag)}</td>
                  </tr>))}</tbody>
              </table>
              {plates.some((m) => m.truss) && <TrussSection plates={plates.filter((m) => m.truss)} res={res} />}
              {(dz.plateLines ?? []).length > 0 && (<>
                <Sub>อะเสต่อเนื่อง — น้ำหนัก แรงเฉือน และโมเมนต์ของแต่ละแนว</Sub>
                <p className="text-[9pt] text-gray-600">น้ำหนักแผ่ = แรงปฏิกิริยาจันทัน + น้ำหนักเหล็กของแต่ละช่วง · แรงจุด = ดั้ง / ตุ๊กตา / อะเสช่วงในที่วางบนแนว · ▲ = เสา · โมเมนต์ลบที่หัวเสาให้ต่อเหล็กเต็มหน้าตัด หรือวางรอยต่อห่างจากเสาประมาณ 0.2 L</p>
                {dz.plateLines.map((ln, i) => (
                  <Figure key={i} caption={`${ln.label} — ช่วง ${ln.tags.join(", ")} · ยาวรวม ${fmt(ln.x[ln.x.length - 1], 2)} ม.`}>
                    <MemberDiagram x={ln.x} sup={ln.sup} loads={ln.loads} />
                  </Figure>))}
              </>)}
              {inner.length > 0 && (<>
                <Sub>อะเสช่วงใน — แรงจุดที่รับและแรงปฏิกิริยา</Sub>
                <p className="text-[9pt] text-gray-600">แรงจุดคือแรงปฏิกิริยาของอกไก่/ตะเข้/สะพานที่ลงดั้งหรือตุ๊กตา และแรงปลายของอะเสช่วงในตัวอื่นที่วางพาด (B…) ระยะวัดจากปลายต้น ·
                  แรงปฏิกิริยาปลายส่งต่อลงเสาหรืออะเสที่รองรับ</p>
                <table className="mt-1 w-full border-collapse text-[9pt]">
                  <thead><tr className="border-b border-gray-300 text-left">{["ช่วง", "ยาว (ม.)", "แรงจุด P @ ระยะ (กก. @ ม.)", "ΣP (กก.)", "R ต้น / ปลาย (กก.)"].map((h) => <th key={h} className="py-0.5 pr-2 font-semibold">{h}</th>)}</tr></thead>
                  <tbody>{inner.map((m) => (
                    <tr key={m.id} className="border-b border-gray-100 align-top">
                      <td className="py-0.5 pr-2 font-semibold" style={{ color: m.color }}>{m.tag}</td><td className="pr-2 tabular-nums">{fmt(m.span, 2)}</td>
                      <td className="pr-2">{m.loads.length ? m.loads.map((l) => `${l.from} ${fmt(l.P, 0)} @ ${fmt(l.a, 2)}`).join(" · ") : "— (น้ำหนักตัวเองเท่านั้น)"}</td>
                      <td className="pr-2 tabular-nums">{fmt(m.r.P, 0)}</td><td className="pr-2 tabular-nums">{fmt(m.r.Rl, 0)} / {fmt(m.r.Rr, 0)}</td>
                    </tr>))}</tbody>
                </table>
              </>)}
            </Sec>
          );
        })()}
        {row("post") && (
          <Sec n={sn(7)} chapter={!bare} th="ดั้งและตุ๊กตา" en="Posts" intro="ดั้ง/ตุ๊กตารับแรงอัดจากอกไก่และสะพาน ตรวจหน่วยแรงอัดยอมให้ตามสูตรเสาของ AISC (K = 1) และอัตราส่วนความชะลูดไม่เกิน 200">
            <Item th="หน้าตัดที่ใช้" v={secText(row("post"))} />
            <Item th="ความสูงมากที่สุด / แรงอัด" v={`${fmt(row("post").span)} ม. / ${fmt(row("post").r.P, 0)} กก.`} />
            <Item th="อัตราส่วนความชะลูด" f="KL/r ≤ 200" v={fmt(row("post").r.KLr, 1)} ok={row("post").r.KLr <= 200} />
            <Item th="หน่วยแรงอัด" f="fa = P/A ≤ Fa" v={`${fmt(row("post").r.fa, 1)} ≤ ${fmt(row("post").r.Fa, 0)}`} u={ksc} ok={row("post").r.fa <= row("post").r.Fa} />
          </Sec>
        )}

        <Sec n={sn(8)} chapter={!bare} th="รายการวัสดุโครงหลังคา" en="Member schedule"
          intro="ความยาวรวมวัดตามแนวเอียงจริงจากแบบจำลอง ยังไม่รวมเศษเหลือจากการตัดต่อ ควรเผื่อเพิ่มประมาณ 5–10%">
          <table className="mt-2 w-full border-collapse text-[10pt]">
            <thead><tr className="border-b border-gray-400 text-left">
              {["ชิ้นส่วน", "หน้าตัด", "ความยาวรวม (ม.)", "น้ำหนัก (กก./ม.)", "น้ำหนักรวม (กก.)", "ผล"].map((h) => <th key={h} className="py-1 pr-2 font-semibold">{h}</th>)}
            </tr></thead>
            <tbody>
              {schedule(dz).map((x) => (
                <tr key={`${x.part ?? 0}-${x.key}`} className="border-b border-gray-200">
                  <td className="py-1 pr-2">{x.label}</td><td className="pr-2">{secText(x)}</td>
                  <td className="pr-2 tabular-nums">{fmt(x.len * x.count, 2)}</td><td className="pr-2 tabular-nums">{fmt(x.r.section.w, 2)}</td>
                  <td className="pr-2 tabular-nums">{fmt(x.weight, 1)}</td><td>{res(x.label, x.ok)}</td>
                </tr>
              ))}
              <tr className="font-semibold"><td className="py-1" colSpan={4}>รวม</td><td className="tabular-nums">{fmt(dz.weight, 1)}</td><td /></tr>
            </tbody>
          </table>
          {[...(g.warnings ?? []), ...(dz.warnings ?? [])].length > 0 && (
            <Note>ข้อควรระวังจากการคำนวณหลังคา (แสดงในโปรแกรมเช่นกัน):{" "}
              {[...new Set([...(g.warnings ?? []), ...(dz.warnings ?? [])])].map((w, i) => <span key={i} className="block">• {w}</span>)}</Note>
          )}
          <Note>น้ำหนักจากชิ้นส่วนเดี่ยว/คู่ตามที่ระบุ · {dz.trussRoof ? `โครงถัก ${dz.trussRoof.trusses.length} ตัว` : `จำนวนจันทัน ${fr.rafters.length} ตัว`} · ดั้ง {fr.posts.filter((p) => p.kind === "ดั้ง").length} ต้น · ตุ๊กตา {fr.posts.filter((p) => p.kind === "ตุ๊กตา").length} ต้น</Note>
        </Sec>
      </Doc>
    </Wrap>
  );
}
