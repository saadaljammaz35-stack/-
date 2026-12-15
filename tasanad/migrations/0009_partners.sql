-- ════════════════════════════════════════════════════════════════════
-- تسنّد — الترحيل ٠٠٩: برنامج شركاء تسنّد (القسم ٤٦ وسيناريو ١٨) واسترداد دفعات الاشتراك
--
-- - الشريك مستخدم عادي انضم للبرنامج: كود إحالة فريد، وحساب بنكي (آيبان) للسحب.
-- - الزيارات أعداد يومية فقط، بدون عنوان IP ولا أي بيانات عن الزائر.
-- - الإحالة مرة واحدة لكل مستخدم ومرة واحدة لكل منشأة (منع احتساب العميل أكثر من مرة).
--   الإحالة الذاتية والعميل الحالي يُسجَّلان مرفوضين بسببهما ولا يُحتسبان.
-- - شروط الإحالة (النسبة، المدة، شمول الرسوم لمرة واحدة) تُثبَّت لحظة التأهل (أول دفعة)، فتغيير
--   الإعداد من لوحة المؤسس يسري على الإحالات الجديدة ولا يغيّر اتفاقًا قائمًا.
-- - سجل العمولات إلحاقي: عمولة واحدة لكل دفعة (قيد فريد يمنع الاحتساب المكرر مع الإشعار المكرر)،
--   وكل عملية استرداد تضيف سطرًا سالبًا مرتبطًا بها.
-- - السحب: طلب ← اعتماد ← تحويل يدوي يُسجَّل برقمه. طلب مفتوح واحد فقط لكل شريك.
-- - كل الجداول للمنصة فقط: دور التطبيق (منشآت التجار) ما يصل لها.
-- ════════════════════════════════════════════════════════════════════

CREATE TABLE partners (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL UNIQUE REFERENCES users(id),
  code               text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9]{4,12}$'),
  status             text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','SUSPENDED')),
  status_reason      text CHECK (char_length(status_reason) <= 300),
  -- حساب السحب: آيبان سعودي واسم المستفيد كما في البنك
  payout_iban        text CHECK (payout_iban ~ '^SA[0-9]{22}$'),
  payout_name        text CHECK (char_length(payout_name) BETWEEN 2 AND 120),
  -- آخر تغيير لحساب السحب (يظهر للمالية عند اعتماد السحب: تغيير حديث قبل الطلب يستاهل تحقق)
  payout_updated_at  timestamptz,
  terms_accepted_at  timestamptz NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CHECK ((payout_iban IS NULL) = (payout_name IS NULL)),
  CHECK ((payout_iban IS NULL) = (payout_updated_at IS NULL))
);
CREATE TRIGGER partners_touch BEFORE UPDATE ON partners FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- زيارات رابط الإحالة: عدد لكل يوم (بتوقيت الرياض) فقط
CREATE TABLE partner_visit_days (
  partner_id  uuid NOT NULL REFERENCES partners(id),
  day         date NOT NULL,
  visits      int NOT NULL DEFAULT 0 CHECK (visits >= 0),
  PRIMARY KEY (partner_id, day)
);

CREATE TABLE partner_referrals (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id        uuid NOT NULL REFERENCES partners(id),
  -- التاجر المُحال (مرة واحدة لكل مستخدم)
  user_id           uuid NOT NULL UNIQUE REFERENCES users(id),
  -- منشأته الأولى بعد الإحالة (مرة واحدة لكل منشأة)
  tenant_id         uuid UNIQUE REFERENCES tenants(id),
  -- LINK: من رابط الشريك (كوكي في المتصفح)، CODE: كتب الكود بنفسه
  source            text NOT NULL CHECK (source IN ('LINK','CODE')),
  status            text NOT NULL DEFAULT 'SIGNED_UP' CHECK (status IN ('SIGNED_UP','QUALIFIED','REJECTED')),
  reject_reason     text CHECK (reject_reason IN ('SELF_REFERRAL','EXISTING_CUSTOMER')),
  -- شروط الاتفاق المثبتة عند التأهل
  rate_bp           int CHECK (rate_bp BETWEEN 0 AND 5000),
  duration_months   int CHECK (duration_months BETWEEN 1 AND 60),
  include_one_time  boolean,
  qualified_at      timestamptz,
  window_ends_at    timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'REJECTED') = (reject_reason IS NOT NULL)),
  CHECK (status <> 'QUALIFIED' OR (tenant_id IS NOT NULL AND qualified_at IS NOT NULL AND window_ends_at > qualified_at
                                   AND rate_bp IS NOT NULL AND duration_months IS NOT NULL AND include_one_time IS NOT NULL))
);
CREATE INDEX partner_referrals_partner_idx ON partner_referrals (partner_id, created_at DESC);

