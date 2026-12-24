import { type ReactNode, useState } from 'react';
import { t } from '../strings/index.ts';
import { ActionSheet } from '../ui/ActionSheet.tsx';
import { Field } from '../ui/Field.tsx';
import { type Act, useAct } from './useAct.ts';

/** نافذة بسبب مكتوب: اعتراض أو استئناف أو بلاغ. */
export function NoteSheet({
  title,
  label = t.government.note,
  hint,
  action = title,
  min = 3,
  max = 500,
  children,
  onClose,
  onSend,
}: {
  readonly title: string;
  readonly label?: string;
  readonly hint?: string;
  readonly action?: string;
  readonly min?: number;
  readonly max?: number;
  readonly children?: ReactNode;
  readonly onClose: () => void;
  /** undefined = ما انرسل، والسبب ظاهر في النافذة. */
  readonly onSend: (act: Act, note: string) => Promise<unknown>;
}) {
  const act = useAct();
  const [note, setNote] = useState('');
  const send = async () => {
    if ((await onSend(act, note.trim())) !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="note-sheet"
      title={title}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: action,
        disabled: note.trim().length < min,
        onPress: () => void send(),
      }}
    >
      {children}
      <Field
        testID="note"
        label={label}
        hint={hint}
        value={note}
        onChangeText={setNote}
        maxLength={max}
        multiline
      />
    </ActionSheet>
  );
}
