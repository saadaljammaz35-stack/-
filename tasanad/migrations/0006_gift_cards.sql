-- ════════════════════════════════════════════════════════════════════
-- تسنّد — الترحيل ٠٠٦: بطاقات الهدايا
--
-- - رمز البطاقة سري (١٦ خانة، ٨٠ بت عشوائية) ولا يُحفظ؛ تُحفظ بصمته وآخر ٤ خانات للعرض فقط.
-- - الرصيد لا يصير سالبًا أبدًا: الخصم بتحديث مشروط واحد، والقاعدة تفرض CHECK (balance >= 0).
-- - كل حركة على الرصيد لها سطر في سجل إلحاقي (إدخال وقراءة فقط) بمفتاح يمنع التكرار.
-- - البطاقة صالحة في كل فروع التاجر، ولا تنتهي صلاحيتها.
-- - صندوق الرسائل يدعم الإرسال المجدول (لإرسال البطاقة للمستلم في موعد يحدده المشتري).
-- ════════════════════════════════════════════════════════════════════

CREATE TABLE gift_cards (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  code_hash        bytea NOT NULL UNIQUE CHECK (length(code_hash) = 32),
  code_last4       text NOT NULL CHECK (code_last4 ~ '^[0-9A-Z]{4}$'),
  initial_amount   bigint NOT NULL CHECK (initial_amount > 0),
  balance          bigint NOT NULL CHECK (balance >= 0),
  status           text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','CANCELLED')),
  -- مباعة لعميل، أو مهداة من التاجر (تعويض/تسويق)
  source           text NOT NULL CHECK (source IN ('SOLD','COMPLIMENTARY')),
  design           text NOT NULL CHECK (design IN ('CLASSIC','RAMADAN','EID_FITR','EID_ADHA','NATIONAL_DAY','FOUNDING_DAY','GRADUATION','WEDDING','BIRTHDAY','PERSONAL')),
  sender_name      text CHECK (char_length(sender_name) <= 60),
  recipient_name   text CHECK (char_length(recipient_name) <= 60),
  recipient_phone  text CHECK (recipient_phone ~ '^\+9665[0-9]{8}$'),
  message          text CHECK (char_length(message) <= 300),
  -- موعد إرسال البطاقة للمستلم (يُوضع في صندوق الرسائل)
  send_at          timestamptz,
  issue_branch_id  uuid,
  issued_by        uuid REFERENCES users(id),
  code_replaced_at timestamptz,
  cancelled_at     timestamptz,
  cancelled_by     uuid REFERENCES users(id),
  cancel_reason    text CHECK (char_length(cancel_reason) <= 300),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, issue_branch_id) REFERENCES branches(tenant_id, id),
  CHECK (balance <= initial_amount),
  CHECK (status <> 'CANCELLED' OR (balance = 0 AND cancelled_at IS NOT NULL)),
  CHECK (send_at IS NULL OR recipient_phone IS NOT NULL)
);
CREATE INDEX gift_cards_tenant_idx ON gift_cards (tenant_id, created_at DESC);

