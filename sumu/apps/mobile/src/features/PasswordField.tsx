import { useState } from 'react';
import { t } from '../strings/index.ts';
import { Field, type FieldProps } from '../ui/Field.tsx';
import { IconButton } from '../ui/IconButton.tsx';

export function PasswordField({
  isNew = false,
  ...props
}: Omit<FieldProps, 'secureTextEntry' | 'trailing' | 'latin'> & { readonly isNew?: boolean }) {
  const [shown, setShown] = useState(false);
  return (
    <Field
      latin
      secureTextEntry={!shown}
      autoCapitalize="none"
      autoCorrect={false}
      autoComplete={isNew ? 'new-password' : 'current-password'}
      textContentType={isNew ? 'newPassword' : 'password'}
      maxLength={128}
      {...props}
      trailing={
        <IconButton
          icon={shown ? 'eyeOff' : 'eye'}
          label={shown ? t.auth.hide : t.auth.show}
          size={22}
          onPress={() => setShown(!shown)}
        />
      }
    />
  );
}

export function UsernameField(props: Omit<FieldProps, 'label' | 'latin'>) {
  return (
    <Field
      label={t.auth.username}
      latin
      autoCapitalize="none"
      autoCorrect={false}
      autoComplete="username"
      textContentType="username"
      spellCheck={false}
      {...props}
    />
  );
}
