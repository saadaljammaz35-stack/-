# تقرير القبول

يكتبه `pnpm qa:report` من نتائج تشغيل فعلية. لا تعدّله بيدك.

آخر تشغيل: 2026-12-25 15:03 UTC، على الإصدار `51c0b1c`.

| المجموعة | نجح | فشل |
| --- | --- | --- |
| التطبيق بالمتصفح | 71 | 0 |
| الخادم وقاعدة البيانات | 335 | 0 |
| الوحدات | 211 | 0 |

## حالات القبول من ملف المشروع

| الحالة | المعطى | الحدث | المتوقع | النتيجة |
| --- | --- | --- | --- | --- |
| REG-01 | مستخدم جديد | طلب إنشاء الشخصية مرتين بنفس المفتاح | شخصية واحدة، رصيد صفر، حساب واحد وبطاقة مجانية واحدة | ناجحة |
| REG-02 | مهمة أولى تجريبية بقيمة 5000 | حل خاطئ ثم صحيح ثم إعادة الحل الصحيح | رصيد 5000 بعد قيد مكافأة واحد | ناجحة |
| TX-01 | أ يملك 5000، ب يملك صفراً | تحويل 2000 مجاناً ثم إعادة فتح التطبيق | أ 3000 وب 2000، إيصال واحد بالمرجع نفسه لدى الطرفين | ناجحة |
| TX-02 | شخصية العرض تبدأ بـ10000000 | شراء بـ6400000 ثم إيجار وارد 36000 ثم راتب 39000 | 3675000 قبل الحوالة | ناجحة |
| TX-03 | أ 3675000 وب صفر | تعرض الواجهة عرضاً لتحويل 100000 بلا رسوم ولا تؤكد | المعاينة 3575000، والرصيد الفعلي لم يتغير | ناجحة |
| TX-04 | أ 3675000 وب صفر | تأكيد تحويل 100000 مرتين بمفتاح واحد | أ 3575000 وب 100000، معاملة واحدة وإشعار واحد لكل طرف | ناجحة |
| TX-05 | أ 3675000 وب صفر والرسوم صفر | تحويل 100000 مع رسم 250 على المرسل | أ 3574750 وب 100000 والرسوم 250 | ناجحة |
| TX-06 | أ 100000 | طلبان متزامنان كل منهما 80000 دون رسوم بمفتاحين مختلفين | نجاح واحد فقط. أ 20000. لا قيد مالي للرفض | ناجحة |
| TX-07 | مفتاح مستعمل | إعادة المفتاح بمبلغ أو مستفيد مختلف | رفض التعارض دون أثر ثانٍ | ناجحة |
| TX-08 | تحويل مُعتمد وفقد ردّه | إعادة فتح الشاشة والاستعلام بالمرجع | نفس الإيصال دون خصم جديد | ناجحة |
| TX-09 | تغيّر رسم البنك بعد المعاينة وانتهى العرض | تأكيد العرض القديم | عرض جديد يحتاج موافقة، لا خصم | ناجحة |
| TX-10 | الرقم الصحيح 100000 | إدخال ١٬٠٠٠٫٠٠ ثم 1,000.00 | القيمتان تمثلان 100000 هللة. ارفض السالب والصفر والكسور الزائدة | ناجحة |
| TX-11 | ملكية طرف ثالث غير مشارك | فتح سجل حوالة لا تخصه أو محاولة فتح حساب عرض من عالم اللعب | لا وصول ولا كشف للمبلغ أو معلومات الأطراف | ناجحة |
| PAY-01 | راتب يومي مستحق 39000 | تشغيل تسوية 21:00 بالرياض بعاملين مع غياب الطرفين | استحقاق ودفع واحد 39000 | ناجحة |
| PAY-02 | واجب 1000000 وسيولة الشركة 600000 | غطت الحكومة كامل الباقي ثم سددت الشركة | الموظفون 1000000 إجمالاً، الحكومة تسترد 400000 دون دفع ثان للموظفين | ناجحة |
| VIP-01 | بدأ مشترك تلقائياً بمعدل 5000 للساعة وسعة أربع ساعات | انتهت العضوية بعد ساعتين وغاب سبع ساعات كاملة من البداية | 10000 أودعت تلقائياً و20000 جاهزة للجمع اليدوي وتوقف ساعة | ناجحة |
| BANK-01 | رصيدان مؤهلان 40000000 و30000000 في بنك واحد و20000000 ببنك آخر | تصفية البنكين | ضمان 50000000 و20000000 منفصلان، مطالبة 20000000 على الأول | ناجحة |
| INV-01 | آخر قطعة مخزون | عمليتا شراء متزامنتان | طلب ناجح واحد فقط، لا مخزون سالب | ناجحة |
| AUC-01 | انتهاء مزاد بمالك وفائز | تشغيل الإقفال مرة ثم إعادة العامل | نقل أصل واحد وحصيلة واحدة وتحرير الحجوزات | ناجحة |
| EVT-01 | نتائج نهائية | تكرار نشر الدفعة ثم استئنافها بعد انقطاع | لا صرف مزدوج ولا تجاوز حصة أي مركز أو سقف الفعالية | ناجحة |
| TIME-01 | لاعب خارج مدينته الأصلية | تغيير ساعة الجهاز وموقعه المحلي | موعد الرواتب هو 18:00 UTC، لا تقدّم في زمن الإنتاج بسبب الجهاز | ناجحة |
| FLT-01 | رحلة مؤكدة | إغلاق التطبيق ثم فتحه بعد وقت الوصول مرتين | خصم واحد ووصول واحد وموقع نهائي صحيح | ناجحة |

