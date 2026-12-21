-- ════════════════════════════════════════════════════════════════════
-- تسنّد — الترحيل ٠١١: الموردون والمشتريات والذمم (القسم ٤١) والمصروفات (القسم ٤٢)
--
-- «عند استلام الطلب يجب تحديث المخزون والذمم والمحاسبة بصورة مترابطة»:
-- - الاستلام سجل ثابت: حركات مخزون + قيد متوازن (المخزون وضريبة المدخلات مقابل الذمم الدائنة) في معاملة واحدة.
--   الكمية المستلمة في سطر أمر الشراء لا تتجاوز المطلوب (قيد في القاعدة يمنع الاستلام الزائد حتى مع طلبين متزامنين).
-- - رصيد المورد = الاستلامات + المصروفات الآجلة − المرتجعات − الدفعات. كل هذي سجلات ثابتة (إلحاقية).
--   الفاتورة تربط الاستلامات بتاريخ استحقاق ومرفق، ورقمها فريد لكل مورد (ما تُسجَّل مرتين).
-- - المصروف ينتظر الاعتماد ثم يُقيَّد. بعد القرار (اعتماد أو رفض) ما يتعدّل.
-- - العهدة: سلفة لموظف تُصرف منها مصروفات ثم تُسوّى مرة واحدة.
-- - الإرسال للمورد يدوي (طباعة أو مشاركة من جوال التاجر) ما دام مزود الرسائل غير مربوط.
-- ════════════════════════════════════════════════════════════════════

-- نوع حركة جديد: مرتجع للمورد (يخرج من المخزون بتكلفة الشراء)
ALTER TABLE stock_movements DROP CONSTRAINT stock_movements_kind_check;
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_kind_check
  CHECK (kind IN ('OPENING','PURCHASE','PURCHASE_RETURN','SALE','REFUND_RETURN','ADJUSTMENT','COUNT','TRANSFER_IN','TRANSFER_OUT','WASTE'));

-- مرفقات فواتير الموردين
ALTER TABLE stored_files DROP CONSTRAINT stored_files_purpose_check;
ALTER TABLE stored_files ADD CONSTRAINT stored_files_purpose_check
  CHECK (purpose IN ('LOGO','PRODUCTS','MENU','DOCUMENT','PRODUCT_IMAGE','EXPENSE_RECEIPT','SUPPLIER_INVOICE','CONTRACT'));

-- سجل الأمر (الإنشاء، الاعتماد، الإرسال، الاستلام…) يُقرأ من سجل التدقيق لكل سجل بعينه
CREATE INDEX audit_logs_entity_idx ON audit_logs (tenant_id, entity_type, entity_id, created_at);

-- ───────────── سياسة الاعتماد لكل منشأة ─────────────
CREATE TABLE spend_settings (
  tenant_id                  uuid PRIMARY KEY REFERENCES tenants(id),
  -- أعلى مبلغ يعتمده كل دور بالهللات، مثل {"BRANCH_MANAGER": 100000}. الدور غير المذكور بلا حد.
  -- صاحب المنشأة بلا حد دائمًا. التحقق من المفاتيح والقيم في الخادم.
  expense_limits             jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(expense_limits) = 'object'),
  purchase_limits            jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(purchase_limits) = 'object'),
  -- مصروف أو أمر شراء بهذا المبلغ أو أقل يُعتمد تلقائيًا (فارغ = بدون اعتماد تلقائي)
  expense_auto_approve_max   bigint CHECK (expense_auto_approve_max >= 0),
  purchase_auto_approve_max  bigint CHECK (purchase_auto_approve_max >= 0),
  -- تنبيه مبكر عند بلوغ هذي النسبة من الميزانية (نقاط أساس: ٨٠٠٠ = ٨٠٪)
  budget_warn_bp             int NOT NULL DEFAULT 8000 CHECK (budget_warn_bp BETWEEN 1000 AND 9900),
  updated_by                 uuid REFERENCES users(id),
  updated_at                 timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER spend_settings_touch BEFORE UPDATE ON spend_settings FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- ───────────── الموردون ─────────────
