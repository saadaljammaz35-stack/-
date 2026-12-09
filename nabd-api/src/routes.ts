import { Hono } from 'hono';
import { z } from 'zod';

import { clientIp, parseBody, requireUser, type AppEnv, type Deps } from './context.js';
import { canonicalJson, sha256 } from './lib/crypto.js';
import { AppError } from './lib/errors.js';
import { isUuid, normalizePersonName, normalizeSaudiIban } from './lib/validation.js';
import {
  ENTRY_SELECT,
  TRANSFER_SELECT,
  toAccount,
  toBeneficiary,
  toTransaction,
  toTransfer,
  toUser,
  type AccountRow,
  type BeneficiaryRow,
  type EntryRow,
  type TransferRow,
  type UserRow,
} from './mappers.js';

const MAX_AMOUNT_MINOR = 1_000_000_000; // 10,000,000 SAR per transfer, far above any limit
const MAX_BENEFICIARIES = 100;

const profileSchema = z.object({
  fullName: z.string().max(200),
  acceptTerms: z.literal(true),
});
const beneficiarySchema = z.object({ name: z.string().max(200), iban: z.string().max(64) });
const amountSchema = z.number().int().positive().max(MAX_AMOUNT_MINOR);
const quoteSchema = z.object({ accountId: z.string().uuid(), beneficiaryId: z.string().uuid(), amountMinor: amountSchema });
const transferSchema = quoteSchema.extend({
  purpose: z.enum(['family', 'rent', 'bills', 'gift', 'savings', 'other']),
  note: z.string().max(140).optional(),
});
const idempotencyKeySchema = z.string().regex(/^[A-Za-z0-9_-]{16,128}$/);

function idParam(value: string | undefined): string {
  if (!value || !isUuid(value)) throw new AppError('NOT_FOUND');
  return value;
}