-- ───────────── استرداد دفعات اشتراك المنصة ─────────────
CREATE TABLE platform_refunds (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  payment_id  uuid NOT NULL REFERENCES platform_payments(id),
  amount      bigint NOT NULL CHECK (amount > 0),
  reason      text NOT NULL CHECK (char_length(reason) BETWEEN 3 AND 300),
  is_test     boolean NOT NULL,
  created_by  uuid NOT NULL REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX platform_refunds_payment_idx ON platform_refunds (payment_id);
CREATE TRIGGER platform_refunds_append_only BEFORE UPDATE OR DELETE ON platform_refunds FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
ALTER TABLE platform_payments ADD CONSTRAINT platform_payments_refund_within_amount CHECK (refunded_amount >= 0 AND refunded_amount <= amount);

-- ───────────── سجل عمولات الشركاء (إلحاقي) ─────────────
CREATE TABLE partner_commissions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id    uuid NOT NULL REFERENCES partners(id),
  referral_id   uuid NOT NULL REFERENCES partner_referrals(id),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  payment_id    uuid NOT NULL REFERENCES platform_payments(id),
  refund_id     uuid UNIQUE REFERENCES platform_refunds(id),
  kind          text NOT NULL CHECK (kind IN ('EARNED','REVERSED')),
  -- EARNED: وعاء العمولة (قبل الضريبة)؛ REVERSED: المبلغ المسترد
  base          bigint NOT NULL CHECK (base >= 0),
  rate_bp       int NOT NULL CHECK (rate_bp BETWEEN 0 AND 5000),
  amount        bigint NOT NULL,
  -- بعد هذا الوقت تصير متاحة للسحب (قبله «معلقة»)؛ العكس يأخذ وقت العمولة الأصلية
  available_at  timestamptz NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'EARNED' AND amount > 0 AND refund_id IS NULL) OR (kind = 'REVERSED' AND amount < 0 AND refund_id IS NOT NULL))
);
-- عمولة واحدة فقط لكل دفعة
CREATE UNIQUE INDEX partner_commissions_one_per_payment ON partner_commissions (payment_id) WHERE kind = 'EARNED';
CREATE INDEX partner_commissions_partner_idx ON partner_commissions (partner_id, created_at DESC);
CREATE TRIGGER partner_commissions_append_only BEFORE UPDATE OR DELETE ON partner_commissions FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- ───────────── طلبات السحب ─────────────
CREATE TABLE partner_payouts (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id        uuid NOT NULL REFERENCES partners(id),
  amount            bigint NOT NULL CHECK (amount > 0),
  status            text NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED','APPROVED','PAID','REJECTED')),
  -- نسخة من حساب السحب وقت الطلب
  iban              text NOT NULL CHECK (iban ~ '^SA[0-9]{22}$'),
  beneficiary_name  text NOT NULL CHECK (char_length(beneficiary_name) BETWEEN 2 AND 120),
  account_updated_at timestamptz NOT NULL,
  requested_at      timestamptz NOT NULL DEFAULT now(),
  decided_by        uuid REFERENCES users(id),
  decided_at        timestamptz,
  reject_reason     text CHECK (char_length(reject_reason) BETWEEN 3 AND 300),
  paid_by           uuid REFERENCES users(id),
  paid_at           timestamptz,
  -- رقم الحوالة البنكية (التحويل يدوي خارج النظام)
  transfer_ref      text CHECK (char_length(transfer_ref) BETWEEN 3 AND 80),
  CHECK (status = 'REQUESTED' OR (decided_by IS NOT NULL AND decided_at IS NOT NULL)),
  CHECK ((status = 'REJECTED') = (reject_reason IS NOT NULL)),
  CHECK ((status = 'PAID') = (paid_at IS NOT NULL AND paid_by IS NOT NULL AND transfer_ref IS NOT NULL))
);
CREATE UNIQUE INDEX partner_payouts_one_open ON partner_payouts (partner_id) WHERE status IN ('REQUESTED','APPROVED');
CREATE INDEX partner_payouts_status_idx ON partner_payouts (status, requested_at);

-- ───────────── الصلاحيات: المنصة فقط ─────────────
GRANT SELECT, INSERT, UPDATE ON partners, partner_visit_days, partner_referrals, partner_payouts TO tasanad_platform;
GRANT SELECT, INSERT ON partner_commissions, platform_refunds TO tasanad_platform;
