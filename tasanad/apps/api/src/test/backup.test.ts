import './env.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { boot, createStaff, login, onboard, openShift, uuid, type Ctx } from './helpers.js';

/** سيناريو ٢٢: نسخة احتياطية تُستعاد في قاعدة منفصلة ويُتحقق من الأرصدة والعلاقات والبيانات. */
const root = resolve(import.meta.dirname, '../../../..');
const canAdmin = !!process.env.PG_ADMIN_URL || existsSync('/usr/sbin/runuser') || existsSync('/sbin/runuser');
let ctx: Ctx;
const outDir = join(root, 'backups', `test-${Date.now()}`);

before(async () => {
  ctx = await boot();
  const f = await createStaff(ctx.admin, 'FOUNDER');
  const founder = await login(ctx.base, f.email, f.password);
  const shop = await onboard(ctx, founder, 'مقهى النسخ الاحتياطي', { branches: 1, cameras: 0, products: [['لاتيه', 'مشروبات', '17', '5']] });
  await openShift(shop.merchant, shop.branchIds[0]!, 5000);
  for (let i = 0; i < 3; i++) {
    const r = await shop.merchant.post('/orders', {
      id: uuid(),
      branchId: shop.branchIds[0],
      lines: [{ lineId: uuid(), productId: shop.products.get('لاتيه')!, quantity: i + 1 }],
      payments: [{ method: 'CASH', amount: 1700 * (i + 1) }],
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  }
});
after(async () => {
  await ctx?.close();
  rmSync(outDir, { recursive: true, force: true });
});

test('سيناريو ٢٢: استعادة النسخة الاحتياطية في بيئة منفصلة مع التحقق', { skip: canAdmin ? false : 'يحتاج PG_ADMIN_URL أو runuser للوصول كمشرف' }, () => {
  const backup = execFileSync('bash', [join(root, 'infrastructure/scripts/backup.sh'), '--test', '--out', outDir], { cwd: root }).toString();
  const file = backup.trim().split('\n').pop()!;
  assert.ok(existsSync(resolve(root, file)), backup);
  const out = execFileSync('node', [join(root, 'infrastructure/scripts/restore-verify.mjs'), resolve(root, file), '--compare', 'tasanad_test'], { cwd: root }).toString();
  assert.match(out, /النسخة سليمة وقابلة للاستعادة/);
  assert.doesNotMatch(out, /✗/);
});
