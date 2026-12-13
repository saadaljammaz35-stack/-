-- ════════════════════════════════════════════════════════════════════
-- تسنّد — الترحيل ٠٠٢: التشغيل اليومي
-- الفروع، المنتجات، المخزون، الوصفات، الطلبات، الكاشير، المطبخ، الفواتير، المحاسبة، الأجهزة
-- قيود مركّبة (tenant_id, id) تمنع ربط سجل من منشأة بسجل من منشأة أخرى.
-- ════════════════════════════════════════════════════════════════════

-- عدّادات تسلسلية لكل منشأة (أرقام الفواتير، القيود...). التحديث يقفل الصف فيضمن عدم التكرار.
CREATE TABLE tenant_counters (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  key        text NOT NULL,
  value      bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, key)
);

CREATE OR REPLACE FUNCTION next_tenant_counter(p_tenant uuid, p_key text) RETURNS bigint
LANGUAGE plpgsql AS $$
DECLARE v bigint;
BEGIN
  INSERT INTO tenant_counters (tenant_id, key, value) VALUES (p_tenant, p_key, 1)
  ON CONFLICT (tenant_id, key) DO UPDATE SET value = tenant_counters.value + 1
  RETURNING value INTO v;
  RETURN v;
END $$;

-- ───────────── الفروع والمستودعات ─────────────
CREATE TABLE branches (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  code        text NOT NULL,
  name_ar     text NOT NULL,
  name_en     text,
  city        text,
  district    text,
  address     text,
  lat         numeric(9,6),
  lng         numeric(9,6),
  geofence_m  int NOT NULL DEFAULT 150 CHECK (geofence_m BETWEEN 20 AND 5000),
  phone       text,
  is_main     boolean NOT NULL DEFAULT false,
  status      text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);
CREATE UNIQUE INDEX branches_one_main ON branches (tenant_id) WHERE is_main;

CREATE TABLE branch_hours (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL,
  branch_id  uuid NOT NULL,
  weekday    int NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  opens_at   time,
  closes_at  time,
  closed     boolean NOT NULL DEFAULT false,
  UNIQUE (branch_id, weekday),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE warehouses (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  branch_id   uuid,
  name_ar     text NOT NULL,
  is_default  boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id)
);
CREATE UNIQUE INDEX warehouses_default_per_branch ON warehouses (branch_id) WHERE is_default;

-- ───────────── المنتجات ─────────────
CREATE TABLE categories (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  name_ar    text NOT NULL,
  name_en    text,
  sort       int NOT NULL DEFAULT 0,
  active     boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, name_ar)
);

CREATE TABLE inventory_items (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  name_ar        text NOT NULL,
  name_en        text,
  unit           text NOT NULL CHECK (unit IN ('g','ml','pcs')),
  -- تكلفة الوحدة الأساسية بالهللات (قد تكون كسرية: الحليب ٠٫٦ هللة/مل). NULL = غير محددة.
  cost_per_unit  numeric(18,6) CHECK (cost_per_unit IS NULL OR cost_per_unit >= 0),
  min_level      numeric(14,3) NOT NULL DEFAULT 0,
  sku            text,
  active         boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, name_ar)
);

