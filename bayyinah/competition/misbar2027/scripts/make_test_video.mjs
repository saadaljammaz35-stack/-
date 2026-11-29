// Builds the team-made TEST video used on poster 07 (no real people):
// computer-rendered "video message" frames + the synthetic scam voice note
// (facebook/mms-tts-ara, CC BY-NC 4.0; script written by the BAYYINAH team).
//
//   node competition/misbar2027/scripts/make_test_video.mjs
//
// Output: var/misbar/test_video.mp4 (1280x720, 12 fps, H.264 + AAC)
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../..");
const C = path.join(ROOT, "competition/misbar2027");
const OUT = path.join(ROOT, "var/misbar");
const FRAMES = path.join(OUT, "frames");
const env = JSON.parse(readFileSync(path.join(C, "assets/data/test_video_envelope.json"), "utf8"));
const font = (w) => `file://${path.join(C, "assets/fonts", `ibm-plex-sans-arabic-arabic-${w}-normal.woff2`)}`;
const latin = (w) => `file://${path.join(C, "assets/fonts", `ibm-plex-sans-latin-${w}-normal.woff2`)}`;
const words = "يا أمي هذا رقمي الجديد، جوالي خرب. أحتاج ثلاثة آلاف ريال ضروري، حوليها لي الحين ولا تقولين لأحد".split(" ");

const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>
@font-face{font-family:A;src:url(${font(400)})}@font-face{font-family:A;font-weight:600;src:url(${font(600)})}
@font-face{font-family:L;src:url(${latin(400)})}@font-face{font-family:L;font-weight:600;src:url(${latin(600)})}
*{box-sizing:border-box;margin:0}body{width:1280px;height:720px;overflow:hidden;font-family:A,L,sans-serif;color:#fff;
background:radial-gradient(120% 90% at 50% 30%,#0b4a5e 0%,#073344 45%,#041c28 100%)}
.top{position:absolute;inset:28px 40px auto 40px;display:flex;justify-content:space-between;align-items:center;font-size:24px}
.pill{background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.18);border-radius:999px;padding:8px 18px}
.dot{display:inline-block;width:12px;height:12px;border-radius:50%;background:#ff5d5d;margin-inline-end:10px}
.av{position:absolute;left:50%;top:150px;width:300px;height:300px;margin-left:-150px;border-radius:50%;
background:linear-gradient(160deg,#12dcb2,#0a7f6a);display:grid;place-items:center}
.ring{position:absolute;left:50%;top:150px;width:300px;height:300px;margin-left:-150px;border-radius:50%;border:6px solid #a8f4e4}
.sub{position:absolute;bottom:92px;left:80px;right:80px;text-align:center;font-size:34px;font-weight:600;line-height:1.5;
text-shadow:0 2px 8px rgba(0,0,0,.4)}
.note{position:absolute;bottom:26px;left:0;right:0;text-align:center;font-size:18px;color:#a8f4e4;opacity:.85}
.bars{position:absolute;top:470px;left:50%;transform:translateX(-50%);display:flex;gap:7px;align-items:center;height:60px}
.bars i{display:block;width:9px;border-radius:5px;background:#a8f4e4}
</style></head><body>
<div class="top"><span class="pill"><span class="dot"></span>رسالة فيديو</span><span class="pill" dir="ltr">+966 5X XXX XXXX · رقم غير محفوظ</span></div>
<div class="ring" id="ring"></div>
<div class="av"><svg width="190" height="190" viewBox="0 0 100 100" aria-hidden="true">
<circle cx="50" cy="36" r="18" fill="#041c28" opacity=".85"/><path d="M14 92c4-20 18-30 36-30s32 10 36 30z" fill="#041c28" opacity=".85"/></svg></div>
<div class="bars" id="bars"></div>
<div class="sub" id="sub"></div>
<div class="note">مقطع اختبار مُنشأ بالحاسب لأغراض التقييم — صوت اصطناعي ولا يمثّل شخصًا حقيقيًا</div>
<script>
const W=${JSON.stringify(words)};
window.setFrame=(i,n,e)=>{
  const k=Math.min(W.length,Math.max(1,Math.ceil((i+1)/n*W.length*1.08)));
  document.getElementById('sub').textContent=W.slice(0,k).join(' ');
  const r=document.getElementById('ring'); r.style.transform='scale('+(1+e*0.18)+')'; r.style.opacity=0.35+e*0.65;
  const b=document.getElementById('bars'); b.innerHTML='';
  for(let j=0;j<15;j++){const h=8+Math.abs(Math.sin(i*0.7+j*0.9))*52*e+4;const el=document.createElement('i');el.style.height=h+'px';b.appendChild(el);}
};
</script></body></html>`;

rmSync(FRAMES, { recursive: true, force: true });
mkdirSync(FRAMES, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
await page.setContent(html, { waitUntil: "load" });
await page.evaluate(() => document.fonts.ready);
for (let i = 0; i < env.frames; i++) {
  await page.evaluate(([i, n, e]) => window.setFrame(i, n, e), [i, env.frames, env.envelope[i] ?? 0]);
  await page.screenshot({ path: path.join(FRAMES, `f${String(i).padStart(4, "0")}.png`) });
}
await browser.close();
execFileSync("ffmpeg", ["-v", "error", "-y", "-framerate", String(env.fps), "-i", path.join(FRAMES, "f%04d.png"),
  "-i", path.join(C, "assets/data/voice_sample_mm018.ogg"), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "medium",
  "-crf", "20", "-c:a", "aac", "-b:a", "128k", "-shortest", "-movflags", "+faststart", path.join(OUT, "test_video.mp4")]);
console.log("wrote", path.join(OUT, "test_video.mp4"));
