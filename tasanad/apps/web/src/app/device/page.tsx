'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useI18n, useLabel } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { devicePath, forgetDevice, loadDevice, saveDevice, type DeviceIdentity } from '@/lib/device';
import { Logo } from '@/components/brand';
import { Prefs } from '@/components/prefs';
import { Alert, Button, Card, Field, Input } from '@/components/ui';

export default function PairDevicePage() {
  const { t, locale } = useI18n();
  const label = useLabel();
  const router = useRouter();
  const [device, setDevice] = useState<DeviceIdentity | null>(null);
  const [ready, setReady] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDevice(loadDevice());
    setReady(true);
  }, []);

  async function pair(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const d = await api<DeviceIdentity>('/devices/pair', { body: { code: code.replace(/[\s-]/g, '').toUpperCase() } });
      saveDevice(d);
      router.replace(devicePath(d.kind));
    } catch (err) {
      setError(err instanceof ApiError ? err.text(locale) : t('صار خطأ', 'Error'));
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 p-6">
      <div className="flex items-center justify-between">
        <Logo href={null} height={40} />
        <Prefs />
      </div>
      {!ready ? null : device ? (
        <Card title={t('هذا الجهاز مربوط', 'This device is paired')}>
          <p className="text-sm">
            {device.name} · {label('deviceKind', device.kind)} · {device.branchName}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {devicePath(device.kind) !== '/device' && (
              <Button onClick={() => router.push(devicePath(device.kind))} data-testid="open-screen">
                {t('افتح الشاشة', 'Open screen')}
              </Button>
            )}
            <Button
              variant="secondary"
              onClick={() => {
                forgetDevice();
                setDevice(null);
              }}
            >
              {t('افصل هذا المتصفح', 'Unpair this browser')}
            </Button>
          </div>
          {devicePath(device.kind) === '/device' && <p className="mt-3 text-xs text-muted">{t('شاشة هذا النوع غير متوفرة بعد على الويب.', 'This device type has no web screen yet.')}</p>}
        </Card>
      ) : (
        <Card title={t('اربط هذا الجهاز', 'Pair this device')}>
          <p className="mb-4 text-sm text-muted">{t('من لوحة التاجر ← الأجهزة والشاشات، أنشئ رمز ربط واكتبه هنا. الرمز صالح لمدة قصيرة ولمرة واحدة.', 'In the merchant dashboard → Devices, create a pairing code and enter it here. It is short-lived and single-use.')}</p>
          <form onSubmit={pair} className="space-y-3">
            <Field label={t('رمز الربط', 'Pairing code')} htmlFor="code">
              <Input id="code" dir="ltr" autoComplete="off" autoCapitalize="characters" className="text-center text-2xl tracking-[0.3em] uppercase" maxLength={12} value={code} onChange={(e) => setCode(e.target.value)} data-testid="pair-code" />
            </Field>
            {error && <Alert tone="danger">{error}</Alert>}
            <Button type="submit" className="w-full" loading={busy} disabled={code.replace(/[\s-]/g, '').length < 8} data-testid="pair-submit">
              {t('اربط', 'Pair')}
            </Button>
          </form>
        </Card>
      )}
    </main>
  );
}
