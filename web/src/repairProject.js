// Project files saved by "copy the text" sometimes come back without any " and : (the user's files of 2026-12-14…26) — the lines and the
// brackets are intact, so the JSON can be rebuilt: one `key value,` or one value per line. Colons inside values (section picks, times) are
// lost too; the picks are restored by fixPicks when the project is loaded.
const NUM = /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/;
// fields that are text even when they look like a number
const TEXT = new Set(["name", "owner", "location", "engineer", "license", "beamNo", "slabNo", "colNo", "stairNo", "footNo", "roofNo", "frameNo", "floor", "date", "docNo", "rev", "desc", "by", "savedAt", "level", "id", "kind", "reason"]);
const scalar = (v, key, path) => {
  if (v === "true" || v === "false" || v === "null" || v === "[]" || v === "{}") return v;
  if (NUM.test(v) && !(TEXT.has(key) && !((key === "floor" && !path.includes("project")) || (key === "by" && !path.includes("revisions"))))) return v;
  return JSON.stringify(v);
};
export function repairProjectText(text) {
  const src = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim()), out = [], stack = [];
  src.forEach((raw, i) => {
    const l = raw.trimStart(), top = stack[stack.length - 1];
    let m;
    if ((m = l.match(/^[}\]],?\s*$/))) { stack.pop(); out.push(l.trim()); return; }
    if ((m = l.match(/^[{[]\s*$/))) { stack.push({ arr: l[0] === "[", key: top?.key ?? "" }); out.push(l.trim()); return; }
    // the last item before a closing bracket has no comma
    const last = /^\s*[}\]]/.test(src[i + 1] ?? ""), body = last ? l.trimEnd() : l.trimEnd().replace(/,$/, ""), end = last ? "" : ",", path = stack.map((s) => s.key);
    if (top?.arr) { out.push(scalar(body, top.key, path) + end); return; }
    m = body.match(/^(.*\S)\s+(\{|\[)$/) ?? body.match(/^(\S+)(?:\s(.*))?$/); // a key that opens a block may hold spaces
    if (!m) throw new Error(`บรรทัด ${i + 1} อ่านไม่ได้`);
    const [, key, v = ""] = m;
    if (v === "{" || v === "[") { stack.push({ arr: v === "[", key }); out.push(`${JSON.stringify(key)}:${v}`); return; }
    out.push(`${JSON.stringify(key)}:${scalar(v, key, path)}${end}`);
  });
  return out.join("\n");
}
// → { data, repaired }
export function parseProject(text) {
  try { return { data: JSON.parse(text.replace(/^\uFEFF/, "")), repaired: false }; } catch (e) {
    if (text.includes('"') || !/^\s*\{\s*app\s+StructCalc/.test(text.replace(/^\uFEFF/, ""))) throw e; // another kind of damage: do not guess
    let data;
    try { data = JSON.parse(repairProjectText(text)); } catch { throw new Error("ไฟล์เสียหาย (เครื่องหมาย \" และ : หาย) และซ่อมอัตโนมัติไม่ได้"); }
    if (typeof data.savedAt === "string") data.savedAt = data.savedAt.replace(/T(\d\d)(\d\d)(\d\d)/, "T$1:$2:$3");
    return { data, repaired: true };
  }
}