/** Everything a signed-in customer can do. */
export function customerRoutes(deps: Deps) {
  const app = new Hono<AppEnv>();
  const { db } = deps;
  app.use('*', requireUser(deps));

  // --- Profile --------------------------------------------------------------------------------

  async function loadUser(userId: string) {
    const [user] = await db.query<UserRow>('select id, phone, full_name, tier, status from nabd.users where id = $1', [
      userId,
    ]);
    if (!user) throw new AppError('UNAUTHORIZED');
    return toUser(user);
  }

  app.get('/me', async (c) => c.json(await loadUser(c.get('userId'))));

  // Completes onboarding: saves the customer's name, records consent and opens their SAR account.
  app.patch('/me', async (c) => {
    const body = await parseBody(c, profileSchema);
    const fullName = normalizePersonName(body.fullName, { min: 3, max: 80 });
    if (!fullName || fullName.split(' ').length < 2) throw new AppError('VALIDATION', { fields: ['fullName'] });
    const userId = c.get('userId');
    await db.query('select nabd.complete_profile($1, $2)', [userId, fullName]);
    await db.query(
      `insert into nabd.audit_log (user_id, actor, action, ip, details) values ($1, 'customer', 'profile.completed', $2, '{"terms":"v1"}')`,
      [userId, clientIp(c)],
    );
    return c.json(await loadUser(userId));
  });

  // --- Accounts and statement -----------------------------------------------------------------

  app.get('/accounts', async (c) => {
    const rows = await db.query<AccountRow>(
      `select a.id, a.account_number, a.iban, a.currency, a.balance, a.daily_transfer_limit, a.status,
              (select coalesce(sum(t.amount + t.fee), 0) from nabd.transfers t
                where t.account_id = a.id and t.status <> 'failed' and t.created_at >= nabd.riyadh_day_start()) as spent_today
         from nabd.ledger_accounts a
        where a.user_id = $1 and a.kind = 'customer'
        order by a.created_at`,
      [c.get('userId')],
    );
    return c.json(rows.map(toAccount));
  });

  app.get('/accounts/:id/transactions', async (c) => {
    const accountId = idParam(c.req.param('id'));
    const limit = Math.min(Math.max(Number(c.req.query('limit') ?? 30) || 30, 1), 100);
    const cursorRaw = c.req.query('cursor');
    if (cursorRaw && !/^[0-9]{1,18}$/.test(cursorRaw)) throw new AppError('VALIDATION', { fields: ['cursor'] });
    const direction = c.req.query('direction');
    if (direction && direction !== 'credit' && direction !== 'debit') {
      throw new AppError('VALIDATION', { fields: ['direction'] });
    }

    const [owned] = await db.query(
      `select 1 from nabd.ledger_accounts where id = $1 and user_id = $2 and kind = 'customer'`,
      [accountId, c.get('userId')],
    );
    if (!owned) throw new AppError('NOT_FOUND');

    const rows = await db.query<EntryRow>(
      `${ENTRY_SELECT}
        where e.account_id = $1
          and ($2::bigint is null or e.seq < $2::bigint)
          and ($3::text is null or e.side = $3::text)
        order by e.seq desc
        limit $4`,
      [accountId, cursorRaw ?? null, direction ?? null, limit + 1],
    );
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return c.json({
      items: page.map(toTransaction),
      nextCursor: rows.length > limit && last ? String(last.seq) : null,
    });
  });

  app.get('/transactions/:id', async (c) => {
    const id = idParam(c.req.param('id'));
    const [row] = await db.query<EntryRow>(`${ENTRY_SELECT} where e.id = $1 and a.user_id = $2 and a.kind = 'customer'`, [
      id,
      c.get('userId'),
    ]);
    if (!row) throw new AppError('NOT_FOUND');
    return c.json(toTransaction(row));
  });

  // --- Beneficiaries --------------------------------------------------------------------------

  app.get('/beneficiaries', async (c) => {
    const rows = await db.query<BeneficiaryRow>(
      `select id, name, iban, created_at from nabd.beneficiaries
        where user_id = $1 and deleted_at is null order by created_at desc`,
      [c.get('userId')],
    );
    return c.json(rows.map(toBeneficiary));
  });

  app.post('/beneficiaries', async (c) => {
    const body = await parseBody(c, beneficiarySchema);
    const name = normalizePersonName(body.name, { min: 2, max: 70 });
    const iban = normalizeSaudiIban(body.iban);
    const invalid = [...(name ? [] : ['name']), ...(iban ? [] : ['iban'])];
    if (!name || !iban) throw new AppError('VALIDATION', { fields: invalid });
    const userId = c.get('userId');

    const [{ count } = { count: 0 }] = await db.query<{ count: string | number }>(
      'select count(*) as count from nabd.beneficiaries where user_id = $1 and deleted_at is null',
      [userId],
    );
    if (Number(count) >= MAX_BENEFICIARIES) throw new AppError('VALIDATION', { fields: ['limit'] });

    const [row] = await db.query<BeneficiaryRow>(
      `insert into nabd.beneficiaries (user_id, name, iban) values ($1, $2, $3)
       returning id, name, iban, created_at`,
      [userId, name, iban],
    );
    if (!row) throw new Error('beneficiary insert returned nothing');
    return c.json(toBeneficiary(row), 201);
  });

  app.delete('/beneficiaries/:id', async (c) => {
    const id = idParam(c.req.param('id'));
    const rows = await db.query(
      `update nabd.beneficiaries set deleted_at = now()
        where id = $1 and user_id = $2 and deleted_at is null returning id`,
      [id, c.get('userId')],
    );
    if (rows.length === 0) throw new AppError('NOT_FOUND');
    return c.body(null, 204);
  });

  // --- Transfers ------------------------------------------------------------------------------

  app.post('/transfers/quote', async (c) => {
    const { amountMinor } = await parseBody(c, quoteSchema);
    const [row] = await db.query<{ fee: unknown }>('select nabd.transfer_fee($1) as fee', [amountMinor]);
    const feeMinor = Number(row?.fee ?? 0);
    return c.json({ amountMinor, feeMinor, totalMinor: amountMinor + feeMinor, currency: 'SAR' });
  });

  app.post('/transfers', async (c) => {
    const key = idempotencyKeySchema.safeParse(c.req.header('idempotency-key'));
    if (!key.success) throw new AppError('VALIDATION', { fields: ['Idempotency-Key'] });
    const body = await parseBody(c, transferSchema);
    const userId = c.get('userId');
    const note = body.note?.replace(/\s+/g, ' ').trim() || null;

    const [created] = await db.query<{ id: string }>(
      'select id from nabd.create_transfer($1, $2, $3, $4, $5, $6, $7, $8)',
      [
        userId,
        body.accountId,
        body.beneficiaryId,
        body.amountMinor,
        body.purpose,
        note,
        key.data,
        sha256(canonicalJson({ ...body, note })),
      ],
    );
    if (!created) throw new Error('create_transfer returned nothing');
    const [row] = await db.query<TransferRow>(`${TRANSFER_SELECT} where t.id = $1`, [created.id]);
    if (!row) throw new Error('transfer not found after create');
    return c.json(toTransfer(row), 201);
  });

  app.get('/transfers/:id', async (c) => {
    const id = idParam(c.req.param('id'));
    const [row] = await db.query<TransferRow>(`${TRANSFER_SELECT} where t.id = $1 and t.user_id = $2`, [
      id,
      c.get('userId'),
    ]);
    if (!row) throw new AppError('NOT_FOUND');
    return c.json(toTransfer(row));
  });

  // --- Cards ----------------------------------------------------------------------------------

  // No card issuer is connected yet, so there are no cards to list.
  app.get('/cards', (c) => c.json([]));

  return app;
}