CREATE TABLE suppliers (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id),
  name_ar             text NOT NULL CHECK (char_length(name_ar) BETWEEN 2 AND 120),
  name_en             text CHECK (char_length(name_en) <= 120),
  contact_name        text CHECK (char_length(contact_name) <= 80),
  phone               text CHECK (phone ~ '^\+[0-9]{8,15}$'),
  email               text CHECK (char_length(email) <= 160),
  -- الرقم الضريبي: وجوده يعني أن المورد يضيف ضريبة القيمة المضافة على فواتيره
  vat_number          text CHECK (vat_number ~ '^3[0-9]{13}3$'),
  vat_registered      boolean GENERATED ALWAYS AS (vat_number IS NOT NULL) STORED,
  cr_number           text CHECK (cr_number ~ '^[0-9]{10}$'),
  city                text CHECK (char_length(city) <= 60),
  address             text CHECK (char_length(address) <= 300),
  -- مدة السداد بالأيام من تاريخ الاستلام (أو من تاريخ الفاتورة إذا سُجّلت)
  payment_terms_days  int NOT NULL DEFAULT 0 CHECK (payment_terms_days BETWEEN 0 AND 365),
  status              text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE')),
  notes               text CHECK (char_length(notes) <= 1000),
  created_by          uuid REFERENCES users(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, name_ar)
);
CREATE TRIGGER suppliers_touch BEFORE UPDATE ON suppliers FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- الأصناف التي يوردها كل مورد: وحدة الشراء (عبوة) وكم تساوي من وحدة المخزون، وسعرها الحالي
CREATE TABLE supplier_items (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id),
  supplier_id       uuid NOT NULL,
  item_id           uuid NOT NULL,
  supplier_sku      text CHECK (char_length(supplier_sku) <= 60),
  -- مثل «كيس ١ كجم» = ١٠٠٠ جرام، «كرتون ١٢ لتر» = ١٢٠٠٠ مل
  pack_label        text NOT NULL CHECK (char_length(pack_label) BETWEEN 1 AND 60),
  pack_size         numeric(14,3) NOT NULL CHECK (pack_size > 0),
  -- سعر العبوة بالهللات قبل الضريبة
  unit_price        bigint NOT NULL CHECK (unit_price >= 0),
  lead_time_days    int CHECK (lead_time_days BETWEEN 0 AND 365),
  preferred         boolean NOT NULL DEFAULT false,
  active            boolean NOT NULL DEFAULT true,
  price_updated_at  timestamptz NOT NULL DEFAULT now(),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (supplier_id, item_id),
  FOREIGN KEY (tenant_id, supplier_id) REFERENCES suppliers(tenant_id, id),
  FOREIGN KEY (tenant_id, item_id) REFERENCES inventory_items(tenant_id, id)
);
-- مورد مفضل واحد فقط لكل صنف
CREATE UNIQUE INDEX supplier_items_one_preferred ON supplier_items (item_id) WHERE preferred AND active;
CREATE INDEX supplier_items_item_idx ON supplier_items (tenant_id, item_id);
CREATE TRIGGER supplier_items_touch BEFORE UPDATE ON supplier_items FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- سجل تغيّر الأسعار (إلحاقي): كل تعديل يدوي أو سعر مختلف عند الاستلام يضيف سطرًا
CREATE TABLE supplier_item_prices (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id),
  supplier_item_id  uuid NOT NULL,
  unit_price        bigint NOT NULL CHECK (unit_price >= 0),
  pack_size         numeric(14,3) NOT NULL CHECK (pack_size > 0),
  source            text NOT NULL CHECK (source IN ('MANUAL','RECEIPT')),
  source_id         uuid,
  recorded_by       uuid REFERENCES users(id),
  recorded_at       timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, supplier_item_id) REFERENCES supplier_items(tenant_id, id)
);
CREATE INDEX supplier_item_prices_item_idx ON supplier_item_prices (supplier_item_id, recorded_at DESC);
CREATE TRIGGER supplier_item_prices_append_only BEFORE UPDATE OR DELETE ON supplier_item_prices FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- ───────────── أوامر الشراء ─────────────
CREATE TABLE purchase_orders (
  -- المعرف يولده العميل: إعادة إرسال طلب الإنشاء ما تنشئ أمرًا ثانيًا
  id               uuid PRIMARY KEY,
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  branch_id        uuid NOT NULL,
  supplier_id      uuid NOT NULL,
  po_no            bigint NOT NULL,
  status           text NOT NULL DEFAULT 'DRAFT'
                     CHECK (status IN ('DRAFT','PENDING_APPROVAL','APPROVED','SENT','PARTIALLY_RECEIVED','RECEIVED','CLOSED','CANCELLED')),
  expected_date    date,
  -- نسبة ضريبة المورد (صفر إذا المورد غير مسجل في الضريبة)
  vat_rate_bp      int NOT NULL CHECK (vat_rate_bp BETWEEN 0 AND 10000),
  subtotal         bigint NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  vat              bigint NOT NULL DEFAULT 0 CHECK (vat >= 0),
  total            bigint NOT NULL DEFAULT 0 CHECK (total = subtotal + vat),
  notes            text CHECK (char_length(notes) <= 1000),
  created_by       uuid NOT NULL REFERENCES users(id),
  submitted_at     timestamptz,
  approved_by      uuid REFERENCES users(id),
  approved_at      timestamptz,
  -- APPROVER: معتمد آخر، OWNER_SELF: أنشأه صاحب المنشأة، AUTO_LIMIT: تحت حد الاعتماد التلقائي
  approval_mode    text CHECK (approval_mode IN ('APPROVER','OWNER_SELF','AUTO_LIMIT')),
  rejection_note   text CHECK (char_length(rejection_note) <= 300),
  sent_at          timestamptz,
  sent_by          uuid REFERENCES users(id),
  -- الإرسال يدوي: كيف وصل الأمر للمورد
  sent_via         text CHECK (sent_via IN ('PRINT','WHATSAPP','EMAIL','PHONE','OTHER')),
  closed_at        timestamptz,
  closed_by        uuid REFERENCES users(id),
  close_reason     text CHECK (char_length(close_reason) BETWEEN 3 AND 300),
  cancelled_at     timestamptz,
  cancelled_by     uuid REFERENCES users(id),
  cancel_reason    text CHECK (char_length(cancel_reason) BETWEEN 3 AND 300),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, supplier_id),
  UNIQUE (tenant_id, po_no),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id),
  FOREIGN KEY (tenant_id, supplier_id) REFERENCES suppliers(tenant_id, id),
  CHECK (status NOT IN ('APPROVED','SENT','PARTIALLY_RECEIVED','RECEIVED','CLOSED')
         OR (approved_at IS NOT NULL AND approval_mode IS NOT NULL)),
  -- لا أحد يعتمد أمره هو (صاحب المنشأة يُعتمد أمره تلقائيًا ويُسجَّل OWNER_SELF)
  CHECK (approval_mode IS DISTINCT FROM 'APPROVER' OR (approved_by IS NOT NULL AND approved_by <> created_by)),
  CHECK (status <> 'SENT' OR (sent_at IS NOT NULL AND sent_via IS NOT NULL)),
  CHECK ((status = 'CLOSED') = (closed_at IS NOT NULL AND close_reason IS NOT NULL)),
  CHECK ((status = 'CANCELLED') = (cancelled_at IS NOT NULL AND cancel_reason IS NOT NULL))
);
CREATE INDEX purchase_orders_status_idx ON purchase_orders (tenant_id, status, created_at DESC);
CREATE INDEX purchase_orders_supplier_idx ON purchase_orders (tenant_id, supplier_id, created_at DESC);
CREATE TRIGGER purchase_orders_touch BEFORE UPDATE ON purchase_orders FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE purchase_order_lines (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  po_id              uuid NOT NULL,
  item_id            uuid NOT NULL,
  pack_label         text NOT NULL CHECK (char_length(pack_label) BETWEEN 1 AND 60),
  pack_size          numeric(14,3) NOT NULL CHECK (pack_size > 0),
  -- الكميات بوحدة الشراء (عبوات)
  quantity           numeric(14,3) NOT NULL CHECK (quantity > 0),
  unit_price         bigint NOT NULL CHECK (unit_price >= 0),
  line_subtotal      bigint NOT NULL CHECK (line_subtotal >= 0),
  line_vat           bigint NOT NULL CHECK (line_vat >= 0),
  -- المستلم المقبول حتى الآن: ما يتجاوز المطلوب أبدًا
  received_quantity  numeric(14,3) NOT NULL DEFAULT 0 CHECK (received_quantity >= 0 AND received_quantity <= quantity),
  sort               int NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, id),
  UNIQUE (po_id, item_id),
  FOREIGN KEY (tenant_id, po_id) REFERENCES purchase_orders(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, item_id) REFERENCES inventory_items(tenant_id, id)
);
CREATE INDEX purchase_order_lines_po_idx ON purchase_order_lines (po_id, sort);

