# outreach — بدل الـ Cold Calling

أداة تبحث عن شركات ومحلات محلية في Google Maps مواقعها قديمة أو سيئة، وتبني لكل
واحدة منها **موقعاً جديداً كاملاً من معلوماتها الحقيقية**، وترفعه على رابط معاينة،
ثم ترسل الرابط لصاحب النشاط عبر **نموذج "اتصل بنا" في موقعه الحالي**. صاحب الشركة
يرى رسالة عادية في بريده، وعندما يفتح الرابط يجد موقعه بتصميم جديد.

```
find ─▶ audit ─▶ extract ─▶ build ─▶ deploy ─▶ review ─▶ approve ─▶ send
Google    هل الموقع   نصوصه وصوره   تصميم     رابط      لقطات قبل/   أنت      نموذج
Maps      قديم؟       وألوانه       جديد      Vercel    بعد          توافق     التواصل
```

## التثبيت

يحتاج Node.js 22.18 أو أحدث.

```bash
cd tools/outreach
npm install
npx playwright install chromium   # المتصفح الذي يعبّئ نماذج التواصل
cp .env.example .env              # ثم عبّئ القيم (الشرح تحت)
```

## المفاتيح

| المتغير               | لماذا                                                  | من أين                                                                                                                                                          |
| --------------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SENDER_*`            | اسمك وجهة تواصلك داخل الرسالة. **إلزامي قبل الإرسال.** | —                                                                                                                                                               |
| `GOOGLE_MAPS_API_KEY` | البحث عن الشركات                                       | [Google Cloud Console](https://console.cloud.google.com/) ← فعّل **Places API (New)** ← Credentials ← Create API key. يحتاج حساب فوترة، وفيه استخدام مجاني شهري. |
| `VERCEL_TOKEN`        | رفع كل تصميم على رابط مثل `name-preview.vercel.app`    | [vercel.com/account/tokens](https://vercel.com/account/tokens)                                                                                                  |
| Claude (اختياري)      | تصميم مخصص لكل نشاط بدل القالب الجاهز                  | نفّذ `ant auth login` (بدون مفتاح)، أو ضع `ANTHROPIC_API_KEY` من [console.anthropic.com](https://console.anthropic.com/)                                         |

بدون Claude تستخدم الأداة قالباً جاهزاً حديثاً (عربي RTL أو إنجليزي) يُبنى من بيانات
النشاط. مع Claude (`claude-opus-5-5`) يُصمَّم كل موقع على حدة؛ التكلفة تقريباً بين
0.3 و0.6 دولار للموقع، وتقل مع `OUTREACH_CLAUDE_EFFORT=medium`.

## الاستخدام

```bash
# 1) كل المراحل مرة واحدة: بحث ← فحص ← استخراج ← بناء ← رفع ← صفحة مراجعة
npm run outreach -- run "عيادات أسنان في الرياض" --limit 20

# 2) افتح output/review.html: لقطة الموقع القديم بجانب الجديد (كمبيوتر وجوال)،
#    سبب اختيار كل موقع، ونص الرسالة بالضبط. ثم وافق أو ارفض:
npm run outreach -- approve <id> <id> ...     # أو approve --all
npm run outreach -- reject <id>

# 3) تجربة بدون إرسال: يعبّئ النماذج ويصوّرها فقط
npm run outreach -- send

