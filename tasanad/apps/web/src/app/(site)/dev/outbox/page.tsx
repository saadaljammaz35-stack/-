'use client';

import { useQuery } from '@tanstack/react-query';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { Alert, Button, Card, Empty, ErrorState, Loading } from '@/components/ui';

interface OutboxMessage {
  id: string;
  channel: string;
  recipient: string;
  template: string;
  payload: Record<string, unknown>;
  created_at: string;
  text: { ar: string; en: string } | null;
}

/** صندوق الرسائل التجريبي: يظهر في التطوير فقط (الخادم يرجع 404 في الإنتاج). */
export default function DevOutbox() {
  const { t, date, locale } = useI18n();
  const q = useQuery({ queryKey: ['dev-outbox'], queryFn: () => api<{ notice: string; messages: OutboxMessage[] }>('/dev/outbox'), refetchInterval: 3000 });
  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      <h1 className="text-2xl font-bold">{t('صندوق الرسائل التجريبي', 'Test outbox')}</h1>
      <div className="mt-4">
        <Alert tone="warning">{t('بيئة تطوير: هذه الرسائل لم تُرسل فعليًا لأي جوال أو بريد.', 'Development only: these messages were not actually sent to any phone or email.')}</Alert>
      </div>
      <div className="mt-6 space-y-3">
        {q.isPending ? (
          <Loading />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : q.data.messages.length === 0 ? (
          <Empty title={t('ما فيه رسائل', 'No messages')} />
        ) : (
          q.data.messages.map((m) => (
            <Card key={m.id}>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                <span>
                  {m.channel} · {m.template}
                </span>
                <span>{date(m.created_at, true)}</span>
              </div>
              <p className="num mt-2 text-sm font-semibold">{m.recipient}</p>
              <p className="mt-2 text-sm whitespace-pre-wrap">{m.text ? m.text[locale] : JSON.stringify(m.payload)}</p>
              {typeof m.payload.code === 'string' && (
                <p className="mt-3">
                  <span className="text-xs text-muted">{t('الرمز', 'Code')}: </span>
                  <bdi className="num text-2xl font-bold tracking-widest" data-testid="outbox-code">
                    {m.payload.code}
                  </bdi>
                </p>
              )}
            </Card>
          ))
        )}
      </div>
      <Button variant="secondary" className="mt-6" onClick={() => q.refetch()}>
        {t('تحديث', 'Refresh')}
      </Button>
    </div>
  );
}