CREATE TABLE products (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  category_id        uuid,
  name_ar            text NOT NULL CHECK (length(name_ar) BETWEEN 1 AND 120),
  name_en            text,
  description_ar     text,
  kind               text NOT NULL DEFAULT 'SIMPLE' CHECK (kind IN ('SIMPLE','RECIPE','STOCKED','SERVICE')),
  price              bigint NOT NULL CHECK (price >= 0),
  -- تكلفة يدوية للمنتجات البسيطة. للمنتجات بوصفة تُحسب من المكونات. NULL = غير محددة.
  cost               bigint CHECK (cost IS NULL OR cost >= 0),
  sold_by_weight     boolean NOT NULL DEFAULT false,
  sku                text,
  barcode            text,
  image_url          text,
  inventory_item_id  uuid,
  duration_minutes   int,
  attributes         jsonb NOT NULL DEFAULT '{}',
  active             boolean NOT NULL DEFAULT true,
  sort               int NOT NULL DEFAULT 0,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, sku),
  UNIQUE (tenant_id, barcode),
  FOREIGN KEY (tenant_id, category_id) REFERENCES categories(tenant_id, id),
  FOREIGN KEY (tenant_id, inventory_item_id) REFERENCES inventory_items(tenant_id, id),
  CHECK (kind <> 'STOCKED' OR inventory_item_id IS NOT NULL)
);
CREATE TRIGGER products_touch BEFORE UPDATE ON products FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE product_variants (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL,
  product_id   uuid NOT NULL,
  name_ar      text NOT NULL,
  name_en      text,
  price_delta  bigint NOT NULL DEFAULT 0,
  sku          text,
  barcode      text,
  sort         int NOT NULL DEFAULT 0,
  active       boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE modifier_groups (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  name_ar     text NOT NULL,
  name_en     text,
  min_select  int NOT NULL DEFAULT 0,
  max_select  int NOT NULL DEFAULT 1,
  UNIQUE (tenant_id, id),
  CHECK (max_select >= min_select AND min_select >= 0)
);

CREATE TABLE modifier_options (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL,
  group_id     uuid NOT NULL,
  name_ar      text NOT NULL,
  name_en      text,
  price_delta  bigint NOT NULL DEFAULT 0,
  -- {"adds":[{"itemId":..,"quantity":..}],"replaces":[{"fromItemId":..,"toItemId":..}]}
  consumption  jsonb NOT NULL DEFAULT '{}',
  sort         int NOT NULL DEFAULT 0,
  active       boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, group_id) REFERENCES modifier_groups(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE product_modifier_groups (
  tenant_id   uuid NOT NULL,
  product_id  uuid NOT NULL,
  group_id    uuid NOT NULL,
  sort        int NOT NULL DEFAULT 0,
  PRIMARY KEY (product_id, group_id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, group_id) REFERENCES modifier_groups(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE branch_products (
  tenant_id       uuid NOT NULL,
  branch_id       uuid NOT NULL,
  product_id      uuid NOT NULL,
  price_override  bigint CHECK (price_override IS NULL OR price_override >= 0),
  available       boolean NOT NULL DEFAULT true,
  PRIMARY KEY (branch_id, product_id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, product_id) REFERENCES products(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE recipes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL,
  product_id  uuid NOT NULL,
  variant_id  uuid,
  UNIQUE NULLS NOT DISTINCT (product_id, variant_id),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, variant_id) REFERENCES product_variants(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE recipe_lines (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL,
  recipe_id  uuid NOT NULL,
  item_id    uuid NOT NULL,
  quantity   numeric(14,3) NOT NULL CHECK (quantity > 0),
  UNIQUE (recipe_id, item_id),
  FOREIGN KEY (tenant_id, recipe_id) REFERENCES recipes(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, item_id) REFERENCES inventory_items(tenant_id, id)
);

-- ───────────── المخزون ─────────────
CREATE TABLE stock_levels (
  tenant_id     uuid NOT NULL,
  warehouse_id  uuid NOT NULL,
  item_id       uuid NOT NULL,
  quantity      numeric(14,3) NOT NULL DEFAULT 0,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (warehouse_id, item_id),
  FOREIGN KEY (tenant_id, warehouse_id) REFERENCES warehouses(tenant_id, id),
  FOREIGN KEY (tenant_id, item_id) REFERENCES inventory_items(tenant_id, id)
);

-- كل حركة مخزون تُسجل مرة واحدة فقط بمفتاح فريد (يمنع الخصم المكرر عند إعادة المزامنة).
CREATE TABLE stock_movements (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL,
  warehouse_id     uuid NOT NULL,
  item_id          uuid NOT NULL,
  quantity         numeric(14,3) NOT NULL CHECK (quantity <> 0),
  kind             text NOT NULL CHECK (kind IN ('OPENING','PURCHASE','SALE','REFUND_RETURN','ADJUSTMENT','COUNT','TRANSFER_IN','TRANSFER_OUT','WASTE')),
  unit_cost        numeric(18,6),
  source_type      text,
  source_id        uuid,
  idempotency_key  text NOT NULL,
  note             text,
  created_by       uuid,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, warehouse_id) REFERENCES warehouses(tenant_id, id),
  FOREIGN KEY (tenant_id, item_id) REFERENCES inventory_items(tenant_id, id)
);
CREATE INDEX stock_movements_item_idx ON stock_movements (tenant_id, item_id, created_at DESC);
CREATE TRIGGER stock_movements_append_only BEFORE UPDATE OR DELETE ON stock_movements FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- رصيد المخزون يُحدّث من الحركات فقط، داخل نفس المعاملة.
CREATE OR REPLACE FUNCTION apply_stock_movement() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO stock_levels (tenant_id, warehouse_id, item_id, quantity, updated_at)
  VALUES (NEW.tenant_id, NEW.warehouse_id, NEW.item_id, NEW.quantity, now())
  ON CONFLICT (warehouse_id, item_id)
  DO UPDATE SET quantity = stock_levels.quantity + EXCLUDED.quantity, updated_at = now();
  RETURN NEW;
END $$;
CREATE TRIGGER stock_movements_apply AFTER INSERT ON stock_movements FOR EACH ROW EXECUTE FUNCTION apply_stock_movement();

-- ───────────── العملاء ─────────────
CREATE TABLE customers (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  name               text,
  phone              text CHECK (phone IS NULL OR phone ~ '^\+9665[0-9]{8}$'),
  email              text,
  birth_date         date,
  notes              text,
  marketing_consent  boolean NOT NULL DEFAULT false,
  consent_at         timestamptz,
  first_seen_at      timestamptz NOT NULL DEFAULT now(),
  last_order_at      timestamptz,
  order_count        int NOT NULL DEFAULT 0,
  total_spent        bigint NOT NULL DEFAULT 0,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, phone)
);

-- ───────────── الأجهزة والشاشات ─────────────
CREATE TABLE devices (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL,
  branch_id     uuid NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('POS','KDS','PICKUP_DISPLAY','CUSTOMER_DISPLAY','MENU_SCREEN','KIOSK')),
  name          text NOT NULL,
  token_hash    bytea NOT NULL UNIQUE,
  settings      jsonb NOT NULL DEFAULT '{}',
  paired_at     timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz,
  revoked_at    timestamptz,
  created_by    uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id)
);

CREATE TABLE device_pairings (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL,
  branch_id    uuid NOT NULL,
  kind         text NOT NULL,
  name         text NOT NULL,
  code         text NOT NULL,
  expires_at   timestamptz NOT NULL,
  consumed_at  timestamptz,
  device_id    uuid,
  attempts     int NOT NULL DEFAULT 0,
  created_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id)
);
CREATE UNIQUE INDEX device_pairings_active_code ON device_pairings (code) WHERE consumed_at IS NULL;

-- ───────────── الورديات والصندوق ─────────────
CREATE TABLE cashier_shifts (
  id              uuid PRIMARY KEY,
  tenant_id       uuid NOT NULL,
  branch_id       uuid NOT NULL,
  device_id       uuid,
  shift_no        bigint NOT NULL,
  opened_by       uuid NOT NULL REFERENCES users(id),
  opened_at       timestamptz NOT NULL DEFAULT now(),
  opening_float   bigint NOT NULL CHECK (opening_float >= 0),
  status          text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CLOSED','APPROVED')),
  closed_at       timestamptz,
  closed_by       uuid REFERENCES users(id),
  expected_cash   bigint,
  counted_cash    bigint CHECK (counted_cash IS NULL OR counted_cash >= 0),
  variance        bigint,
  approved_by     uuid REFERENCES users(id),
  approved_at     timestamptz,
  note            text,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, shift_no),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id),
  FOREIGN KEY (tenant_id, device_id) REFERENCES devices(tenant_id, id)
);
CREATE UNIQUE INDEX cashier_shifts_one_open_per_user_branch ON cashier_shifts (branch_id, opened_by) WHERE status = 'OPEN';

