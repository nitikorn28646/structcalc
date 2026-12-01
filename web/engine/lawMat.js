// "ออกแบบตามกฎกระทรวง" (user 2026-12-01): WSD allowable fc = 0.375 f'c ≤ 65 ksc (กฎกระทรวง, from memory — UNVERIFIED against the 2566 text)
// → f'c above 65 / 0.375 = 173.3 ksc gives no more strength; the user also locks every √f'c formula (shear, bond / development, bearing,
// punching, torsion, cracking) to f'c ≤ 173.3. Done here, outside the frozen engines, by handing them a clamped mat. Stiffness (Ec of the
// analysis and deflection) keeps the real f'c (ecFc).
export const LAW_FC = 65 / 0.375;
const KEYS = ["fcPrime", "fcBeam", "fcCol", "fcSlab", "fcFoot"];
export function designMat(mat) {
  if (!mat || !mat.law || mat._law) return mat;
  const out = { ...mat, _law: true, F: 0.375, capFc: true, ecFc: {} };
  for (const k of KEYS) { out.ecFc[k] = mat[k]; if (mat[k] != null) out[k] = Math.min(mat[k], LAW_FC); }
  return out;
}
// real f'c for stiffness: kind "fcBeam" | "fcCol" | … (falls back to fcPrime)
export const realFc = (mat, k) => (mat?.ecFc ? mat.ecFc[k] ?? mat.ecFc.fcPrime : mat?.[k] ?? mat?.fcPrime);
// Es handed to a frozen engine whose f'c was clamped: the engines take n = Es / Ec(f'c); scaling Es by √(f'c used / f'c real) keeps n at the
// real concrete's value (a lower Ec alone would raise n → larger k → more WSD moment capacity, unconservative)
export const esFor = (mat, k) => { const Es = mat?.Es ?? 2040000, used = mat?.[k] ?? mat?.fcPrime, real = realFc(mat, k); return mat?._law && used && real ? Es * Math.sqrt(used / real) : Es; };
