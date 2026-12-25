import { space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { type ComponentRef, useRef, useState } from 'react';
import { StyleSheet, type TextInput, View } from 'react-native';
import { PasswordField, UsernameField } from '../../features/PasswordField.tsx';
import { api, messageOf } from '../../lib/api.ts';
import { thisDevice } from '../../lib/device.ts';
import { signedIn } from '../../lib/session.ts';
import { t } from '../../strings/index.ts';
import { Button } from '../../ui/Button.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { Screen } from '../../ui/Screen.tsx';

export default function Login() {
  const router = useRouter();
  const secret = useRef<ComponentRef<typeof TextInput>>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ready = username.trim().length >= 3 && password.length > 0;

  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      await signedIn(
        await api('login', { body: { username: username.trim(), password, device: thisDevice() } }),
      );
    } catch (cause) {
      setError(messageOf(cause));
      setBusy(false);
    }
  };

  return (
    <Screen
      title={t.auth.loginTitle}
      fallback="/welcome"
      footer={
        <Button
          testID="submit-login"
          label={t.auth.login}
          busy={busy}
          disabled={!ready}
          onPress={() => void submit()}
        />
      }
    >
      <View style={styles.form}>
        {error === null ? null : <Notice tone="danger" text={error} testID="login-error" />}
        <UsernameField
          testID="username"
          value={username}
          onChangeText={setUsername}
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => secret.current?.focus()}
        />
        <PasswordField
          testID="password"
          inputRef={secret}
          label={t.auth.password}
          value={password}
          onChangeText={setPassword}
          returnKeyType="done"
          onSubmitEditing={() => void submit()}
        />
        <View>
          <Button kind="quiet" label={t.auth.forgot} onPress={() => router.push('/recover')} />
          <Button
            kind="quiet"
            label={t.auth.noAccount}
            onPress={() => router.replace('/register')}
          />
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({ form: { gap: space.lg, paddingTop: space.md } });