CREATE TABLE cash_movements (
  id          uuid PRIMARY KEY,
  tenant_id   uuid NOT NULL,
  shift_id    uuid NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('PAY_IN','PAY_OUT','EXPENSE')),
  amount      bigint NOT NULL CHECK (amount > 0),
  reason      text NOT NULL CHECK (length(reason) >= 2),
  created_by  uuid NOT NULL REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, shift_id) REFERENCES cashier_shifts(tenant_id, id)
);

-- ───────────── الطلبات ─────────────
CREATE TABLE orders (
  id                 uuid PRIMARY KEY,
  tenant_id          uuid NOT NULL,
  branch_id          uuid NOT NULL,
  order_no           text NOT NULL,
  business_date      date NOT NULL,
  daily_seq          int NOT NULL,
  channel            text NOT NULL CHECK (channel IN ('POS','ONLINE_STORE','APP','KIOSK','TABLE_QR')),
  fulfillment        text NOT NULL DEFAULT 'TAKEAWAY' CHECK (fulfillment IN ('TAKEAWAY','DINE_IN','CAR_PICKUP','SCHEDULED_PICKUP','TABLE','SELF_SERVICE','SERVICE')),
  status             text NOT NULL CHECK (status IN ('DRAFT','PENDING','CONFIRMED','PREPARING','READY','COMPLETED','CANCELLED')),
  payment_status     text NOT NULL DEFAULT 'UNPAID' CHECK (payment_status IN ('UNPAID','PARTIALLY_PAID','PAID','PARTIALLY_REFUNDED','REFUNDED')),
  customer_id        uuid,
  shift_id           uuid,
  cashier_user_id    uuid REFERENCES users(id),
  device_id          uuid,
  gross              bigint NOT NULL CHECK (gross >= 0),
  discount           bigint NOT NULL DEFAULT 0 CHECK (discount >= 0),
  vat                bigint NOT NULL DEFAULT 0 CHECK (vat >= 0),
  total              bigint NOT NULL CHECK (total >= 0),
  revenue            bigint NOT NULL CHECK (revenue >= 0),
  cost               bigint,
  cost_complete      boolean NOT NULL DEFAULT false,
  refunded_total     bigint NOT NULL DEFAULT 0 CHECK (refunded_total >= 0 AND refunded_total <= total),
  discount_reason    text,
  notes              text,
  tracking_token     text NOT NULL UNIQUE,
  car_info           jsonb,
  arrived_at         timestamptz,
  scheduled_for      timestamptz,
  created_offline    boolean NOT NULL DEFAULT false,
  client_created_at  timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  confirmed_at       timestamptz,
  ready_at           timestamptz,
  completed_at       timestamptz,
  cancelled_at       timestamptz,
  cancel_reason      text,
  UNIQUE (tenant_id, id),
  UNIQUE (branch_id, business_date, daily_seq),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers(tenant_id, id),
  FOREIGN KEY (tenant_id, shift_id) REFERENCES cashier_shifts(tenant_id, id),
  FOREIGN KEY (tenant_id, device_id) REFERENCES devices(tenant_id, id),
  -- الأسعار إما شاملة الضريبة (الإجمالي = بعد الخصم) أو تضاف عليها الضريبة
  CHECK (total = gross - discount OR total = gross - discount + vat),
  CHECK (revenue = total - vat)
);
CREATE INDEX orders_tenant_created_idx ON orders (tenant_id, created_at DESC);
CREATE INDEX orders_branch_status_idx ON orders (branch_id, status) WHERE status NOT IN ('COMPLETED','CANCELLED');

