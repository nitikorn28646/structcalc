// 3D roof: walls, roof planes, gable walls and coloured ridge/hip/valley lines (plan x,y → three x,-z; height → y).
import { useMemo } from "react";
import * as THREE from "three";
import { Canvas } from "@react-three/fiber";
import { Bounds, ContactShadows, Edges, Grid, Line, OrbitControls } from "@react-three/drei";

export const LINE_COLORS = { ridge: "#e5484d", hip: "#3e63dd", valley: "#30a46c", rake: "#f76b15", eave: "#8b8d98", wall: "#c11574" };
const to3 = ([x, y, z]) => [x, z, -y];

function faceGeometry(f) {
  // triangulate in the face's own 2D frame: plan for sloped planes, (along-edge, height) for gable walls
  const a = f.P[0], b = f.P[1], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
  const flat = f.P.map((p) => (f.gable ? new THREE.Vector2((p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1], p[2]) : new THREE.Vector2(p[0], p[1])));
  const tris = THREE.ShapeUtils.triangulateShape(flat, []);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(f.P.flatMap(to3), 3));
  g.setIndex(tris.flat());
  g.computeVertexNormals();
  return g;
}

// steel member as a box between two plan-space points [x, y, z], with a vertical offset dz (m)
const Z = new THREE.Vector3(0, 0, 1);
function Member({ p, q, w, h, dz = 0, color, xray = false, onClick }) {
  const a = new THREE.Vector3(...to3([p[0], p[1], p[2] + dz])), b = new THREE.Vector3(...to3([q[0], q[1], q[2] + dz]));
  const d = b.clone().sub(a), L = d.length();
  if (L < 1e-3) return null;
  const quat = new THREE.Quaternion().setFromUnitVectors(Z, d.normalize());
  return (
    <mesh position={a.add(b).multiplyScalar(0.5)} quaternion={quat} renderOrder={xray ? 10 : 0} onClick={onClick ? (e) => { e.stopPropagation(); onClick(); } : undefined} onPointerOver={onClick ? (e) => { e.stopPropagation(); document.body.style.cursor = "pointer"; } : undefined} onPointerOut={onClick ? () => { document.body.style.cursor = ""; } : undefined}>
      <boxGeometry args={[w, h, L]} />
      {xray ? <meshBasicMaterial color={color} depthTest={false} transparent opacity={0.9} /> : <meshStandardMaterial color={color} metalness={0.5} roughness={0.45} />}
    </mesh>
  );
}
const FC = { purlin: "#98a2b3", rafter: "#b54708", support: "#7a5af8", post: "#0e9384", plate: "#475467" };


// steel roof framing (purlins, rafters, supports, ridge / hip / valley, wall plates, posts) — also drawn in the whole-building 3D
// (Frame3D, user 2026-11-04: "ดูภาพ 3D โครงสร้างและโครงหลังคาพร้อมกัน"); Z0 lifts it to the building's height datum
// posts (ดั้ง / ตุ๊กตา) stand on the plate top = H − 0.155 (the rafter soffit, user 2026-11-04: posts looked floating above the plates);
// a post with no plate under it (designRoof dz.loose) is red: it needs an interior plate (tab อะเส → "เพิ่มอะเสรับ")
// plate depth / width (m) from the designed section name (depth x flange), single or double
const plateDim = (m) => { const [dmm, bmm] = m.r ? m.r.section.name.split("x").map(Number) : [150, 50]; return { dep: (dmm || 150) / 1000, wid: ((bmm || 50) / 1000) * (m.count ?? 2) }; };
// H = wall-plate level = top of the RC column / beam the plate sits on (roofFromFrame, roof link card). The roof geometry puts the roof
// surface at H on the wall line, so for drawing the whole framing is lifted by the seat: steel wall plate on the column top, rafters on the
// plate (user 2026-11-19: plates were drawn 0.26 m low, buried in the RC beam). No steel plate ("rc" / roof on RC beams) → rafters on H.
export const RAFTER_SEAT = 0.155;
export const roofSeat = (plates) => (plates?.length ? Math.max(...plates.map((m) => plateDim(m).dep)) : 0) + RAFTER_SEAT;

