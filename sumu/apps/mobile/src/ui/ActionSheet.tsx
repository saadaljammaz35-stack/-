import { type ReactNode } from 'react';
import { View } from 'react-native';
import { Button } from './Button.tsx';
import { Notice } from './Notice.tsx';
import { Sheet } from './Sheet.tsx';

/** نافذة سفلية بإجراء واحد أساسي، وسبب الرفض يظهر فوق الزر مباشرة. */
export function ActionSheet({
  open,
  title,
  onClose,
  children,
  action,
  busy = false,
  error = null,
  secondary,
  testID,
}: {
  readonly open: boolean;
  readonly title: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
  readonly action?:
    | {
        readonly label: string;
        readonly onPress: () => void;
        readonly disabled?: boolean;
        readonly hint?: string | undefined;
        readonly danger?: boolean;
      }
    | undefined;
  readonly busy?: boolean;
  readonly error?: string | null;
  readonly secondary?: { readonly label: string; readonly onPress: () => void } | undefined;
  readonly testID?: string;
}) {
  return (
    <Sheet
      open={open}
      title={title}
      onClose={onClose}
      {...(testID === undefined ? {} : { testID })}
    >
      {children}
      {error === null ? null : <Notice tone="danger" text={error} />}
      <View style={{ gap: 8 }}>
        {action === undefined ? null : (
          <Button
            testID="sheet-action"
            label={action.label}
            kind={action.danger === true ? 'danger' : 'primary'}
            busy={busy}
            disabled={action.disabled === true}
            hint={action.hint}
            onPress={action.onPress}
          />
        )}
        {secondary === undefined ? null : (
          <Button
            kind="quiet"
            label={secondary.label}
            disabled={busy}
            onPress={secondary.onPress}
          />
        )}
      </View>
    </Sheet>
  );
}