CREATE TABLE order_items (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL,
  order_id         uuid NOT NULL,
  line_no          int NOT NULL,
  product_id       uuid NOT NULL,
  variant_id       uuid,
  name_ar          text NOT NULL,
  name_en          text,
  variant_name_ar  text,
  quantity         numeric(12,3) NOT NULL CHECK (quantity > 0),
  unit_price       bigint NOT NULL CHECK (unit_price >= 0),
  modifiers_total  bigint NOT NULL DEFAULT 0,
  gross            bigint NOT NULL,
  discount         bigint NOT NULL DEFAULT 0,
  vat              bigint NOT NULL DEFAULT 0,
  total            bigint NOT NULL,
  cost             bigint,
  refunded_qty     numeric(12,3) NOT NULL DEFAULT 0 CHECK (refunded_qty >= 0 AND refunded_qty <= quantity),
  notes            text,
  UNIQUE (order_id, line_no),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES orders(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, product_id) REFERENCES products(tenant_id, id),
  FOREIGN KEY (tenant_id, variant_id) REFERENCES product_variants(tenant_id, id)
);

CREATE TABLE order_item_modifiers (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL,
  order_item_id  uuid NOT NULL,
  option_id      uuid NOT NULL,
  name_ar        text NOT NULL,
  price_delta    bigint NOT NULL,
  FOREIGN KEY (tenant_id, order_item_id) REFERENCES order_items(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, option_id) REFERENCES modifier_options(tenant_id, id)
);

