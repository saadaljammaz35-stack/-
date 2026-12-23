import { useState } from 'react';
import { View } from 'react-native';
import { PasswordField } from '../../../features/PasswordField.tsx';
import { RecoveryCodeCard } from '../../../features/RecoveryCodeCard.tsx';
import { api, hasCode, messageOf } from '../../../lib/api.ts';
import { useBack } from '../../../lib/nav.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Txt } from '../../../ui/Txt.tsx';

/** الرمز الجديد يبقى في هذه الشاشة فقط، ولا يُحفظ في الجهاز. */
export default function NewRecoveryCode() {
  const back = useBack('/settings');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      setCode((await api('newRecoveryCode', { body: { password } })).recoveryCode);
      setPassword('');
    } catch (cause) {
      setError(hasCode(cause, 'BAD_CREDENTIALS') ? t.password.wrong : messageOf(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen
      testID="new-recovery-code"
      title={t.recovery.title}
      fallback="/settings"
      footer={
        code === null ? (
          <Button
            testID="issue-code"
            label={t.recovery.submit}
            busy={busy}
            disabled={password === ''}
            onPress={() => void submit()}
          />
        ) : (
          <Button testID="code-saved" label={t.common.done} onPress={back} />
        )
      }
    >
      <View style={{ gap: 18, paddingTop: 8 }}>
        {code === null ? (
          <>
            <Txt c="inkSoft">{t.recovery.body}</Txt>
            <PasswordField
              testID="current-password"
              label={t.password.current}
              value={password}
              onChangeText={setPassword}
              error={error}
            />
          </>
        ) : (
          <>
            <Notice tone="warning" icon="shield" text={t.recovery.issued} />
            <RecoveryCodeCard code={code} />
          </>
        )}
      </View>
    </Screen>
  );
}
