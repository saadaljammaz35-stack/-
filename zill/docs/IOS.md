# تطبيق ظِلّ على iPhone · ZILL iOS app

## ما هو؟

نسخة iOS من ظِلّ هي الواجهة نفسها داخل غلاف تطبيق (Capacitor). الفرق الأساسي:

- **يفتح على البيانات الحقيقية** (مقتطف OpenStreetMap جنوب المسجد الحرام، نطاق دراسة صغير غير متحقق منه ميدانيًا)،
  مع شريط يوضح ذلك. يمكن التبديل إلى الحي التجريبي من الصفحة الرئيسية أو الإعدادات.
- **لا يوجد خادم.** محركات الشمس والظلال والتوجيه والتعرض، ولوحة ZILL Control، ومختبر الأبحاث تعمل كلها
  **داخل الجوال** في Web Worker. ومجموعتا البيانات (الحي التجريبي ومقتطف OpenStreetMap) مضمّنتان في التطبيق.
- **يعمل دون إنترنت:** تخطيط المسارات ومقارنتها، والخطوات، والظلال وطبقات البيانات المحلية على الخريطة، والخدمات،
  ولوحة التحكم، والمختبر وتصدير CSV/JSON.
- **يحتاج إنترنت:** صور الخريطة الأساسية (OpenFreeMap)، وبدونها تظهر طبقات ظِلّ فوق خلفية بسيطة؛ والطقس
  (Open-Meteo) يُطلب من الجوال مباشرة، ودون اتصال يظهر «غير متاح».
- **الموقع:** يُطلب الإذن عند الحاجة فقط، ويُستخدم على الجهاز لترتيب الخدمات وعرض موقعك، ولا يُرسل إلى أي خادم
  ولا يُخزَّن.
- **التصميم:** بأسلوب iOS الحالي: خط النظام (San Francisco)، وعنوان كبير لكل صفحة، وبطاقات مجمّعة، وشريط تبويب
  زجاجي عائم، وأزرار كبسولية ومفاتيح iOS. هو محاكاة بتقنيات الويب (تمويه CSS) وليس مادة Liquid Glass الأصلية في
  iOS، ويتبع إعدادات «تقليل الشفافية» و«زيادة التباين» و«تقليل الحركة».
- **تبويب «الخريطة»:** خريطة نظيفة فيها الأماكن (الفنادق والأبواب في البيانات الحقيقية) ونقاط الخدمات فقط، كل منها
  دبوس باسمه ونوعه. اضغط الدبوس لتظهر بطاقة: الاسم، والنوع، وحالة الخدمة كما في البيانات (غالبًا «غير معروفة»)، والمصدر،
  وزرّا «ابدأ من هنا» و«اذهب إلى هنا» (حسب ما يسمح به نوع المكان). خريطة التعرض للشمس والظلال صارت «خريطة الظل» في
  القائمة (•••). بدون إنترنت تظهر الدبابيس فوق مباني منطقة البيانات بدل الخريطة الأساسية.
- **ZILL Control على الجوال:** ما تُدخله (إغلاقات، حالة خدمات) يُحفظ **على هذا الجوال فقط** ويؤثر في مساراته فقط.
  لا توجد مزامنة مع أجهزة أخرى ولا حسابات مشغّلين؛ هي للعرض والتجربة. حذف التطبيق يحذفها.

## من أين أحصل على الملف؟

ملف IPA يُبنى تلقائيًا على GitHub Actions (جهاز macOS مجاني للمستودعات العامة) عند كل تحديث لمجلد `zill/`:

1. افتح المستودع على GitHub، ثم تبويب **Actions**، ثم سير العمل **ZILL iOS (unsigned IPA)**.
2. افتح آخر تشغيل ناجح (علامة ✓ خضراء).
3. في أسفل الصفحة، قسم **Artifacts**، نزّل **ZILL-ios-unsigned-ipa** (يلزم تسجيل الدخول إلى GitHub).
4. فك الضغط: ستجد `ZILL-unsigned.ipa` وبصمته `ZILL-unsigned.ipa.sha256`.

يُحتفظ بالملف 30 يومًا. يمكن إعادة البناء يدويًا من زر **Run workflow** في الصفحة نفسها.

## لماذا «غير موقّع»؟

iOS لا يثبّت إلا تطبيقًا موقّعًا بشهادة من Apple. لم نضع في المستودع أي حساب أو شهادة أو سر. أنت توقّعه عند
التثبيت بحساب Apple ID الخاص بك (المجاني يكفي) عبر أداة على حاسوبك.

## التثبيت بحساب Apple ID مجاني

### الطريقة 1: Sideloadly (Windows أو macOS)

1. على Windows ثبّت **iTunes** و**iCloud** من موقع Apple (وليس من متجر Microsoft)، ثم ثبّت Sideloadly من موقعه
   الرسمي. على macOS يكفي Sideloadly.
2. صِل الـiPhone بالحاسوب بكابل، واضغط «ثق بهذا الحاسوب» على الجوال.
3. اسحب `ZILL-unsigned.ipa` إلى نافذة Sideloadly، واكتب بريد Apple ID، ثم **Start**، وأدخل كلمة المرور عند الطلب.
4. على الجوال: **الإعدادات ← عام ← إدارة الأجهزة والشبكات الافتراضية (VPN)** ← اختر حسابك ← **ثق**.
5. iOS 16 أو أحدث: **الإعدادات ← الخصوصية والأمن ← وضع المطوّر** ← شغّله، وأعد تشغيل الجوال ووافق.
6. افتح تطبيق **ظِلّ** من الشاشة الرئيسية.

