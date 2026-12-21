import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as domain from './index.js';
import {
  OFFICIAL_PLANS,
  computeQuote,
  additionalBranchPrice,
  type PlanVersion,
  PricingError,
  commissionForOrder,
  DEFAULT_COMMISSION_POLICY,
  computeOrderTotals,
  consumptionForLine,
  capacityFor,
  salePosting,
  validateJournal,
  refundPosting,
  UnbalancedJournalError,
  termFromDelivery,
  phaseAt,
  renewalTerm,
  addDays,
  partnerCommission,
  isSelfReferral,
  canRequestPayout,
  normalizePartnerCode,
  commissionBase,
  commissionReversal,
  conversionRate,
  isValidSaudiIban,
  normalizeIban,
  maskIban,
  PARTNER_CODE_ALPHABET,
  DEFAULT_PARTNER_PROGRAM,
  zatcaQrBase64,
  decodeZatcaQr,
  parseSarToHalalas,
  allocateProportionally,
  validateProductCsv,
  uuidv7,
  isUuid,
  effectivePermissions,
  platformCan,
  canTransitionOnboarding,
  onboardingProgress,
  stampsAfterPurchase,
  applyVat,
  formatSar,
  vatOf,
  dueLifecycleNotices,
  BUSINESS_TYPES,
  isValidSaudiVatNumber,
} from './index.js';

const plan = (code: 'LAUNCH' | 'GROWTH' | 'PIONEER'): PlanVersion => ({
  id: `pv-${code}`,
  ...OFFICIAL_PLANS.find((p) => p.planCode === code)!,
});

// ───────────── التسعير ─────────────
test('الأسعار الرسمية المعتمدة', () => {
  assert.equal(plan('LAUNCH').annualPrice, 82_800);
  assert.equal(plan('GROWTH').annualPrice, 168_000);
  assert.equal(plan('PIONEER').annualPrice, 1_198_800);
  assert.equal(additionalBranchPrice(plan('LAUNCH')), 41_400);
  assert.equal(additionalBranchPrice(plan('GROWTH')), 84_000);
  assert.equal(additionalBranchPrice(plan('PIONEER')), 599_400);
  assert.equal(plan('LAUNCH').applicationFee, 100_000);
  assert.equal(plan('GROWTH').applicationFee, 0);
  for (const p of OFFICIAL_PLANS) assert.equal(p.cameraAnnualPrice, 19_900);
});

test('الاختبار ٢: نمو + فرعين + كاميرتين = ٢٬٩١٨ ريال', () => {
  const q = computeQuote(plan('GROWTH'), { branchCount: 2, cameraCount: 2, withApplication: false });
  assert.equal(q.total, 291_800);
  assert.equal(q.vat, 0);
  assert.deepEqual(
    q.lines.map((l) => [l.kind, l.quantity, l.total]),
    [
      ['PLAN', 1, 168_000],
      ['ADDITIONAL_BRANCH', 1, 84_000],
      ['CAMERA', 2, 39_800],
    ],
  );
});

test('التطبيق: انطلاقة ١٠٠٠ ريال لمرة واحدة، نمو وريادة مجانًا، ولا يُحتسب في التجديد', () => {
  const launch = computeQuote(plan('LAUNCH'), { branchCount: 1, cameraCount: 0, withApplication: true });
  assert.equal(launch.total, 182_800);
  assert.equal(launch.oneTimeSubtotal, 100_000);
  assert.equal(launch.recurringSubtotal, 82_800);
  const growth = computeQuote(plan('GROWTH'), { branchCount: 1, cameraCount: 0, withApplication: true });
  assert.equal(growth.total, 168_000);
  const renewal = computeQuote(plan('LAUNCH'), { branchCount: 1, cameraCount: 0, withApplication: true }, undefined, { renewal: true });
  assert.equal(renewal.total, 82_800);
});

test('رفض المدخلات غير الصحيحة في التسعير', () => {
  assert.throws(() => computeQuote(plan('GROWTH'), { branchCount: 0, cameraCount: 0, withApplication: false }), PricingError);
  assert.throws(() => computeQuote(plan('GROWTH'), { branchCount: 1.5, cameraCount: 0, withApplication: false }), PricingError);
  assert.throws(() => computeQuote(plan('GROWTH'), { branchCount: 1, cameraCount: -1, withApplication: false }), PricingError);
});

test('الضريبة قابلة للتهيئة: بدون / مضافة / شاملة', () => {
  assert.deepEqual(applyVat(291_800, { mode: 'NONE', rateBp: 1500 }), { vat: 0, total: 291_800 });
  assert.deepEqual(applyVat(291_800, { mode: 'EXCLUSIVE', rateBp: 1500 }), { vat: 43_770, total: 335_570 });
  const inc = applyVat(291_800, { mode: 'INCLUSIVE', rateBp: 1500 });
  assert.equal(inc.total, 291_800);
  assert.equal(inc.vat, 291_800 - 253_739);
});

// ───────────── العمولات ─────────────
test('الاختبار ٨: طلب إلكتروني مدفوع إلكترونيًا بقيمة ٣٢ ريال → عمولة ريال واحد', () => {
  const d = commissionForOrder('ONLINE_STORE', [{ method: 'ONLINE_GATEWAY', amount: 3200, captured: true }]);
  assert.equal(d.amount, 100);
});

test('الاختبار ٩: طلب إلكتروني والدفع عند الاستلام → صفر', () => {
  assert.equal(commissionForOrder('APP', [{ method: 'PAY_AT_PICKUP', amount: 3200, captured: true }]).amount, 0);
  assert.equal(commissionForOrder('APP', [{ method: 'CASH', amount: 3200, captured: true }]).amount, 0);
});

test('الاختبار ١٠: طلب كاشير مدفوع بالبطاقة → صفر', () => {
  assert.equal(commissionForOrder('POS', [{ method: 'CARD_TERMINAL', amount: 3200, captured: true }]).amount, 0);
  assert.equal(commissionForOrder('POS', [{ method: 'ONLINE_GATEWAY', amount: 3200, captured: true }]).amount, 0);
});

test('العمولة: دفع غير مؤكد لا يُحتسب، والسياسات غير المحسومة قابلة للتحكم', () => {
  assert.equal(commissionForOrder('ONLINE_STORE', [{ method: 'ONLINE_GATEWAY', amount: 3200, captured: false }]).amount, 0);
  assert.equal(commissionForOrder('KIOSK', [{ method: 'ONLINE_GATEWAY', amount: 3200, captured: true }]).amount, 0);
  assert.equal(
    commissionForOrder('KIOSK', [{ method: 'ONLINE_GATEWAY', amount: 3200, captured: true }], { ...DEFAULT_COMMISSION_POLICY, kioskElectronic: true }).amount,
    100,
  );
  const mixed = [
    { method: 'ONLINE_GATEWAY' as const, amount: 2000, captured: true },
    { method: 'GIFT_CARD' as const, amount: 1200, captured: true },
  ];
  assert.equal(commissionForOrder('APP', mixed).amount, 0);
  assert.equal(commissionForOrder('APP', mixed, { ...DEFAULT_COMMISSION_POLICY, mixedPayment: 'IF_ANY_ONLINE' }).amount, 100);
  // لا تتجاوز العمولة المبلغ المدفوع إلكترونيًا
  assert.equal(commissionForOrder('APP', [{ method: 'ONLINE_GATEWAY', amount: 50, captured: true }]).amount, 50);
});

// ───────────── إجماليات الطلب ─────────────
test('الاختبار ٧: آيس لاتيه ١٨ + كرواسون ١٤ = ٣٢ ريال (شامل الضريبة)', () => {
  const t = computeOrderTotals(
    [
      { lineId: 'a', productId: 'p1', nameAr: 'آيس لاتيه', unitPrice: 1800, quantity: 1 },
      { lineId: 'b', productId: 'p2', nameAr: 'كرواسون', unitPrice: 1400, quantity: 1 },
    ],
    { vatRegistered: true, pricesIncludeVat: true, rateBp: 1500 },
  );
  assert.equal(t.total, 3200);
  assert.equal(t.vat + t.revenue, 3200);
  assert.equal(t.vat, 417);
});

test('الخصم يوزع على الأسطر بدقة والمجموع يطابق', () => {
  const t = computeOrderTotals(
    [
      { lineId: 'a', productId: 'p1', nameAr: 'أ', unitPrice: 1800, quantity: 1 },
      { lineId: 'b', productId: 'p2', nameAr: 'ب', unitPrice: 1400, quantity: 3 },
    ],
    { vatRegistered: false, pricesIncludeVat: true, rateBp: 0 },
    { kind: 'PERCENT', value: 1000 },
  );
  assert.equal(t.gross, 6000);
  assert.equal(t.discount, 600);
  assert.equal(t.total, 5400);
  assert.equal(t.lines.reduce((s, l) => s + l.total, 0), t.total);
});

test('البيع بالوزن: ١٫٢٥٠ كجم × ٤٥ ريال', () => {
  const t = computeOrderTotals([{ lineId: 'a', productId: 'p', nameAr: 'بسبوسة', unitPrice: 4500, quantity: 1.25 }], vatNone());
  assert.equal(t.total, 5625);
});

function vatNone() {
  return { vatRegistered: false, pricesIncludeVat: true, rateBp: 0 };
}

