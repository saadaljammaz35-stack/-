import { type FormEvent, useState } from 'react';
import { api, auth, messageOf } from '../api.ts';
import { Button, Field } from '../ui.tsx';

export function Login() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { token } = await api('adminLogin', { body: { username, password } });
      auth.set(token);
    } catch (problem) {
      setError(messageOf(problem));
      setBusy(false);
    }
  };

  return (
    <main className="login">
      <form onSubmit={(event) => void submit(event)}>
        <h1>إدارة سُمُوّ</h1>
        <p>حسابات الإدارة منفصلة عن حسابات اللاعبين.</p>
        <Field
          label="اسم المستخدم"
          name="username"
          autoComplete="username"
          dir="ltr"
          autoCapitalize="none"
          required
          value={username}
          onChange={(event) => setUsername(event.target.value)}
        />
        <Field
          label="كلمة المرور"
          name="password"
          type="password"
          autoComplete="current-password"
          dir="ltr"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        {error === null ? null : (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <Button type="submit" busy={busy}>
          دخول
        </Button>
      </form>
    </main>
  );
}