-- ───────────── فواتير الموردين ─────────────
CREATE TABLE supplier_invoices (
  id              uuid PRIMARY KEY,
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  supplier_id     uuid NOT NULL,
  -- رقم فاتورة المورد كما هو مطبوع: فريد لكل مورد (كشف تسجيل الفاتورة مرتين)
  invoice_no      text NOT NULL CHECK (char_length(invoice_no) BETWEEN 1 AND 60),
  invoice_date    date NOT NULL,
  due_date        date NOT NULL CHECK (due_date >= invoice_date),
  -- مجموع الاستلامات المرتبطة وقت التسجيل، والمبلغ المطبوع على الفاتورة (الفرق بينهما يظهر للمتابعة)
  receipts_total  bigint NOT NULL CHECK (receipts_total >= 0),
  supplier_total  bigint NOT NULL CHECK (supplier_total >= 0),
  file_id         uuid,
  note            text CHECK (char_length(note) <= 300),
  created_by      uuid NOT NULL REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, supplier_id),
  UNIQUE (tenant_id, supplier_id, invoice_no),
  FOREIGN KEY (tenant_id, supplier_id) REFERENCES suppliers(tenant_id, id),
  FOREIGN KEY (tenant_id, file_id) REFERENCES stored_files(tenant_id, id)
);
CREATE INDEX supplier_invoices_supplier_idx ON supplier_invoices (tenant_id, supplier_id, invoice_date DESC);
CREATE TRIGGER supplier_invoices_touch BEFORE UPDATE ON supplier_invoices FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER supplier_invoices_no_delete BEFORE DELETE ON supplier_invoices FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- ───────────── الاستلام ─────────────
CREATE TABLE purchase_receipts (
  id               uuid PRIMARY KEY,
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  po_id            uuid NOT NULL,
  branch_id        uuid NOT NULL,
  supplier_id      uuid NOT NULL,
  receipt_no       bigint NOT NULL,
  -- تاريخ الاستلام بتوقيت الرياض
  received_on      date NOT NULL,
  -- رقم سند التسليم من المورد
  delivery_ref     text CHECK (char_length(delivery_ref) <= 60),
  -- تقييم جودة الشحنة (١–٥) يدخله المستلم، واختياري
  quality_rating   int CHECK (quality_rating BETWEEN 1 AND 5),
  -- وصل في موعده أو قبله؟ فارغ إذا الأمر بدون موعد متوقع
  on_time          boolean,
  vat_rate_bp      int NOT NULL CHECK (vat_rate_bp BETWEEN 0 AND 10000),
  subtotal         bigint NOT NULL CHECK (subtotal >= 0),
  vat              bigint NOT NULL CHECK (vat >= 0),
  total            bigint NOT NULL CHECK (total = subtotal + vat),
  -- ما دخل المخزون (يشمل الضريبة إذا المنشأة غير مسجلة فيها) وضريبة المدخلات القابلة للاسترداد
  inventory_value  bigint NOT NULL CHECK (inventory_value >= 0),
  recoverable_vat  bigint NOT NULL CHECK (recoverable_vat >= 0),
  invoice_id       uuid,
  -- تاريخ الاستحقاق: الاستلام + مدة السداد، ويصير تاريخ استحقاق الفاتورة إذا رُبطت بفاتورة
  due_date         date NOT NULL,
  note             text CHECK (char_length(note) <= 300),
  received_by      uuid NOT NULL REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, supplier_id),
  UNIQUE (tenant_id, receipt_no),
  CHECK (inventory_value + recoverable_vat = total),
  FOREIGN KEY (tenant_id, po_id, supplier_id) REFERENCES purchase_orders(tenant_id, id, supplier_id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id),
  FOREIGN KEY (tenant_id, invoice_id, supplier_id) REFERENCES supplier_invoices(tenant_id, id, supplier_id)
);
CREATE INDEX purchase_receipts_po_idx ON purchase_receipts (po_id, created_at);
CREATE INDEX purchase_receipts_supplier_idx ON purchase_receipts (tenant_id, supplier_id, received_on);

