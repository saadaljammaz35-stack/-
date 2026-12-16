# التشغيل والنشر

> **لا يوجد نشر للعامة.** النشر يحتاج إذن المؤسس صراحة، وأي خدمة مدفوعة تحتاج موافقته.

## التشغيل المحلي

المتطلبات: Node 22+، pnpm 10، PostgreSQL 16.

```bash
cd tasanad
pnpm install
pnpm db:setup                       # الأدوار الثلاثة + القاعدتان + .env بأسرار عشوائية
pnpm db:migrate                     # tasanad
node infrastructure/scripts/migrate.mjs --test   # tasanad_test
pnpm build:packages
pnpm --filter @tasanad/api run build
node apps/api/dist/scripts/seed.js --demo        # بيانات التجربة (مقهى سهم + صالون + متجر) — تُطبع كلمات المرور مرة واحدة
node apps/api/dist/scripts/create-founder.js --email <بريد> --phone +9665XXXXXXXX --name "<الاسم>"
pnpm --filter @tasanad/api run start             # http://localhost:4000/api/health
pnpm --filter @tasanad/api run worker            # المهام الخلفية (دورة الحياة كل ٥ دقائق، ومراقبة الكاميرات كل دقيقة)
```

صندوق رسائل التطوير (رموز التحقق): `http://localhost:4000/api/dev/outbox` أو صفحة `/dev/outbox` في الواجهة.

### الواجهة (Next.js)

```bash
pnpm --filter @tasanad/web run dev               # http://localhost:3000 (تطوير)
# أو للإنتاج المحلي:
pnpm --filter @tasanad/web run build && pnpm --filter @tasanad/web run start
```

- الواجهة تمرر `/api/*` إلى الخادم عبر `API_ORIGIN` (الافتراضي `http://127.0.0.1:4000`). **القيمة تُقرأ وقت البناء** (`next build`) وتُثبت في ملف المسارات، فغيّرها قبل البناء لا بعده.
- `WEB_ORIGIN` في الخادم يجب أن يطابق عنوان الواجهة الفعلي (روابط الدفع والعودة).
- شاشات المطبخ والاستلام: افتح `/device` على الجهاز وأدخل رمز الربط من «الأجهزة» في لوحة التاجر.

### خدمة تحليل الكاميرات (`apps/vision`)

عملية منفصلة تشتغل على جهاز يوصل لبث الكاميرا. **ما فيه تشغيل سحابي لها بعد** (ينتظر قرار المؤسس في `CAMERA_FEASIBILITY.md`).

```bash
pnpm build:packages && pnpm build:vision
# ١) من «الكاميرات» في لوحة التاجر: «إضافة كاميرا» ← رمز ربط (٣٠ دقيقة، مرة وحدة)
node apps/vision/dist/main.js pair --api http://localhost:4000/api --code XXXX-XXXX   # يطبع JSON فيه token مرة واحدة
# ٢) الرمز يُعطى للخدمة في متغير بيئة، لا في سطر الأوامر
export CAMERA_TOKEN=<الرمز>
node apps/vision/dist/main.js run --api http://localhost:4000/api --source synthetic          # مشهد اصطناعي (تجريبي)
node apps/vision/dist/main.js run --api https://<الخادم>/api --input rtsp://user:pass@<ip>/stream2   # بث حقيقي (يحتاج ffmpeg)
```

- خارج الجهاز المحلي لازم `https` (الرمز يُرسل مع كل طلب).
- مقطع اختباري عبر `--input` يُعلن `--declare synthetic` حتى ما يختلط بأرقام حقيقية، والخادم يرفض الاصطناعي في الإنتاج.
- الأفضل البث الفرعي للكاميرا (٣٦٠p بخمس إطارات): أرخص بكثير في فك الترميز والنقل (انظر `CAMERA_FEASIBILITY.md`).
- `bench --decode` و`bench --accuracy` لإعادة قياس التكلفة والدقة.

## متغيرات البيئة

انظر `.env.example`. لا قيمة سرية في Git. في الإنتاج يرفض الخادم البدء إذا:
- مزود الدفع = MOCK.
- `DEV_OUTBOX_ENABLED=true`.
- أي سر (`SESSION_SECRET`, `OTP_PEPPER`, `DEVICE_TOKEN_PEPPER`) أقصر من ٣٢ حرفًا أو قيمته الافتراضية.
- `TRUST_PROXY_HOPS` ليس عددًا صحيحًا بين ٠ و٥.

**`TRUST_PROXY_HOPS`** = عدد الوكلاء العكسيين بين الإنترنت والخادم (الافتراضي ١ في الإنتاج). مثال: موازن تحميل ← خادم الواجهة (يمرر `/api`) ← الخادم = ٢. قيمة أقل من الحقيقة تجعل كل العملاء يظهرون بعنوان الوكيل فتُقفل حدود المحاولات الجميع؛ وقيمة أعلى تسمح بتزوير العنوان. تأكد منها بطلب تجريبي قبل الإطلاق.

## خيار النشر المقترح بأقل تكلفة (يحتاج موافقة)

| المكون | الخيار | التكلفة المتوقعة |
|---|---|---|
| قاعدة البيانات | Supabase (الخطة المجانية للتجربة) | ٠ — مع قيود الحجم والإيقاف عند عدم النشاط |
| الخادم | مثيل واحد صغير (Render / Fly / Railway الخطة المجانية أو الأرخص) | ٠ – ٢٠ ريال شهريًا |
| الواجهة | Vercel الخطة المجانية | ٠ |
| النطاق | حسب المسجّل | ~٥٠ – ١٠٠ ريال سنويًا |

التفاصيل في `COSTS.md`. على Supabase: الأدوار الثلاثة تُنشأ بنفس `db-setup.sh` عبر `PSQL_ADMIN`، والترحيلات تُطبق بدور المالك.

## النسخ الاحتياطي

```bash
pnpm db:backup                       # backups/… (مجلد بصلاحية 700، الملف 600 + بصمة sha256)
pnpm db:restore-verify backups/<file>.dump --compare tasanad
```

يحتاج صلاحية مشرف على PostgreSQL (`PG_ADMIN_URL` أو `runuser -u postgres`). المقترح للإنتاج: نسخة يومية تُحفظ خارج الخادم (تخزين مشفر)، واستعادة تجريبية أسبوعية بنفس السكربت، والاحتفاظ ٣٠ يومًا.

## قبل أي إطلاق

- [ ] موافقة المؤسس على النشر ومزود الاستضافة.
- [ ] بوابة دفع حقيقية متعاقد عليها ومختبرة في بيئتها التجريبية.
- [ ] مزود SMS.
- [ ] التحقق الثنائي لفريق تسنّد.
- [ ] نسخ احتياطي مجدول + استعادة تجريبية ناجحة.
- [ ] مراجعة أمنية خارجية.
- [ ] ضبط `TRUST_PROXY_HOPS` حسب بنية النشر والتحقق منه.
- [ ] سياسة أمان المحتوى (CSP) للواجهة.
- [ ] Service Worker حتى يفتح الكاشير بدون إنترنت من الصفر.
- [ ] السياسات: الخصوصية، الشروط، الاحتفاظ والحذف.
