-- Back-office operations. Not reachable from the API: run them from the Neon SQL editor as the
-- database owner. Each one writes to the audit log with the operator's name.

create schema if not exists ops;

-- Records money received for a customer at the settlement bank (e.g. a bank transfer in).
-- Idempotent on p_reference: the same bank reference never credits twice.
create function ops.deposit(
  p_phone text, p_amount bigint, p_reference text, p_operator text, p_memo text default null
) returns table (journal_id uuid, account_number text, balance bigint)
language plpgsql set search_path = nabd, pg_temp as $$
declare
  v_account nabd.ledger_accounts%rowtype;
  v_reference text := 'DEP-' || btrim(p_reference);
  v_journal uuid;
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'INVALID_AMOUNT';
  end if;
  if coalesce(btrim(p_reference), '') = '' or coalesce(btrim(p_operator), '') = '' then
    raise exception 'REFERENCE_AND_OPERATOR_REQUIRED';
  end if;

  select a.* into v_account
    from nabd.ledger_accounts a join nabd.users u on u.id = a.user_id
   where u.phone = p_phone and a.kind = 'customer'
   for update of a;
  if not found then
    raise exception 'NOT_FOUND' using detail = 'No customer account for ' || p_phone;
  end if;

  select j.id into v_journal from nabd.journals j where j.reference = v_reference;
  if found then
    if not exists (
      select 1 from nabd.ledger_entries e
       where e.journal_id = v_journal and e.account_id = v_account.id and e.side = 'credit' and e.amount = p_amount
    ) then
      raise exception 'REFERENCE_ALREADY_USED' using detail = v_reference;
    end if;
  else
    v_journal := nabd.post_journal('deposit', v_reference, p_memo, 'ops:' || p_operator, 'account', v_account.id,
      jsonb_build_array(
        jsonb_build_object('account', nabd.system_account('settlement_bank'), 'side', 'debit', 'amount', p_amount),
        jsonb_build_object('account', v_account.id, 'side', 'credit', 'amount', p_amount)));
    insert into nabd.audit_log (user_id, actor, action, details)
    values (v_account.user_id, 'ops:' || p_operator, 'deposit.posted',
            jsonb_build_object('journal_id', v_journal, 'amount', p_amount, 'reference', v_reference));
  end if;

  return query select v_journal, a.account_number, a.balance from nabd.ledger_accounts a where a.id = v_account.id;
end $$;

-- The payout partner confirmed the money reached the beneficiary's bank.
create function ops.settle_transfer(p_transfer uuid, p_partner_reference text, p_operator text)
returns setof nabd.transfers
language plpgsql set search_path = nabd, pg_temp as $$
declare
  v_transfer nabd.transfers%rowtype;
  v_journal uuid;
begin
  select * into v_transfer from nabd.transfers where id = p_transfer for update;
  if not found then
    raise exception 'NOT_FOUND';
  end if;
  if v_transfer.status <> 'pending' then
    raise exception 'TRANSFER_NOT_PENDING' using detail = v_transfer.status;
  end if;

  v_journal := nabd.post_journal('transfer_settle', v_transfer.reference || '-S', p_partner_reference,
    'ops:' || p_operator, 'transfer', v_transfer.id,
    jsonb_build_array(
      jsonb_build_object('account', nabd.system_account('payouts_in_transit'), 'side', 'debit', 'amount', v_transfer.amount),
      jsonb_build_object('account', nabd.system_account('settlement_bank'), 'side', 'credit', 'amount', v_transfer.amount)));

  update nabd.transfers
     set status = 'completed', partner_reference = p_partner_reference, closing_journal_id = v_journal, updated_at = now()
   where id = p_transfer
   returning * into v_transfer;

  insert into nabd.audit_log (user_id, actor, action, details)
  values (v_transfer.user_id, 'ops:' || p_operator, 'transfer.settled',
          jsonb_build_object('transfer_id', p_transfer, 'partner_reference', p_partner_reference));
  return next v_transfer;
end $$;

-- The payout failed or was rejected: the amount and any fee go back to the customer.
create function ops.fail_transfer(p_transfer uuid, p_reason text, p_operator text)
returns setof nabd.transfers
language plpgsql set search_path = nabd, pg_temp as $$
declare
  v_transfer nabd.transfers%rowtype;
  v_journal uuid;
  v_lines jsonb;