# 4) الإرسال الفعلي
npm run outreach -- send --confirm
```

كل مرحلة تعمل لوحدها أيضاً (`find`، `audit`، `extract`، `build`، `deploy`، `review`)،
وتقبل معرّفات محددة: `npm run outreach -- build smile-clinic --engine claude`.

| أمر                          | وظيفته                                                  |
| ---------------------------- | ------------------------------------------------------- |
| `status`                     | عدد العملاء في كل مرحلة وقائمة بهم                      |
| `show <id>` / `message <id>` | السجل الكامل / نص الرسالة التي ستُرسل                    |
| `add <url> --name ...`       | إضافة نشاط يدوياً بدون Google Maps                       |
| `set-url <id> <url>`         | رفعت المعاينة بنفسك (Netlify وغيره)؟ سجّل رابطها         |
| `optout <domain>`            | لا تتواصل معهم أبداً (يُحفظ في `data/do-not-contact.txt`) |
| `export`                     | ملف CSV بكل العملاء                                     |
| `serve`                      | يعرض `output/` على `localhost:4321`                     |

> **في جلسات Claude Code السحابية:** الـ `fetch` في Node ما يمر على بروكسي الجلسة تلقائياً، فشغّل النشر كذا عشان يوصل مفتاح Vercel المحفوظ في إعدادات البيئة: `NODE_USE_ENV_PROXY=1 npm run outreach -- deploy`

## ما الذي يحدث في كل مرحلة

- **find**: Google Places API الرسمي (وليس سحب صفحات Google Maps). يحفظ الاسم،
  الهاتف، العنوان، الساعات، التقييم وأفضل المراجعات. المحلات بدون موقع تُحفظ
  بحالة `no_website` (للتواصل الهاتفي، أو ابنِ لها موقعاً بـ `build --include-no-website`).
- **audit**: يعطي كل موقع درجة من 0 إلى 100 (كلما زادت كان أقدم): لا يناسب الجوال،
  بدون HTTPS، حقوق نشر قديمة، جداول و`<font>`، Flash، jQuery قديم، بطء... المواقع
  الجيدة (أقل من `AUDIT_THRESHOLD`) تُتجاوز. والموقع المعطّل أو المعروض للبيع
  يُبنى له تصميم من بيانات Google مباشرة.
- **extract**: يقرأ الصفحة الرئيسية وصفحات "من نحن/خدماتنا/اتصل بنا" (ويحترم
  `robots.txt`): النصوص، الخدمات، الصور، الشعار، لون الهوية، الإيميل، الواتساب،
  ونموذج التواصل.
- **build**: ينسخ صورهم داخل المعاينة (بدون روابط مباشرة لموقعهم)، ويضيف في كل صفحة
  شريطاً واضحاً: _"تصميم مقترح لـ ... — معاينة فقط، وليس الموقع الرسمي"_، ويمنع
  أرشفتها في محركات البحث، ولا يضع فيها أي نموذج يجمع بيانات الزوار.
- **send**: يفتح نموذج التواصل في متصفح حقيقي، ويعبّئ الحقول الظاهرة فقط (لا يلمس
  حقول الـ honeypot المخفية)، ويختار "استفسار عام" من القوائم، ويؤشّر على مربع
  الموافقة الإلزامي فقط. يتحقق من ظهور رسالة نجاح ويحفظ لقطة قبل الإرسال وبعده.

## حدود مقصودة

هذه الضوابط تحمي سمعتك ورقمك ودومينك، ولا يوجد خيار لتعطيلها:

- **لا يتجاوز أي CAPTCHA.** النموذج المحمي، أو الذي فيه حقل إلزامي لا يعرف ما
  يكتب فيه، أو الموقع بدون نموذج: يتحول إلى `needs_manual`، والرسالة جاهزة للنسخ
  في `output/manual/<id>.txt` مع الإيميل والهاتف.
- **لا يُرسل شيء قبل موافقتك**: `approve` ثم `send --confirm`.
- **حد يومي** (`DAILY_SEND_LIMIT`، الافتراضي 25) **وفاصل عشوائي** بين كل رسالة
  وأخرى. ولا يُرسل للنشاط نفسه مرتين.
- **كل رسالة تقول من أنت وتتضمن طريقة لإيقاف التواصل.** من يرد بـ "لا" أضفه بـ
  `optout`.
- **قوانين الرسائل التسويقية تختلف من بلد لآخر.** التواصل مع جهة تجارية عبر نموذج
  موقعها برسالة شخصية صادقة مقبول عموماً، لكن راجع الأنظمة في البلد الذي تراسله
  (في السعودية: نظام حماية البيانات الشخصية وضوابط الرسائل الاقتحامية، وفي أوروبا
  وبريطانيا: GDPR/PECR).

## الملفات

```
src/find.ts        Google Places
src/audit.ts       تقييم الموقع القديم
src/extract.ts     استخراج المحتوى والنموذج
src/site/         القالب، تصميم Claude، والملف النهائي
src/deploy.ts      Vercel
src/send.ts        تعبئة نموذج التواصل (Playwright)
src/review.ts      صفحة المراجعة
templates/         نص الرسالة بالعربي والإنجليزي، عدّله كما تريد
data/leads.json    قاعدة البيانات (JSON عادي)
output/            المواقع، اللقطات، صفحة المراجعة، رسائل الإرسال اليدوي
```

`npm test` يشغّل الاختبارات، ومنها اختبار كامل على موقع قديم وهمي محلي: فحص ←
استخراج ← بناء ← تعبئة النموذج وإرساله، مع التأكد أن الـ honeypot بقي فارغاً
وأن نموذج reCAPTCHA تحوّل للإرسال اليدوي.

## مع Claude Code

في هذا المستودع مهارة `/outreach`. اكتب مثلاً `/outreach مطاعم في جدة` وسيشغّل
Claude المراحل، ويراجع لقطات التصاميم بنفسه، ويعرضها عليك قبل أي إرسال.

---

**English summary.** Finds local businesses with outdated websites (Google Places
API), scores each site, extracts its real content, builds a modern redesign
(Claude or the built-in template; Arabic RTL supported), deploys it to Vercel,
and delivers the link through the business's own contact form with Playwright.
It never sends before you approve and pass `--confirm`. It never touches a
CAPTCHA (those leads go to a manual queue) or fills a honeypot field. It caps
daily sends and honours a do-not-contact list. Setup: `npm install`,
`npx playwright install chromium`, `cp .env.example .env`, then
`npm run outreach -- run "dentists in Riyadh"`.
