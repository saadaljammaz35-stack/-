'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useI18n, useLabel } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { useAllowedBranches } from '@/components/filters';
import { Alert, Badge, Button, Card, Empty, ErrorState, Field, Input, Loading, Modal, PageHeader, Select, Table, Td } from '@/components/ui';

interface Device {
  id: string;
  kind: string;
  name: string;
  branchId: string;
  branchName: string;
  pairedAt: string;
  lastSeenAt: string | null;
  revokedAt: string | null;
  online: boolean;
}

/** الأنواع التي لها شاشة ويب جاهزة فعلًا. البقية تظهر عند بنائها. */
const KINDS = ['KDS', 'PICKUP_DISPLAY'] as const;

export default function DevicesPage() {
  const { t, date } = useI18n();
  const label = useLabel();
  const [pairing, setPairing] = useState(false);
  const [revoke, setRevoke] = useState<Device | null>(null);
  const q = useQuery<Device[]>({ queryKey: ['devices'], queryFn: () => api('/devices'), refetchInterval: 60_000 });

  return (
    <>
      <PageHeader
        title={t('الأجهزة والشاشات', 'Devices & screens')}
        subtitle={t('اربط شاشة المطبخ أو شاشة الاستلام بأي متصفح عبر رمز لمرة واحدة. نقطة البيع تعمل بحساب الموظف مباشرة.', 'Pair a kitchen or pickup screen to any browser with a one-time code. The POS works with the staff account directly.')}
        actions={
          <Button onClick={() => setPairing(true)} data-testid="new-pairing">
            {t('ربط جهاز', 'Pair a device')}
          </Button>
        }
      />
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data.length === 0 ? (
        <Empty title={t('ما فيه أجهزة مربوطة', 'No paired devices')} />
      ) : (
        <Table head={[t('الجهاز', 'Device'), t('النوع', 'Type'), t('الفرع', 'Branch'), t('آخر اتصال', 'Last seen'), t('الحالة', 'Status'), '']}>
          {q.data.map((d) => (
            <tr key={d.id} className="border-t border-border" data-testid="device-row">
              <Td className="font-semibold">{d.name}</Td>
              <Td>{label('deviceKind', d.kind)}</Td>
              <Td>{d.branchName}</Td>
              <Td className="text-muted">{d.lastSeenAt ? date(d.lastSeenAt, true) : '—'}</Td>
              <Td>
                {d.revokedAt ? (
                  <Badge tone="danger">{t('ملغي', 'Revoked')}</Badge>
                ) : d.online ? (
                  <Badge tone="success">{t('متصل', 'Online')}</Badge>
                ) : (
                  <Badge>{t('غير متصل', 'Offline')}</Badge>
                )}
              </Td>
              <Td className="text-end">
                {!d.revokedAt && (
                  <Button size="sm" variant="ghost" onClick={() => setRevoke(d)}>
                    {t('إلغاء الربط', 'Revoke')}
                  </Button>
                )}
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {pairing && <PairingModal onClose={() => setPairing(false)} />}
      {revoke && <RevokeModal device={revoke} onClose={() => setRevoke(null)} />}
    </>
  );
}

function PairingModal({ onClose }: { onClose: () => void }) {
  const { t, locale, date } = useI18n();
  const label = useLabel();
  const qc = useQueryClient();
  const branches = useAllowedBranches();
  const [branchId, setBranchId] = useState('');
  const [kind, setKind] = useState<(typeof KINDS)[number]>('KDS');
  const [name, setName] = useState('');
  const [result, setResult] = useState<{ code: string; expiresAt: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!branchId && branches[0]) setBranchId(branches[0].id);
  }, [branches, branchId]);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ code: string; expiresAt: string }>('/devices/pairings', { body: { branchId, kind, name: name.trim() } });
      setResult(r);
      void qc.invalidateQueries({ queryKey: ['devices'] });
    } catch (e) {
      setError(e instanceof ApiError ? e.text(locale) : t('صار خطأ', 'Error'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={t('ربط جهاز جديد', 'Pair a new device')}>
      {result ? (
        <div className="space-y-4 text-center">
          <p className="text-sm">{t('افتح هذا الرابط على الجهاز واكتب الرمز:', 'Open this link on the device and enter the code:')}</p>
          <p className="num rounded-xl bg-surface-2 py-2 font-semibold">{typeof window !== 'undefined' ? `${window.location.origin}/device` : '/device'}</p>
          <p className="num text-4xl font-bold tracking-[0.3em]" data-testid="pairing-code">
            {result.code}
          </p>
          <p className="text-xs text-muted">
            {t('صالح لمرة واحدة حتى ', 'Single use, valid until ')}
            {date(result.expiresAt, true)}
          </p>
          <Button className="w-full" onClick={onClose}>
            {t('تم', 'Done')}
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <Field label={t('الفرع', 'Branch')} htmlFor="b">
            <Select id="b" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.nameAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('نوع الجهاز', 'Device type')} htmlFor="k">
            <Select id="k" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {label('deviceKind', k)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('اسم مميز', 'Display name')} htmlFor="n" hint={t('مثل: شاشة المطبخ الرئيسية', 'e.g. Main kitchen screen')}>
            <Input id="n" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} data-testid="device-name" />
          </Field>
          {error && <Alert tone="danger">{error}</Alert>}
          <Button className="w-full" loading={busy} disabled={!branchId || name.trim().length < 2} onClick={create} data-testid="create-pairing">
            {t('أنشئ رمز الربط', 'Create pairing code')}
          </Button>
        </div>
      )}
    </Modal>
  );
}

function RevokeModal({ device, onClose }: { device: Device; onClose: () => void }) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function go() {
    setBusy(true);
    setError(null);
    try {
      await api(`/devices/${device.id}`, { method: 'DELETE' });
      await qc.invalidateQueries({ queryKey: ['devices'] });
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? e.text(locale) : t('صار خطأ', 'Error'));
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={busy ? () => undefined : onClose} title={t('إلغاء ربط الجهاز', 'Revoke device')}>
      <p className="text-sm">
        {t('بيتوقف ', 'This will stop ')}
        <strong>{device.name}</strong>
        {t(' فورًا عن استقبال الطلبات. تحتاج رمز ربط جديد لإعادة تشغيله.', ' from receiving orders immediately. A new pairing code is needed to use it again.')}
      </p>
      {error && (
        <div className="mt-3">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}
      <div className="mt-5 flex gap-2">
        <Button variant="danger" loading={busy} onClick={go}>
          {t('ألغِ الربط', 'Revoke')}
        </Button>
        <Button variant="secondary" onClick={onClose} disabled={busy}>
          {t('تراجع', 'Cancel')}
        </Button>
      </div>
    </Modal>
  );
}