CREATE TABLE order_payments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL,
  order_id      uuid NOT NULL,
  method        text NOT NULL CHECK (method IN ('CASH','CARD_TERMINAL','ONLINE_GATEWAY','PAY_AT_PICKUP','GIFT_CARD','WALLET','LOYALTY_POINTS','BANK_TRANSFER')),
  amount        bigint NOT NULL CHECK (amount > 0),
  tendered      bigint,
  change_due    bigint,
  status        text NOT NULL CHECK (status IN ('PENDING','PROCESSING','REQUIRES_ACTION','PAID','FAILED','CANCELLED','REFUNDED','PARTIALLY_REFUNDED')),
  provider      text,
  provider_ref  text,
  reference     text,
  captured_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, order_id) REFERENCES orders(tenant_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX order_payments_provider_ref ON order_payments (provider, provider_ref) WHERE provider_ref IS NOT NULL;

CREATE TABLE order_events (
  id           bigserial PRIMARY KEY,
  tenant_id    uuid NOT NULL,
  order_id     uuid NOT NULL,
  type         text NOT NULL,
  from_status  text,
  to_status    text,
  actor_id     uuid,
  data         jsonb NOT NULL DEFAULT '{}',
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, order_id) REFERENCES orders(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE order_refunds (
  id                uuid PRIMARY KEY,
  tenant_id         uuid NOT NULL,
  order_id          uuid NOT NULL,
  amount            bigint NOT NULL CHECK (amount > 0),
  vat               bigint NOT NULL CHECK (vat >= 0),
  method            text NOT NULL,
  reason            text NOT NULL,
  items             jsonb NOT NULL,
  restock           boolean NOT NULL DEFAULT false,
  created_by        uuid REFERENCES users(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, order_id) REFERENCES orders(tenant_id, id)
);

CREATE TABLE kitchen_tickets (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL,
  branch_id   uuid NOT NULL,
  order_id    uuid NOT NULL,
  station     text NOT NULL DEFAULT 'MAIN',
  status      text NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW','PREPARING','READY','SERVED','CANCELLED')),
  items       jsonb NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  started_at  timestamptz,
  ready_at    timestamptz,
  served_at   timestamptz,
  UNIQUE (order_id, station),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES orders(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id)
);
CREATE INDEX kitchen_tickets_open ON kitchen_tickets (branch_id, status) WHERE status IN ('NEW','PREPARING','READY');

-- ───────────── الفواتير الضريبية للتاجر ─────────────
CREATE TABLE invoices (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL,
  branch_id           uuid NOT NULL,
  order_id            uuid,
  kind                text NOT NULL CHECK (kind IN ('SIMPLIFIED','STANDARD','CREDIT_NOTE','DEBIT_NOTE','RECEIPT')),
  invoice_no          text NOT NULL,
  counter             bigint NOT NULL,
  uuid                uuid NOT NULL DEFAULT gen_random_uuid(),
  previous_hash       text,
  hash                text NOT NULL,
  qr_tlv              text,
  seller              jsonb NOT NULL,
  buyer               jsonb,
  lines               jsonb NOT NULL,
  subtotal            bigint NOT NULL,
  discount            bigint NOT NULL,
  vat                 bigint NOT NULL,
  total               bigint NOT NULL,
  related_invoice_id  uuid,
  zatca_status        text NOT NULL DEFAULT 'NOT_SUBMITTED' CHECK (zatca_status IN ('NOT_APPLICABLE','NOT_SUBMITTED','REPORTED','CLEARED','REJECTED','ERROR')),
  zatca_response      jsonb,
  issued_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, invoice_no),
  UNIQUE (tenant_id, counter),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES orders(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id)
);
CREATE UNIQUE INDEX invoices_one_primary_per_order ON invoices (order_id) WHERE kind IN ('SIMPLIFIED','STANDARD','RECEIPT');
CREATE TRIGGER invoices_immutable BEFORE DELETE ON invoices FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- ───────────── المحاسبة بالقيد المزدوج ─────────────
CREATE TABLE accounts (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  code       text NOT NULL,
  name_ar    text NOT NULL,
  name_en    text NOT NULL,
  type       text NOT NULL CHECK (type IN ('ASSET','LIABILITY','EQUITY','REVENUE','CONTRA_REVENUE','EXPENSE')),
  system     boolean NOT NULL DEFAULT false,
  active     boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, code),
  UNIQUE (tenant_id, id)
);

