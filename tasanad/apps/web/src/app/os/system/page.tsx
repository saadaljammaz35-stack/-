'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { useI18n } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { Alert, Badge, Button, Card, Empty, ErrorState, Loading, PageHeader, Table, Td } from '@/components/ui';

interface Message {
  id: string;
  tenantId: string | null;
  channel: string;
  recipient: string;
  template: string;
  status: string;
  attempts: number;
  lastError: string | null;
  createdAt: string;
  sentAt: string | null;
}
interface AuditRow {
  id: number;
  tenantId: string | null;
  actorType: string;
  action: string;
  entityType: string;
  createdAt: string;
}

export default function OsSystem() {
  const { t, locale, date } = useI18n();
  const msgs = useQuery({ queryKey: ['os-notifications'], queryFn: () => api<Message[]>('/os/notifications') });
  const audit = useQuery({ queryKey: ['os-audit'], queryFn: () => api<AuditRow[]>('/os/audit') });
  const run = useMutation({ mutationFn: () => api<Record<string, unknown>>('/os/lifecycle/run', { method: 'POST' }) });
  return (
    <div className="space-y-6">
      <PageHeader title={t('الرسائل والسجل', 'Messages & audit')} />
      <Card title={t('دورة حياة الاشتراكات', 'Subscription lifecycle')}>
        <p className="text-sm text-muted">{t('تشتغل تلقائيًا كل فترة. تقدر تشغلها الآن يدويًا (الانتقال للسماح، الإيقاف، انتهاء الحفظ).', 'Runs automatically on a schedule. You can run it now (grace, suspension, retention expiry).')}</p>
        <Button className="mt-3" variant="secondary" loading={run.isPending} onClick={() => run.mutate()}>
          {t('شغّلها الآن', 'Run now')}
        </Button>
        {run.isSuccess && (
          <pre className="num mt-3 overflow-x-auto rounded-xl bg-surface-2 p-3 text-xs">{JSON.stringify(run.data, null, 2)}</pre>
        )}
        {run.isError && (
          <div className="mt-3">
            <Alert tone="danger">{run.error instanceof ApiError ? run.error.text(locale) : 'Error'}</Alert>
          </div>
        )}
      </Card>
      <Card title={t('الرسائل الصادرة', 'Outgoing messages')}>
        <p className="mb-3 text-xs text-muted">{t('مزود الرسائل غير مربوط للحين: الرسائل تُحفظ هنا ولا تُرسل فعليًا. نص رموز التحقق لا يظهر في هذه القائمة.', 'No messaging provider is connected yet: messages are stored here, not sent. OTP contents are not shown.')}</p>
        {msgs.isPending ? (
          <Loading />
        ) : msgs.isError ? (
          <ErrorState error={msgs.error} />
        ) : msgs.data.length === 0 ? (
          <Empty title={t('ما فيه رسائل', 'No messages')} />
        ) : (
          <Table head={[t('الوقت', 'Time'), t('القناة', 'Channel'), t('القالب', 'Template'), t('المستلم', 'Recipient'), t('الحالة', 'Status')]}>
            {msgs.data.map((m) => (
              <tr key={m.id}>
                <Td>{date(m.createdAt, true)}</Td>
                <Td>{m.channel}</Td>
                <Td><span className="num">{m.template}</span></Td>
                <Td><span className="num">{m.recipient}</span></Td>
                <Td><Badge tone={m.status === 'SENT' ? 'success' : m.status === 'FAILED' ? 'danger' : 'neutral'}>{m.status}</Badge></Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Card title={t('سجل العمليات', 'Audit log')}>
        {audit.isPending ? (
          <Loading />
        ) : audit.isError ? (
          <ErrorState error={audit.error} />
        ) : (
          <Table head={[t('الوقت', 'Time'), t('العملية', 'Action'), t('المنفذ', 'Actor'), t('الكيان', 'Entity')]}>
            {audit.data.map((a) => (
              <tr key={a.id}>
                <Td>{date(a.createdAt, true)}</Td>
                <Td><span className="num">{a.action}</span></Td>
                <Td>{a.actorType}</Td>
                <Td>{a.entityType}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}
