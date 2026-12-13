-- ════════════════════════════════════════════════════════════════════
-- تسنّد | TASANAD — الترحيل ٠٠١: المنصة، الهوية، الباقات، الاشتراكات، التجهيز
-- كل المبالغ بالهللات (bigint). كل سجل تشغيلي مرتبط بالمنشأة tenant_id.
-- ════════════════════════════════════════════════════════════════════

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- المنشأة الحالية من سياق الجلسة (يضبطها الخادم بـ SET LOCAL لكل طلب).
CREATE OR REPLACE FUNCTION app_tenant() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.tenant_id', true), '')::uuid
$$;

CREATE OR REPLACE FUNCTION touch_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- يمنع التعديل والحذف على الجداول الإلحاقية فقط (سجل التدقيق، القيود، حركات المخزون).
CREATE OR REPLACE FUNCTION forbid_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'APPEND_ONLY: % on % is not allowed', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END $$;

-- ───────────── الإعدادات العامة للمنصة ─────────────
CREATE TABLE system_settings (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_by  uuid,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE system_settings_history (
  id          bigserial PRIMARY KEY,
  key         text NOT NULL,
  old_value   jsonb,
  new_value   jsonb NOT NULL,
  changed_by  uuid,
  changed_at  timestamptz NOT NULL DEFAULT now()
);

-- ───────────── المستخدمون والهوية ─────────────
CREATE TABLE users (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name          text NOT NULL CHECK (length(full_name) BETWEEN 2 AND 120),
  email              text NOT NULL CHECK (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone              text NOT NULL CHECK (phone ~ '^\+9665[0-9]{8}$'),
  password_hash      text,
  phone_verified_at  timestamptz,
  email_verified_at  timestamptz,
  platform_role      text CHECK (platform_role IN ('FOUNDER','SUPER_ADMIN','OPERATIONS_MANAGER','FINANCE_MANAGER','SUPPORT_AGENT','ONBOARDING_SPECIALIST','TECHNICAL_ADMIN')),
  locale             text NOT NULL DEFAULT 'ar' CHECK (locale IN ('ar','en')),
  status             text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','LOCKED','DISABLED')),
  failed_logins      int NOT NULL DEFAULT 0,
  locked_until       timestamptz,
  mfa_secret         text,
  mfa_enabled_at     timestamptz,
  terms_accepted_at  timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_uq ON users (lower(email));
CREATE UNIQUE INDEX users_phone_uq ON users (phone);
CREATE TRIGGER users_touch BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE sessions (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash        bytea NOT NULL UNIQUE,
  active_tenant_id  uuid,
  ip                inet,
  user_agent        text,
  trusted_device    boolean NOT NULL DEFAULT false,
  mfa_verified      boolean NOT NULL DEFAULT false,
  created_at        timestamptz NOT NULL DEFAULT now(),
  last_seen_at      timestamptz NOT NULL DEFAULT now(),
  expires_at        timestamptz NOT NULL,
  revoked_at        timestamptz
);
CREATE INDEX sessions_user_idx ON sessions (user_id) WHERE revoked_at IS NULL;

CREATE TABLE otp_codes (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              uuid REFERENCES users(id) ON DELETE CASCADE,
  phone                text NOT NULL,
  purpose              text NOT NULL CHECK (purpose IN ('VERIFY_PHONE','LOGIN','RESET_PASSWORD')),
  code_hash            bytea NOT NULL,
  attempts             int NOT NULL DEFAULT 0,
  max_attempts         int NOT NULL DEFAULT 5,
  expires_at           timestamptz NOT NULL,
  resend_available_at  timestamptz NOT NULL,
  consumed_at          timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX otp_phone_idx ON otp_codes (phone, purpose, created_at DESC);

-- صندوق الإرسال (SMS / البريد / واتساب). الرسائل التي تحتوي رموزًا سرية تُحجب بعد الإرسال أو الانتهاء.
CREATE TABLE notification_outbox (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid,
  channel          text NOT NULL CHECK (channel IN ('SMS','EMAIL','WHATSAPP','PUSH','IN_APP')),
  recipient        text NOT NULL,
  template         text NOT NULL,
  payload          jsonb NOT NULL DEFAULT '{}',
  contains_secret  boolean NOT NULL DEFAULT false,
  status           text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','SENT','FAILED','DEV_CAPTURED','REDACTED','SKIPPED_NO_CONSENT')),
  dedupe_key       text UNIQUE,
  attempts         int NOT NULL DEFAULT 0,
  last_error       text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  sent_at          timestamptz,
  expires_at       timestamptz
);
CREATE INDEX notification_outbox_pending ON notification_outbox (created_at) WHERE status = 'PENDING';

-- ───────────── أنواع الأنشطة (محرك القوالب) ─────────────
CREATE TABLE business_types (
  code        text PRIMARY KEY,
  group_code  text NOT NULL CHECK (group_code IN ('FOOD','RETAIL','SERVICES')),
  name_ar     text NOT NULL,
  name_en     text NOT NULL,
  template    jsonb NOT NULL,
  active      boolean NOT NULL DEFAULT true,
  sort        int NOT NULL DEFAULT 0
);

-- ───────────── الباقات ونسخ الأسعار التاريخية ─────────────
CREATE TABLE plans (
  code     text PRIMARY KEY CHECK (code IN ('LAUNCH','GROWTH','PIONEER')),
  name_ar  text NOT NULL,
  name_en  text NOT NULL,
  sort     int NOT NULL,
  active   boolean NOT NULL DEFAULT true
);

CREATE TABLE plan_versions (
  id                             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_code                      text NOT NULL REFERENCES plans(code),
  version                        int NOT NULL,
  annual_price                   bigint NOT NULL CHECK (annual_price > 0),
  additional_branch_discount_bp  int NOT NULL CHECK (additional_branch_discount_bp BETWEEN 0 AND 10000),
  additional_branch_price        bigint NOT NULL CHECK (additional_branch_price >= 0),
  application_fee                bigint NOT NULL CHECK (application_fee >= 0),
  camera_annual_price            bigint NOT NULL CHECK (camera_annual_price >= 0),
  features                       jsonb NOT NULL DEFAULT '{}',
  is_highlighted                 boolean NOT NULL DEFAULT false,
  effective_from                 timestamptz NOT NULL DEFAULT now(),
  created_by                     uuid,
  change_note                    text,
  created_at                     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (plan_code, version)
);
CREATE TRIGGER plan_versions_immutable BEFORE UPDATE OR DELETE ON plan_versions FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TABLE pricing_quotes (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid REFERENCES users(id),
  plan_version_id     uuid NOT NULL REFERENCES plan_versions(id),
  branch_count        int NOT NULL CHECK (branch_count >= 1),
  camera_count        int NOT NULL CHECK (camera_count >= 0),
  with_application    boolean NOT NULL,
  lines               jsonb NOT NULL,
  subtotal            bigint NOT NULL,
  recurring_subtotal  bigint NOT NULL,
  one_time_subtotal   bigint NOT NULL,
  vat_mode            text NOT NULL CHECK (vat_mode IN ('NONE','EXCLUSIVE','INCLUSIVE')),
  vat_rate_bp         int NOT NULL,
  vat                 bigint NOT NULL,
  total               bigint NOT NULL CHECK (total >= 0),
  currency            text NOT NULL DEFAULT 'SAR' CHECK (currency = 'SAR'),
  referral_code       text,
  expires_at          timestamptz NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  CHECK (subtotal = recurring_subtotal + one_time_subtotal)
);

-- ───────────── المنشآت ─────────────
CREATE TABLE tenants (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug                     text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,40}$'),
  name_ar                  text NOT NULL,
  name_en                  text,
  business_type_code       text NOT NULL REFERENCES business_types(code),
  status                   text NOT NULL DEFAULT 'PENDING_PAYMENT'
                             CHECK (status IN ('PENDING_PAYMENT','ONBOARDING','ACTIVE','GRACE','SUSPENDED','CLOSED')),
  is_demo                  boolean NOT NULL DEFAULT false,
  owner_user_id            uuid NOT NULL REFERENCES users(id),
  brand                    jsonb NOT NULL DEFAULT '{}',
  contact                  jsonb NOT NULL DEFAULT '{}',
  vat_registered           boolean NOT NULL DEFAULT false,
  vat_number               text CHECK (vat_number IS NULL OR vat_number ~ '^3[0-9]{13}3$'),
  prices_include_vat       boolean NOT NULL DEFAULT true,
  vat_rate_bp              int NOT NULL DEFAULT 1500 CHECK (vat_rate_bp BETWEEN 0 AND 10000),
  commercial_registration  text,
  show_powered_by          boolean NOT NULL DEFAULT true,
  suspended_at             timestamptz,
  retention_until          timestamptz,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT vat_registered OR vat_number IS NOT NULL)
);
CREATE TRIGGER tenants_touch BEFORE UPDATE ON tenants FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE memberships (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role             text NOT NULL CHECK (role IN ('OWNER','GENERAL_MANAGER','BRANCH_MANAGER','ACCOUNTANT','INVENTORY_MANAGER','MARKETING_MANAGER','CASHIER','KITCHEN','EMPLOYEE','RECEPTIONIST','CUSTOM')),
  granted          text[] NOT NULL DEFAULT '{}',
  revoked          text[] NOT NULL DEFAULT '{}',
  max_discount_bp  int CHECK (max_discount_bp BETWEEN 0 AND 10000),
  branch_ids       uuid[],
  job_title        text,
  status           text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INVITED','DISABLED')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, user_id),
  UNIQUE (tenant_id, id)
);
CREATE INDEX memberships_user_idx ON memberships (user_id);

-- ───────────── الاشتراكات والفوترة ─────────────
CREATE TABLE subscriptions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  plan_version_id    uuid NOT NULL REFERENCES plan_versions(id),
  quote_id           uuid REFERENCES pricing_quotes(id),
  status             text NOT NULL DEFAULT 'AWAITING_PAYMENT'
                       CHECK (status IN ('AWAITING_PAYMENT','AWAITING_DELIVERY','ACTIVE','GRACE','SUSPENDED','RETENTION_EXPIRED','CANCELLED')),
  branch_count       int NOT NULL CHECK (branch_count >= 1),
  camera_count       int NOT NULL CHECK (camera_count >= 0),
  with_application   boolean NOT NULL DEFAULT false,
  paid_at            timestamptz,
  starts_at          timestamptz,
  ends_at            timestamptz,
  grace_ends_at      timestamptz,
  retention_ends_at  timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CHECK ((starts_at IS NULL) = (ends_at IS NULL)),
  CHECK (starts_at IS NULL OR ends_at > starts_at)
);
CREATE UNIQUE INDEX subscriptions_one_live_per_tenant ON subscriptions (tenant_id)
  WHERE status NOT IN ('CANCELLED','RETENTION_EXPIRED');
CREATE TRIGGER subscriptions_touch BEFORE UPDATE ON subscriptions FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE subscription_items (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  subscription_id  uuid NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  kind             text NOT NULL CHECK (kind IN ('PLAN','ADDITIONAL_BRANCH','CAMERA','APPLICATION')),
  quantity         int NOT NULL CHECK (quantity > 0),
  unit_price       bigint NOT NULL CHECK (unit_price >= 0),
  total            bigint NOT NULL CHECK (total = unit_price * quantity),
  recurring        boolean NOT NULL
);

CREATE SEQUENCE platform_invoice_seq;
CREATE TABLE platform_invoices (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id),
  subscription_id     uuid NOT NULL REFERENCES subscriptions(id),
  plan_version_id     uuid NOT NULL REFERENCES plan_versions(id),
  invoice_no          text NOT NULL UNIQUE,
  kind                text NOT NULL CHECK (kind IN ('INITIAL','RENEWAL','ADDON')),
  status              text NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED','PAID','VOID','REFUNDED','PARTIALLY_REFUNDED')),
  lines               jsonb NOT NULL,
  subtotal            bigint NOT NULL,
  recurring_subtotal  bigint NOT NULL,
  one_time_subtotal   bigint NOT NULL,
  vat_mode            text NOT NULL,
  vat_rate_bp         int NOT NULL,
  vat                 bigint NOT NULL,
  total               bigint NOT NULL CHECK (total >= 0),
  refunded_total      bigint NOT NULL DEFAULT 0,
  issued_at           timestamptz NOT NULL DEFAULT now(),
  paid_at             timestamptz,
  CHECK (subtotal = recurring_subtotal + one_time_subtotal)
);

