import type { AdminMeDto, PauseAreaId } from '@sumu/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, can, messageOf } from '../api.ts';
import { at, since } from '../format.ts';
import { Badge, Button, Dialog, Field, Loading, Panel, Problem, Reason, Table } from '../ui.tsx';

type Task =
  | { readonly kind: 'pause'; readonly area: PauseAreaId; readonly name: string }
  | { readonly kind: 'resume'; readonly id: string; readonly name: string };

/** إيقاف وحدة معطلة مؤقتاً. حقوق اللاعبين ومواعيدهم تبقى شغالة وهي موقفة. */
export function Modules({ me }: { readonly me: AdminMeDto }) {
  const [task, setTask] = useState<Task | null>(null);
  const query = useQuery({
    queryKey: ['pauses'],
    queryFn: () => api('adminPauses', {}),
    refetchInterval: 15_000,
  });
  if (query.isError) return <Problem error={query.error} onRetry={() => void query.refetch()} />;
  if (query.data === undefined) return <Loading />;
  const mayPause = can(me, 'modules.pause');
  const { areas, active, past } = query.data;
  return (
    <>
      <Panel title="حالة الوحدات">
        <p className="muted">
          الإيقاف يمنع العمليات الجديدة بس. القراءة والإيصالات والاعتراض والإلغاء وسداد المستحق
          والرواتب والمواعيد تبقى شغالة.
        </p>
        <Table head={['الوحدة', 'الحالة', 'النص للاعبين', 'الإجراء']} empty="ما فيه وحدات.">
          {areas.map(({ id, name }) => {
            const pause = active.find(({ area }) => area === id);
            return (
              <tr key={id} data-area={id}>
                <td>{name}</td>
                <td>
                  {pause === undefined ? (
                    <Badge tone="good">شغالة</Badge>
                  ) : (
                    <>
                      <Badge tone="bad">موقفة</Badge>{' '}
                      <small>
                        من {since(pause.startedAt)}، {pause.startedBy}
                      </small>
                    </>
                  )}
                </td>
                <td className="wrap">{pause?.note ?? ''}</td>
                <td>
                  {!mayPause ? null : pause === undefined ? (
                    <Button
                      kind="danger"
                      onClick={() => setTask({ kind: 'pause', area: id, name })}
                    >
                      أوقف
                    </Button>
                  ) : (
                    <Button onClick={() => setTask({ kind: 'resume', id: pause.id, name })}>
                      رجّعها
                    </Button>
                  )}
                </td>
              </tr>
            );
          })}
        </Table>
      </Panel>
      <Panel title="إيقافات سابقة">
        <Table head={['الوحدة', 'السبب', 'بدأ', 'انتهى']} empty="ما انوقفت وحدة قبل.">
          {past.map((pause) => (
            <tr key={pause.id}>
              <td>{pause.name}</td>
              <td className="wrap">{pause.reason}</td>
              <td>
                {at(pause.startedAt)} <small>{pause.startedBy}</small>
              </td>
              <td>
                {pause.endedAt === null ? '' : at(pause.endedAt)} <small>{pause.endedBy}</small>
              </td>
            </tr>
          ))}
        </Table>
      </Panel>
      {task === null ? null : <TaskDialog task={task} onClose={() => setTask(null)} />}
    </>
  );
}

function TaskDialog({ task, onClose }: { readonly task: Task; readonly onClose: () => void }) {
  const client = useQueryClient();
  const [note, setNote] = useState('نصلح خلل فيها ونرجعها قريب. حقوقك ومواعيدك محفوظة.');
  const [reason, setReason] = useState('');
  const pausing = task.kind === 'pause';
  const send = useMutation({
    mutationFn: () =>
      task.kind === 'pause'
        ? api('adminPause', {
            body: { area: task.area, note: note.trim(), reason: reason.trim() },
          })
        : api('adminResume', { params: { id: task.id }, body: { reason: reason.trim() } }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['pauses'] });
      onClose();
    },
  });
  const least = pausing ? 10 : 5;
  const title = pausing ? `إيقاف ${task.name}` : `رجوع ${task.name}`;
  return (
    <Dialog title={title} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          send.mutate();
        }}
      >
        <p>
          {pausing
            ? 'كل عملية جديدة عليها تنرفض من هاللحظة، واللاعب يشوف النص تحت. اللي اكتمل قبلها ما يتغير.'
            : 'ترجع عملياتها لكل اللاعبين من هاللحظة.'}
        </p>
        {!pausing ? null : (
          <Field
            label="النص اللي يقرأه اللاعب"
            name="note"
            required
            minLength={5}
            maxLength={300}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        )}
        <Reason value={reason} onChange={setReason} min={least} />
        {send.isError ? <p className="error">{messageOf(send.error)}</p> : null}
        <Button
          type="submit"
          kind={pausing ? 'danger' : 'primary'}
          busy={send.isPending}
          disabled={reason.trim().length < least || (pausing && note.trim().length < 5)}
        >
          {title}
        </Button>
      </form>
    </Dialog>
  );
}
