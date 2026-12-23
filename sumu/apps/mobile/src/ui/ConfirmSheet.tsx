import { useState } from 'react';
import { View } from 'react-native';
import { messageOf } from '../lib/api.ts';
import { t } from '../strings/index.ts';
import { Button } from './Button.tsx';
import { Notice } from './Notice.tsx';
import { Sheet } from './Sheet.tsx';
import { Txt } from './Txt.tsx';

interface ConfirmSheetProps {
  readonly open: boolean;
  readonly title: string;
  readonly body: string;
  readonly action: string;
  readonly danger?: boolean;
  readonly onConfirm: () => Promise<void> | void;
  readonly onClose: () => void;
}

/** تأكيد لإجراء له أثر. الخطأ يظهر داخله ولا يغلقه. */
export function ConfirmSheet({
  open,
  title,
  body,
  action,
  danger = false,
  onConfirm,
  onClose,
}: ConfirmSheetProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      onClose();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} title={title} onClose={onClose} testID="confirm-sheet">
      <Txt c="inkSoft">{body}</Txt>
      {error === null ? null : <Notice tone="danger" text={error} />}
      <View style={{ gap: 10 }}>
        <Button
          testID="confirm-action"
          label={action}
          kind={danger ? 'danger' : 'primary'}
          busy={busy}
          onPress={() => void confirm()}
        />
        <Button kind="quiet" label={t.common.cancel} disabled={busy} onPress={onClose} />
      </View>
    </Sheet>
  );
}