test('الضريبة المضافة على السعر', () => {
  assert.deepEqual(vatOf(10000, { vatRegistered: true, pricesIncludeVat: false, rateBp: 1500 }), { vat: 1500, total: 11500, revenue: 10000 });
});

// ───────────── الوصفات والقدرة ─────────────
test('الاختبار ١٢: خصم مكونات اللاتيه مرة واحدة والقدرة على البيع', () => {
  const latte = { base: [
    { itemId: 'coffee', quantity: 18 },
    { itemId: 'milk', quantity: 200 },
    { itemId: 'cup', quantity: 1 },
    { itemId: 'lid', quantity: 1 },
  ] };
  const stock = new Map([
    ['coffee', 1620],
    ['milk', 2400],
    ['cup', 110],
    ['lid', 110],
  ]);
  const before = capacityFor(latte.base, stock);
  assert.equal(before.capacity, 12);
  assert.equal(before.limitingItemId, 'milk');

  const used = consumptionForLine({ recipe: latte, quantity: 1 });
  for (const [k, v] of used) stock.set(k, stock.get(k)! - v);
  assert.equal(stock.get('coffee'), 1602);
  assert.equal(stock.get('milk'), 2200);
  assert.equal(stock.get('cup'), 109);
  assert.equal(stock.get('lid'), 109);
  assert.equal(capacityFor(latte.base, stock).capacity, 11);
});

test('الحجم الأكبر والإضافات تعدّل الكميات', () => {
  const recipe = {
    base: [{ itemId: 'coffee', quantity: 18 }, { itemId: 'milk', quantity: 200 }],
    variants: { large: [{ itemId: 'coffee', quantity: 27 }, { itemId: 'milk', quantity: 300 }] },
  };
  const c = consumptionForLine({
    recipe,
    variantId: 'large',
    quantity: 2,
    modifiers: [
      { optionId: 'oat', replaces: [{ fromItemId: 'milk', toItemId: 'oat_milk' }] },
      { optionId: 'shot', adds: [{ itemId: 'coffee', quantity: 18 }] },
    ],
  });
  assert.equal(c.get('coffee'), 90);
  assert.equal(c.get('oat_milk'), 600);
  assert.equal(c.has('milk'), false);
});

// ───────────── المحاسبة ─────────────
test('قيد البيع متوازن', () => {
  const lines = salePosting({ total: 3200, vat: 417, payments: [{ method: 'CASH', amount: 3200 }] });
  const { totalDebit, totalCredit } = validateJournal(lines);
  assert.equal(totalDebit, 3200);
  assert.equal(totalCredit, 3200);
  assert.deepEqual(lines.find((l) => l.accountCode === '4000'), { accountCode: '4000', debit: 0, credit: 2783 });
});

test('رفض القيد غير المتوازن ورفض الدفع الذي لا يطابق الإجمالي', () => {
  assert.throws(() => validateJournal([{ accountCode: '1000', debit: 100, credit: 0 }, { accountCode: '4000', debit: 0, credit: 99 }]), UnbalancedJournalError);
  assert.throws(() => salePosting({ total: 3200, vat: 0, payments: [{ method: 'CASH', amount: 3000 }] }), UnbalancedJournalError);
});

test('قيد المرتجع متوازن', () => {
  validateJournal(refundPosting({ amount: 1800, vat: 235, method: 'CASH' }));
});

test('الدفع ببطاقة هدية وبالنقاط', () => {
  const lines = salePosting({
    total: 3200,
    vat: 0,
    payments: [
      { method: 'GIFT_CARD', amount: 2000 },
      { method: 'CASH', amount: 1200 },
    ],
  });
  validateJournal(lines);
  assert.ok(lines.some((l) => l.accountCode === '2200' && l.debit === 2000));
});

// ───────────── الاشتراك ─────────────
test('الاختبار ٥: السنة تبدأ من تاريخ التسليم لا الدفع', () => {
  const delivered = new Date('2026-03-10T09:00:00Z');
  const { startsAt, endsAt } = termFromDelivery(delivered);
  assert.equal(startsAt.toISOString(), '2026-03-10T09:00:00.000Z');
  assert.equal(endsAt.toISOString(), '2027-03-10T09:00:00.000Z');
  const leap = termFromDelivery(new Date('2028-02-29T00:00:00Z'));
  assert.equal(leap.endsAt.toISOString(), '2029-02-28T00:00:00.000Z');
});

test('الاختبار ١٦ و١٧: المهلة ١٥ يومًا ثم الإيقاف ثم الاستعادة خلال الاحتفاظ', () => {
  const paidAt = new Date('2025-01-01T00:00:00Z');
  const startsAt = new Date('2025-01-05T00:00:00Z');
  const endsAt = new Date('2026-01-05T00:00:00Z');
  const t = { paidAt, startsAt, endsAt };
  assert.equal(phaseAt({ paidAt, startsAt: null, endsAt: null }, startsAt), 'AWAITING_DELIVERY');
  assert.equal(phaseAt(t, addDays(endsAt, -1)), 'ACTIVE');
  assert.equal(phaseAt(t, addDays(endsAt, 1)), 'GRACE');
  assert.equal(phaseAt(t, addDays(endsAt, 14)), 'GRACE');
  assert.equal(phaseAt(t, addDays(endsAt, 15)), 'SUSPENDED');
  assert.equal(phaseAt(t, addDays(endsAt, 104)), 'SUSPENDED');
  assert.equal(phaseAt(t, addDays(endsAt, 105)), 'RETENTION_EXPIRED');
  // التجديد خلال المهلة: بدون فجوة
  const r1 = renewalTerm({ endsAt }, addDays(endsAt, 3));
  assert.equal(r1.startsAt.toISOString(), endsAt.toISOString());
  // التجديد بعد الإيقاف: من تاريخ إعادة التفعيل
  const renewedAt = addDays(endsAt, 40);
  const r2 = renewalTerm({ endsAt }, renewedAt);
  assert.equal(r2.startsAt.toISOString(), renewedAt.toISOString());
  assert.throws(() => renewalTerm({ endsAt }, addDays(endsAt, 200)));
});

test('تنبيهات التجديد في أيامها فقط', () => {
  const endsAt = new Date('2026-06-01T00:00:00Z');
  const t = { paidAt: new Date('2025-05-01'), startsAt: new Date('2025-06-01T00:00:00Z'), endsAt };
  assert.deepEqual(dueLifecycleNotices(t, addDays(endsAt, -30)), ['RENEWAL_REMINDER_30']);
  assert.deepEqual(dueLifecycleNotices(t, addDays(endsAt, -29)), []);
});

// ───────────── الشركاء ─────────────
test('الاختبار ١٨: إحالة مؤهلة لاشتراك ٨٢٨ ريال → ٨٢٫٨٠ ريال', () => {
  const qualifiedAt = new Date('2026-01-01T00:00:00Z');
  const c = partnerCommission({ paidAt: new Date('2026-01-02T00:00:00Z'), recurringNet: 82_800, oneTimeNet: 0, refundedNet: 0 }, qualifiedAt);
  assert.equal(c, 8_280);
  assert.equal(partnerCommission({ paidAt: new Date('2027-01-02T00:00:00Z'), recurringNet: 82_800, oneTimeNet: 0, refundedNet: 0 }, qualifiedAt), 0);
  assert.equal(partnerCommission({ paidAt: new Date('2026-02-01T00:00:00Z'), recurringNet: 82_800, oneTimeNet: 100_000, refundedNet: 82_800 }, qualifiedAt), 0);
  assert.equal(isSelfReferral({ userId: 'u1' }, { userId: 'u1' }), true);
  assert.equal(isSelfReferral({ userId: 'u1', phone: '+966500000000' }, { userId: 'u2', phone: '+966500000000' }), true);
  assert.equal(canRequestPayout(9_999), false);
  assert.equal(canRequestPayout(10_000), true);
});

test('الشركاء: الكود والوعاء بدون ضريبة والرسوم لمرة واحدة حسب السياسة', () => {
  assert.equal(normalizePartnerCode(' ab-c 23k '), 'ABC23K');
  assert.equal(normalizePartnerCode('ab'), null);
  assert.equal(normalizePartnerCode('كود'), null);
  assert.equal(normalizePartnerCode(null), null);
  assert.ok(!/[01OIL]/.test(PARTNER_CODE_ALPHABET));
  // ٨٢٨ قبل الضريبة (أيًا كان وضع الضريبة) + تطبيق ١٬٠٠٠ لمرة واحدة: الافتراضي يستبعد الرسوم لمرة واحدة
  assert.equal(commissionBase({ recurringSubtotal: 82_800, oneTimeSubtotal: 100_000 }, DEFAULT_PARTNER_PROGRAM.includeOneTimeFees), 82_800);
  assert.equal(commissionBase({ recurringSubtotal: 82_800, oneTimeSubtotal: 100_000 }, true), 182_800);
  // ضريبة مضافة فوق السعر: المجاميع الفرعية أصلًا قبل الضريبة
  assert.equal(commissionBase({ recurringSubtotal: 82_800, oneTimeSubtotal: 0, vatMode: 'EXCLUSIVE', vat: 12_420 }, false), 82_800);
  // أسعار شاملة الضريبة: ٩٥٢٫٢٠ شامل ١٥٪ = ٨٢٨ صافي، فالعمولة على ٨٢٨ وليس ٩٥٢٫٢٠
  const inclusive = computeQuote(plan('LAUNCH'), { branchCount: 1, cameraCount: 0, withApplication: false }, { mode: 'INCLUSIVE', rateBp: 1500 });
  assert.equal(inclusive.subtotal, 82_800);
  const inclusiveBase = commissionBase({ recurringSubtotal: inclusive.recurringSubtotal, oneTimeSubtotal: inclusive.oneTimeSubtotal, vatMode: 'INCLUSIVE', vat: inclusive.vat }, false);
  assert.equal(inclusiveBase, 82_800 - inclusive.vat);
  assert.equal(inclusiveBase + inclusive.vat, 82_800);
  // شامل الضريبة مع رسوم لمرة واحدة مستبعدة: حصة الضريبة تتوزع بالتناسب
  const mixed = commissionBase({ recurringSubtotal: 82_800, oneTimeSubtotal: 100_000, vatMode: 'INCLUSIVE', vat: 23_843 }, false);
  assert.equal(mixed, Math.round((82_800 * (182_800 - 23_843)) / 182_800));
  assert.equal(DEFAULT_PARTNER_PROGRAM.holdDays, 30);
  assert.equal(conversionRate(1, 4), 0.25);
  assert.equal(conversionRate(1, 0), null);
});

