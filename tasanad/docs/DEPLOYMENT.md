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
pnpm --filter @tasanad/api run worker            # المهام الخلفية (كل ساعة)
```

صندوق رسائل التطوير (رموز التحقق): `http://localhost:4000/api/dev/outbox`.

## متغيرات البيئة

انظر `.env.example`. لا قيمة سرية في Git. في الإنتاج يرفض الخادم البدء إذا:
- مزود الدفع = MOCK.
- `DEV_OUTBOX_ENABLED=true`.
- أي سر (`SESSION_SECRET`, `OTP_PEPPER`, `DEVICE_TOKEN_PEPPER`) أقصر من ٣٢ حرفًا أو قيمته الافتراضية.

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
- [ ] السياسات: الخصوصية، الشروط، الاحتفاظ والحذف.
