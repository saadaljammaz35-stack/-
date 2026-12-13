-- ════════════════════════════════════════════════════════════════════
-- تسنّد — الترحيل ٠٠٣: عزل المنشآت (Row Level Security) والصلاحيات
--
-- tasanad_app       : دور التطبيق للتاجر. لا يتجاوز RLS. يرى فقط بيانات المنشأة المضبوطة في app.tenant_id.
-- tasanad_platform  : دور المنصة (لوحة المؤسس، المصادقة، إشعارات الدفع، العمال الخلفيين). يتجاوز RLS.
-- مالك الجداول (يشغل الترحيلات) ليس أيًّا منهما.
-- ════════════════════════════════════════════════════════════════════

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'memberships','subscriptions','subscription_items','platform_invoices','platform_payments',
    'onboarding_requests','onboarding_tasks','stored_files','onboarding_history','product_import_batches',
    'audit_logs','outbox_events','notification_outbox',
    'tenant_counters','branches','branch_hours','warehouses','categories','inventory_items','products',
    'product_variants','modifier_groups','modifier_options','product_modifier_groups','branch_products',
    'recipes','recipe_lines','stock_levels','stock_movements','customers','devices','device_pairings',
    'cashier_shifts','cash_movements','orders','order_items','order_item_modifiers','order_payments',
    'order_events','order_refunds','kitchen_tickets','invoices','accounts','journal_entries','journal_lines',
    'merchant_commissions','sync_operations'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenants USING (id = app_tenant()) WITH CHECK (id = app_tenant());

-- ───────────── صلاحيات الأدوار ─────────────
GRANT USAGE ON SCHEMA public TO tasanad_app, tasanad_platform;

-- المنصة: كل الجداول
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO tasanad_platform;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO tasanad_platform;

-- التطبيق: جداول المنشأة فقط (محمية بـ RLS)
GRANT SELECT, INSERT, UPDATE, DELETE ON
  memberships, onboarding_requests, onboarding_tasks, stored_files, onboarding_history, product_import_batches,
  tenant_counters, branches, branch_hours, warehouses, categories, inventory_items, products, product_variants,
  modifier_groups, modifier_options, product_modifier_groups, branch_products, recipes, recipe_lines, stock_levels,
  customers, devices, device_pairings, cashier_shifts, cash_movements, orders, order_items, order_item_modifiers,
  order_payments, order_refunds, kitchen_tickets, invoices, accounts, merchant_commissions, sync_operations,
  notification_outbox
TO tasanad_app;

GRANT SELECT, UPDATE ON tenants TO tasanad_app;
GRANT SELECT ON subscriptions, subscription_items, platform_invoices, platform_payments TO tasanad_app;
-- جداول إلحاقية: إدخال وقراءة فقط
GRANT SELECT, INSERT ON stock_movements, journal_entries, journal_lines, audit_logs, order_events, outbox_events TO tasanad_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO tasanad_app;
-- بيانات مرجعية عامة
GRANT SELECT ON business_types, plans, plan_versions, system_settings TO tasanad_app;
-- المستخدمون: أعمدة غير حساسة فقط (لا كلمات مرور ولا أسرار)
GRANT SELECT (id, full_name, phone, email, locale, status) ON users TO tasanad_app;
GRANT SELECT, INSERT ON api_idempotency TO tasanad_app;

-- لا تعديل ولا حذف على السجلات الإلحاقية حتى لدور المنصة
REVOKE UPDATE, DELETE ON journal_entries, journal_lines, stock_movements, audit_logs, order_events FROM tasanad_platform;
REVOKE DELETE ON invoices, plan_versions, payment_events FROM tasanad_platform, tasanad_app;