test('الشركاء: عكس العمولة بنسبة الاسترداد بدون تراكم فروق التقريب', () => {
  // دفعة ٩٥٢٫٢٠ (٨٢٨ + ضريبة) عمولتها ٨٢٫٨٠: الاسترداد الكامل يعكسها كاملة
  assert.equal(commissionReversal(8_280, 95_220, 0, 95_220), -8_280);
  // نصف المبلغ ثم النصف الآخر = العمولة كاملة بالضبط
  const first = commissionReversal(8_280, 95_220, 0, 47_610);
  const second = commissionReversal(8_280, 95_220, 47_610, 47_610);
  assert.equal(first, -4_140);
  assert.equal(first + second, -8_280);
  // ثلاث دفعات غير متساوية: المجموع لا يتجاوز العمولة
  const parts = [33_333, 33_333, 28_554];
  let before = 0;
  let total = 0;
  for (const p of parts) {
    total += commissionReversal(8_281, 95_220, before, p);
    before += p;
  }
  assert.equal(total, -8_281);
  // استرداد أكبر من الباقي لا يعكس أكثر من العمولة
  assert.equal(commissionReversal(8_280, 95_220, 95_220, 100), 0);
  assert.equal(commissionReversal(0, 95_220, 0, 95_220), 0);
});

test('الشركاء: الآيبان السعودي يُتحقق منه ويُعرض مخفيًا', () => {
  assert.equal(isValidSaudiIban('SA32 1000 0000 0000 0012 3456'), true);
  assert.equal(isValidSaudiIban('sa3210000000000000123456'), true);
  assert.equal(isValidSaudiIban('SA٣٢١٠٠٠٠٠٠٠٠٠٠٠٠٠١٢٣٤٥٦'), true);
  assert.equal(isValidSaudiIban('SA3310000000000000123456'), false, 'رقم تحقق خاطئ');
  assert.equal(isValidSaudiIban('AE070331234567890123456'), false);
  assert.equal(isValidSaudiIban('SA32100000000000001234'), false);
  assert.equal(normalizeIban('sa05 2000-0000 0000 0065 4321'), 'SA0520000000000000654321');
  assert.equal(maskIban('SA0520000000000000654321'), 'SA•• •••• •••• •••• •••• 4321');
});

// ───────────── الفوترة ─────────────
test('رمز QR بصيغة TLV قابل للفك ويطابق القيم', () => {
  const b64 = zatcaQrBase64({ sellerName: 'مقهى سهم', vatNumber: '300000000000003', timestamp: new Date('2026-12-13T10:00:00Z'), total: 3200, vat: 417 });
  const d = decodeZatcaQr(b64);
  assert.equal(d[1], 'مقهى سهم');
  assert.equal(d[2], '300000000000003');
  assert.equal(d[3], '2026-12-13T10:00:00Z');
  assert.equal(d[4], '32.00');
  assert.equal(d[5], '4.17');
  assert.equal(Buffer.from(b64, 'base64').toString('base64'), b64);
  assert.equal(isValidSaudiVatNumber('300000000000003'), true);
  assert.equal(isValidSaudiVatNumber('123'), false);
});

// ───────────── أدوات ─────────────
test('تحليل المبالغ بالأرقام العربية والإنجليزية', () => {
  assert.equal(parseSarToHalalas('18'), 1800);
  assert.equal(parseSarToHalalas('18.5'), 1850);
  assert.equal(parseSarToHalalas('١٨٫٥٠'), 1850);
  assert.equal(parseSarToHalalas('1,680'), 168_000);
  assert.throws(() => parseSarToHalalas('18.555'));
  assert.throws(() => parseSarToHalalas('abc'));
});

test('التوزيع النسبي يحفظ المجموع', () => {
  const a = allocateProportionally(100, [1, 1, 1]);
  assert.equal(a.reduce((s, x) => s + x, 0), 100);
  assert.deepEqual(a, [34, 33, 33]);
});

test('الاختبار ٤: ملف منتجات فيه أخطاء يعرض الأخطاء ولا يمرر الصفوف التالفة', () => {
  const csv = 'name_ar,price,sku\nآيس لاتيه,18,L1\nكرواسون,abc,C1\n,10,X\nموكا,22,L1\nكوكيز,9,K1\n';
  const r = validateProductCsv(csv);
  assert.equal(r.totalRows, 5);
  assert.deepEqual(r.valid.map((v) => v.nameAr), ['آيس لاتيه', 'كوكيز']);
  assert.deepEqual(r.errors.map((e) => [e.rowNumber, e.field]), [[3, 'price'], [4, 'nameAr'], [5, 'sku']]);
  const noHeader = validateProductCsv('foo,bar\n1,2');
  assert.equal(noHeader.valid.length, 0);
  assert.equal(noHeader.errors[0]!.field, 'header');
});

test('UUID v7 مرتب زمنيًا وصالح', () => {
  const a = uuidv7(1_700_000_000_000);
  const b = uuidv7(1_700_000_000_001);
  assert.ok(isUuid(a) && isUuid(b));
  assert.ok(a < b);
  assert.equal(a[14], '7');
});

test('الصلاحيات: الكاشير لا يرى الأرباح، والتخصيص يعمل، والتاجر لا يصل للوحة المؤسس', () => {
  const cashier = effectivePermissions({ role: 'CASHIER' });
  assert.equal(cashier.has('pos.sell'), true);
  assert.equal(cashier.has('reports.profit'), false);
  const custom = effectivePermissions({ role: 'CASHIER', granted: ['pos.refund'], revoked: ['pos.discount'] });
  assert.equal(custom.has('pos.refund'), true);
  assert.equal(custom.has('pos.discount'), false);
  assert.equal(platformCan(null, 'os.overview'), false);
  assert.equal(platformCan('FOUNDER', 'os.pricing.manage'), true);
  assert.equal(platformCan('SUPPORT_AGENT', 'os.pricing.manage'), false);
});

test('مراحل التجهيز ونسبة الإنجاز الحقيقية', () => {
  assert.equal(canTransitionOnboarding('PAID_WAITING_DATA', 'DATA_SUBMITTED'), true);
  assert.equal(canTransitionOnboarding('PAID_WAITING_DATA', 'DELIVERED'), false);
  assert.equal(canTransitionOnboarding('READY_FOR_DELIVERY', 'DELIVERED'), true);
  assert.equal(onboardingProgress([{ done: true }, { done: false }, { done: false }, { done: true }]), 50);
  assert.equal(onboardingProgress([]), 0);
});

test('الأختام: اشترِ ٩ واحصل على العاشر', () => {
  assert.deepEqual(stampsAfterPurchase(8, 1, { stampsRequired: 9, eligibleProductIds: null }), { stamps: 0, rewardsEarned: 1 });
  assert.deepEqual(stampsAfterPurchase(3, 2, { stampsRequired: 9, eligibleProductIds: null }), { stamps: 5, rewardsEarned: 0 });
});

test('تنسيق الريال بأرقام واضحة', () => {
  assert.equal(formatSar(291_800, 'ar'), '2,918.00 ر.س');
  assert.equal(formatSar(3200, 'en'), 'SAR 32.00');
});

test('قوالب الأنشطة: أكواد فريدة ومنتجات تجربة صالحة', () => {
  const codes = new Set(BUSINESS_TYPES.map((b) => b.code));
  assert.equal(codes.size, BUSINESS_TYPES.length);
  for (const b of BUSINESS_TYPES) {
    assert.ok(b.demoProducts.length > 0, b.code);
    for (const p of b.demoProducts) assert.ok(Number.isSafeInteger(p.price) && p.price > 0);
  }
  const cafe = BUSINESS_TYPES.find((b) => b.code === 'CAFE')!;
  assert.equal(cafe.demoProducts.find((p) => p.nameAr === 'آيس لاتيه')!.price, 1800);
});