// trussed roof (ระบบโครงถัก): every part's designRoof trussRoof; in that system there are no rafters / supports / ridge-hip beams / posts
export const trussesOf = (dz) => (dz ? [dz.trussRoof, ...(dz.parts ?? []).slice(1).map((p) => p.trussRoof)].filter(Boolean) : []);
const TC = { common: "#b54708", girder: "#c4320a", gable: "#dc6803", hip: "#3e63dd", jack: "#0e9384" };
function Trusses({ tsys, Z }) {
  return tsys.flatMap((TR, k) => TR.trusses.filter((t) => t.r?.geo).map((t, i) => {
    const at = (nd) => [t.a[0] + t.u[0] * nd.x, t.a[1] + t.u[1] * nd.x, TR.H + nd.y];
    return <group key={`${k}-${i}`}>{t.r.members.map((e, j) => { const s = t.r.groups[e.g]?.section, sz = s ? Math.min(...s.name.split("x").slice(0, 2).map(Number)) / 1000 : 0.05;
      return <Member key={j} p={at(t.r.geo.nodes[e.i])} q={at(t.r.geo.nodes[e.j])} w={e.g === "web" ? sz * 0.7 : sz} h={sz} dz={Z} color={TC[t.kind]} />; })}</group>;
  }));
}

export function RoofFrameMembers({ g, fr, plates, Z0 = 0, onPick = null, loose = [], tsys = [] }) {
  if (tsys.length) fr = { ...fr, rafters: [], supports: [], posts: [] };
  const isLoose = (p) => loose.some((q) => Math.hypot(q[0] - p.x, q[1] - p.y) < 0.05);
  const list = plates ?? (g.parts ?? [g]).flatMap((gp) => gp.pts.map((p, i) => ({ p: [...p, gp.H], q: [...gp.pts[(i + 1) % gp.pts.length], gp.H] }))), seat = roofSeat(list), Z = Z0 + seat;
  return (<>
              {fr.purlins.map((m, i) => <Member key={`p${i}`} {...m} w={0.05} h={0.1} dz={Z + 0.04} color={FC.purlin} />)}
              {fr.rafters.map((m, i) => <Member key={`r${i}`} {...m} w={0.05} h={0.15} dz={Z - 0.08} color={FC.rafter} />)}
              {fr.supports.map((s, i) => <Member key={`s${i}`} p={[...s.a, s.za]} q={[...s.b, s.zb]} w={0.1} h={0.15} dz={Z - 0.24} color={FC.support} />)}
              {tsys.length > 0 && <Trusses tsys={tsys} Z={Z0 + seat - RAFTER_SEAT} />}
              {!tsys.length && g.lines.filter((l) => l.type === "ridge" || l.type === "hip" || l.type === "valley").map((l, i) => <Member key={`l${i}`} p={l.p} q={l.q} w={0.1} h={0.2} dz={Z - 0.12} color={LINE_COLORS[l.type]} />)}
              {list.map((m, i) => {
                // wall plate: bottom on the column top / RC beam at H (p, q are at H)
                const { dep, wid } = plateDim(m);
                if (m.r?.truss) { // lattice wall plate: top chord at the plate level, bottom chord and webs hanging below (top-chord bearing)
                  const tr = m.r.truss, L = tr.shape.L, at = (nd) => [m.p[0] + ((m.q[0] - m.p[0]) * nd.x) / L, m.p[1] + ((m.q[1] - m.p[1]) * nd.x) / L, m.p[2] + nd.y];
                  return <group key={`w${i}`}>{tr.members.map((e, k) => { const s = tr.groups[e.g].section, sz = Math.min(...s.name.split("x").slice(0, 2).map(Number)) / 1000;
                    return <Member key={k} p={at(tr.geo.nodes[e.i])} q={at(tr.geo.nodes[e.j])} w={sz} h={sz} dz={Z0 + dep / 2} color={m.color ?? FC.plate} onClick={onPick && m.tag ? () => onPick(m) : undefined} />; })}</group>;
                }
                return <Member key={`w${i}`} p={m.p} q={m.q} w={wid} h={dep} dz={Z0 + dep / 2} color={m.color ?? FC.plate} onClick={onPick && m.tag ? () => onPick(m) : undefined} />;
              })}
              {fr.posts.filter((p) => !p.wallTop).map((p, i) => <Member key={`t${i}`} p={[p.x, p.y, (g.parts?.[p.part]?.H ?? g.H) - RAFTER_SEAT]} q={[p.x, p.y, p.top - (p.kind === "ดั้ง" ? 0.22 : 0.32)]} w={0.1} h={0.1} dz={Z} color={isLoose(p) ? "#f04438" : FC.post} />)}
  </>);
}

