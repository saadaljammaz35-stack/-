// Drives the REAL BAYYINAH web app (API + worker + `next start` must be running) to:
//  1. register a demo account, run real analyses (text, link, voice, video, image),
//  2. pair two accounts in the Trust Circle and send a verification request,
//  3. capture desktop (1600x1000 @2x) and phone (390x844 @3x) screenshots in Arabic,
//  4. save the engines' actual JSON results for the posters (assets/data/*_evidence.json).
//
//   node competition/misbar2027/scripts/capture_app.mjs
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../..");
const C = path.join(ROOT, "competition/misbar2027");
const SHOTS = path.join(C, "assets/app");
const DATA = path.join(C, "assets/data");
const BASE = process.env.BAYYINAH_WEB_URL ?? "http://127.0.0.1:3000";
const PW = "Truth-Before-Trust-2026";
const CONSENT = "أوافق على معالجة هذا المحتوى للتحليل فقط";
mkdirSync(SHOTS, { recursive: true });
mkdirSync(DATA, { recursive: true });
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function register(page, name) {
  const email = `misbar-${Date.now()}-${Math.random().toString(16).slice(2, 6)}@example.com`;
  await page.goto(`${BASE}/ar/register`);
  await page.locator("#display_name").fill(name);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(PW);
  for (const cb of await page.locator('input[type="checkbox"]').all()) {
    const label = await cb.evaluate((el) => el.labels?.[0]?.textContent ?? "");
    if (!/18/.test(label)) await cb.check();
  }
  await page.locator('form button[type="submit"]').click();
  await page.waitForURL(/\/ar\/app$/);
  return email;
}

async function waitDone(page, id, timeoutMs = 900_000) {
  const t0 = Date.now();
  for (;;) {
    const r = await page.request.get(`${BASE}/api/v1/analyses/${id}`);
    const a = await r.json();
    if (["completed", "failed", "cancelled"].includes(a.status)) return a;
    if (Date.now() - t0 > timeoutMs) throw new Error(`timeout waiting for ${id}`);
    await page.waitForTimeout(3000);
  }
}

async function scan(page, kind, { text, file, title }) {
  await page.goto(`${BASE}/ar/app/scan/${kind}`);
  if (text !== undefined) await page.locator(kind === "link" ? "#scan-link" : "#scan-text").fill(text);
  if (file) await page.locator('input[type="file"]').setInputFiles(file);
  if (title) await page.locator("#scan-title").fill(title);
  await page.getByLabel(CONSENT, { exact: false }).check();
  await page.getByRole("button", { name: "ابدأ التحليل" }).click();
  await page.waitForURL(/\/ar\/app\/analyses\/[0-9a-f-]{36}$/, { timeout: 180_000 });
  const id = page.url().split("/").pop();
  log(kind, "started", id);
  const a = await waitDone(page, id);
  log(kind, a.status, a.risk_level);
  await page.reload();
  await page.waitForTimeout(2500);
  return id;
}

async function saveEvidence(page, id, name) {
  const ev = await (await page.request.get(`${BASE}/api/v1/analyses/${id}/evidence`)).json();
  const a = await (await page.request.get(`${BASE}/api/v1/analyses/${id}`)).json();
  writeFileSync(path.join(DATA, `${name}_evidence.json`), JSON.stringify({ analysis: a, evidence: ev }, null, 1));
  return ev;
}

const shot = (page, name, full = false) => page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: full });

const browser = await chromium.launch();
const desk = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2, colorScheme: "light", locale: "ar-SA" });
const page = await desk.newPage();
await register(page, "مستخدم تجريبي");
log("registered demo user");

// ── real analyses ──
const textId = await scan(page, "text", {
  title: "رسالة نصية مشبوهة",
  text: "عميلنا العزيز، معك موظف من البنك. سيتم إيقاف حسابك خلال ساعة، أرسل لي رمز التحقق اللي وصلك الآن ولا تشاركه مع أحد",
});
await shot(page, "desktop_text_result");
await shot(page, "desktop_text_result_full", true);
await saveEvidence(page, textId, "text");