test('بطاقات الهدايا: الرمز يُطبَّع ويُنسَّق، والأحرف الملتبسة تُصحَّح، والمدخل الخاطئ يُرفض', () => {
  const g = gc();
  const code = g.generateGiftCardCode((n) => (n * 7 + 3) % n);
  assert.equal(code.length, 16);
  let i = 0;
  const seq = g.generateGiftCardCode(() => i++ % 32);
  assert.equal(seq, '0123456789ABCDEF');
  assert.equal(g.formatGiftCardCode(seq), '0123-4567-89AB-CDEF');
  assert.equal(g.giftCardLast4(seq), 'CDEF');
  assert.equal(g.normalizeGiftCardCode('0123-4567-89ab-cdef'), seq);
  assert.equal(g.normalizeGiftCardCode(' 0123 4567 89AB CDEF '), seq);
  // O ← 0 و I/L ← 1
  assert.equal(g.normalizeGiftCardCode('O123-4567-89AB-CDEF'), seq);
  assert.equal(g.normalizeGiftCardCode('0I23-4567-89AB-CDEF'), seq);
  assert.equal(g.normalizeGiftCardCode('0l23456789ABCDEF'), seq);
  assert.equal(g.normalizeGiftCardCode('0123-4567-89AB-CDE'), null, 'قصير');
  assert.equal(g.normalizeGiftCardCode('0123-4567-89AB-CDEFG'), null, 'طويل');
  assert.equal(g.normalizeGiftCardCode('0123-4567-89AB-CDEU'), null, 'U ليس من الأبجدية');
  assert.equal(g.normalizeGiftCardCode('0123-4567-89AB-CDE!'), null);
  assert.equal(g.normalizeGiftCardCode(undefined), null);
  assert.equal(g.giftCardApplicable(5000, 3000), 3000);
  assert.equal(g.giftCardApplicable(2000, 3000), 2000);
  assert.equal(g.giftCardApplicable(0, 3000), 0);
  assert.equal(Object.keys(g.GIFT_CARD_DESIGNS).length, 10);
});

test('قيود بطاقات الهدايا: البيع التزام لا إيراد، الاستخدام يحوّله لإيراد، والإلغاء يعكسه', () => {
  const g = gc();
  const sold = g.giftCardIssuePosting({ amount: 10000, method: 'CASH' });
  assert.ok(!sold.some((l) => l.accountCode === g.ACCOUNTS.SALES), 'لا إيراد عند البيع');
  assert.ok(!sold.some((l) => l.accountCode === g.ACCOUNTS.VAT_OUTPUT), 'لا ضريبة عند البيع');
  assert.deepEqual(sold, [
    { accountCode: g.ACCOUNTS.CASH, debit: 10000, credit: 0 },
    { accountCode: g.ACCOUNTS.GIFT_CARD_LIABILITY, debit: 0, credit: 10000 },
  ]);
  const promo = g.giftCardIssuePosting({ amount: 5000, method: 'COMPLIMENTARY' });
  assert.equal(promo[0]!.accountCode, g.ACCOUNTS.MARKETING);
  // الاستخدام في طلب ١١٥ ريال (١٥ ضريبة): ٥٠ من البطاقة و٦٥ نقدًا
  const redeem = salePosting({ total: 11500, vat: 1500, payments: [{ method: 'GIFT_CARD', amount: 5000 }, { method: 'CASH', amount: 6500 }] });
  assert.deepEqual(redeem.find((l) => l.accountCode === g.ACCOUNTS.GIFT_CARD_LIABILITY), { accountCode: g.ACCOUNTS.GIFT_CARD_LIABILITY, debit: 5000, credit: 0 });
  assert.equal(redeem.find((l) => l.accountCode === g.ACCOUNTS.SALES)!.credit, 10000);
  // المرتجع للبطاقة يعيد الالتزام
  const back = refundPosting({ amount: 2300, vat: 300, method: 'GIFT_CARD' });
  assert.deepEqual(back.find((l) => l.accountCode === g.ACCOUNTS.GIFT_CARD_LIABILITY), { accountCode: g.ACCOUNTS.GIFT_CARD_LIABILITY, debit: 0, credit: 2300 });
  // الإلغاء عكس الإصدار بالضبط
  const cancel = g.giftCardCancelPosting({ amount: 10000, method: 'CASH' });
  assert.deepEqual(cancel, [
    { accountCode: g.ACCOUNTS.GIFT_CARD_LIABILITY, debit: 10000, credit: 0 },
    { accountCode: g.ACCOUNTS.CASH, debit: 0, credit: 10000 },
  ]);
  assert.deepEqual(g.giftCardCancelPosting({ amount: 0, method: 'CASH' }), []);
  assert.equal(g.giftCardCancelPosting({ amount: 5000, method: 'COMPLIMENTARY' })[1]!.accountCode, g.ACCOUNTS.MARKETING);
  for (const lines of [sold, promo, redeem, back, cancel]) validateJournal(lines);
});

test('صلاحيات بطاقات الهدايا: الكاشير يبيع فقط، والإهداء والإلغاء للإدارة', () => {
  const g = gc();
  const cashier = g.effectivePermissions({ role: 'CASHIER' });
  assert.ok(cashier.has('giftcards.sell'));
  assert.ok(!cashier.has('giftcards.manage'));
  assert.ok(!cashier.has('giftcards.view'));
  assert.ok(g.effectivePermissions({ role: 'OWNER' }).has('giftcards.manage'));
  assert.ok(!g.effectivePermissions({ role: 'BRANCH_MANAGER' }).has('giftcards.manage'));
  assert.ok(g.effectivePermissions({ role: 'ACCOUNTANT' }).has('giftcards.view'));
  assert.ok(!g.effectivePermissions({ role: 'KITCHEN' }).has('giftcards.sell'));
});

function gc() {
  return domain;
}

test('توزيع المرتجع: رصيد البطاقة لا يتحول نقدًا، والزائد يرجع للبطاقة', () => {
  const g = gc();
  // طلب ٤٦ ريال: ٣٠ بطاقة + ١٦ نقد
  const base = { orderTotal: 4600, giftPaid: 3000 } as const;
  assert.deepEqual(g.allocateRefund({ ...base, amount: 2300, method: 'GIFT_CARD', refundedTotal: 0, giftRefunded: 0 }), { giftCardAmount: 2300, otherAmount: 0 });
  // بعد إرجاع ٢٣ للبطاقة: المتاح منها ٧ فقط
  assert.deepEqual(g.allocateRefund({ ...base, amount: 2300, method: 'GIFT_CARD', refundedTotal: 2300, giftRefunded: 2300 }), { error: 'EXCEEDS_GIFT', available: 700 });
  // نقدًا: ١٦ نقد والباقي ٧ للبطاقة
  assert.deepEqual(g.allocateRefund({ ...base, amount: 2300, method: 'CASH', refundedTotal: 2300, giftRefunded: 2300 }), { giftCardAmount: 700, otherAmount: 1600 });
  // طلب بدون بطاقة: كله بالطريقة المختارة
  assert.deepEqual(g.allocateRefund({ orderTotal: 3200, giftPaid: 0, amount: 3200, method: 'CASH', refundedTotal: 0, giftRefunded: 0 }), { giftCardAmount: 0, otherAmount: 3200 });
  const lines = g.refundPosting({ amount: 2300, vat: 300, method: 'CASH', giftCardAmount: 700 });
  validateJournal(lines);
  assert.equal(lines.find((l) => l.accountCode === g.ACCOUNTS.CASH)!.credit, 1600);
  assert.equal(lines.find((l) => l.accountCode === g.ACCOUNTS.GIFT_CARD_LIABILITY)!.credit, 700);
  assert.throws(() => g.refundPosting({ amount: 100, vat: 0, method: 'CASH', giftCardAmount: 200 }));
});

// ─────────────── الحجوزات ───────────────

const at = (date: string, clock: string) => Date.parse(`${date}T${clock}:00+03:00`);
const hhmm = (ms: number) => new Date(ms + 3 * 3600_000).toISOString().slice(11, 16);

test('الحجوزات: التاريخ والوقت بتوقيت الرياض ويوم الأسبوع', () => {
  const d = domain;
  assert.equal(d.riyadhMidnight('2026-12-20'), Date.parse('2026-12-19T21:00:00Z'));
  assert.equal(d.riyadhDateOf(Date.parse('2026-12-19T21:00:00Z')), '2026-12-20');
  assert.equal(d.riyadhDateOf(Date.parse('2026-12-19T20:59:59Z')), '2026-12-19');
  assert.equal(d.weekdayOf('2026-12-20'), 0); // الأحد
  assert.equal(d.weekdayOf('2026-12-25'), 5); // الجمعة
  assert.equal(d.addDaysToDate('2026-12-31', 1), '2027-01-01');
  assert.ok(d.isIsoDate('2028-02-29'));
  assert.ok(!d.isIsoDate('2026-02-30'));
  assert.ok(!d.isIsoDate('20-12-2026'));
  assert.equal(d.parseClock('24:00'), 1440);
  assert.equal(d.parseClock('09:30:00'), 570);
  assert.equal(d.parseClock('24:30'), null);
  assert.equal(d.parseClock('9:30'), null);
  assert.equal(d.formatClock(570), '09:30');
});

