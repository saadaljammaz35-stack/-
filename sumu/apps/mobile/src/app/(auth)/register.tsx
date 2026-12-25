import { Password, Username } from '@sumu/contracts';
import { space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { type ComponentRef, useRef, useState } from 'react';
import { StyleSheet, type TextInput, View } from 'react-native';
import { LegalLinks } from '../../features/LegalLinks.tsx';
import { PasswordField, UsernameField } from '../../features/PasswordField.tsx';
import { api, hasCode, messageOf } from '../../lib/api.ts';
import { thisDevice } from '../../lib/device.ts';
import { signedIn } from '../../lib/session.ts';
import { t } from '../../strings/index.ts';
import { Button } from '../../ui/Button.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { Screen } from '../../ui/Screen.tsx';
import { Txt } from '../../ui/Txt.tsx';

interface Errors {
  readonly username?: string;
  readonly password?: string;
  readonly form?: string;
}

function check(username: string, password: string): Errors {
  const name = username.trim().toLowerCase();
  return {
    ...(Username.safeParse(username).success ? {} : { username: t.auth.usernameInvalid }),
    ...(!Password.safeParse(password).success
      ? { password: t.auth.passwordShort }
      : password.toLowerCase() === name
        ? { password: t.auth.passwordSame }
        : {}),
  };
}

export default function Register() {
  const router = useRouter();
  const secret = useRef<ComponentRef<typeof TextInput>>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const found = check(username, password);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    try {
      await signedIn(
        await api('register', {
          body: { username: username.trim().toLowerCase(), password, device: thisDevice() },
        }),
      );
    } catch (cause) {
      const message = messageOf(cause);
      setErrors(
        hasCode(cause, 'USERNAME_TAKEN')
          ? { username: message }
          : hasCode(cause, 'WEAK_PASSWORD')
            ? { password: message }
            : { form: message },
      );
      setBusy(false);
    }
  };

  return (
    <Screen
      title={t.auth.registerTitle}
      fallback="/welcome"
      footer={
        <Button
          testID="submit-register"
          label={t.auth.register}
          busy={busy}
          onPress={() => void submit()}
        />
      }
    >
      <View style={styles.form}>
        <Txt c="inkSoft">{t.auth.registerBody}</Txt>
        {errors.form === undefined ? null : <Notice tone="danger" text={errors.form} />}
        <UsernameField
          testID="username"
          value={username}
          onChangeText={(value) => {
            setUsername(value);
            setErrors({});
          }}
          hint={t.auth.usernameHint}
          error={errors.username}
          maxLength={20}
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => secret.current?.focus()}
        />
        <PasswordField
          testID="password"
          inputRef={secret}
          label={t.auth.password}
          isNew
          value={password}
          onChangeText={(value) => {
            setPassword(value);
            setErrors({});
          }}
          hint={t.auth.passwordHint}
          error={errors.password}
          returnKeyType="done"
          onSubmitEditing={() => void submit()}
        />
        <Button kind="quiet" label={t.auth.haveAccount} onPress={() => router.replace('/login')} />
        <LegalLinks note={t.legal.agree} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({ form: { gap: space.lg, paddingTop: space.sm } });
