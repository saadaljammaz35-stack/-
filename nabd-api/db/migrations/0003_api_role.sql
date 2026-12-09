-- Least privilege for the API's database role (`nabd_api`, created in Neon with its own password).
-- The API can read the ledger but never write it directly: money moves only through the
-- SECURITY DEFINER functions, which enforce the rules. It has no access to the ops schema.
-- Skipped where the role does not exist (local tests run as a superuser).

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nabd_api') then
    raise notice 'role nabd_api not found: skipping grants';
    return;
  end if;

  execute 'revoke all on schema ops from public';
  execute 'revoke all on all functions in schema ops from public';
  execute 'revoke execute on all functions in schema nabd from public';

  execute 'grant usage on schema nabd to nabd_api';

  execute 'grant select, insert, update on nabd.users to nabd_api';
  execute 'grant select, insert, update, delete on nabd.otp_challenges to nabd_api';
  execute 'grant select on nabd.test_phone_numbers to nabd_api';
  execute 'grant select, insert, update on nabd.sessions to nabd_api';
  execute 'grant select, insert, update on nabd.refresh_tokens to nabd_api';
  execute 'grant select, insert on nabd.internal_secrets to nabd_api';
  execute 'grant insert on nabd.audit_log to nabd_api';
  execute 'grant select, insert, update on nabd.beneficiaries to nabd_api';
  execute 'grant select on nabd.ledger_accounts, nabd.journals, nabd.ledger_entries, nabd.transfers to nabd_api';

  execute 'grant execute on function nabd.complete_profile(uuid, text) to nabd_api';
  execute 'grant execute on function nabd.create_transfer(uuid, uuid, uuid, bigint, text, text, text, text) to nabd_api';
  execute 'grant execute on function nabd.transfer_fee(bigint) to nabd_api';
  execute 'grant execute on function nabd.riyadh_day_start(timestamptz) to nabd_api';
end $$;