test('الحجوزات: أوقات الفرع بعد منتصف الليل تُقسم على يومين، والمغلق لا يظهر', () => {
  const d = domain;
  const iv = d.branchHoursToIntervals([
    { weekday: 4, opensAt: '16:00', closesAt: '02:00', closed: false }, // الخميس ٤م – ٢ص
    { weekday: 5, opensAt: null, closesAt: null, closed: true },
    { weekday: 6, opensAt: '07:00', closesAt: '07:00', closed: false }, // ٢٤ ساعة
  ]);
  assert.deepEqual(iv, [
    { weekday: 4, startMin: 960, endMin: 1440 },
    { weekday: 5, startMin: 0, endMin: 120 },
    { weekday: 6, startMin: 420, endMin: 1440 },
    { weekday: 0, startMin: 0, endMin: 420 },
  ]);
  // الجمعة مغلقة، لكن سهرة الخميس تمتد لها حتى ٢ص
  const fri = d.dayWindows('2026-12-25', iv);
  assert.equal(fri.length, 1);
  assert.equal(hhmm(fri[0]!.start), '00:00');
  assert.equal(hhmm(fri[0]!.end), '02:00');
});

test('الحجوزات: الأوقات المتاحة تتجنب المحجوز والاستراحة وتقبل الموعد الملاصق', () => {
  const d = domain;
  const date = '2026-12-20';
  // صباحًا ١٠–١٣:٣٠ واستراحة، ومساءً ١٦–١٨
  const windows = d.dayWindows(date, [
    { weekday: 0, startMin: 600, endMin: 810 },
    { weekday: 0, startMin: 960, endMin: 1080 },
  ]);
  const busy = [{ start: at(date, '10:00'), end: at(date, '10:45') }];
  const slots = d.computeSlots({ windows, busy, durationMin: 45, stepMin: 15, notBefore: 0, origin: d.riyadhMidnight(date) }).map(hhmm);
  // يبدأ ١٠:٤٥ مباشرة بعد الحجز (ملاصق)، وآخر وقت صباحي ١٢:٤٥ (ينتهي ١٣:٣٠)
  assert.equal(slots[0], '10:45');
  assert.ok(slots.includes('12:45'));
  assert.ok(!slots.includes('13:00'));
  assert.ok(!slots.includes('10:30'));
  // لا شي في الاستراحة، والمساء حتى ١٧:١٥
  assert.ok(!slots.some((s) => s >= '13:00' && s < '16:00'));
  assert.equal(slots[slots.length - 1], '17:15');
  // أقل مدة قبل الموعد: لا أوقات قبل ١٢:٠٥ والمحاذاة تبقى على ربع الساعة
  const later = d.computeSlots({ windows, busy, durationMin: 45, stepMin: 15, notBefore: at(date, '12:05'), origin: d.riyadhMidnight(date) }).map(hhmm);
  assert.deepEqual(later.slice(0, 3), ['12:15', '12:30', '12:45']);
  // خدمة أطول من أي فترة فاضية
  assert.deepEqual(d.computeSlots({ windows, busy, durationMin: 240, stepMin: 15, notBefore: 0, origin: d.riyadhMidnight(date) }), []);
  assert.ok(d.fitsWindows(at(date, '12:45'), at(date, '13:30'), windows));
  assert.ok(!d.fitsWindows(at(date, '13:00'), at(date, '13:45'), windows));
  assert.ok(d.isAlignedSlot(at(date, '10:45'), d.riyadhMidnight(date), 15));
  assert.ok(!d.isAlignedSlot(at(date, '10:50'), d.riyadhMidnight(date), 15));
  assert.deepEqual(d.unionSlots([[3, 1], [2, 3]]), [1, 2, 3]);
});

test('الحجوزات: الحالات والإجراءات وسياسة إلغاء العميل', () => {
  const d = domain;
  const start = at('2026-12-20', '16:00');
  const b = { status: 'CONFIRMED' as const, startsAt: start };
  const policy = { cancelCutoffMin: 120 };
  assert.deepEqual(d.checkBookingAction('CUSTOMER_CANCEL', b, at('2026-12-20', '14:00'), policy), { ok: true });
  assert.deepEqual(d.checkBookingAction('CUSTOMER_CANCEL', b, at('2026-12-20', '14:01'), policy), { ok: false, code: 'CANCEL_WINDOW_CLOSED' });
  // الموظف يلغي في أي وقت قبل الإنهاء
  assert.deepEqual(d.checkBookingAction('CANCEL', b, at('2026-12-20', '15:59'), policy), { ok: true });
  // عدم الحضور بعد بداية الموعد فقط
  assert.deepEqual(d.checkBookingAction('NO_SHOW', b, at('2026-12-20', '15:59'), policy), { ok: false, code: 'NOT_STARTED' });
  assert.deepEqual(d.checkBookingAction('NO_SHOW', b, start, policy), { ok: true });
  // الحضور مسموح قبل الموعد بساعتين كحد أقصى
  assert.deepEqual(d.checkBookingAction('CHECK_IN', b, at('2026-12-20', '13:59'), policy), { ok: false, code: 'TOO_EARLY' });
  assert.deepEqual(d.checkBookingAction('CHECK_IN', b, at('2026-12-20', '14:00'), policy), { ok: true });
  const inside = { status: 'CHECKED_IN' as const, startsAt: start };
  assert.deepEqual(d.checkBookingAction('RESCHEDULE', inside, start, policy), { ok: false, code: 'ALREADY_CHECKED_IN' });
  assert.deepEqual(d.checkBookingAction('CUSTOMER_CANCEL', inside, at('2026-12-19', '10:00'), policy), { ok: false, code: 'ALREADY_CHECKED_IN' });
  assert.deepEqual(d.checkBookingAction('COMPLETE', inside, start, policy), { ok: true });
  for (const status of ['COMPLETED', 'CANCELLED', 'NO_SHOW'] as const) {
    for (const action of ['CHECK_IN', 'COMPLETE', 'NO_SHOW', 'CANCEL', 'CUSTOMER_CANCEL', 'RESCHEDULE'] as const) {
      assert.deepEqual(d.checkBookingAction(action, { status, startsAt: start }, start, policy), { ok: false, code: 'BOOKING_CLOSED' });
    }
  }
  // التذكير: قبل الموعد بيوم، ولا تذكير إذا فات وقته أو معطل
  assert.equal(d.reminderAt(start, 1440, at('2026-12-18', '10:00')), start - 1440 * 60_000);
  assert.equal(d.reminderAt(start, 1440, at('2026-12-19', '16:00')), null);
  assert.equal(d.reminderAt(start, null, 0), null);
  // «أي موظف»: الأقل حجوزات أولًا
  const order = d.orderResourceCandidates([
    { id: 'b', sort: 0, dayLoad: 3 },
    { id: 'a', sort: 1, dayLoad: 1 },
    { id: 'c', sort: 2, dayLoad: 1 },
  ]);
  assert.deepEqual(order.map((x) => x.id), ['a', 'c', 'b']);
});

// ───────────── الكاميرات (القسم ٣٧ وسيناريو ٢١) ─────────────
const MIN = 60_000;
const camBucket = (start: number, over: Partial<domain.CameraBucket> = {}): domain.CameraBucket => ({
  start,
  frames: 300,
  peopleAvg: 3.5,
  peopleMax: 6,
  queueAvg: 1.25,
  queueMax: 3,
  entries: 4,
  waitSeconds: 90,
  ...over,
});

test('الكاميرات: حالة الاتصال — بدون نبضة ٩٠ ثانية أو بث مقطوع = غير متصلة، والموقوفة والملغاة لها حالتها', () => {
  const now = Date.parse('2026-12-15T10:00:00Z');
  const c = (o: Partial<{ status: domain.CameraStatus; lastSeenAt: number | null; streamUp: boolean }>) =>
    domain.cameraConnection({ status: 'ACTIVE', lastSeenAt: now - 10_000, streamUp: true, ...o }, now);
  assert.equal(c({}), 'ONLINE');
  assert.equal(c({ lastSeenAt: null }), 'NEVER');
  assert.equal(c({ lastSeenAt: now - 90_000 }), 'ONLINE');
  assert.equal(c({ lastSeenAt: now - 90_001 }), 'OFFLINE');
  assert.equal(c({ streamUp: false }), 'OFFLINE', 'خدمة التحليل شغالة لكن البث نفسه منقطع');
  assert.equal(c({ status: 'PAUSED' }), 'PAUSED');
  assert.equal(c({ status: 'REVOKED', lastSeenAt: null }), 'REVOKED');
});

test('الكاميرات: الدقيقة تُقبل فقط إذا انتهت وبعد الربط وأرقامها متسقة', () => {
  const now = Date.parse('2026-12-15T10:00:30Z');
  const paired = Date.parse('2026-12-15T09:30:20Z');
  const ok = Date.parse('2026-12-15T09:58:00Z');
  const check = (b: domain.CameraBucket) => domain.checkBucket(b, { now, firstPairedAt: paired });
  assert.equal(check(camBucket(ok)), null);
  assert.equal(check(camBucket(Date.parse('2026-12-15T09:30:00Z'))), null, 'دقيقة الربط نفسها مقبولة');
  assert.equal(check(camBucket(ok + 1000)), 'NOT_ALIGNED');
  assert.equal(check(camBucket(Date.parse('2026-12-15T10:00:00Z'))), 'NOT_FINISHED', 'الدقيقة الحالية ما انتهت');
  assert.equal(check(camBucket(Date.parse('2026-12-15T09:29:00Z'))), 'BEFORE_PAIRING', 'ما فيه أرقام قبل وجود الكاميرا');
  assert.equal(domain.checkBucket(camBucket(Date.parse('2026-12-14T09:58:00Z')), { now, firstPairedAt: 0 }), 'TOO_OLD');
  assert.equal(check(camBucket(ok, { frames: 0 })), 'NO_FRAMES');
  assert.equal(check(camBucket(ok, { peopleMax: 501 })), 'OUT_OF_RANGE');
  assert.equal(check(camBucket(ok, { entries: -1 })), 'OUT_OF_RANGE');
  assert.equal(check(camBucket(ok, { peopleAvg: 6.5 })), 'INCONSISTENT', 'المتوسط أكبر من الأعلى');
  assert.equal(check(camBucket(ok, { queueMax: 7 })), 'INCONSISTENT', 'الطابور أكثر من الموجودين');
  assert.equal(check(camBucket(ok, { queueAvg: null })), 'INCONSISTENT');
  assert.equal(check(camBucket(ok, { queueAvg: null, queueMax: null })), 'INCONSISTENT', 'وقت انتظار بدون منطقة طابور');
  assert.equal(check(camBucket(ok, { queueAvg: null, queueMax: null, waitSeconds: null, entries: null })), null, 'بدون منطقة ولا خط: الموجودون فقط');
});