const linkId = await scan(page, "link", { title: "رابط مشبوه", text: "https://secure-account-verify.top/login?session=update" });
await saveEvidence(page, linkId, "link");

const voiceId = await scan(page, "audio", { title: "رسالة صوتية تطلب تحويلًا", file: path.join(DATA, "voice_sample_mm018.ogg") });
await shot(page, "desktop_voice_result");
await shot(page, "desktop_voice_result_full", true);
await saveEvidence(page, voiceId, "voice");

const videoId = await scan(page, "video", { title: "مقطع فيديو اختباري", file: path.join(ROOT, "var/misbar/test_video.mp4") });
await shot(page, "desktop_video_result");
await shot(page, "desktop_video_result_full", true);
const vev = await saveEvidence(page, videoId, "video");
// frame thumbnails produced by the vision engine (artifacts)
for (const r of vev.results ?? []) {
  for (const name of Object.keys(r.result?.artifacts ?? {}).concat(r.result?.artifact_names ?? [])) {
    const res = await page.request.get(`${BASE}/api/v1/analyses/${videoId}/artifacts/${r.id}/${name}`);
    if (res.ok()) writeFileSync(path.join(SHOTS, `video_artifact_${name}`), await res.body());
  }
}

const imageId = await scan(page, "image", { title: "إطار من مقطع الاختبار", file: path.join(ROOT, "var/misbar/test_frame.png") });
await shot(page, "desktop_image_result_full", true);
await saveEvidence(page, imageId, "image");

// ── app pages ──
for (const [p, n] of [["/ar/app", "desktop_dashboard"], ["/ar/app/scan", "desktop_scan"], ["/ar/app/analyses", "desktop_history"], ["/ar/app/engines", "desktop_engines"]]) {
  await page.goto(`${BASE}${p}`);
  await page.waitForTimeout(2500);
  await shot(page, n);
}

// ── Trust Circle: owner (this account) + a trusted contact ──
const contactCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, colorScheme: "light", locale: "ar-SA" });
const contact = await contactCtx.newPage();
await register(contact, "أخي محمد");
await page.goto(`${BASE}/ar/app/trust`);
await page.locator("#label").fill("أخي محمد");
await page.getByRole("button", { name: "إنشاء رمز دعوة" }).click();
await page.waitForTimeout(1500);
const invite = (await page.locator("code").first().textContent()).trim();
await contact.goto(`${BASE}/ar/app/trust`);
await contact.locator("#code").fill(invite);
await contact.getByRole("button", { name: "قبول الدعوة" }).click();
await contact.waitForTimeout(1500);
await page.reload();
await page.locator("#summary").fill("وصلتني رسالة صوتية باسمك تطلب تحويل ثلاثة آلاف ريال");
await page.getByRole("button", { name: "إرسال طلب التحقق" }).click();
await page.waitForTimeout(2000);
await contact.reload();
await contact.waitForTimeout(2000);
await contact.screenshot({ path: path.join(SHOTS, "mobile_trust_contact_code.png") });
await page.reload();
await page.waitForTimeout(2000);
await shot(page, "desktop_trust");

// ── phone views of the same account ──
const state = await desk.storageState();
const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, colorScheme: "light", locale: "ar-SA", storageState: state });
const phone = await phoneCtx.newPage();
for (const [p, n] of [["/ar/app", "mobile_dashboard"], ["/ar/app/scan", "mobile_scan"], [`/ar/app/analyses/${voiceId}`, "mobile_voice_result"], [`/ar/app/analyses/${textId}`, "mobile_text_result"], ["/ar/app/analyses", "mobile_history"]]) {
  await phone.goto(`${BASE}${p}`);
  await phone.waitForTimeout(2500);
  await phone.screenshot({ path: path.join(SHOTS, `${n}.png`) });
}
writeFileSync(path.join(DATA, "capture_ids.json"), JSON.stringify({ textId, linkId, voiceId, videoId, imageId, captured_at: new Date().toISOString() }, null, 1));
await browser.close();
log("done");
