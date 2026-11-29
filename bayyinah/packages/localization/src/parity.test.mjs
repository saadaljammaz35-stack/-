// Fails if Arabic and English dictionaries do not have exactly the same keys.
import { readFileSync } from "node:fs";
const ar = JSON.parse(readFileSync(new URL("./ar.json", import.meta.url)));
const en = JSON.parse(readFileSync(new URL("./en.json", import.meta.url)));
const keys = (o, p = "") => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" && !Array.isArray(v) ? keys(v, `${p}${k}.`) : [`${p}${k}`]));
const a = new Set(keys(ar)), e = new Set(keys(en));
const onlyAr = [...a].filter((k) => !e.has(k)), onlyEn = [...e].filter((k) => !a.has(k));
if (onlyAr.length || onlyEn.length) { console.error({ onlyAr, onlyEn }); process.exit(1); }
for (const k of a) {
  const get = (o) => k.split(".").reduce((x, y) => x[y], o);
  if (Array.isArray(get(ar)) && get(ar).length !== get(en).length) { console.error("array length mismatch:", k); process.exit(1); }
}
console.log(`localization parity OK: ${a.size} keys in ar and en`);