test('الكاميرات (سيناريو ٢١): الساعة بدون أرقام «لا بيانات» وليست صفرًا، والملخص من الدقائق المرصودة فقط', () => {
  const day0 = domain.riyadhMidnight('2026-12-15');
  const at = (h: number, m: number) => day0 + h * 3_600_000 + m * MIN;
  const buckets = [
    camBucket(at(9, 0), { peopleAvg: 2, peopleMax: 4, entries: 3, waitSeconds: 60 }),
    camBucket(at(9, 1), { peopleAvg: 4, peopleMax: 7, entries: 5, waitSeconds: null }),
    camBucket(at(11, 30), { peopleAvg: 1, peopleMax: 1, queueAvg: 0, queueMax: 0, entries: 0, waitSeconds: null }),
  ];
  const hours = domain.hourlyStats(buckets, '2026-12-15');
  assert.equal(hours.length, 24);
  assert.deepEqual(hours[9], { hour: 9, minutes: 2, peopleAvg: 3, peopleMax: 7, queueAvg: 1.25, entries: 8, waitSeconds: 60 });
  assert.deepEqual(hours[10], { hour: 10, minutes: 0, peopleAvg: null, peopleMax: null, queueAvg: null, entries: null, waitSeconds: null }, 'ساعة الانقطاع');
  assert.equal(hours[11]!.entries, 0, 'صفر داخلين مرصود يختلف عن لا بيانات');
  // دقيقة من يوم ثاني ما تدخل
  assert.equal(domain.hourlyStats([camBucket(at(24, 0))], '2026-12-15').every((h) => h.minutes === 0), true);

  const s = domain.summarizeBuckets(buckets);
  assert.deepEqual(s, { minutes: 3, entries: 8, peopleAvg: 2.33, peopleMax: 7, queueMax: 3, waitSeconds: 60, firstAt: at(9, 0), lastAt: at(11, 30) });
  assert.deepEqual(domain.summarizeBuckets([]), { minutes: 0, entries: null, peopleAvg: null, peopleMax: null, queueMax: null, waitSeconds: null, firstAt: null, lastAt: null });
});

test('الكاميرات (سيناريو ٢١): رقم «الآن» فقط من كاميرا متصلة ودقيقة حديثة', () => {
  const now = Date.parse('2026-12-15T10:00:30Z');
  const latest = camBucket(Date.parse('2026-12-15T09:59:00Z'), { peopleAvg: 3.6, queueAvg: 1.4 });
  assert.deepEqual(domain.currentReading(latest, 'ONLINE', now), { people: 4, queue: 1, at: latest.start });
  assert.equal(domain.currentReading(latest, 'OFFLINE', now), null, 'غير متصلة: بدون رقم');
  assert.equal(domain.currentReading(latest, 'PAUSED', now), null);
  assert.equal(domain.currentReading(null, 'ONLINE', now), null, 'متصلة لكن ما وصلت أول دقيقة');
  assert.equal(domain.currentReading(latest, 'ONLINE', now + 3 * MIN), null, 'آخر دقيقة قديمة');
});

test('الكاميرات: ساعات الذروة واقتراح الموظفين من الساعات المغطاة فقط، وتنبيه الطابور بدقائق متتالية', () => {
  const day0 = domain.riyadhMidnight('2026-12-14');
  const buckets: domain.CameraBucket[] = [];
  for (const d of [0, 1]) {
    for (let m = 0; m < 30; m++) {
      buckets.push(camBucket(day0 + d * 86_400_000 + 9 * 3_600_000 + m * MIN, { peopleAvg: 2, peopleMax: 3, entries: 1 })); // ٩ ص: ٦٠ داخل/ساعة
      buckets.push(camBucket(day0 + d * 86_400_000 + 13 * 3_600_000 + m * MIN, { peopleAvg: 5, peopleMax: 8, entries: 2 })); // ١ م: ١٢٠/ساعة
    }
  }
  for (let m = 0; m < 10; m++) buckets.push(camBucket(day0 + 20 * 3_600_000 + m * MIN, { peopleAvg: 9, peopleMax: 9, entries: 9 })); // ١٠ دقائق فقط
  const profile = domain.hourProfile(buckets);
  assert.deepEqual(profile[9], { hour: 9, minutes: 60, days: 2, peopleAvg: 2, arrivalsPerHour: 60 });
  assert.equal(profile[13]!.arrivalsPerHour, 120);
  assert.equal(profile[20]!.arrivalsPerHour, null, 'تغطية أقل من نصف ساعة');
  assert.equal(profile[3]!.peopleAvg, null);
  assert.deepEqual(domain.peakHours(profile), [{ hour: 13, peopleAvg: 5 }, { hour: 9, peopleAvg: 2 }], 'ساعة ٨ م ما تدخل (تغطية ناقصة)');
  const plan = domain.staffingPlan(profile, 25);
  assert.deepEqual(plan[9], { hour: 9, arrivalsPerHour: 60, staff: 3 });
  assert.deepEqual(plan[13], { hour: 13, arrivalsPerHour: 120, staff: 5 });
  assert.equal(plan[20]!.staff, null, 'بدون أرقام كافية: بدون اقتراح');
  assert.throws(() => domain.staffingPlan(profile, 0));

  const q = (m: number, queueMax: number | null) => ({ start: day0 + m * MIN, queueMax });
  assert.equal(domain.queueAlertDue([q(1, 6), q(2, 7), q(3, 6)], 6), true);
  assert.equal(domain.queueAlertDue([q(1, 6), q(2, 5), q(3, 6)], 6), false);
  assert.equal(domain.queueAlertDue([q(1, 6), q(2, 7), q(4, 6)], 6), false, 'فجوة = ما فيه أرقام، ما نفترض الطابور استمر');
  assert.equal(domain.queueAlertDue([q(1, 9), q(2, 9)], 6), false);
  assert.equal(domain.queueAlertDue([q(1, null), q(2, 9), q(3, 9)], 6), false);

  assert.equal(domain.isValidZone({ x: 50, y: 30, w: 35, h: 40 }), true);
  assert.equal(domain.isValidZone({ x: 70, y: 30, w: 35, h: 40 }), false, 'تطلع برا الصورة');
  assert.equal(domain.isValidZone({ x: 10, y: 10, w: 2, h: 40 }), false);
  assert.equal(domain.isValidLine({ x1: 15, y1: 20, x2: 15, y2: 80 }), true);
  assert.equal(domain.isValidLine({ x1: 15, y1: 20, x2: 16, y2: 21 }), false, 'قصير جدًا');
});

// ─────────────── المشتريات والموردون ───────────────

test('المشتريات: مبالغ السطر بالعبوات والضريبة وتكلفة وحدة المخزون (مسجلة وغير مسجلة)', () => {
  const recoverable = domain.lineAmounts({ quantity: 5, packSize: 12000, unitPrice: 9000, vatRateBp: 1500, vatRecoverable: true });
  assert.deepEqual(recoverable, { subtotal: 45000, vat: 6750, inventoryValue: 45000, recoverableVat: 6750, baseQuantity: 60000, unitCost: 0.75 });
  const notRecoverable = domain.lineAmounts({ quantity: 5, packSize: 12000, unitPrice: 9000, vatRateBp: 1500, vatRecoverable: false });
  assert.equal(notRecoverable.inventoryValue, 51750, 'الضريبة غير المستردة جزء من التكلفة');
  assert.equal(notRecoverable.recoverableVat, 0);
  assert.equal(notRecoverable.unitCost, 0.8625);
  // تقريب نصف للأعلى بأعداد صحيحة: ١٫٠٠٥ × ٩٫٩٩ = ١٠٫٠٣٩٩٥ ← ١٠٫٠٤
  const rounded = domain.lineAmounts({ quantity: 1.005, packSize: 1, unitPrice: 999, vatRateBp: 1500, vatRecoverable: true });
  assert.equal(rounded.subtotal, 1004);
  assert.equal(rounded.vat, 151);
  assert.equal(domain.lineAmounts({ quantity: 1, packSize: 1, unitPrice: 1010, vatRateBp: 1500, vatRecoverable: true }).vat, 152, '١٥١٫٥ ← ١٥٢');
  assert.equal(domain.lineAmounts({ quantity: 0, packSize: 1000, unitPrice: 500, vatRateBp: 0, vatRecoverable: true }).unitCost, null);
  assert.throws(() => domain.lineAmounts({ quantity: 1.0005, packSize: 1, unitPrice: 1, vatRateBp: 0, vatRecoverable: true }), domain.PurchasingError);
  assert.throws(() => domain.lineAmounts({ quantity: 1, packSize: 0, unitPrice: 1, vatRateBp: 0, vatRecoverable: true }), domain.PurchasingError);
  const totals = domain.documentTotals([recoverable, rounded]);
  assert.deepEqual(totals, { subtotal: 46004, vat: 6901, inventoryValue: 46004, recoverableVat: 6901, total: 52905 });
  assert.equal(domain.pricePerBaseUnit(9000, 12000), 0.75);
});

