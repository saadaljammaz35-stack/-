'use client';

import Link from 'next/link';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useI18n, useLabel } from '@/i18n';
import { api } from '@/lib/api';
import { useDashboard } from '@/lib/merchant';
import { useCan } from '@/lib/session';
import { Pager, useAllowedBranches } from '@/components/filters';
import { SellGiftCardModal, type GiftCardRow } from '@/components/gift-cards';
import { Alert, Badge, Button, EndHead, Empty, ErrorState, Input, Loading, Money, Num, PageHeader, Select, Stat, Table, Td } from '@/components/ui';

interface ListResult {
  items: GiftCardRow[];
  total: number;
  page: number;
  pageSize: number;
  /** مطابقة الأرصدة مع حساب الالتزام (لمن يرى كل الفروع فقط) */
  summary: { outstanding: number; active: number; held: number; ledger: number; matches: boolean } | null;
}

export default function GiftCardsPage() {
  const { t, date, number } = useI18n();
  const label = useLabel();
  const can = useCan();
  const qc = useQueryClient();
  const dash = useDashboard();
  const branches = useAllowedBranches();
  const [status, setStatus] = useState<'' | 'ACTIVE' | 'CANCELLED'>('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selling, setSelling] = useState(false);

  const qs = new URLSearchParams({ page: String(page), pageSize: '50' });
  if (status) qs.set('status', status);
  if (search.trim()) qs.set('search', search.trim());
  const q = useQuery<ListResult>({ queryKey: ['gift-cards', qs.toString()], queryFn: () => api(`/gift-cards?${qs.toString()}`), placeholderData: keepPreviousData });
  const canSell = (can('giftcards.sell') || can('giftcards.manage')) && branches.length > 0;

  return (
    <>
      <PageHeader
        title={t('بطاقات الهدايا', 'Gift cards')}
        subtitle={t('بطاقات بمبلغ ثابت أو مخصص، تُستخدم في كل الفروع وعلى أكثر من مرة حتى يخلص الرصيد.', 'Fixed or custom amounts, usable across all branches over several purchases.')}
        actions={
          canSell && (
            <Button onClick={() => setSelling(true)} data-testid="gift-new">
              {t('بطاقة جديدة', 'New gift card')}
            </Button>
          )
        }
      />

      {q.data?.summary && (
        <div className="mb-4 space-y-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label={t('الأرصدة القائمة', 'Outstanding balances')} value={<Money value={q.data.summary.outstanding} />} hint={t('التزام على المنشأة لحاملي البطاقات', 'Owed to card holders')} />
            <Stat label={t('محجوز لطلبات إلكترونية', 'Held for online orders')} value={<Money value={q.data.summary.held} />} hint={t('دفع جزئي لم يكتمل بعد', 'Partial payments not completed yet')} />
            <Stat label={t('رصيد حساب الالتزام', 'Liability account balance')} value={<Money value={q.data.summary.ledger} />} hint={t('حساب 2200 في دفتر الأستاذ', 'Account 2200 in the ledger')} />
            <Stat label={t('بطاقات فعّالة', 'Active cards')} value={<Num>{number(q.data.summary.active)}</Num>} />
          </div>
          {q.data.summary.matches ? (
            <Alert tone="success">
              <span data-testid="gift-reconciled">{t('الأرصدة مطابقة للدفاتر: حساب الالتزام = الأرصدة القائمة + المحجوز.', 'Balances reconcile with the books: liability = outstanding + held.')}</span>
            </Alert>
          ) : (
            <Alert tone="danger" title={t('الأرصدة غير مطابقة للدفاتر', 'Balances do not reconcile with the books')}>
              {t('راجع القيود اليدوية على حساب 2200 أو تواصل مع الدعم.', 'Review manual entries on account 2200 or contact support.')}
            </Alert>
          )}
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Select
          aria-label={t('الحالة', 'Status')}
          className="h-10 w-40"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as typeof status);
            setPage(1);
          }}
        >
          <option value="">{t('كل الحالات', 'All statuses')}</option>
          <option value="ACTIVE">{label('giftCardStatus', 'ACTIVE')}</option>
          <option value="CANCELLED">{label('giftCardStatus', 'CANCELLED')}</option>
        </Select>
        <Input
          className="h-10 w-64"
          placeholder={t('آخر ٤ خانات أو اسم أو جوال', 'Last 4, name or phone')}
          aria-label={t('بحث', 'Search')}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
      </div>

      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data.items.length === 0 ? (
        <Empty title={status || search ? t('ما فيه بطاقات بهذي الفلاتر', 'No cards match these filters') : t('ما صدرت بطاقات هدايا للحين', 'No gift cards issued yet')}>
          {canSell && !status && !search && t('اضغط «بطاقة جديدة» أو بعها من نقطة البيع.', 'Press “New gift card” or sell one from the POS.')}
        </Empty>
      ) : (
        <>
          <Table
            head={[
              t('البطاقة', 'Card'),
              t('الحالة', 'Status'),
              t('المستلم', 'Recipient'),
              t('الفرع', 'Branch'),
              t('الإصدار', 'Issued'),
              <EndHead key="a">{t('القيمة', 'Amount')}</EndHead>,
              <EndHead key="b">{t('الرصيد', 'Balance')}</EndHead>,
            ]}
          >
            {q.data.items.map((g) => (
              <tr key={g.id} className="border-t border-border hover:bg-surface-2/60" data-testid="gift-row">
                <Td>
                  <Link href={`/app/gift-cards/${g.id}`} className="font-semibold underline-offset-4 hover:underline">
                    <bdi className="num">•••• {g.last4}</bdi>
                  </Link>
                  {g.source === 'COMPLIMENTARY' && (
                    <Badge tone="brand" className="ms-2">
                      {label('giftCardSource', g.source)}
                    </Badge>
                  )}
                </Td>
                <Td>
                  <Badge tone={g.status === 'ACTIVE' ? 'success' : 'danger'}>{label('giftCardStatus', g.status)}</Badge>
                </Td>
                <Td>{g.recipientName ?? <span className="text-muted">—</span>}</Td>
                <Td>{g.branchName ?? '—'}</Td>
                <Td className="text-muted">{date(g.createdAt, true)}</Td>
                <Td className="text-end">
                  <Money value={g.initialAmount} />
                </Td>
                <Td className="text-end">
                  <Money value={g.balance} className="font-semibold" />
                </Td>
              </tr>
            ))}
          </Table>
          <Pager page={page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />
        </>
      )}

      {selling && (
        <SellGiftCardModal
          branches={branches}
          defaultBranchId={branches[0]!.id}
          storeName={dash.data?.tenant.nameAr ?? ''}
          allowBankTransfer
          onClose={() => setSelling(false)}
          onIssued={() => void qc.invalidateQueries({ queryKey: ['gift-cards'] })}
        />
      )}
    </>
  );
}