CREATE TABLE journal_entries (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  entry_no     bigint NOT NULL,
  entry_date   date NOT NULL,
  branch_id    uuid,
  source_type  text NOT NULL,
  source_id    uuid NOT NULL,
  purpose      text NOT NULL,
  memo         text,
  reversal_of  uuid,
  created_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, entry_no),
  UNIQUE (tenant_id, source_type, source_id, purpose),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id),
  FOREIGN KEY (tenant_id, reversal_of) REFERENCES journal_entries(tenant_id, id)
);
CREATE UNIQUE INDEX journal_entries_single_reversal ON journal_entries (reversal_of) WHERE reversal_of IS NOT NULL;
CREATE TRIGGER journal_entries_append_only BEFORE UPDATE OR DELETE ON journal_entries FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TABLE journal_lines (
  id          bigserial PRIMARY KEY,
  tenant_id   uuid NOT NULL,
  entry_id    uuid NOT NULL,
  account_id  uuid NOT NULL,
  branch_id   uuid,
  debit       bigint NOT NULL DEFAULT 0,
  credit      bigint NOT NULL DEFAULT 0,
  memo        text,
  CHECK (debit >= 0 AND credit >= 0 AND (debit = 0 OR credit = 0) AND debit + credit > 0),
  FOREIGN KEY (tenant_id, entry_id) REFERENCES journal_entries(tenant_id, id),
  FOREIGN KEY (tenant_id, account_id) REFERENCES accounts(tenant_id, id)
);
CREATE INDEX journal_lines_account_idx ON journal_lines (tenant_id, account_id);
CREATE INDEX journal_lines_entry_idx ON journal_lines (entry_id);
CREATE TRIGGER journal_lines_append_only BEFORE UPDATE OR DELETE ON journal_lines FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- التحقق من توازن القيد عند نهاية المعاملة (مدين = دائن).
CREATE OR REPLACE FUNCTION assert_entry_balanced() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE d bigint; c bigint; n int;
BEGIN
  SELECT coalesce(sum(debit),0), coalesce(sum(credit),0), count(*) INTO d, c, n
  FROM journal_lines WHERE entry_id = NEW.entry_id;
  IF n < 2 OR d <> c THEN
    RAISE EXCEPTION 'UNBALANCED_JOURNAL: entry % debit=% credit=% lines=%', NEW.entry_id, d, c, n
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER journal_lines_balanced
  AFTER INSERT ON journal_lines DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION assert_entry_balanced();

-- كل قيد لازم يكون له أسطر (يُتحقق عند نهاية المعاملة)
CREATE OR REPLACE FUNCTION assert_entry_has_lines() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM journal_lines WHERE entry_id = NEW.id) THEN
    RAISE EXCEPTION 'EMPTY_JOURNAL: entry % has no lines', NEW.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER journal_entries_have_lines
  AFTER INSERT ON journal_entries DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION assert_entry_has_lines();

-- ───────────── عمولات تسنّد على الطلبات ─────────────
CREATE TABLE merchant_commissions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL,
  order_id    uuid NOT NULL,
  amount      bigint NOT NULL CHECK (amount > 0),
  reason      text NOT NULL,
  status      text NOT NULL DEFAULT 'ACCRUED' CHECK (status IN ('ACCRUED','SETTLED','REVERSED')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  settled_at  timestamptz,
  UNIQUE (tenant_id, order_id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES orders(tenant_id, id)
);

-- ───────────── سجل المزامنة دون اتصال ─────────────
-- كل عملية من جهاز تحمل معرفًا فريدًا يولده الجهاز؛ تطبيقها مرة ثانية يعيد نفس النتيجة دون تكرار.
CREATE TABLE sync_operations (
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  op_id         uuid NOT NULL,
  kind          text NOT NULL,
  device_id     uuid,
  user_id       uuid,
  payload_hash  text NOT NULL,
  status        text NOT NULL CHECK (status IN ('APPLIED','REJECTED')),
  result        jsonb NOT NULL,
  received_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, op_id)
);