test('المشتريات: حالات أمر الشراء والاستلام الجزئي والكامل', () => {
  assert.equal(domain.canTransitionPurchaseOrder('DRAFT', 'PENDING_APPROVAL'), true);
  assert.equal(domain.canTransitionPurchaseOrder('PENDING_APPROVAL', 'DRAFT'), true, 'الرفض يرجعه مسودة');
  assert.equal(domain.canTransitionPurchaseOrder('SENT', 'DRAFT'), false);
  assert.equal(domain.canTransitionPurchaseOrder('PARTIALLY_RECEIVED', 'CLOSED'), true);
  assert.equal(domain.canTransitionPurchaseOrder('RECEIVED', 'CLOSED'), false);
  assert.equal(domain.canTransitionPurchaseOrder('PARTIALLY_RECEIVED', 'CANCELLED'), false, 'ما يُلغى بعد استلام');
  assert.deepEqual([...domain.PO_RECEIVABLE_STATUSES], ['APPROVED', 'SENT', 'PARTIALLY_RECEIVED']);
  assert.equal(domain.statusAfterReceipt([{ quantity: 5, receivedQuantity: 5 }, { quantity: 2.5, receivedQuantity: 1 }]), 'PARTIALLY_RECEIVED');
  assert.equal(domain.statusAfterReceipt([{ quantity: 5, receivedQuantity: 5 }, { quantity: 2.5, receivedQuantity: 2.5 }]), 'RECEIVED');
  assert.equal(domain.remainingQuantity(2.5, 1), 1.5);
  assert.equal(domain.remainingQuantity(1, 1), 0);
});

test('المشتريات: متوسط التكلفة المرجح والإرجاع يعكسه، والقيود متوازنة وتتعاكس', () => {
  assert.equal(domain.weightedAverageCost({ onHand: 1000, currentCost: 0.5, quantity: 1000, unitCost: 0.75 }), 0.625);
  assert.equal(domain.weightedAverageCost({ onHand: -200, currentCost: 0.5, quantity: 1000, unitCost: 0.75 }), 0.75, 'الرصيد السالب يُعامل صفرًا');
  assert.equal(domain.weightedAverageCost({ onHand: 0, currentCost: null, quantity: 10, unitCost: 3 }), 3);
  assert.equal(domain.costAfterReturn({ onHand: 2000, currentCost: 0.625, quantity: 1000, unitCost: 0.75 }), 0.5, 'الإرجاع يرجع التكلفة السابقة');
  assert.equal(domain.costAfterReturn({ onHand: 500, currentCost: 0.6, quantity: 500, unitCost: 0.75 }), 0.6, 'ما بقى رصيد: التكلفة كما هي');

  const t = { inventoryValue: 45000, recoverableVat: 6750, total: 51750 };
  const receipt = domain.receiptPosting(t);
  assert.deepEqual(receipt, [
    { accountCode: '1200', debit: 45000, credit: 0 },
    { accountCode: '1300', debit: 6750, credit: 0 },
    { accountCode: '2000', debit: 0, credit: 51750 },
  ]);
  const ret = domain.supplierReturnPosting(t);
  assert.deepEqual(domain.compactLines([...receipt, ...ret]), [], 'المرتجع الكامل يلغي أثر الاستلام');
  assert.deepEqual(domain.receiptPosting({ inventoryValue: 0, recoverableVat: 0, total: 0 }), [], 'استلام مرفوض كله: بدون قيد');
  assert.throws(() => domain.receiptPosting({ inventoryValue: 10, recoverableVat: 1, total: 12 }), domain.PurchasingError);
  assert.deepEqual(domain.supplierPaymentPosting({ amount: 30000, method: 'BANK_TRANSFER' }), [
    { accountCode: '2000', debit: 30000, credit: 0 },
    { accountCode: '1030', debit: 0, credit: 30000 },
  ]);
  assert.equal(domain.supplierPaymentPosting({ amount: 100, method: 'CASH' })[1]!.accountCode, '1000');
});

test('الذمم: توزيع الدفعات على الأقدم استحقاقًا وأعمار المستحقات', () => {
  const docs = [
    { id: 'A', amount: 1000, date: '2026-01-01', dueDate: '2026-01-10' },
    { id: 'B', amount: 500, date: '2026-01-02', dueDate: '2026-01-05' },
    { id: 'C', amount: 700, date: '2026-01-20', dueDate: '2026-02-01' },
    { id: 'D', amount: 300, date: '2026-02-10', dueDate: '2026-03-10' },
  ];
  const allocated = domain.allocateCredits(docs, 800);
  assert.deepEqual(
    allocated.map((d) => [d.id, d.settled, d.outstanding]),
    [
      ['B', 500, 0],
      ['A', 300, 700],
      ['C', 0, 700],
      ['D', 0, 300],
    ],
  );
  assert.deepEqual(domain.agingBuckets(allocated, '2026-02-15'), { current: 300, d1_30: 700, d31_60: 700, d61_90: 0, d90plus: 0, overdue: 1400, total: 1700 });
  assert.equal(domain.allocateCredits(docs, 5000).every((d) => d.outstanding === 0), true);
  assert.equal(domain.dateDiffDays('2026-01-10', '2026-02-15'), 36);
  assert.equal(domain.dueDateFrom('2026-12-20', 30), '2027-01-19');
});

test('الموردون: التقييم من الاستلامات الفعلية فقط ومقارنة الأسعار بوحدة المخزون', () => {
  assert.deepEqual(domain.supplierScore([]), { receipts: 0, onTimeBp: null, onTimeSample: 0, qualityAvg: null, qualitySample: 0, acceptanceBp: null }, 'بدون بيانات: لا رقم مفترض');
  assert.deepEqual(
    domain.supplierScore([
      { onTime: true, qualityRating: 5, acceptedValue: 900, rejectedValue: 100 },
      { onTime: false, qualityRating: 4, acceptedValue: 1000, rejectedValue: 0 },
      { onTime: null, qualityRating: null, acceptedValue: 0, rejectedValue: 0 },
    ]),
    { receipts: 3, onTimeBp: 5000, onTimeSample: 2, qualityAvg: 4.5, qualitySample: 2, acceptanceBp: 9500 },
  );
  const ranked = domain.compareOffers([
    { supplierItemId: 'b', unitPrice: 800, packSize: 1000 },
    { supplierItemId: 'a', unitPrice: 9000, packSize: 12000 },
  ]);
  assert.deepEqual(
    ranked.map((o) => [o.supplierItemId, o.pricePerUnit, o.rank, o.aboveBestBp]),
    [
      ['a', 0.75, 1, 0],
      ['b', 0.8, 2, 667],
    ],
    'الكرتون الأغلى سعرًا أرخص للمل',
  );
  assert.equal(domain.normalizeInvoiceNo(' inv-٠٠١٢  a '), 'INV-0012 A');
});

// ─────────────── المصروفات ───────────────

test('المصروفات: القيد حسب الفئة وطريقة الدفع والضريبة القابلة للاسترداد', () => {
  assert.deepEqual(domain.expensePosting({ category: 'RENT', amount: 115000, vat: 15000, vatRecoverable: true, method: 'CASH' }), [
    { accountCode: '6100', debit: 100000, credit: 0 },
    { accountCode: '1300', debit: 15000, credit: 0 },
    { accountCode: '1000', debit: 0, credit: 115000 },
  ]);
  assert.deepEqual(domain.expensePosting({ category: 'RENT', amount: 115000, vat: 15000, vatRecoverable: false, method: 'BANK' }), [
    { accountCode: '6100', debit: 115000, credit: 0 },
    { accountCode: '1030', debit: 0, credit: 115000 },
  ]);
  assert.deepEqual(domain.expensePosting({ category: 'RAW_MATERIALS', amount: 5000, vat: 0, vatRecoverable: true, method: 'PETTY_CASH' }), [
    { accountCode: '5000', debit: 5000, credit: 0 },
    { accountCode: '1400', debit: 0, credit: 5000 },
  ]);
  assert.equal(domain.expensePosting({ category: 'ELECTRICITY', amount: 900, vat: 0, vatRecoverable: true, method: 'PAYABLE' })[1]!.accountCode, '2000');
  assert.throws(() => domain.expensePosting({ category: 'OTHER', amount: 100, vat: 100, vatRecoverable: true, method: 'CASH' }), domain.ExpenseError);
  assert.equal(domain.EXPENSE_CATEGORY_KEYS.length, 11);
  assert.equal(domain.maxInclusiveVat(115000, 1500), 15000);
  assert.equal(domain.maxInclusiveVat(100, 1500), 14, 'تقريب للأعلى يتحمل فرق الهللة');
  assert.equal(domain.inclusiveVat(100, 1500), 13);
  assert.equal(domain.inclusiveVat(115, 1500), 15);
});

