// Saving files from the claude.ai web copy (user 2026-12-16: "ตอนนี้มันต้องก็อปเอา หาวิธีอื่น"). The page runs in a sandboxed frame that
// blocks <a download>; the platform's `downloads` capability (declared when the artifact is published) hands the file to the
// browser after one confirmation. Allowed extensions include json / html / txt / zip but NOT dxf → DXF files go inside a .zip.
// Elsewhere (dev server, own computer) claude.use is absent → null → callers keep their old path.

// OFF (user 2026-12-16 "บันทึกแบบเดิมดีกว่า"): claude.ai allows these downloads only to members of the artifact owner's organization —
// the user's account got the platform's refusal toast before the old save box. Set true to try the platform save again.
const ENABLED = false;
let dlP = null;
export function platformDownloads() {
  if (!ENABLED) return Promise.resolve(null);
  try { if (!window.claude?.use) return Promise.resolve(null); } catch { return Promise.resolve(null); }
  return (dlP ??= Promise.resolve(window.claude.use("downloads")).catch(() => null));
}
// resolve early so a click handler awaits an already settled promise (keeps the click's user activation)
export function warmDownloads() { platformDownloads(); }

const ALLOWED = /\.(json|html|txt|md|csv|svg|pdf|zip|xlsx|docx)$/i;

// → { status: "saved" } | { status: "declined" } | { status: "error", message } | null (not available here: use the old way)
export async function saveFile(name, data) {
  const dl = await platformDownloads();
  if (!dl) return null;
  let filename = name, payload = data;
  if (!ALLOWED.test(name)) { filename = name.replace(/\.[^.]*$/, "") + ".zip"; payload = new Blob([zipStore([[name, data]])], { type: "application/zip" }); }
  try { await dl.save({ filename, data: payload }); return { status: "saved", filename }; }
  catch (e) {
    const code = e?.code;
    if (code === "declined") return { status: "declined" };
    if (code === "rate_limited") return { status: "error", message: "มีหน้าต่างยืนยันค้างอยู่ — ปิดแล้วลองใหม่" };
    if (code === "host_unavailable") return { status: "error", message: "แอปนี้บันทึกไฟล์ไม่ได้ — เปิดหน้านี้ในเบราว์เซอร์บนคอมพิวเตอร์" };
    return null; // unavailable / not granted / … → old save box
  }
}

// minimal .zip writer (stored, no compression), UTF-8 names (Thai)
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
export function zipStore(entries) {
  const enc = new TextEncoder(), parts = [], cen = []; let off = 0;
  const d = new Date(), dt = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xffff, dd = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff;
  for (const [name, data] of entries) {
    const nm = enc.encode(name), body = typeof data === "string" ? enc.encode(data) : new Uint8Array(data), crc = crc32(body);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint16(10, dt, true); h.setUint16(12, dd, true); h.setUint32(14, crc, true); h.setUint32(18, body.length, true); h.setUint32(22, body.length, true);
    h.setUint16(26, nm.length, true); h.setUint16(28, 0, true);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
    c.setUint16(12, dt, true); c.setUint16(14, dd, true); c.setUint32(16, crc, true); c.setUint32(20, body.length, true); c.setUint32(24, body.length, true);
    c.setUint16(28, nm.length, true); c.setUint32(42, off, true);
    parts.push(new Uint8Array(h.buffer), nm, body); cen.push(new Uint8Array(c.buffer), nm);
    off += 30 + nm.length + body.length;
  }
  const cenLen = cen.reduce((s, a) => s + a.length, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, entries.length, true); e.setUint16(10, entries.length, true); e.setUint32(12, cenLen, true); e.setUint32(16, off, true);
  const all = [...parts, ...cen, new Uint8Array(e.buffer)], out = new Uint8Array(all.reduce((s, a) => s + a.length, 0));
  let p = 0; for (const a of all) { out.set(a, p); p += a.length; }
  return out;
}
