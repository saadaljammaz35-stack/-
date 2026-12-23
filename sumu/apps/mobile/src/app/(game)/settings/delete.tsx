import { useState } from 'react';
import { View } from 'react-native';
import { PasswordField } from '../../../features/PasswordField.tsx';
import { api, hasCode, messageOf } from '../../../lib/api.ts';
import { accountDeleted } from '../../../lib/session.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Field } from '../../../ui/Field.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Screen } from '../../../ui/Screen.tsx';

export default function DeleteAccount() {
  const [password, setPassword] = useState('');
  const [phrase, setPhrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api('deleteAccount', { body: { password, confirm: 'احذف حسابي' } });
      await accountDeleted();
    } catch (cause) {
      setError(hasCode(cause, 'BAD_CREDENTIALS') ? t.password.wrong : messageOf(cause));
      setBusy(false);
    }
  };

  return (
    <Screen
      testID="delete-account"
      title={t.deleteAccount.title}
      fallback="/settings"
      footer={
        <>
          {error === null ? null : <Notice tone="danger" text={error} />}
          <Button
            testID="submit-delete"
            kind="danger"
            label={t.deleteAccount.submit}
            busy={busy}
            disabled={password === '' || phrase.trim() !== t.deleteAccount.phrase}
            onPress={() => void submit()}
          />
        </>
      }
    >
      <View style={{ gap: 18, paddingTop: 8 }}>
        <Notice tone="danger" icon="alert" text={t.deleteAccount.body} />
        <PasswordField
          testID="current-password"
          label={t.password.current}
          value={password}
          onChangeText={setPassword}
        />
        <Field
          testID="delete-phrase"
          label={t.deleteAccount.typeLabel}
          value={phrase}
          onChangeText={setPhrase}
          autoCorrect={false}
        />
      </View>
    </Screen>
  );
}