test('العهد: الصرف والتسوية بالفرق (ترجيع أو تعويض أو بدون قيد)', () => {
  assert.deepEqual(domain.advanceIssuePosting({ amount: 50000, fundedFrom: 'CASH' }), [
    { accountCode: '1400', debit: 50000, credit: 0 },
    { accountCode: '1000', debit: 0, credit: 50000 },
  ]);
  assert.equal(domain.advanceSettlement({ amount: 50000, spent: 42000 }).settlementAmount, 8000);
  assert.deepEqual(domain.advanceSettlementPosting({ settlementAmount: 8000, method: 'CASH' }), [
    { accountCode: '1000', debit: 8000, credit: 0 },
    { accountCode: '1400', debit: 0, credit: 8000 },
  ]);
  assert.deepEqual(domain.advanceSettlementPosting({ settlementAmount: -3000, method: 'BANK' }), [
    { accountCode: '1400', debit: 3000, credit: 0 },
    { accountCode: '1030', debit: 0, credit: 3000 },
  ]);
  assert.deepEqual(domain.advanceSettlementPosting({ settlementAmount: 0, method: 'CASH' }), []);
});

test('الاعتماد: صاحب المنشأة تلقائي، حد الاعتماد التلقائي، لا أحد يعتمد ما أنشأه، وحد كل دور', () => {
  assert.equal(domain.autoApprovalMode({ amount: 999999, creatorRole: 'OWNER', autoApproveMax: null }), 'OWNER_SELF');
  assert.equal(domain.autoApprovalMode({ amount: 5000, creatorRole: 'CASHIER', autoApproveMax: 5000 }), 'AUTO_LIMIT');
  assert.equal(domain.autoApprovalMode({ amount: 5001, creatorRole: 'CASHIER', autoApproveMax: 5000 }), null);
  assert.equal(domain.autoApprovalMode({ amount: 1, creatorRole: 'GENERAL_MANAGER', autoApproveMax: null }), null, 'المدير العام يحتاج معتمدًا آخر');
  const base = { creatorId: 'u1', approverId: 'u2', limits: { ACCOUNTANT: 100000 } as Partial<Record<domain.MerchantRole, number>> };
  assert.deepEqual(domain.checkApproval({ ...base, approverId: 'u1', approverRole: 'OWNER', amount: 10 }), { ok: false, reason: 'SELF_APPROVAL' });
  assert.deepEqual(domain.checkApproval({ ...base, approverRole: 'ACCOUNTANT', amount: 100001 }), { ok: false, reason: 'OVER_LIMIT', limit: 100000 });
  assert.deepEqual(domain.checkApproval({ ...base, approverRole: 'ACCOUNTANT', amount: 100000 }), { ok: true });
  assert.deepEqual(domain.checkApproval({ ...base, approverRole: 'BRANCH_MANAGER', amount: 9e9 }), { ok: true }, 'دور بدون حد');
  assert.deepEqual(domain.checkApproval({ ...base, approverRole: 'OWNER', amount: 9e9 }), { ok: true });
  assert.deepEqual(domain.parseApprovalLimits({ ACCOUNTANT: 5, BRANCH_MANAGER: 0 }), { ACCOUNTANT: 5, BRANCH_MANAGER: 0 });
  assert.throws(() => domain.parseApprovalLimits({ OWNER: 5 }), domain.ExpenseError, 'صاحب المنشأة بلا حد');
  assert.throws(() => domain.parseApprovalLimits({ ACCOUNTANT: -1 }), domain.ExpenseError);
  assert.throws(() => domain.parseApprovalLimits({ FOO: 1 }), domain.ExpenseError);
  assert.throws(() => domain.parseApprovalLimits([]), domain.ExpenseError);
});

test('الميزانية: التنبيه المبكر والتجاوز مرة واحدة عند العبور', () => {
  assert.equal(domain.budgetLevel(7999, 10000, 8000), 'OK');
  assert.equal(domain.budgetLevel(8000, 10000, 8000), 'WARN');
  assert.equal(domain.budgetLevel(10000, 10000, 8000), 'WARN', 'بلوغ الميزانية ليس تجاوزًا');
  assert.equal(domain.budgetLevel(10001, 10000, 8000), 'OVER');
  assert.equal(domain.budgetCrossing(7000, 8500, 10000, 8000), 'WARN');
  assert.equal(domain.budgetCrossing(8500, 9000, 10000, 8000), null);
  assert.equal(domain.budgetCrossing(8500, 12000, 10000, 8000), 'OVER');
  assert.equal(domain.budgetCrossing(7000, 12000, 10000, 8000), 'OVER');
  assert.equal(domain.budgetCrossing(12000, 13000, 10000, 8000), null);
  assert.throws(() => domain.budgetLevel(1, 0, 8000), domain.ExpenseError);
});

test('كشف تكرار المصروف: نفس المبلغ خلال ٣ أيام لنفس المورد أو المستفيد أو الفئة', () => {
  const a = { amount: 5000, date: '2026-12-10', supplierId: null, payee: 'مؤسسة الأمانة للصيانة', category: 'MAINTENANCE' as const };
  assert.equal(domain.isPossibleDuplicate(a, { ...a, payee: 'مؤسسه الامانه  للصيانة', date: '2026-12-12' }), true, 'كتابة مختلفة لنفس الاسم');
  assert.equal(domain.isPossibleDuplicate(a, { ...a, date: '2026-12-14' }), false, '٤ أيام');
  assert.equal(domain.isPossibleDuplicate(a, { ...a, amount: 5001 }), false);
  assert.equal(domain.isPossibleDuplicate({ ...a, supplierId: 's1' }, { ...a, supplierId: 's1', payee: null }), true);
  assert.equal(domain.isPossibleDuplicate({ ...a, supplierId: 's1' }, { ...a, supplierId: null }), false);
  const bare = { ...a, payee: null };
  assert.equal(domain.isPossibleDuplicate(bare, { ...bare, date: '2026-12-09' }), true, 'بدون مورد ومستفيد: نفس الفئة');
  assert.equal(domain.isPossibleDuplicate(bare, { ...bare, category: 'RENT' }), false);
  assert.equal(domain.normalizePayee('  الأمانـــة  '), 'الامانه');
});

test('المصروفات المتكررة: الموعد التالي والمتأخر يُولَّد كله بحد أعلى وحتى تاريخ الانتهاء', () => {
  assert.equal(domain.nextRecurringDate('MONTHLY', '2026-01-28'), '2026-02-28');
  assert.equal(domain.nextRecurringDate('QUARTERLY', '2026-11-15'), '2027-02-15');
  assert.equal(domain.nextRecurringDate('YEARLY', '2026-03-01'), '2027-03-01');
  assert.equal(domain.nextRecurringDate('WEEKLY', '2026-12-28'), '2027-01-04');
  assert.throws(() => domain.nextRecurringDate('MONTHLY', '2026-01-29'), domain.ExpenseError);
  assert.deepEqual(domain.duePeriods({ frequency: 'MONTHLY', nextDate: '2026-09-05', today: '2026-12-21' }), {
    periods: ['2026-09-05', '2026-10-05', '2026-11-05', '2026-12-05'],
    nextDate: '2027-01-05',
  });
  assert.deepEqual(domain.duePeriods({ frequency: 'MONTHLY', nextDate: '2026-09-05', today: '2026-12-21', endDate: '2026-10-31' }), { periods: ['2026-09-05', '2026-10-05'], nextDate: '2026-11-05' });
  assert.deepEqual(domain.duePeriods({ frequency: 'MONTHLY', nextDate: '2026-09-05', today: '2026-12-21', max: 2 }), { periods: ['2026-09-05', '2026-10-05'], nextDate: '2026-11-05' });
  assert.deepEqual(domain.duePeriods({ frequency: 'WEEKLY', nextDate: '2026-12-22', today: '2026-12-21' }), { periods: [], nextDate: '2026-12-22' });
});

test('نقطة التعادل: من المبيعات والتكاليف المتغيرة والثابتة، ولا تُحسب بدون مبيعات أو بهامش سالب', () => {
  assert.deepEqual(domain.breakEven({ sales: 10_000_000, variableCosts: 4_000_000, fixedCosts: 3_000_000 }), {
    status: 'OK',
    sales: 10_000_000,
    variableCosts: 4_000_000,
    fixedCosts: 3_000_000,
    contributionMargin: 6_000_000,
    marginRatioBp: 6000,
    breakEvenSales: 5_000_000,
    safetyMargin: 5_000_000,
  });
  const up = domain.breakEven({ sales: 7, variableCosts: 4, fixedCosts: 5 });
  assert.equal(up.status === 'OK' && up.breakEvenSales, 12, 'تقريب للأعلى (١١٫٦٧)');
  assert.deepEqual(domain.breakEven({ sales: 0, variableCosts: 0, fixedCosts: 500 }), { status: 'NO_SALES', fixedCosts: 500 });
  assert.equal(domain.breakEven({ sales: 100, variableCosts: 120, fixedCosts: 500 }).status, 'NEGATIVE_MARGIN');
  assert.equal(domain.changeBp(1000, 1500), 5000);
  assert.equal(domain.changeBp(2000, 1500), -2500);
  assert.equal(domain.changeBp(0, 5), null);
});
