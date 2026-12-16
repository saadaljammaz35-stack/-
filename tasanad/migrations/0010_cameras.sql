-- ════════════════════════════════════════════════════════════════════
-- تسنّد — الترحيل ٠١٠: الكاميرات الذكية (القسم ٣٧ وسيناريو ٢١)
--
-- الخصوصية أولًا، وفي بنية الجداول نفسها:
-- - ما فيه أي عمود لصورة أو مقطع أو بصمة وجه أو هوية شخص. أعمدة bytea الوحيدة بصمتا رمز الكاميرا
--   ورمز الربط (٣٢ بايت لكل واحدة)، واختبار تلقائي يتأكد أن هذا يبقى صحيحًا.
-- - خدمة التحليل تحلل البث في الذاكرة وترسل أرقامًا مجمعة لكل دقيقة فقط (عدد، متوسط، أعلى).
--   التسجيلات تبقى في أجهزة التاجر.
-- - الدقيقة التي ما وصلت أرقامها ما لها سطر: «لا بيانات»، لا صفر ولا تقدير (سيناريو ٢١).
-- - أرقام الدقيقة لا تُعدَّل بعد استلامها (إلحاقي)، وسجل الأحداث إلحاقي.
-- - رمز الكاميرا الدائم يُعطى لخدمة التحليل مرة واحدة عند الربط؛ القاعدة تحفظ بصمته فقط.
--   فك الربط يمسح البصمة فيتوقف الرمز فورًا.
-- ════════════════════════════════════════════════════════════════════