CREATE TABLE gift_card_transactions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL,
  gift_card_id     uuid NOT NULL,
  -- ISSUE إصدار، REDEEM استخدام، REFUND إرجاع مبلغ مرتجع للبطاقة، RELEASE فك حجز طلب ملغي، CANCEL إلغاء البطاقة
  kind             text NOT NULL CHECK (kind IN ('ISSUE','REDEEM','REFUND','RELEASE','CANCEL')),
  -- موجب يزيد الرصيد، سالب ينقصه
  amount           bigint NOT NULL,
  balance_after    bigint NOT NULL CHECK (balance_after >= 0),
  branch_id        uuid,
  order_id         uuid,
  refund_id        uuid REFERENCES order_refunds(id),
  shift_id         uuid,
  -- طريقة دفع ثمن البطاقة (عند الإصدار) أو طريقة رد الرصيد للمشتري (عند الإلغاء)
  payment_method   text CHECK (payment_method IN ('CASH','CARD_TERMINAL','BANK_TRANSFER','COMPLIMENTARY')),
  tendered         bigint,
  change_due       bigint,
  reference        text CHECK (char_length(reference) <= 120),
  note             text CHECK (char_length(note) <= 300),
  idempotency_key  text NOT NULL,
  created_by       uuid REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, gift_card_id) REFERENCES gift_cards(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES orders(tenant_id, id),
  FOREIGN KEY (tenant_id, shift_id) REFERENCES cashier_shifts(tenant_id, id),
  CHECK ((kind IN ('ISSUE','REFUND','RELEASE') AND amount > 0) OR (kind IN ('REDEEM','CANCEL') AND amount <= 0)),
  CHECK (kind NOT IN ('REDEEM','REFUND','RELEASE') OR order_id IS NOT NULL),
  CHECK (kind <> 'ISSUE' OR payment_method IS NOT NULL)
);
CREATE INDEX gift_card_transactions_card_idx ON gift_card_transactions (gift_card_id, created_at);
CREATE INDEX gift_card_transactions_shift_idx ON gift_card_transactions (shift_id) WHERE shift_id IS NOT NULL;
CREATE INDEX gift_card_transactions_order_idx ON gift_card_transactions (order_id) WHERE order_id IS NOT NULL;

-- دفعة الطلب ببطاقة هدية مربوطة بالبطاقة نفسها (للاسترجاع وفك الحجز)
ALTER TABLE order_payments ADD COLUMN gift_card_id uuid;
ALTER TABLE order_payments ADD CONSTRAINT order_payments_gift_card_fk FOREIGN KEY (tenant_id, gift_card_id) REFERENCES gift_cards(tenant_id, id);
ALTER TABLE order_payments ADD CONSTRAINT order_payments_gift_card_chk CHECK ((method = 'GIFT_CARD') = (gift_card_id IS NOT NULL));

-- المرتجع لطلب فيه جزء ببطاقة هدية: الجزء الذي رجع للبطاقة (الباقي بطريقة المرتجع)
ALTER TABLE order_refunds ADD COLUMN gift_card_amount bigint NOT NULL DEFAULT 0;
ALTER TABLE order_refunds ADD CONSTRAINT order_refunds_gift_amount_chk CHECK (gift_card_amount >= 0 AND gift_card_amount <= amount);

-- الإرسال المجدول في صندوق الرسائل
ALTER TABLE notification_outbox ADD COLUMN send_after timestamptz;
ALTER TABLE notification_outbox DROP CONSTRAINT IF EXISTS notification_outbox_status_check;
ALTER TABLE notification_outbox ADD CONSTRAINT notification_outbox_status_check
  CHECK (status IN ('SCHEDULED','PENDING','SENT','FAILED','DEV_CAPTURED','REDACTED','SKIPPED_NO_CONSENT','CANCELLED'));
ALTER TABLE notification_outbox ADD CONSTRAINT notification_outbox_scheduled_chk CHECK (status <> 'SCHEDULED' OR send_after IS NOT NULL);
CREATE INDEX notification_outbox_scheduled ON notification_outbox (send_after) WHERE status = 'SCHEDULED';

-- ───────────── العزل والصلاحيات ─────────────
ALTER TABLE gift_cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE gift_cards FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON gift_cards USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

ALTER TABLE gift_card_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE gift_card_transactions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON gift_card_transactions USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

-- البطاقة: لا حذف (السجل المالي يبقى)
GRANT SELECT, INSERT, UPDATE ON gift_cards TO tasanad_app;
GRANT SELECT, INSERT, UPDATE ON gift_cards TO tasanad_platform;
-- سجل الحركات إلحاقي: إدخال وقراءة فقط لكل الأدوار
GRANT SELECT, INSERT ON gift_card_transactions TO tasanad_app, tasanad_platform;
