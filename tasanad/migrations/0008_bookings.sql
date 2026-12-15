-- ════════════════════════════════════════════════════════════════════
-- تسنّد — الترحيل ٠٠٨: الحجوزات والمواعيد (الخدمات والموظفين)
--
-- - المورد القابل للحجز: موظف في فرع يقدّم خدمات محددة (الطاولات لاحقًا بنفس البنية).
-- - أوقات العمل: أوقات الفرع، أو أوقات خاصة بالموظف (أكثر من فترة في اليوم = استراحة بينها).
-- - منع التداخل في قاعدة البيانات نفسها، لا في الكود فقط: كل حجز وكل إجازة يشغلان المورد بسطر في
--   booking_allocations، وقيد EXCLUDE يرفض أي فترتين متداخلتين لنفس المورد ما دامت غير محررة.
--   الحجزان المتزامنان لنفس الموظف ونفس الوقت: واحد ينجح والثاني يُرفض. الحجز الملاصق (ينتهي ١٠:٠٠
--   ويبدأ التالي ١٠:٠٠) مقبول لأن الفترة [بداية، نهاية) لا تشمل نهايتها.
-- - الإلغاء وعدم الحضور يحرران الإشغال (released_at) فيرجع الوقت متاحًا، والسجل يبقى.
-- ════════════════════════════════════════════════════════════════════

-- امتداد موثوق (trusted) يسمح بالمساواة على uuid داخل فهرس gist
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- ───────────── إعدادات الحجز لكل منشأة ─────────────
CREATE TABLE booking_settings (
  tenant_id          uuid PRIMARY KEY REFERENCES tenants(id),
  -- الحجز من المتجر الإلكتروني
  online_enabled     boolean NOT NULL DEFAULT true,
  -- الفاصل بين الأوقات المعروضة للعميل
  slot_interval_min  int NOT NULL DEFAULT 15 CHECK (slot_interval_min IN (5, 10, 15, 20, 30, 60)),
  -- أقل مدة بين الحجز من المتجر وبداية الموعد
  min_lead_min       int NOT NULL DEFAULT 60 CHECK (min_lead_min BETWEEN 0 AND 10080),
  -- أبعد يوم يقدر العميل يحجز فيه
  max_days_ahead     int NOT NULL DEFAULT 60 CHECK (max_days_ahead BETWEEN 1 AND 365),
  -- العميل يقدر يلغي من رابط حجزه حتى هذي المدة قبل الموعد
  cancel_cutoff_min  int NOT NULL DEFAULT 120 CHECK (cancel_cutoff_min BETWEEN 0 AND 10080),
  -- تذكير العميل قبل الموعد (فارغ = بدون تذكير)
  reminder_min       int DEFAULT 1440 CHECK (reminder_min IS NULL OR reminder_min BETWEEN 30 AND 10080),
  updated_by         uuid REFERENCES users(id),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER booking_settings_touch BEFORE UPDATE ON booking_settings FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- ───────────── الموارد (الموظفون الذين يقدّمون الخدمات) ─────────────
CREATE TABLE booking_resources (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  branch_id        uuid NOT NULL,
  kind             text NOT NULL DEFAULT 'STAFF' CHECK (kind IN ('STAFF')),
  name_ar          text NOT NULL CHECK (char_length(name_ar) BETWEEN 1 AND 60),
  name_en          text CHECK (char_length(name_en) <= 60),
  -- false = أوقات الفرع، true = أوقات خاصة في booking_resource_hours (يوم بلا فترات = إجازة أسبوعية)
  custom_hours     boolean NOT NULL DEFAULT false,
  -- يظهر للعملاء في المتجر الإلكتروني
  online_bookable  boolean NOT NULL DEFAULT true,
  active           boolean NOT NULL DEFAULT true,
  sort             int NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  -- يضمن أن الحجز في فرع المورد نفسه (مفتاح مركب في جدول الحجوزات)
  UNIQUE (tenant_id, branch_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id)
);
CREATE INDEX booking_resources_branch_idx ON booking_resources (tenant_id, branch_id, sort);
CREATE TRIGGER booking_resources_touch BEFORE UPDATE ON booking_resources FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- الخدمات التي يقدّمها كل مورد (منتجات من نوع خدمة لها مدة)
CREATE TABLE booking_resource_services (
  tenant_id    uuid NOT NULL,
  resource_id  uuid NOT NULL,
  product_id   uuid NOT NULL,
  PRIMARY KEY (resource_id, product_id),
  FOREIGN KEY (tenant_id, resource_id) REFERENCES booking_resources(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, product_id) REFERENCES products(tenant_id, id)
);
CREATE INDEX booking_resource_services_product_idx ON booking_resource_services (product_id);

-- أوقات العمل الأسبوعية الخاصة بالمورد (٠ = الأحد). الدقائق من منتصف الليل بتوقيت الرياض.
CREATE TABLE booking_resource_hours (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL,
  resource_id  uuid NOT NULL,
  weekday      int NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_min    int NOT NULL CHECK (start_min BETWEEN 0 AND 1435),
  end_min      int NOT NULL CHECK (end_min BETWEEN 5 AND 1440),
  CHECK (end_min > start_min),
  FOREIGN KEY (tenant_id, resource_id) REFERENCES booking_resources(tenant_id, id) ON DELETE CASCADE,
  -- فترات اليوم الواحد لا تتداخل
  CONSTRAINT booking_resource_hours_no_overlap EXCLUDE USING gist (resource_id WITH =, weekday WITH =, int4range(start_min, end_min) WITH &&)
);

-- ───────────── الإجازات وفترات التوقف ─────────────
CREATE TABLE booking_blocks (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL,
  resource_id  uuid NOT NULL,
  starts_at    timestamptz NOT NULL,
  ends_at      timestamptz NOT NULL,
  reason       text CHECK (char_length(reason) <= 200),
  created_by   uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  removed_at   timestamptz,
  removed_by   uuid REFERENCES users(id),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, resource_id) REFERENCES booking_resources(tenant_id, id),
  CHECK (ends_at > starts_at),
  CHECK (ends_at - starts_at <= interval '366 days')
);
CREATE INDEX booking_blocks_resource_idx ON booking_blocks (resource_id, starts_at);

