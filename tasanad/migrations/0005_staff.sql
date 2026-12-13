-- ════════════════════════════════════════════════════════════════════
-- تسنّد — الترحيل ٠٠٥: الموظفون والدعوات
--
-- - دعوة الموظف برقم جواله: رابط برمز سري (تُخزن بصمته فقط) صالح ٧ أيام.
-- - الموظف الجديد يتحقق برمز على جواله (ACCEPT_INVITE) قبل إنشاء حسابه.
-- - البريد اختياري لحسابات الموظفين (الدخول بالجوال)؛ صاحب المنشأة يسجل ببريده كما هو.
-- ════════════════════════════════════════════════════════════════════

ALTER TABLE users ALTER COLUMN email DROP NOT NULL;

ALTER TABLE otp_codes DROP CONSTRAINT IF EXISTS otp_codes_purpose_check;
ALTER TABLE otp_codes ADD CONSTRAINT otp_codes_purpose_check
  CHECK (purpose IN ('VERIFY_PHONE','LOGIN','RESET_PASSWORD','ACCEPT_INVITE'));

CREATE TABLE staff_invitations (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  phone            text NOT NULL CHECK (phone ~ '^\+9665[0-9]{8}$'),
  full_name        text NOT NULL CHECK (length(full_name) BETWEEN 2 AND 120),
  -- لا يُدعى أحد كصاحب منشأة: نقل الملكية إجراء منفصل
  role             text NOT NULL CHECK (role IN ('GENERAL_MANAGER','BRANCH_MANAGER','ACCOUNTANT','INVENTORY_MANAGER','MARKETING_MANAGER','CASHIER','KITCHEN','EMPLOYEE','RECEPTIONIST','CUSTOM')),
  granted          text[] NOT NULL DEFAULT '{}',
  revoked          text[] NOT NULL DEFAULT '{}',
  max_discount_bp  int CHECK (max_discount_bp BETWEEN 0 AND 10000),
  branch_ids       uuid[],
  job_title        text CHECK (length(job_title) <= 80),
  token_hash       bytea NOT NULL UNIQUE,
  status           text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACCEPTED','REVOKED')),
  expires_at       timestamptz NOT NULL,
  invited_by       uuid REFERENCES users(id),
  accepted_by      uuid REFERENCES users(id),
  accepted_at      timestamptz,
  revoked_at       timestamptz,
  send_count       int NOT NULL DEFAULT 1,
  last_sent_at     timestamptz NOT NULL DEFAULT now(),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (status <> 'ACCEPTED' OR (accepted_by IS NOT NULL AND accepted_at IS NOT NULL))
);
-- دعوة واحدة معلّقة لكل رقم في المنشأة
CREATE UNIQUE INDEX staff_invitations_pending_uq ON staff_invitations (tenant_id, phone) WHERE status = 'PENDING';
CREATE INDEX staff_invitations_tenant_idx ON staff_invitations (tenant_id, created_at DESC);

ALTER TABLE staff_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_invitations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON staff_invitations USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

GRANT SELECT, INSERT, UPDATE ON staff_invitations TO tasanad_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON staff_invitations TO tasanad_platform;
