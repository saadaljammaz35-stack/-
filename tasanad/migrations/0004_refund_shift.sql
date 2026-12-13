-- ════════════════════════════════════════════════════════════════════
-- تسنّد — الترحيل ٠٠٤: ربط المرتجعات بالوردية (لحساب النقد المتوقع بدقة) وفهارس للتقارير.
-- ════════════════════════════════════════════════════════════════════
ALTER TABLE order_refunds ADD COLUMN shift_id uuid;
ALTER TABLE order_refunds ADD CONSTRAINT order_refunds_shift_fk FOREIGN KEY (tenant_id, shift_id) REFERENCES cashier_shifts(tenant_id, id);
ALTER TABLE order_refunds ADD COLUMN credit_note_id uuid;
ALTER TABLE order_refunds ADD CONSTRAINT order_refunds_credit_note_fk FOREIGN KEY (tenant_id, credit_note_id) REFERENCES invoices(tenant_id, id);

CREATE INDEX order_payments_order_idx ON order_payments (order_id);
CREATE INDEX orders_shift_idx ON orders (shift_id) WHERE shift_id IS NOT NULL;
CREATE INDEX order_refunds_order_idx ON order_refunds (order_id);
CREATE INDEX orders_business_date_idx ON orders (tenant_id, business_date);