CREATE TABLE platform_payments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  invoice_id       uuid NOT NULL REFERENCES platform_invoices(id),
  provider         text NOT NULL CHECK (provider IN ('MOCK','MOYASAR','TAP','HYPERPAY','TAMARA','TABBY','BANK_TRANSFER')),
  provider_ref     text NOT NULL,
  method           text,
  amount           bigint NOT NULL CHECK (amount > 0),
  currency         text NOT NULL DEFAULT 'SAR' CHECK (currency = 'SAR'),
  status           text NOT NULL DEFAULT 'PENDING'
                     CHECK (status IN ('PENDING','PROCESSING','REQUIRES_ACTION','PAID','FAILED','CANCELLED','REFUNDED','PARTIALLY_REFUNDED')),
  failure_reason   text,
  refunded_amount  bigint NOT NULL DEFAULT 0,
  is_test          boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  paid_at          timestamptz,
  UNIQUE (provider, provider_ref)
);
-- دفعة ناجحة واحدة فقط لكل فاتورة
CREATE UNIQUE INDEX platform_payments_one_paid_per_invoice ON platform_payments (invoice_id) WHERE status = 'PAID';
CREATE TRIGGER platform_payments_touch BEFORE UPDATE ON platform_payments FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- كل إشعار يصل من مزود الدفع يُسجل مرة واحدة (provider, event_id) — يمنع المعالجة المكررة.
CREATE TABLE payment_events (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider         text NOT NULL,
  event_id         text NOT NULL,
  payment_ref      text,
  event_type       text NOT NULL,
  payload          jsonb NOT NULL,
  signature_valid  boolean NOT NULL,
  result           text,
  received_at      timestamptz NOT NULL DEFAULT now(),
  processed_at     timestamptz,
  UNIQUE (provider, event_id)
);

