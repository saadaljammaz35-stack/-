'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { Suspense } from 'react';
import { useI18n } from '@/i18n';
import { usePurchasingAccess } from '@/lib/purchasing';
import { Forbidden } from '@/components/shell';
import { PurchasingTabs } from '@/components/purchasing';
import { PoForm } from '@/components/po-form';
import { PageHeader } from '@/components/ui';

export default function NewPurchaseOrderPage() {
  return (
    <Suspense>
      <NewPurchaseOrder />
    </Suspense>
  );
}

function NewPurchaseOrder() {
  const { t } = useI18n();
  const params = useSearchParams();
  const supplierParam = params.get('supplierId');
  const defaultSupplierId = supplierParam && /^[0-9a-f-]{36}$/i.test(supplierParam) ? supplierParam : undefined;
  const access = usePurchasingAccess();
  const router = useRouter();
  const qc = useQueryClient();
  if (!access.manage) return <Forbidden />;
  return (
    <>
      <PageHeader
        title={t('أمر شراء جديد', 'New purchase order')}
        subtitle={t('يُحفظ كمسودة، وبعدها ترسله للاعتماد. صاحب المنشأة يُعتمد طلبه مباشرة.', 'Saved as a draft, then sent for approval. The owner’s orders are approved directly.')}
        actions={
          <Link href="/app/purchasing" className="text-sm font-semibold underline">
            {t('كل الأوامر', 'All orders')}
          </Link>
        }
      />
      <PurchasingTabs />
      <PoForm
        defaultSupplierId={defaultSupplierId}
        onSaved={(po) => {
          void qc.invalidateQueries({ queryKey: ['purchase-orders'] });
          router.push(`/app/purchasing/orders/${po.id}`);
        }}
      />
    </>
  );
}