-- الاستلام سجل ثابت: الشيء الوحيد اللي يتغير ربطه بفاتورة (مرة واحدة) وتاريخ استحقاقه معها
CREATE OR REPLACE FUNCTION purchase_receipt_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'APPEND_ONLY: DELETE on purchase_receipts is not allowed' USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(NEW) - 'invoice_id' - 'due_date') IS DISTINCT FROM (to_jsonb(OLD) - 'invoice_id' - 'due_date') THEN
    RAISE EXCEPTION 'APPEND_ONLY: only the invoice link of a receipt may change' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.invoice_id IS NOT NULL AND NEW.invoice_id IS DISTINCT FROM OLD.invoice_id THEN
    RAISE EXCEPTION 'APPEND_ONLY: receipt % is already invoiced', OLD.id USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER purchase_receipts_guard BEFORE UPDATE OR DELETE ON purchase_receipts FOR EACH ROW EXECUTE FUNCTION purchase_receipt_guard();

CREATE TABLE purchase_receipt_lines (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  receipt_id         uuid NOT NULL,
  po_line_id         uuid NOT NULL,
  item_id            uuid NOT NULL,
  pack_size          numeric(14,3) NOT NULL CHECK (pack_size > 0),
  -- المقبول (يدخل المخزون) والمرفوض (تالف أو خطأ: ما يدخل المخزون ولا يُحتسب على المنشأة)
  quantity           numeric(14,3) NOT NULL CHECK (quantity >= 0),
  rejected_quantity  numeric(14,3) NOT NULL DEFAULT 0 CHECK (rejected_quantity >= 0),
  reject_reason      text CHECK (reject_reason IN ('DAMAGED','WRONG_ITEM','EXPIRED','OTHER')),
  base_quantity      numeric(14,3) NOT NULL CHECK (base_quantity >= 0),
  -- سعر العبوة الفعلي قبل الضريبة (يختلف عن سعر الأمر إذا تغير السعر عند التوريد)
  unit_price         bigint NOT NULL CHECK (unit_price >= 0),
  line_subtotal      bigint NOT NULL CHECK (line_subtotal >= 0),
  line_vat           bigint NOT NULL CHECK (line_vat >= 0),
  inventory_value    bigint NOT NULL CHECK (inventory_value >= 0),
  -- تكلفة وحدة المخزون (جرام/مل/حبة) بالهللات
  unit_cost          numeric(18,6) CHECK (unit_cost >= 0),
  note               text CHECK (char_length(note) <= 300),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, receipt_id),
  UNIQUE (receipt_id, po_line_id),
  CHECK (quantity + rejected_quantity > 0),
  CHECK ((rejected_quantity > 0) = (reject_reason IS NOT NULL)),
  FOREIGN KEY (tenant_id, receipt_id) REFERENCES purchase_receipts(tenant_id, id),
  FOREIGN KEY (tenant_id, po_line_id) REFERENCES purchase_order_lines(tenant_id, id),
  FOREIGN KEY (tenant_id, item_id) REFERENCES inventory_items(tenant_id, id)
);
CREATE INDEX purchase_receipt_lines_receipt_idx ON purchase_receipt_lines (receipt_id);
CREATE TRIGGER purchase_receipt_lines_append_only BEFORE UPDATE OR DELETE ON purchase_receipt_lines FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- ───────────── المرتجعات للموردين (إلحاقي) ─────────────
CREATE TABLE supplier_returns (
  id               uuid PRIMARY KEY,
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  supplier_id      uuid NOT NULL,
  receipt_id       uuid NOT NULL,
  branch_id        uuid NOT NULL,
  return_no        bigint NOT NULL,
  returned_on      date NOT NULL,
  reason           text NOT NULL CHECK (char_length(reason) BETWEEN 3 AND 300),
  subtotal         bigint NOT NULL CHECK (subtotal >= 0),
  vat              bigint NOT NULL CHECK (vat >= 0),
  total            bigint NOT NULL CHECK (total = subtotal + vat AND total > 0),
  inventory_value  bigint NOT NULL CHECK (inventory_value >= 0),
  recoverable_vat  bigint NOT NULL CHECK (recoverable_vat >= 0),
  created_by       uuid NOT NULL REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, receipt_id),
  UNIQUE (tenant_id, return_no),
  CHECK (inventory_value + recoverable_vat = total),
  FOREIGN KEY (tenant_id, receipt_id, supplier_id) REFERENCES purchase_receipts(tenant_id, id, supplier_id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id)
);
CREATE INDEX supplier_returns_supplier_idx ON supplier_returns (tenant_id, supplier_id, returned_on);
CREATE INDEX supplier_returns_receipt_idx ON supplier_returns (receipt_id);
CREATE TRIGGER supplier_returns_append_only BEFORE UPDATE OR DELETE ON supplier_returns FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TABLE supplier_return_lines (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id),
  return_id         uuid NOT NULL,
  receipt_id        uuid NOT NULL,
  receipt_line_id   uuid NOT NULL,
  item_id           uuid NOT NULL,
  quantity          numeric(14,3) NOT NULL CHECK (quantity > 0),
  base_quantity     numeric(14,3) NOT NULL CHECK (base_quantity > 0),
  unit_price        bigint NOT NULL CHECK (unit_price >= 0),
  line_subtotal     bigint NOT NULL CHECK (line_subtotal >= 0),
  line_vat          bigint NOT NULL CHECK (line_vat >= 0),
  inventory_value   bigint NOT NULL CHECK (inventory_value >= 0),
  UNIQUE (return_id, receipt_line_id),
  FOREIGN KEY (tenant_id, return_id, receipt_id) REFERENCES supplier_returns(tenant_id, id, receipt_id),
  FOREIGN KEY (tenant_id, receipt_line_id, receipt_id) REFERENCES purchase_receipt_lines(tenant_id, id, receipt_id),
  FOREIGN KEY (tenant_id, item_id) REFERENCES inventory_items(tenant_id, id)
);
CREATE INDEX supplier_return_lines_line_idx ON supplier_return_lines (receipt_line_id);
CREATE TRIGGER supplier_return_lines_append_only BEFORE UPDATE OR DELETE ON supplier_return_lines FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- ───────────── دفعات الموردين (إلحاقي) ─────────────
CREATE TABLE supplier_payments (
  id           uuid PRIMARY KEY,
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  supplier_id  uuid NOT NULL,
  branch_id    uuid NOT NULL,
  payment_no   bigint NOT NULL,
  amount       bigint NOT NULL CHECK (amount > 0),
  method       text NOT NULL CHECK (method IN ('CASH','BANK_TRANSFER')),
  -- دفع نقدي من درج وردية مفتوحة (يخرج من النقد المتوقع عند الإقفال)
  shift_id     uuid,
  paid_on      date NOT NULL,
  reference    text CHECK (char_length(reference) <= 80),
  note         text CHECK (char_length(note) <= 300),
  created_by   uuid NOT NULL REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, payment_no),
  CHECK (shift_id IS NULL OR method = 'CASH'),
  FOREIGN KEY (tenant_id, supplier_id) REFERENCES suppliers(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id),
  FOREIGN KEY (tenant_id, shift_id) REFERENCES cashier_shifts(tenant_id, id)
);
CREATE INDEX supplier_payments_supplier_idx ON supplier_payments (tenant_id, supplier_id, paid_on);
CREATE TRIGGER supplier_payments_append_only BEFORE UPDATE OR DELETE ON supplier_payments FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- ───────────── العهد والسلف ─────────────
CREATE TABLE cash_advances (
  id                 uuid PRIMARY KEY,
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  branch_id          uuid NOT NULL,
  advance_no         bigint NOT NULL,
  -- الموظف المستلم للعهدة (عضو في المنشأة)
  holder_id          uuid NOT NULL REFERENCES users(id),
  amount             bigint NOT NULL CHECK (amount > 0),
  funded_from        text NOT NULL CHECK (funded_from IN ('CASH','BANK')),
  purpose            text NOT NULL CHECK (char_length(purpose) BETWEEN 3 AND 300),
  status             text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','SETTLED')),
  issued_by          uuid NOT NULL REFERENCES users(id),
  issued_at          timestamptz NOT NULL DEFAULT now(),
  settled_by         uuid REFERENCES users(id),
  settled_at         timestamptz,
  -- عند التسوية: المصروف المعتمد منها، والفرق (موجب يرجعه الموظف، سالب تعوّضه المنشأة)
  spent_amount       bigint CHECK (spent_amount >= 0),
  settlement_amount  bigint,
  settle_method      text CHECK (settle_method IN ('CASH','BANK')),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, advance_no),
  CHECK ((status = 'SETTLED') = (settled_at IS NOT NULL AND settled_by IS NOT NULL AND spent_amount IS NOT NULL
                                 AND settlement_amount IS NOT NULL)),
  CHECK (settlement_amount IS NULL OR settlement_amount = amount - spent_amount),
  CHECK ((settle_method IS NOT NULL) = (status = 'SETTLED' AND settlement_amount <> 0)),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id)
);
CREATE INDEX cash_advances_open_idx ON cash_advances (tenant_id, status, issued_at DESC);

