import { Password } from '@sumu/contracts';
import { space } from '@sumu/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { PasswordField, UsernameField } from '../../features/PasswordField.tsx';
import { api, messageOf } from '../../lib/api.ts';
import { thisDevice } from '../../lib/device.ts';
import { signedIn } from '../../lib/session.ts';
import { t } from '../../strings/index.ts';
import { Button } from '../../ui/Button.tsx';
import { Field } from '../../ui/Field.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { Screen } from '../../ui/Screen.tsx';
import { Txt } from '../../ui/Txt.tsx';

export default function Recover() {
  const [username, setUsername] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ready = username.trim() !== '' && code.trim() !== '' && password !== '';

  const submit = async () => {
    if (!ready) return;
    if (!Password.safeParse(password).success) {
      setError(t.auth.passwordShort);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await signedIn(
        await api('recover', {
          body: {
            username: username.trim(),
            recoveryCode: code.trim(),
            newPassword: password,
            device: thisDevice(),
          },
        }),
      );
    } catch (cause) {
      setError(messageOf(cause));
      setBusy(false);
    }
  };

  return (
    <Screen
      title={t.auth.recoverTitle}
      fallback="/login"
      footer={
        <Button
          testID="submit-recover"
          label={t.auth.recover}
          busy={busy}
          disabled={!ready}
          onPress={() => void submit()}
        />
      }
    >
      <View style={styles.form}>
        <Txt c="inkSoft">{t.auth.recoverBody}</Txt>
        {error === null ? null : <Notice tone="danger" text={error} />}
        <UsernameField testID="username" value={username} onChangeText={setUsername} />
        <Field
          testID="recovery-code"
          label={t.auth.recoveryCode}
          latin
          autoCapitalize="characters"
          autoCorrect={false}
          autoComplete="off"
          value={code}
          onChangeText={setCode}
        />
        <PasswordField
          testID="password"
          label={t.auth.newPassword}
          isNew
          value={password}
          onChangeText={setPassword}
          hint={t.auth.passwordHint}
          onSubmitEditing={() => void submit()}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({ form: { gap: space.lg, paddingTop: space.sm } });
