-- ════════════════════════════════════════════════════════════════════
-- تسنّد — الترحيل ٠٠٧: سجل حركات بطاقات الهدايا إلحاقي حتى على مالك الجداول
--
-- الترحيل ٠٠٦ أعطى الأدوار التشغيلية إدخالًا وقراءة فقط على gift_card_transactions.
-- هذا المشغل يمنع التعديل والحذف حتى من مالك الجداول، مثل القيود وحركات المخزون
-- وسجل التدقيق (forbid_mutation من الترحيل ٠٠١).
-- ════════════════════════════════════════════════════════════════════

CREATE TRIGGER gift_card_transactions_append_only
  BEFORE UPDATE OR DELETE ON gift_card_transactions
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
