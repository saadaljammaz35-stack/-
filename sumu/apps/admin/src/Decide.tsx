import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { messageOf } from './api.ts';
import { Button, Dialog, Reason } from './ui.tsx';

export interface Choice {
  readonly label: string;
  readonly danger?: boolean;
  readonly send: (reason: string) => Promise<unknown>;
}

/** قرار بسبب مكتوب. السبب يوصل للاعب وينحفظ في السجل باسم المشرف. */
export function Decide({
  title,
  effect,
  choices,
  refresh,
  ready = true,
  children,
  onClose,
}: {
  readonly title: string;
  readonly effect: string;
  readonly choices: readonly Choice[];
  /** بيانات الصفحة اللي تتغير بعد القرار. */
  readonly refresh: string;
  readonly ready?: boolean;
  readonly children?: ReactNode;
  readonly onClose: () => void;
}) {
  const client = useQueryClient();
  const [reason, setReason] = useState('');
  const act = useMutation({
    mutationFn: (choice: Choice) => choice.send(reason.trim()),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: [refresh] });
      onClose();
    },
  });
  return (
    <Dialog title={title} onClose={onClose}>
      {children}
      <p>{effect}</p>
      <Reason value={reason} onChange={setReason} min={10} />
      {act.isError ? <p className="error">{messageOf(act.error)}</p> : null}
      <div className="choices">
        {choices.map((choice) => (
          <Button
            key={choice.label}
            kind={choice.danger === true ? 'danger' : 'primary'}
            busy={act.isPending && act.variables === choice}
            disabled={!ready || act.isPending || reason.trim().length < 10}
            onClick={() => act.mutate(choice)}
          >
            {choice.label}
          </Button>
        ))}
      </div>
    </Dialog>
  );
}