-- العهدة تُسوّى مرة واحدة: بعد التسوية ما تتعدل ولا تنحذف
CREATE OR REPLACE FUNCTION cash_advance_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.status <> 'OPEN' THEN
    RAISE EXCEPTION 'APPEND_ONLY: % on settled or existing advance % is not allowed', TG_OP, OLD.id USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(NEW) - 'status' - 'settled_by' - 'settled_at' - 'spent_amount' - 'settlement_amount' - 'settle_method')
     IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'settled_by' - 'settled_at' - 'spent_amount' - 'settlement_amount' - 'settle_method') THEN
    RAISE EXCEPTION 'APPEND_ONLY: only the settlement of an advance may be recorded' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER cash_advances_guard BEFORE UPDATE OR DELETE ON cash_advances FOR EACH ROW EXECUTE FUNCTION cash_advance_guard();

-- ───────────── المصروفات المتكررة ─────────────
CREATE TABLE recurring_expenses (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  branch_id       uuid NOT NULL,
  category        text NOT NULL CHECK (category IN ('RENT','SALARIES','ELECTRICITY','WATER','INTERNET','MAINTENANCE','RAW_MATERIALS','SUBSCRIPTIONS','FEES','MARKETING','OTHER')),
  description     text NOT NULL CHECK (char_length(description) BETWEEN 2 AND 300),
  amount          bigint NOT NULL CHECK (amount > 0),
  vat             bigint NOT NULL DEFAULT 0 CHECK (vat >= 0 AND vat < amount),
  supplier_id     uuid,
  payee           text CHECK (char_length(payee) <= 120),
  -- العهدة ما تصلح للمتكرر (تُصرف من موظف وقت الحاجة)
  payment_method  text NOT NULL CHECK (payment_method IN ('CASH','BANK','PAYABLE')),
  -- للآجل: الاستحقاق بعد كم يوم من تاريخ المصروف
  due_days        int CHECK (due_days BETWEEN 0 AND 365),
  frequency       text NOT NULL CHECK (frequency IN ('WEEKLY','MONTHLY','QUARTERLY','YEARLY')),
  -- الموعد القادم. للشهري وما فوقه اليوم ≤ ٢٨ عشان يتكرر بنفس اليوم كل شهر
  next_date       date NOT NULL,
  end_date        date,
  active          boolean NOT NULL DEFAULT true,
  last_generated_on date,
  created_by      uuid NOT NULL REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (frequency = 'WEEKLY' OR extract(day FROM next_date) <= 28),
  CHECK (CASE WHEN payment_method = 'PAYABLE' THEN supplier_id IS NOT NULL AND due_days IS NOT NULL ELSE due_days IS NULL END),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id),
  FOREIGN KEY (tenant_id, supplier_id) REFERENCES suppliers(tenant_id, id)
);
CREATE INDEX recurring_expenses_due_idx ON recurring_expenses (next_date) WHERE active;
CREATE TRIGGER recurring_expenses_touch BEFORE UPDATE ON recurring_expenses FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- ───────────── المصروفات ─────────────
CREATE TABLE expenses (
  -- المعرف يولده العميل: إعادة الإرسال ما تسجل المصروف مرتين
  id                uuid PRIMARY KEY,
  tenant_id         uuid NOT NULL REFERENCES tenants(id),
  branch_id         uuid NOT NULL,
  expense_no        bigint NOT NULL,
  category          text NOT NULL CHECK (category IN ('RENT','SALARIES','ELECTRICITY','WATER','INTERNET','MAINTENANCE','RAW_MATERIALS','SUBSCRIPTIONS','FEES','MARKETING','OTHER')),
  description       text NOT NULL CHECK (char_length(description) BETWEEN 2 AND 300),
  -- المبلغ الإجمالي، ومنه ضريبة المدخلات القابلة للاسترداد (صفر إذا المنشأة غير مسجلة أو بدون فاتورة ضريبية)
  amount            bigint NOT NULL CHECK (amount > 0),
  vat               bigint NOT NULL DEFAULT 0 CHECK (vat >= 0 AND vat < amount),
  expense_date      date NOT NULL,
  supplier_id       uuid,
  payee             text CHECK (char_length(payee) <= 120),
  -- CASH: من نقد المنشأة، BANK: تحويل أو بطاقة المنشأة، PETTY_CASH: من عهدة موظف، PAYABLE: آجل على المورد
  payment_method    text NOT NULL CHECK (payment_method IN ('CASH','BANK','PETTY_CASH','PAYABLE')),
  advance_id        uuid,
  due_date          date,
  -- طارئ (غير مخطط)
  emergency         boolean NOT NULL DEFAULT false,
  recurring_id      uuid,
  recurring_period  date,
  -- صورة الفاتورة أو الإيصال
  file_id           uuid,
  status            text NOT NULL DEFAULT 'PENDING_APPROVAL' CHECK (status IN ('PENDING_APPROVAL','APPROVED','REJECTED','CANCELLED')),
  approval_mode     text CHECK (approval_mode IN ('APPROVER','OWNER_SELF','AUTO_LIMIT')),
  decided_by        uuid REFERENCES users(id),
  decided_at        timestamptz,
  reject_reason     text CHECK (char_length(reject_reason) BETWEEN 3 AND 300),
  -- سجّله المستخدم رغم تنبيه التكرار: المصروف المشابه اللي ظهر له
  duplicate_of      uuid,
  created_by        uuid NOT NULL REFERENCES users(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, expense_no),
  UNIQUE (recurring_id, recurring_period),
  CHECK ((payment_method = 'PETTY_CASH') = (advance_id IS NOT NULL)),
  CHECK (CASE WHEN payment_method = 'PAYABLE' THEN supplier_id IS NOT NULL AND due_date IS NOT NULL ELSE due_date IS NULL END),
  CHECK ((recurring_id IS NULL) = (recurring_period IS NULL)),
  CHECK ((status = 'APPROVED') = (approval_mode IS NOT NULL)),
  CHECK ((status IN ('APPROVED','REJECTED','CANCELLED')) = (decided_at IS NOT NULL)),
  -- لا أحد يعتمد مصروفه هو
  CHECK (approval_mode IS DISTINCT FROM 'APPROVER' OR (decided_by IS NOT NULL AND decided_by <> created_by)),
  CHECK ((status = 'REJECTED') = (reject_reason IS NOT NULL)),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id),
  FOREIGN KEY (tenant_id, supplier_id) REFERENCES suppliers(tenant_id, id),
  FOREIGN KEY (tenant_id, advance_id) REFERENCES cash_advances(tenant_id, id),
  FOREIGN KEY (tenant_id, recurring_id) REFERENCES recurring_expenses(tenant_id, id),
  FOREIGN KEY (tenant_id, file_id) REFERENCES stored_files(tenant_id, id),
  FOREIGN KEY (tenant_id, duplicate_of) REFERENCES expenses(tenant_id, id)
);
CREATE INDEX expenses_branch_date_idx ON expenses (tenant_id, branch_id, expense_date);
CREATE INDEX expenses_status_idx ON expenses (tenant_id, status, created_at DESC);
CREATE INDEX expenses_payable_idx ON expenses (tenant_id, supplier_id) WHERE payment_method = 'PAYABLE';
CREATE INDEX expenses_advance_idx ON expenses (advance_id) WHERE advance_id IS NOT NULL;
CREATE INDEX expenses_amount_idx ON expenses (tenant_id, amount, expense_date);
CREATE TRIGGER expenses_touch BEFORE UPDATE ON expenses FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- بعد القرار (اعتماد أو رفض أو إلغاء) ما يتعدل المصروف ولا ينحذف؛ وقبله يتغير القرار فقط
CREATE OR REPLACE FUNCTION expense_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.status <> 'PENDING_APPROVAL' THEN
    RAISE EXCEPTION 'APPEND_ONLY: % on decided expense % is not allowed', TG_OP, OLD.id USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(NEW) - 'status' - 'approval_mode' - 'decided_by' - 'decided_at' - 'reject_reason' - 'updated_at')
     IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'approval_mode' - 'decided_by' - 'decided_at' - 'reject_reason' - 'updated_at') THEN
    RAISE EXCEPTION 'APPEND_ONLY: only the decision of a pending expense may change' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER expenses_guard BEFORE UPDATE OR DELETE ON expenses FOR EACH ROW EXECUTE FUNCTION expense_guard();

