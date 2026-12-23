import { createClient } from '@sumu/contracts';
import { useState } from 'react';
import { chooseServer, normalizeServer, resetServer, server } from '../lib/server.ts';
import { showToast } from '../lib/toast.ts';
import { t } from '../strings/index.ts';
import { Button } from '../ui/Button.tsx';
import { Field } from '../ui/Field.tsx';
import { Sheet } from '../ui/Sheet.tsx';
import { Txt } from '../ui/Txt.tsx';

/** لنسخ التجربة: يتحقق أن العنوان خادم سُمُوّ فعلاً قبل حفظه. */
export function ServerSheet({
  open,
  onClose,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  const [text, setText] = useState(server.get());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const url = normalizeServer(text);
    if (url === null) {
      setError(t.server.invalid);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const probe = createClient({
        fetch: (request) => fetch(request),
        baseUrl: () => url,
        token: () => null,
        timeoutMs: 6_000,
      });
      await probe('health', {});
      await chooseServer(url);
      showToast({ tone: 'success', title: t.server.ok });
      onClose();
    } catch {
      setError(t.server.failed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} title={t.server.title} onClose={onClose} testID="server-sheet">
      <Txt c="inkSoft">{t.server.body}</Txt>
      <Field
        label={t.server.label}
        value={text}
        onChangeText={setText}
        placeholder={t.server.placeholder}
        latin
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        error={error}
        onSubmitEditing={() => void save()}
      />
      <Button label={t.server.check} busy={busy} onPress={() => void save()} />
      <Button
        kind="quiet"
        label={t.server.reset}
        onPress={() => void resetServer().then(() => setText(server.get()))}
      />
    </Sheet>
  );
}