-- ───────────── إعدادات الكاميرات لكل منشأة ─────────────
CREATE TABLE camera_settings (
  tenant_id               uuid PRIMARY KEY REFERENCES tenants(id),
  -- تنبيه إذا وصل الطابور لهذا العدد ٣ دقائق متتالية (فارغ = بدون تنبيه)
  queue_alert_length      int CHECK (queue_alert_length BETWEEN 2 AND 100),
  -- كم عميل يخدمه الموظف الواحد بالساعة (يحدده التاجر) — أساس اقتراح عدد الموظفين (فارغ = بدون اقتراح)
  service_per_staff_hour  int CHECK (service_per_staff_hour BETWEEN 1 AND 500),
  updated_by              uuid REFERENCES users(id),
  updated_at              timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER camera_settings_touch BEFORE UPDATE ON camera_settings FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- ───────────── الكاميرات ─────────────
CREATE TABLE cameras (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id),
  branch_id           uuid NOT NULL,
  name                text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 60),
  -- ACTIVE: التحليل يعمل، PAUSED: أوقفه التاجر، REVOKED: فُك الربط (لا يرجع)
  status              text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','PAUSED','REVOKED')),
  -- منطقة الطابور {x,y,w,h} وخط الدخول {x1,y1,x2,y2} بنسب مئوية من الصورة: إعدادات تحليل، لا صورة
  queue_zone          int[] CHECK (queue_zone IS NULL OR (
                        cardinality(queue_zone) = 4 AND 0 <= ALL (queue_zone) AND 100 >= ALL (queue_zone)
                        AND queue_zone[3] >= 5 AND queue_zone[4] >= 5
                        AND queue_zone[1] + queue_zone[3] <= 100 AND queue_zone[2] + queue_zone[4] <= 100)),
  entry_line          int[] CHECK (entry_line IS NULL OR (
                        cardinality(entry_line) = 4 AND 0 <= ALL (entry_line) AND 100 >= ALL (entry_line)
                        AND (entry_line[3] - entry_line[1])^2 + (entry_line[4] - entry_line[2])^2 >= 25)),
  -- بصمة (HMAC) رمز الكاميرا الدائم — الرمز نفسه عند خدمة التحليل فقط
  token_hash          bytea UNIQUE CHECK (octet_length(token_hash) = 32),
  -- بصمة رمز الربط المؤقت (يُعرض للتاجر مرة واحدة)
  pairing_hash        bytea UNIQUE CHECK (octet_length(pairing_hash) = 32),
  pairing_expires_at  timestamptz,
  -- مصدر الإطارات كما تعلنه خدمة التحليل: SYNTHETIC مشهد اصطناعي للتجربة (ممنوع في الإنتاج)، LIVE بث حقيقي
  source              text CHECK (source IN ('SYNTHETIC','LIVE')),
  stream_up           boolean NOT NULL DEFAULT false,
  last_seen_at        timestamptz,
  -- آخر حالة اتصال سُجّل لها حدث (لتسجيل الانقطاع والعودة مرة واحدة). UNKNOWN بعد الربط والاستئناف.
  link_state          text NOT NULL DEFAULT 'UNKNOWN' CHECK (link_state IN ('UNKNOWN','ONLINE','OFFLINE')),
  -- قياسات تشغيل من آخر نبضة (أرقام عن الخدمة، لا عن الأشخاص) لقياس الجدوى والتكلفة
  last_fps            numeric(5,2) CHECK (last_fps BETWEEN 0 AND 60),
  last_latency_ms     int CHECK (last_latency_ms BETWEEN 0 AND 600000),
  dropped_frames      bigint NOT NULL DEFAULT 0 CHECK (dropped_frames >= 0),
  reconnects          int NOT NULL DEFAULT 0 CHECK (reconnects >= 0),
  -- أول ربط: ما تُقبل أرقام لدقائق قبله
  first_paired_at     timestamptz,
  paired_at           timestamptz,
  paused_at           timestamptz,
  revoked_at          timestamptz,
  created_by          uuid REFERENCES users(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id),
  CHECK ((pairing_hash IS NULL) = (pairing_expires_at IS NULL)),
  CHECK ((token_hash IS NULL) OR (first_paired_at IS NOT NULL AND paired_at IS NOT NULL)),
  CHECK ((status = 'PAUSED') = (paused_at IS NOT NULL)),
  CHECK ((status = 'REVOKED') = (revoked_at IS NOT NULL)),
  CHECK (status <> 'REVOKED' OR (token_hash IS NULL AND pairing_hash IS NULL))
);
CREATE INDEX cameras_branch_idx ON cameras (tenant_id, branch_id, created_at);
-- مراقبة الانقطاع: الكاميرات النشطة المتصلة فقط
CREATE INDEX cameras_monitor_idx ON cameras (last_seen_at) WHERE status = 'ACTIVE' AND link_state = 'ONLINE';
CREATE TRIGGER cameras_touch BEFORE UPDATE ON cameras FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- ───────────── أرقام كل دقيقة (إلحاقي) ─────────────
CREATE TABLE camera_stats (
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  camera_id     uuid NOT NULL,
  -- بداية الدقيقة (محاذاة على الدقيقة)
  bucket_start  timestamptz NOT NULL CHECK (extract(epoch FROM bucket_start) % 60 = 0),
  -- عدد الإطارات المحللة في الدقيقة: دقيقة بلا إطارات ما لها سطر أصلًا
  frames        int NOT NULL CHECK (frames BETWEEN 1 AND 1800),
  people_avg    numeric(6,2) NOT NULL CHECK (people_avg >= 0),
  people_max    int NOT NULL CHECK (people_max BETWEEN 0 AND 500),
  -- الطابور ووقت الانتظار: فارغ إذا ما حُددت منطقة طابور (ووقت الانتظار فارغ إذا ما خرج أحد من الطابور)
  queue_avg     numeric(6,2),
  queue_max     int,
  -- الداخلون: فارغ إذا ما حُدد خط دخول
  entries       int CHECK (entries BETWEEN 0 AND 1000),
  wait_seconds  int CHECK (wait_seconds BETWEEN 0 AND 14400),
  -- وقت المعالج المستهلك لتحليل الدقيقة (لقياس التكلفة)
  cpu_ms        int NOT NULL CHECK (cpu_ms BETWEEN 0 AND 600000),
  synthetic     boolean NOT NULL,
  received_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (camera_id, bucket_start),
  FOREIGN KEY (tenant_id, camera_id) REFERENCES cameras(tenant_id, id),
  CHECK (people_avg <= people_max),
  CHECK ((queue_avg IS NULL) = (queue_max IS NULL)),
  CHECK (queue_max IS NULL OR (queue_max BETWEEN 0 AND people_max AND queue_avg >= 0 AND queue_avg <= queue_max)),
  CHECK (wait_seconds IS NULL OR queue_max IS NOT NULL)
);
CREATE INDEX camera_stats_tenant_idx ON camera_stats (tenant_id, bucket_start);
CREATE TRIGGER camera_stats_append_only BEFORE UPDATE OR DELETE ON camera_stats FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- ───────────── سجل أحداث الكاميرا (إلحاقي) ─────────────
CREATE TABLE camera_events (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  camera_id  uuid NOT NULL,
  kind       text NOT NULL CHECK (kind IN ('CREATED','PAIRING_CODE','PAIRED','ONLINE','STREAM_LOST','NO_HEARTBEAT',
                                           'PAUSED','RESUMED','UPDATED','REVOKED','QUEUE_ALERT')),
  at         timestamptz NOT NULL DEFAULT now(),
  actor_id   uuid REFERENCES users(id),
  -- تفاصيل صغيرة (مثل طول الطابور والحد) — لا صور ولا بيانات أشخاص
  data       jsonb CHECK (data IS NULL OR pg_column_size(data) <= 512),
  FOREIGN KEY (tenant_id, camera_id) REFERENCES cameras(tenant_id, id)
);
CREATE INDEX camera_events_camera_idx ON camera_events (camera_id, at DESC);
CREATE TRIGGER camera_events_append_only BEFORE UPDATE OR DELETE ON camera_events FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- ───────────── عزل المنشآت ─────────────
ALTER TABLE camera_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE camera_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON camera_settings USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

ALTER TABLE cameras ENABLE ROW LEVEL SECURITY;
ALTER TABLE cameras FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON cameras USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

ALTER TABLE camera_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE camera_stats FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON camera_stats USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

ALTER TABLE camera_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE camera_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON camera_events USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

GRANT SELECT, INSERT, UPDATE ON camera_settings TO tasanad_app, tasanad_platform;
GRANT SELECT, INSERT, UPDATE ON cameras TO tasanad_app, tasanad_platform;
GRANT SELECT, INSERT ON camera_stats, camera_events TO tasanad_app, tasanad_platform;
