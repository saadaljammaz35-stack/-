// Extracts the Lucide icons used by the posters (ISC licence) into assets/data/icons.json
//   node competition/misbar2027/scripts/build_icons.mjs
import { readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../..");
const pnpm = path.join(ROOT, "node_modules/.pnpm");
const dir = path.join(pnpm, readdirSync(pnpm).find((d) => d.startsWith("lucide-react@")), "node_modules/lucide-react/dist/esm/icons");
const NAMES = ["mic", "audio-waveform", "audio-lines", "video", "image", "message-square-text", "link", "shield-check", "scan-eye",
  "layers", "git-merge", "gauge", "list-checks", "lightbulb", "users", "phone-incoming", "venetian-mask", "bot", "fish",
  "megaphone", "badge-check", "fingerprint", "brain-circuit", "clock", "file-search", "scan-face", "triangle-alert",
  "circle-check", "circle-dashed", "sigma", "scale", "eye", "shield-alert", "messages-square", "history", "smartphone",
  "monitor", "workflow", "flask-conical", "target", "heart-handshake", "landmark", "globe", "languages", "file-check",
  "split", "funnel", "activity", "badge-info", "lock", "key-round", "user-check", "send", "hand-coins", "chart-column",
  "check", "x", "minus", "arrow-left", "sparkles", "radar", "network", "film", "type", "server", "database", "binary"];
const out = {};
for (const n of NAMES) {
  let mod = await import(path.join(dir, `${n}.mjs`)).catch(() => null);
  if (mod && !mod.__iconData) {  // alias module: follow its re-export
    const src = (await import("node:fs")).readFileSync(path.join(dir, `${n}.mjs`), "utf8");
    const m = src.match(/from '\.\/([a-z0-9-]+)\.mjs'/);
    mod = m ? await import(path.join(dir, `${m[1]}.mjs`)).catch(() => null) : null;
  }
  if (!mod?.__iconData) { console.warn("missing icon", n); continue; }
  out[n] = mod.__iconData.node.map(([tag, attrs]) =>
    `<${tag} ${Object.entries(attrs).filter(([k]) => k !== "key").map(([k, v]) => `${k}="${v}"`).join(" ")}/>`).join("");
}
writeFileSync(path.join(ROOT, "competition/misbar2027/assets/data/icons.json"), JSON.stringify(out));
console.log(Object.keys(out).length, "icons");
