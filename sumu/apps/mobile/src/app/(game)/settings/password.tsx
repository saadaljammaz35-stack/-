import { useState } from 'react';
import { View } from 'react-native';
import { PasswordField } from '../../../features/PasswordField.tsx';
import { api, hasCode, messageOf } from '../../../lib/api.ts';
import { useBack } from '../../../lib/nav.ts';
import { showToast } from '../../../lib/toast.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Screen } from '../../../ui/Screen.tsx';

export default function ChangePassword() {
  const back = useBack('/settings');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field: 'current' | 'next' | 'form'; text: string } | null>(
    null,
  );

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api('changePassword', { body: { currentPassword: current, newPassword: next } });
      showToast({ tone: 'success', title: t.password.done });
      back();
    } catch (cause) {
      setError({
        field: hasCode(cause, 'BAD_CREDENTIALS')
          ? 'current'
          : hasCode(cause, 'WEAK_PASSWORD')
            ? 'next'
            : 'form',
        text: hasCode(cause, 'BAD_CREDENTIALS') ? t.password.wrong : messageOf(cause),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen
      testID="change-password"
      title={t.password.title}
      fallback="/settings"
      footer={
        <>
          {error?.field === 'form' ? <Notice tone="danger" text={error.text} /> : null}
          <Button
            testID="submit-password"
            label={t.password.submit}
            busy={busy}
            disabled={current === '' || next === ''}
            onPress={() => void submit()}
          />
        </>
      }
    >
      <View style={{ gap: 18, paddingTop: 8 }}>
        <PasswordField
          testID="current-password"
          label={t.password.current}
          value={current}
          onChangeText={setCurrent}
          error={error?.field === 'current' ? error.text : null}
        />
        <PasswordField
          testID="new-password"
          isNew
          label={t.password.next}
          hint={t.auth.passwordHint}
          value={next}
          onChangeText={setNext}
          error={error?.field === 'next' ? error.text : null}
        />
        <Notice icon="shield" text={t.password.note} />
      </View>
    </Screen>
  );
}
