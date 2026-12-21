# تسنّد | TASANAD

**تجارتك لها سند.** — منصة سعودية سحابية لإدارة الأنشطة التجارية: نقطة البيع، الطلبات، المخزون والوصفات، الموردون والمشتريات والمصروفات، المحاسبة بالقيد المزدوج، الفوترة، التجهيز الكامل للتاجر، ولوحة المؤسس.

> المشروع قيد التطوير. الحالة الحقيقية لكل جزء في [`docs/PROJECT_STATUS.md`](docs/PROJECT_STATUS.md). المدفوعات تجريبية فقط ولا شيء منشور للعامة.

## ابدأ من هنا

| الملف | المحتوى |
|---|---|
| [`docs/PROJECT_STATUS.md`](docs/PROJECT_STATUS.md) | حالة كل وحدة وكل سيناريو اختبار |
| [`docs/NEXT_TASK.md`](docs/NEXT_TASK.md) | المهمة التالية بالتحديد |
| [`docs/MASTER_REQUIREMENTS.md`](docs/MASTER_REQUIREMENTS.md) | المتطلبات والقرارات المعتمدة |
| [`docs/TEST_RESULTS.md`](docs/TEST_RESULTS.md) | نتائج آخر تشغيل للاختبارات |
| [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) | التشغيل المحلي والنشر |
| [`docs/API.md`](docs/API.md) | كل مسارات الخادم |

## التشغيل السريع

المتطلبات: Node 22+، pnpm 10، PostgreSQL 16.

```bash
pnpm install
pnpm db:setup                                    # الأدوار والقواعد وملف .env بأسرار عشوائية
pnpm db:migrate && node infrastructure/scripts/migrate.mjs --test
pnpm build:packages && pnpm --filter @tasanad/api run build
node apps/api/dist/scripts/seed.js --demo        # مقهى سهم + صالون لمسة + متجر ركن
pnpm --filter @tasanad/api run start             # http://localhost:4000/api/health
```

## الاختبارات

```bash
pnpm test:domain     # منطق الأعمال
pnpm test:vision     # محرك تحليل الكاميرات وخدمة التحليل
pnpm test:api        # تكامل عبر HTTP على قاعدة PostgreSQL حقيقية
```

## الهيكل

```
apps/api            خادم NestJS
apps/web            واجهة Next.js (الموقع، التاجر، الكاشير، الشاشات، المتجر، الشريك، /os) واختبارات المتصفح
apps/vision         خدمة تحليل الكاميرات المنفصلة (tasanad-vision)
packages/domain     منطق الأعمال المشترك
packages/vision     محرك تحليل الكاميرات (أرقام فقط، بدون صور)
migrations          ترحيلات PostgreSQL
infrastructure      سكربتات الإعداد والترحيل والنسخ الاحتياطي
docs                التوثيق
references/brand    الشعار الرسمي
```

## أدلة

- **إضافة تاجر جديد:** يسجّل التاجر بنفسه من الموقع ويدفع، ثم يتابع فريق تسنّد الطلب من لوحة المؤسس (`/api/os/onboarding`) حتى التسليم. التفاصيل في `docs/ARCHITECTURE.md`.
- **إضافة نشاط جديد:** قالب جديد في `packages/domain/src/business-types.ts` (الوحدات، الأصناف، المنتجات التجريبية، الحقول)، ثم `node apps/api/dist/scripts/seed.js` لتحديث جدول الأنشطة. لا يحتاج إعادة بناء النظام.
- **تعديل الأسعار:** نسخة سعر جديدة من لوحة المؤسس (`POST /api/os/pricing`، للمؤسس فقط). النسخ السابقة تبقى محفوظة والفواتير القديمة مرتبطة بنسختها.
- **ربط كاميرا:** «الكاميرات» في لوحة التاجر ← «إضافة كاميرا» ← رمز ربط، ثم `tasanad-vision pair` و`run` على جهاز يوصل للبث — انظر `docs/DEPLOYMENT.md`. الكاميرات مختبرة على مشهد اصطناعي فقط، والتفعيل التجاري موقوف (`docs/CAMERA_FEASIBILITY.md`).
- **حدود اعتماد الصرف:** «المصروفات» ← «الإعدادات»: حد لكل دور للمصروفات وأوامر الشراء، ومبلغ الاعتماد التلقائي، ونسبة تنبيه الميزانية. صاحب المنشأة بلا حد، ولا أحد يعتمد ما أنشأه.
- **نسيت كلمة المرور:** التاجر وموظفوه والشريك من «نسيت كلمة المرور؟» في صفحة الدخول (رمز على جوال الحساب). حساب في فريق تسنّد من الخادم فقط: `node apps/api/dist/scripts/create-founder.js --email … --reset-password`. وتغيير كلمة المرور وخروج الأجهزة من «حسابي» (`/account`).
- **النسخ الاحتياطي والاستعادة:** `pnpm db:backup` ثم `pnpm db:restore-verify <file> --compare tasanad` — انظر `docs/DATABASE.md`.