## الاختبارات الفاشلة

ما فيه.

## الاختبارات حسب الملف

| الملف | العدد |
| --- | --- |
| `packages/contracts/src/contracts.test.ts` | 12 |
| `packages/economy/src/arena.test.ts` | 10 |
| `packages/economy/src/banking.test.ts` | 8 |
| `packages/economy/src/business.test.ts` | 10 |
| `packages/economy/src/careers.test.ts` | 12 |
| `packages/economy/src/cashier.test.ts` | 2 |
| `packages/economy/src/clubs.test.ts` | 9 |
| `packages/economy/src/exchange.test.ts` | 17 |
| `packages/economy/src/freelance.test.ts` | 10 |
| `packages/economy/src/justice.test.ts` | 8 |
| `packages/economy/src/money.test.ts` | 41 |
| `packages/economy/src/store.test.ts` | 3 |
| `packages/economy/src/time.test.ts` | 15 |
| `packages/economy/src/ventures.test.ts` | 11 |
| `packages/economy/src/work-files.test.ts` | 8 |
| `packages/economy/src/world.test.ts` | 10 |
| `packages/server/src/http/app.test.ts` | 5 |
| `packages/server/src/modules/accounts.test.ts` | 23 |
| `packages/server/src/modules/admin.test.ts` | 15 |
| `packages/server/src/modules/arena.test.ts` | 9 |
| `packages/server/src/modules/banking.test.ts` | 18 |
| `packages/server/src/modules/business.test.ts` | 8 |
| `packages/server/src/modules/clubs.test.ts` | 18 |
| `packages/server/src/modules/companies-more.test.ts` | 11 |
| `packages/server/src/modules/exchange.test.ts` | 18 |
| `packages/server/src/modules/extras.test.ts` | 8 |
| `packages/server/src/modules/income.test.ts` | 22 |
| `packages/server/src/modules/justice.test.ts` | 22 |
| `packages/server/src/modules/ledger.test.ts` | 8 |
| `packages/server/src/modules/market.test.ts` | 6 |
| `packages/server/src/modules/messages.test.ts` | 6 |
| `packages/server/src/modules/payments.test.ts` | 13 |
| `packages/server/src/modules/play.test.ts` | 19 |
| `packages/server/src/modules/social.test.ts` | 14 |
| `packages/server/src/modules/store.test.ts` | 17 |
| `packages/server/src/modules/upkeep.test.ts` | 9 |
| `packages/server/src/modules/ventures.test.ts` | 15 |
| `packages/server/src/modules/work-files.test.ts` | 10 |
| `packages/server/src/modules/world.test.ts` | 18 |
| `tests/e2e/admin.spec.ts` | 6 |
| `tests/e2e/economy.spec.ts` | 4 |
| `tests/e2e/extras.spec.ts` | 8 |
| `tests/e2e/income.spec.ts` | 4 |
| `tests/e2e/pages.spec.ts` | 3 |
| `tests/e2e/payments.spec.ts` | 3 |
| `tests/e2e/phone-features.spec.ts` | 9 |
| `tests/e2e/screens.spec.ts` | 9 |
| `tests/e2e/social.spec.ts` | 6 |
| `tests/e2e/staff.spec.ts` | 1 |
| `tests/e2e/transfer-recovery.spec.ts` | 7 |
| `tests/e2e/two-players.spec.ts` | 3 |
| `tests/e2e/update.spec.ts` | 2 |
| `tests/e2e/world.spec.ts` | 6 |
| `tests/qa/acceptance.qa.test.ts` | 23 |
| `tests/qa/boundaries.qa.test.ts` | 6 |
| `tests/qa/economy.qa.test.ts` | 19 |
