# الاختبارات الحدّية الإلزامية (القسم 35)

كل حالة سماها الملف، ومكان اختبارها، واسمه. `tests/qa/boundaries.qa.test.ts` يفحص أن كل اسم هنا
موجود في ملفه، فلو انحذف اختبار أو تغيّر اسمه يطيح الفحص.

| الحالة                              | الملف                                          | الاختبار                                                  |
| ----------------------------------- | ---------------------------------------------- | --------------------------------------------------------- |
| لاعب جديد مرتين بنفس الطلب          | `tests/qa/acceptance.qa.test.ts`               | REG-01                                                    |
| استعادتان من جهازين                 | `tests/qa/boundaries.qa.test.ts`               | استعادتان من جهازين بنفس الرمز                            |
| مهمة خاطئة ثم صحيحة ثم إعادة        | `tests/qa/acceptance.qa.test.ts`               | REG-02                                                    |
| أول راتب بعقد بدأ قرب التاسعة       | `tests/qa/boundaries.qa.test.ts`               | عقد بدأ قبل التاسعة بدقائق                                |
| إغلاق تطبيق أثناء تحويل             | `tests/e2e/transfer-recovery.spec.ts`          | انقفل التطبيق والحوالة في الطريق                          |
| نجاح بلا وصول تنبيه                 | `tests/qa/boundaries.qa.test.ts`               | نجاح بلا وصول تنبيه                                       |
| بطاقة مجمدة مع حوالة واردة          | `packages/server/src/modules/income.test.ts`   | المجمّدة ترفض الشراء ويوصل الحساب الوارد                   |
| عرض صرف منتهي                       | `packages/server/src/modules/world.test.ts`    | السعر المعروض هو المنفذ، والعرض ينفع مرة وحدة وتنتهي مدته |
| تحويل لنفس الحساب                   | `packages/server/src/modules/play.test.ts`     | SAME_ACCOUNT                                              |
| مستفيد محظور                        | `packages/server/src/modules/accounts.test.ts` | الحظر بعد العرض يمنع التأكيد                              |
| ترقية لحظة اكتمال دورة              | `packages/economy/src/freelance.test.ts`       | ترقية لحظة اكتمال الدورة                                  |
| آخر وحدة في المخزن لمشتريين         | `tests/qa/acceptance.qa.test.ts`               | INV-01                                                    |
| بيع آخر سهم بالتزامن                | `packages/server/src/modules/exchange.test.ts` | آخر سهم معروض ينباع لواحد فقط                             |
| تسوية مزاد مرتين                    | `tests/qa/acceptance.qa.test.ts`               | AUC-01                                                    |
| انتهاء تأشيرة قبل السفر             | `packages/server/src/modules/world.test.ts`    | تأشيرة تنتهي قبل الوصول ما تنفع حتى لو سارية وقت الحجز    |
| إلغاء رحلة ثم محاولة وصولها         | `packages/server/src/modules/world.test.ts`    | ورحلة ملغية ما توصل                                       |
| بيع مقر أثناء الغياب                | `tests/qa/boundaries.qa.test.ts`               | بيع المقر أثناء الغياب                                    |
| رد طلب بعد البيع                    | `tests/qa/boundaries.qa.test.ts`               | رد طلب بعد البيع                                          |
| مطالبة تأمين لحسابين                | `tests/qa/acceptance.qa.test.ts`               | BANK-01                                                   |
| تغطية راتب حكومية ثم سداد الشركة    | `tests/qa/acceptance.qa.test.ts`               | PAY-02                                                    |
| شرائح الغياب 59 و60 و240 و300 دقيقة | `packages/server/src/modules/income.test.ts`   | غياب %i دقيقة = %i دورات                                  |
| الحد النهائي 72 دورة                | `tests/qa/economy.qa.test.ts`                  | qa/freelance-cases.json                                   |
