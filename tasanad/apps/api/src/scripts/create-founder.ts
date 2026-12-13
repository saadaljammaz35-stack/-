/**
 * إنشاء حساب المؤسس (أو أي عضو في فريق تسنّد) للوحة TASANAD OS.
 *   node dist/scripts/create-founder.js --email you@example.com --phone 05XXXXXXXX --name "الاسم" [--role FOUNDER] [--test]
 * كلمة المرور تُولّد عشوائيًا وتُطبع مرة واحدة. لا توجد كلمة مرور افتراضية.
 */
import pg from 'pg';
import { randomBytes } from 'node:crypto';
import '../config.js';
import { hashPassword, normalizeSaudiPhone } from '../common/crypto.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

const ROLES = ['FOUNDER', 'SUPER_ADMIN', 'OPERATIONS_MANAGER', 'FINANCE_MANAGER', 'SUPPORT_AGENT', 'ONBOARDING_SPECIALIST', 'TECHNICAL_ADMIN'];

async function main() {
  const email = arg('email') ?? process.env.FOUNDER_EMAIL;
  const phoneRaw = arg('phone') ?? process.env.FOUNDER_PHONE;
  const name = arg('name') ?? process.env.FOUNDER_NAME ?? 'مؤسس تسنّد';
  const role = arg('role') ?? 'FOUNDER';
  if (!email || !phoneRaw) throw new Error('حدد --email و --phone (أو FOUNDER_EMAIL و FOUNDER_PHONE في .env)');
  if (!ROLES.includes(role)) throw new Error(`دور غير معروف: ${role}`);
  const phone = normalizeSaudiPhone(phoneRaw);
  if (!phone) throw new Error('رقم الجوال غير صحيح (مثال: 05XXXXXXXX)');
  const url = process.argv.includes('--test') ? process.env.TEST_DATABASE_URL_PLATFORM : process.env.DATABASE_URL_PLATFORM;
  const pool = new pg.Pool({ connectionString: url, max: 1 });
  try {
    const existing = await pool.query(`SELECT id FROM users WHERE lower(email)=lower($1)`, [email]);
    if (existing.rows[0]) {
      await pool.query(`UPDATE users SET platform_role=$2 WHERE id=$1`, [existing.rows[0].id, role]);
      await pool.query(`INSERT INTO audit_logs (actor_type, action, entity_type, entity_id, after) VALUES ('SYSTEM','os.staff.role_granted','user',$1,$2)`, [existing.rows[0].id, JSON.stringify({ role })]);
      console.log(`✓ تم منح الدور ${role} للحساب الموجود ${email} (كلمة المرور لم تتغير)`);
      return;
    }
    const password = `${randomBytes(12).toString('base64url')}7a`;
    const r = await pool.query(
      `INSERT INTO users (full_name, email, phone, password_hash, phone_verified_at, platform_role, terms_accepted_at) VALUES ($1,$2,$3,$4,now(),$5,now()) RETURNING id`,
      [name, email, phone, await hashPassword(password), role],
    );
    await pool.query(`INSERT INTO audit_logs (actor_type, action, entity_type, entity_id, after) VALUES ('SYSTEM','os.staff.created','user',$1,$2)`, [r.rows[0].id, JSON.stringify({ role })]);
    console.log(`✓ أُنشئ حساب ${role}: ${email}`);
    console.log(`  كلمة المرور (تظهر مرة واحدة فقط): ${password}`);
    console.log('  غيّرها بعد أول دخول، وفعّل التحقق الثنائي عند توفره.');
  } finally {
    await pool.end();
  }
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