-- ───────────── التجهيز ─────────────
CREATE TABLE onboarding_requests (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL UNIQUE REFERENCES tenants(id),
  subscription_id   uuid NOT NULL UNIQUE REFERENCES subscriptions(id),
  stage             text NOT NULL DEFAULT 'PAID_WAITING_DATA'
                      CHECK (stage IN ('PAID_WAITING_DATA','DATA_SUBMITTED','UNDER_REVIEW','MISSING_INFORMATION','CONFIGURING','IMPORTING_PRODUCTS','TESTING','READY_FOR_DELIVERY','DELIVERED')),
  business_data     jsonb NOT NULL DEFAULT '{}',
  submitted_at      timestamptz,
  eta_from          date,
  eta_to            date,
  missing_info_note text,
  internal_notes    text,
  assigned_to       uuid REFERENCES users(id),
  delivered_at      timestamptz,
  delivered_by      uuid REFERENCES users(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER onboarding_touch BEFORE UPDATE ON onboarding_requests FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE onboarding_tasks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  request_id  uuid NOT NULL REFERENCES onboarding_requests(id) ON DELETE CASCADE,
  key         text NOT NULL,
  title_ar    text NOT NULL,
  title_en    text NOT NULL,
  owner       text NOT NULL CHECK (owner IN ('MERCHANT','TASANAD')),
  sort        int NOT NULL,
  done_at     timestamptz,
  done_by     uuid REFERENCES users(id),
  UNIQUE (request_id, key)
);

CREATE TABLE stored_files (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  purpose        text NOT NULL CHECK (purpose IN ('LOGO','PRODUCTS','MENU','DOCUMENT','PRODUCT_IMAGE','EXPENSE_RECEIPT','CONTRACT')),
  storage_key    text NOT NULL UNIQUE,
  original_name  text NOT NULL,
  mime           text NOT NULL,
  size_bytes     int NOT NULL CHECK (size_bytes > 0),
  sha256         text NOT NULL,
  uploaded_by    uuid REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, purpose, sha256),
  UNIQUE (tenant_id, id)
);