إذا رفض التوقيع بسبب المعرّف `app.zill.research`، فغيّره من خيارات Sideloadly المتقدمة (تغيير Bundle ID).

### الطريقة 2: AltStore

ثبّت AltServer على الحاسوب وAltStore على الجوال (حسب تعليمات موقع AltStore)، ثم من AltStore: **My Apps ← +**
واختر الملف. يجدّد AltStore التوقيع تلقائيًا عبر الشبكة نفسها ما دام AltServer يعمل.

### حدود الحساب المجاني (من Apple، وليست من ظِلّ)

- ينتهي التثبيت بعد **7 أيام**؛ أعد التوقيع من الأداة نفسها (لا تُفقد البيانات إذا لم تحذف التطبيق).
- حتى 3 تطبيقات مثبّتة بهذه الطريقة في الوقت نفسه.
- الاشتراك المدفوع في برنامج مطوري Apple (تثبيت لمدة سنة، أو TestFlight) **غير مطلوب ولم يُستخدم**.

## ما الذي تحقّقنا منه، وما الذي لم نتحقق منه؟

| البند | الحالة |
|---|---|
| المحركات على الجهاز تعطي نفس إجابات الخادم (جلسة من 27 طلبًا، مع الأخطاء) | مُختبر آليًا (Vitest) |
| واجهة التطبيق دون خادم ودون إنترنت (16 سيناريو) | مُختبر آليًا في Chromium بمقاس iPhone وiPad |
| تشغيل التطبيق في محاكي iOS (الرئيسية وحالة النظام) وبدء المحركات داخله | ناجح على GitHub Actions |
| صفحة الخريطة في محاكي iOS | تعذّر: جهاز الاختبار الافتراضي لا يوفّر Metal للمحاكي فتتوقف عملية الرسم (تقارير الأعطال في `TEST_LOG.md`). الخريطة ناجحة في WebKit |
| السيناريوهات نفسها في WebKit (محرك متصفح iOS) | 8 من 8 ناجحة على GitHub Actions |
| بناء ملف IPA على macOS | ناجح (Xcode 26.6) |
| التثبيت والتشغيل على **iPhone حقيقي** | **لم يُختبر** (لا يتوفر لدينا جهاز) |

---

## English summary

- **What:** the same ZILL interface in a Capacitor iOS shell. The app opens on the real OpenStreetMap study area
  (the web build opens on the demo district); the demo district is one tap away. The engines, ZILL Control and the Research Lab run
  **inside the app** in a Web Worker; both datasets are bundled. There is no server. Works offline except basemap
  tiles (OpenFreeMap) and weather (Open-Meteo, requested from the phone directly; «غير متاح» when offline).
  Location is used on the device only. ZILL Control changes are stored on this phone only and affect only its
  routes (no sync, no operator accounts). The Map tab is a plain map of the dataset's places and service points as
  named pins (tap → card with type, status from the data, source, and start/go actions); the sun-exposure map
  moved to «خريطة الظل» in the menu. The look follows current iOS conventions (system font, large titles,
  grouped cards, a floating translucent tab bar, capsule buttons, iOS switches); it is a web approximation (CSS
  blur), not the native Liquid Glass material, and it honours Reduce Transparency, Increase Contrast and Reduce
  Motion.
- **Get the IPA:** GitHub → Actions → *ZILL iOS (unsigned IPA)* → latest green run → Artifacts →
  `ZILL-ios-unsigned-ipa` (GitHub sign-in required; kept 30 days; *Run workflow* rebuilds it).
- **Why unsigned:** iOS installs only signed apps. No Apple account, certificate or secret is in the repository;
  you sign at install time with your own Apple ID.
- **Install (free Apple ID):** Sideloadly (Windows/macOS) or AltStore. Then trust the developer profile
  (Settings → General → VPN & Device Management) and, on iOS 16+, turn on Developer Mode. A free Apple ID install
  expires after 7 days (re-sign to renew); at most 3 such apps at once. A paid Apple Developer membership is not
  needed and was not used.
- **Verified:** on-device API parity with the server (Vitest); 18 offline/no-server UI scenarios (Chromium at iPhone
  and iPad sizes); on GitHub's macOS runners, the IPA build, a launch in the iOS Simulator with the app log checked
  for the on-device API start-up, and the same UI scenarios in WebKit (results in `TEST_LOG.md`).
  **Not verified: installation and use on a real iPhone.**

## Build it yourself (macOS with Xcode)

```bash
cd zill
npm ci
npm run ios:sync          # static export + API worker → ios/App/App/public
npm run ios:open          # opens Xcode; choose your team under Signing & Capabilities, then Run
```

Without Xcode, `npm run build:device && npm run serve:device` serves the app's files on
`http://127.0.0.1:3220` exactly as the iOS shell serves them (no server API), for testing in a browser.

### How it fits together

| Piece | File |
|---|---|
| Endpoint table shared by server and app | `lib/core/endpoints.ts` |
| On-device runtime (datasets, Control state in `localStorage`) | `lib/device/runtime.ts`, `lib/device/datasets.ts` |
| API Web Worker (bundled by esbuild) | `lib/device/api.worker.ts` → `out/device/zill-api-worker.js` |
| `fetch('/api/…')` → worker, with on-page fallback | `lib/device/transport.ts`, `lib/client/api-transport.ts` |
| Static export settings and CSP | `next.config.ts` (`ZILL_TARGET=device`) |
| Build and checks | `scripts/build-device.mjs` |
| iOS shell | `capacitor.config.ts`, `ios/` |
| CI build (IPA, Simulator, WebKit) | `.github/workflows/zill-ios.yml` (repository root) |
