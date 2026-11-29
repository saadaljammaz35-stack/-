// Renders every poster to a 3840×2160 PNG (1920×1080 CSS px at deviceScaleFactor 2).
//   node competition/misbar2027/scripts/render_posters.mjs [01 02 ...]
import { mkdirSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../..");
const C = path.join(ROOT, "competition/misbar2027");
const OUT = path.join(C, "output/BAYYINAH_MISBAR_2027");
const NAMES = {
  "01": "01_BAYYINAH_Cover", "02": "02_Problem_and_Solution", "03": "03_System_Workflow", "04": "04_BAEFP_Innovation",
  "05": "05_Application_Interface", "06": "06_Voice_Analysis", "07": "07_Video_Analysis", "08": "08_Scientific_Evaluation",
};
mkdirSync(OUT, { recursive: true });
const only = process.argv.slice(2);
const files = readdirSync(path.join(C, "posters")).filter((f) => /^\d\d_.*\.html$/.test(f)).sort();
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
for (const f of files) {
  const id = f.slice(0, 2);
  if (only.length && !only.includes(id)) continue;
  errors.length = 0;
  await page.goto(`file://${path.join(C, "posters", f)}`, { waitUntil: "load" });
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  // overflow guard: nothing may spill outside the 1920×1080 canvas
  const overflow = await page.evaluate(() => {
    const bad = [];
    for (const el of document.querySelectorAll("body *")) {
      const r = el.getBoundingClientRect();
      if (r.width && (r.right > 1921 || r.bottom > 1081 || r.left < -1 || r.top < -1) && !el.closest("[data-bleed]")) bad.push(el.tagName + "." + el.className);
    }
    return bad.slice(0, 5);
  });
  const out = path.join(OUT, `${NAMES[id]}.png`);
  await page.screenshot({ path: out, clip: { x: 0, y: 0, width: 1920, height: 1080 } });
  const mb = (statSync(out).size / 1048576).toFixed(2);
  console.log(`${NAMES[id]}.png  ${mb} MB${overflow.length ? "  OVERFLOW: " + overflow.join(", ") : ""}${errors.length ? "  ERRORS: " + errors.join(" | ") : ""}`);
}
await browser.close();