-- ───────────── الميزانيات الشهرية ─────────────
CREATE TABLE expense_budgets (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  branch_id       uuid NOT NULL,
  -- فارغ = ميزانية الفرع الإجمالية، أو ميزانية فئة محددة
  category        text CHECK (category IN ('RENT','SALARIES','ELECTRICITY','WATER','INTERNET','MAINTENANCE','RAW_MATERIALS','SUBSCRIPTIONS','FEES','MARKETING','OTHER')),
  monthly_amount  bigint NOT NULL CHECK (monthly_amount > 0),
  updated_by      uuid REFERENCES users(id),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (branch_id, category),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id)
);
CREATE TRIGGER expense_budgets_touch BEFORE UPDATE ON expense_budgets FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- ───────────── عزل المنشآت ─────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'spend_settings','suppliers','supplier_items','supplier_item_prices','purchase_orders','purchase_order_lines',
    'supplier_invoices','purchase_receipts','purchase_receipt_lines','supplier_returns','supplier_return_lines',
    'supplier_payments','cash_advances','recurring_expenses','expenses','expense_budgets'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON spend_settings, suppliers, supplier_items, purchase_orders, supplier_invoices,
  purchase_receipts, cash_advances, recurring_expenses, expenses TO tasanad_app, tasanad_platform;
-- سطور الأمر تُستبدل كاملة أثناء المسودة؛ الميزانية تنحذف
GRANT SELECT, INSERT, UPDATE, DELETE ON purchase_order_lines, expense_budgets TO tasanad_app, tasanad_platform;
-- إلحاقية: إدخال وقراءة فقط
GRANT SELECT, INSERT ON supplier_item_prices, purchase_receipt_lines, supplier_returns, supplier_return_lines,
  supplier_payments TO tasanad_app, tasanad_platform;
