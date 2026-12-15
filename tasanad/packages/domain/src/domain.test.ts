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