begin
  select * into v_transfer from nabd.transfers where id = p_transfer for update;
  if not found then
    raise exception 'NOT_FOUND';
  end if;
  if v_transfer.status <> 'pending' then
    raise exception 'TRANSFER_NOT_PENDING' using detail = v_transfer.status;
  end if;

  v_lines := jsonb_build_array(
    jsonb_build_object('account', nabd.system_account('payouts_in_transit'), 'side', 'debit', 'amount', v_transfer.amount),
    jsonb_build_object('account', v_transfer.account_id, 'side', 'credit', 'amount', v_transfer.amount + v_transfer.fee));
  if v_transfer.fee > 0 then
    v_lines := v_lines || jsonb_build_array(
      jsonb_build_object('account', nabd.system_account('fee_income'), 'side', 'debit', 'amount', v_transfer.fee));
  end if;

  v_journal := nabd.post_journal('transfer_reversal', v_transfer.reference || '-R', p_reason,
    'ops:' || p_operator, 'transfer', v_transfer.id, v_lines);

  update nabd.transfers
     set status = 'failed', failure_reason = p_reason, closing_journal_id = v_journal, updated_at = now()
   where id = p_transfer
   returning * into v_transfer;

  insert into nabd.audit_log (user_id, actor, action, details)
  values (v_transfer.user_id, 'ops:' || p_operator, 'transfer.failed',
          jsonb_build_object('transfer_id', p_transfer, 'reason', p_reason));
  return next v_transfer;
end $$;

-- Every row returned is a problem. An empty result means the books balance.
create function ops.verify_ledger()
returns table (check_name text, subject text, expected bigint, actual bigint)
language sql stable set search_path = nabd, pg_temp as $$
  -- Stored balances match the entries.
  select 'account_balance', a.id::text,
         coalesce(sum(case when e.side = a.normal_side then e.amount else -e.amount end), 0)::bigint,
         a.balance
    from nabd.ledger_accounts a
    left join nabd.ledger_entries e on e.account_id = a.id
   group by a.id
  having coalesce(sum(case when e.side = a.normal_side then e.amount else -e.amount end), 0) <> a.balance
  union all
  -- Every journal balances.
  select 'journal_balance', e.journal_id::text, 0::bigint,
         sum(case when e.side = 'debit' then e.amount else -e.amount end)::bigint
    from nabd.ledger_entries e
   group by e.journal_id
  having sum(case when e.side = 'debit' then e.amount else -e.amount end) <> 0
  union all
  -- Money in transit equals what pending transfers owe.
  select 'payouts_in_transit', 'pending transfers',
         (select coalesce(sum(amount), 0) from nabd.transfers where status = 'pending')::bigint,
         (select balance from nabd.ledger_accounts where code = 'payouts_in_transit')
   where (select coalesce(sum(amount), 0) from nabd.transfers where status = 'pending')
      <> (select balance from nabd.ledger_accounts where code = 'payouts_in_transit')
$$;

-- Lets a number sign in with a fixed code and no SMS until p_valid_until. Remove before launch.
create function ops.set_test_number(p_phone text, p_code text, p_valid_until timestamptz, p_note text default null)
returns void language sql set search_path = nabd, pg_temp as $$
  insert into nabd.test_phone_numbers (phone, code, valid_until, note)
  values (p_phone, p_code, p_valid_until, p_note)
  on conflict (phone) do update set code = excluded.code, valid_until = excluded.valid_until, note = excluded.note
$$;

-- Blocks sign-in and signs the customer out of every device.
create function ops.suspend_user(p_phone text, p_reason text, p_operator text) returns void
language plpgsql set search_path = nabd, pg_temp as $$
declare
  v_user uuid;
begin
  update nabd.users set status = 'suspended', updated_at = now() where phone = p_phone returning id into v_user;
  if v_user is null then
    raise exception 'NOT_FOUND';
  end if;
  update nabd.sessions set revoked_at = now(), revoke_reason = 'suspended'
   where user_id = v_user and revoked_at is null;
  insert into nabd.audit_log (user_id, actor, action, details)
  values (v_user, 'ops:' || p_operator, 'user.suspended', jsonb_build_object('reason', p_reason));
end $$;

create function ops.reinstate_user(p_phone text, p_operator text) returns void
language plpgsql set search_path = nabd, pg_temp as $$
declare
  v_user uuid;
begin
  update nabd.users set status = 'active', updated_at = now() where phone = p_phone returning id into v_user;
  if v_user is null then
    raise exception 'NOT_FOUND';
  end if;
  insert into nabd.audit_log (user_id, actor, action) values (v_user, 'ops:' || p_operator, 'user.reinstated');
end $$;