export default function Roof3D({ g, fr, hover, plates, dark = false, className = "", onPick = null, loose = [], tsys = [] }) {
  const geo = useMemo(() => {
    const walls = (g.parts ?? [g]).map((gp) => ({ shape: new THREE.Shape(gp.pts.map(([x, y]) => new THREE.Vector2(x, y))), H: gp.H })); // one block per roof part (multi-level)
    return { faces: g.faces.map((f) => ({ gable: f.gable, geom: faceGeometry(f) })), walls };
  }, [g]);
  const seat = fr ? roofSeat(plates ?? g.pts) : 0; // framing lifted onto the wall plates (RoofFrameMembers)
  const eaves = (g.parts ?? [g]).flatMap((gp) => gp.eave), xs = eaves.map((p) => p[0]), ys = eaves.map((p) => p[1]);
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const cx = (Math.max(...xs) + Math.min(...xs)) / 2, cy = (Math.max(...ys) + Math.min(...ys)) / 2;
  return (
    <div className={`relative ${className}`}>
      <Canvas dpr={[1, 2]} camera={{ position: [span, span * 0.8, span * 1.1], fov: 35, near: 0.1, far: 500 }}>
        <color attach="background" args={[dark ? "#0f1222" : "#f9fafb"]} />
        <hemisphereLight args={["#ffffff", "#d0d5dd", 1]} />
        <directionalLight position={[10, 20, 8]} intensity={1.5} />
        <Bounds fit clip observe margin={1.7}>
          <group position={[-cx, 0, cy]}>
            {geo.walls.map((w, i) => (
              <mesh key={`w${i}`} rotation={[-Math.PI / 2, 0, 0]}>
                <extrudeGeometry args={[w.shape, { depth: w.H, bevelEnabled: false }]} />
                <meshStandardMaterial color={dark ? "#5b6380" : "#e4e7ec"} transparent opacity={0.35} depthWrite={false} />
                <Edges color={dark ? "#6e7591" : "#98a2b3"} />
              </mesh>))}
            {geo.faces.map((f, i) => (
              <mesh key={i} geometry={f.geom} position={[0, fr ? 0.12 + seat : 0, 0]} visible={!fr || !f.gable}>
                <meshStandardMaterial side={THREE.DoubleSide} roughness={0.6} metalness={f.gable ? 0 : 0.35}
                  color={f.gable ? (dark ? "#8a93b8" : "#d0d5dd") : dark ? "#7b8cff" : "#8fa3ff"} transparent opacity={fr ? 0.14 : f.gable ? 0.55 : 0.8} depthWrite={!fr} />
              </mesh>
            ))}
            {fr && <RoofFrameMembers g={g} fr={fr} plates={plates} onPick={onPick} loose={loose} tsys={tsys} />}
            {hover && <Member p={hover.p} q={hover.q} w={0.4} h={0.4} dz={hover.group === "plate" ? 0.1 : seat - 0.12} color="#f59e0b" xray />}
            {!fr && g.lines.map((l, i) => <Line key={i} points={[to3(l.p), to3(l.q)]} color={LINE_COLORS[l.type]} lineWidth={l.type === "eave" ? 1.5 : 3} />)}
          </group>
        </Bounds>
        <Grid position={[0, -0.01, 0]} args={[100, 100]} cellSize={1} sectionSize={5} fadeDistance={span * 4}
          cellColor={dark ? "#22273d" : "#e4e7ec"} sectionColor={dark ? "#3a4163" : "#d0d5dd"} infiniteGrid />
        <ContactShadows position={[0, 0, 0]} opacity={dark ? 0.6 : 0.3} scale={span * 3} blur={2.4} far={g.top + 1} />
        <OrbitControls makeDefault enableDamping />
      </Canvas>
      <div className="pointer-events-none absolute bottom-2 left-3 flex gap-3 text-[11px] text-gray-500">
        {fr && <span className="flex items-center gap-1"><i className="h-2 w-2 rounded-full" style={{ background: FC.plate }} />อะเส</span>}
        {fr && tsys.length > 0 && <span className="flex items-center gap-1"><i className="h-2 w-2 rounded-full" style={{ background: TC.common }} />โครงถัก</span>}
        {[["ridge", "อกไก่"], ["hip", "ตะเข้สัน"], ["valley", "ตะเข้ราง"], ["rake", "ปั้นลม"]].map(([k, t]) => (
          <span key={k} className="flex items-center gap-1"><i className="h-2 w-2 rounded-full" style={{ background: LINE_COLORS[k] }} />{t}</span>
        ))}
        <span>ลากเพื่อหมุน</span>
      </div>
    </div>
  );
}