-- ───────────── الحجوزات ─────────────
CREATE TABLE bookings (
  -- معرف من الجهاز أو الصفحة: إعادة الإرسال لا تنشئ حجزًا ثانيًا
  id                 uuid PRIMARY KEY,
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  branch_id          uuid NOT NULL,
  booking_no         text NOT NULL,
  status             text NOT NULL DEFAULT 'CONFIRMED' CHECK (status IN ('CONFIRMED','CHECKED_IN','COMPLETED','CANCELLED','NO_SHOW')),
  -- ONLINE من المتجر، STAFF من لوحة التاجر
  source             text NOT NULL CHECK (source IN ('ONLINE','STAFF')),
  product_id         uuid NOT NULL,
  -- لقطة من الخدمة وقت الحجز (السعر للعرض؛ الدفع في المحل)
  service_name_ar    text NOT NULL,
  service_name_en    text,
  duration_minutes   int NOT NULL CHECK (duration_minutes BETWEEN 5 AND 720),
  price              bigint NOT NULL CHECK (price >= 0),
  resource_id        uuid NOT NULL,
  -- العميل اختار «أي موظف» والنظام عيّن واحدًا متاحًا
  any_resource       boolean NOT NULL DEFAULT false,
  customer_id        uuid,
  customer_name      text NOT NULL CHECK (char_length(customer_name) BETWEEN 1 AND 80),
  customer_phone     text CHECK (customer_phone ~ '^\+9665[0-9]{8}$'),
  notes              text CHECK (char_length(notes) <= 300),
  internal_note      text CHECK (char_length(internal_note) <= 300),
  starts_at          timestamptz NOT NULL,
  ends_at            timestamptz NOT NULL,
  -- رابط العميل لعرض حجزه وإلغائه (مثل رمز تتبع الطلب)
  manage_token       text NOT NULL UNIQUE,
  payload_hash       text NOT NULL,
  outside_hours      boolean NOT NULL DEFAULT false,
  rescheduled_count  int NOT NULL DEFAULT 0,
  created_by         uuid REFERENCES users(id),
  checked_in_at      timestamptz,
  completed_at       timestamptz,
  no_show_at         timestamptz,
  cancelled_at       timestamptz,
  cancelled_by_type  text CHECK (cancelled_by_type IN ('CUSTOMER','STAFF')),
  cancelled_by       uuid REFERENCES users(id),
  cancel_reason      text CHECK (char_length(cancel_reason) <= 300),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, booking_no),
  FOREIGN KEY (tenant_id, branch_id, resource_id) REFERENCES booking_resources(tenant_id, branch_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products(tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers(tenant_id, id),
  CHECK (ends_at > starts_at),
  CHECK (status <> 'CANCELLED' OR (cancelled_at IS NOT NULL AND cancelled_by_type IS NOT NULL)),
  CHECK (status <> 'COMPLETED' OR completed_at IS NOT NULL),
  CHECK (status <> 'NO_SHOW' OR no_show_at IS NOT NULL),
  CHECK (source <> 'ONLINE' OR (customer_phone IS NOT NULL AND NOT outside_hours))
);
CREATE INDEX bookings_branch_time_idx ON bookings (tenant_id, branch_id, starts_at);
CREATE INDEX bookings_resource_time_idx ON bookings (resource_id, starts_at);
CREATE INDEX bookings_customer_idx ON bookings (customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX bookings_phone_idx ON bookings (tenant_id, customer_phone) WHERE customer_phone IS NOT NULL;
CREATE TRIGGER bookings_touch BEFORE UPDATE ON bookings FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- ───────────── إشغال الموارد: هنا يُفرض منع الحجز المزدوج ─────────────
CREATE TABLE booking_allocations (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL,
  resource_id  uuid NOT NULL,
  booking_id   uuid,
  block_id     uuid,
  starts_at    timestamptz NOT NULL,
  ends_at      timestamptz NOT NULL,
  -- الإلغاء وعدم الحضور وحذف الإجازة يحررون الإشغال بدل حذف السطر
  released_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, resource_id) REFERENCES booking_resources(tenant_id, id),
  FOREIGN KEY (tenant_id, booking_id) REFERENCES bookings(tenant_id, id),
  FOREIGN KEY (tenant_id, block_id) REFERENCES booking_blocks(tenant_id, id),
  CHECK (ends_at > starts_at),
  CHECK (num_nonnulls(booking_id, block_id) = 1),
  CONSTRAINT booking_allocations_no_overlap EXCLUDE USING gist (
    tenant_id WITH =,
    resource_id WITH =,
    tstzrange(starts_at, ends_at, '[)') WITH &&
  ) WHERE (released_at IS NULL)
);
CREATE INDEX booking_allocations_booking_idx ON booking_allocations (booking_id) WHERE booking_id IS NOT NULL;
CREATE INDEX booking_allocations_block_idx ON booking_allocations (block_id) WHERE block_id IS NOT NULL;
-- إشغال نشط واحد فقط لكل حجز ولكل إجازة
CREATE UNIQUE INDEX booking_allocations_one_active_booking ON booking_allocations (booking_id) WHERE booking_id IS NOT NULL AND released_at IS NULL;
CREATE UNIQUE INDEX booking_allocations_one_active_block ON booking_allocations (block_id) WHERE block_id IS NOT NULL AND released_at IS NULL;

-- ───────────── العزل والصلاحيات ─────────────
ALTER TABLE booking_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON booking_settings USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

ALTER TABLE booking_resources ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking_resources FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON booking_resources USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

ALTER TABLE booking_resource_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking_resource_services FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON booking_resource_services USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

ALTER TABLE booking_resource_hours ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking_resource_hours FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON booking_resource_hours USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

ALTER TABLE booking_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking_blocks FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON booking_blocks USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

ALTER TABLE bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE bookings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON bookings USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

ALTER TABLE booking_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking_allocations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON booking_allocations USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

GRANT SELECT, INSERT, UPDATE ON booking_settings TO tasanad_app, tasanad_platform;
GRANT SELECT, INSERT, UPDATE ON booking_resources TO tasanad_app, tasanad_platform;
-- قائمة الخدمات والأوقات تُستبدل كاملة عند التعديل
GRANT SELECT, INSERT, DELETE ON booking_resource_services TO tasanad_app, tasanad_platform;
GRANT SELECT, INSERT, DELETE ON booking_resource_hours TO tasanad_app, tasanad_platform;
-- الإجازة والحجز والإشغال: لا حذف (السجل يبقى؛ الإلغاء يحرر الإشغال فقط)
GRANT SELECT, INSERT, UPDATE ON booking_blocks TO tasanad_app, tasanad_platform;
GRANT SELECT, INSERT, UPDATE ON bookings TO tasanad_app, tasanad_platform;
GRANT SELECT, INSERT, UPDATE ON booking_allocations TO tasanad_app, tasanad_platform;