CREATE TABLE onboarding_history (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  request_id     uuid NOT NULL REFERENCES onboarding_requests(id) ON DELETE CASCADE,
  from_stage     text,
  to_stage       text NOT NULL,
  actor_user_id  uuid REFERENCES users(id),
  note           text,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE product_import_batches (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  file_id         uuid NOT NULL,
  status          text NOT NULL DEFAULT 'VALIDATED' CHECK (status IN ('VALIDATED','IMPORTED','REJECTED')),
  total_rows      int NOT NULL,
  valid_rows      jsonb NOT NULL,
  errors          jsonb NOT NULL,
  imported_count  int,
  imported_at     timestamptz,
  imported_by     uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, file_id),
  FOREIGN KEY (tenant_id, file_id) REFERENCES stored_files(tenant_id, id)
);

-- ───────────── سجل التدقيق (إلحاقي فقط) ─────────────
CREATE TABLE audit_logs (
  id             bigserial PRIMARY KEY,
  tenant_id      uuid,
  actor_user_id  uuid,
  actor_type     text NOT NULL CHECK (actor_type IN ('USER','PLATFORM','DEVICE','SYSTEM','PROVIDER')),
  action         text NOT NULL,
  entity_type    text,
  entity_id      text,
  before         jsonb,
  after          jsonb,
  ip             inet,
  request_id     text,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_tenant_idx ON audit_logs (tenant_id, created_at DESC);
CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- ───────────── تكاليف المنصة (لحساب الربحية في لوحة المؤسس) ─────────────
CREATE TABLE platform_costs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid REFERENCES tenants(id),
  category      text NOT NULL CHECK (category IN ('DOMAIN','SERVERS','DATABASE','STORAGE','CAMERAS','PAYMENT_FEES','APP_PUBLISHING','PARTNER_COMMISSIONS','MESSAGING','OTHER')),
  amount        bigint NOT NULL CHECK (amount >= 0),
  period_month  date NOT NULL,
  shared        boolean NOT NULL DEFAULT false,
  note          text,
  created_by    uuid REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- ───────────── أحداث التحديث المباشر (Outbox) ─────────────
CREATE TABLE outbox_events (
  id            bigserial PRIMARY KEY,
  tenant_id     uuid,
  branch_id     uuid,
  topic         text NOT NULL,
  payload       jsonb NOT NULL DEFAULT '{}',
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX outbox_events_tenant_idx ON outbox_events (tenant_id, id);

CREATE OR REPLACE FUNCTION outbox_notify() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('tsn_events', json_build_object(
    'id', NEW.id, 'tenantId', NEW.tenant_id, 'branchId', NEW.branch_id, 'topic', NEW.topic
  )::text);
  RETURN NEW;
END $$;
CREATE TRIGGER outbox_events_notify AFTER INSERT ON outbox_events FOR EACH ROW EXECUTE FUNCTION outbox_notify();

-- ───────────── مفاتيح منع التكرار للطلبات الحساسة ─────────────
CREATE TABLE api_idempotency (
  scope          text NOT NULL,
  key            text NOT NULL,
  request_hash   text NOT NULL,
  status_code    int NOT NULL,
  response       jsonb NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, key)
);
