import type { AdminMeDto, ApprovalDto } from '@sumu/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, messageOf } from '../api.ts';
import { at } from '../format.ts';
import { label } from '../labels.ts';
import { Badge, Button, Dialog, Loading, Panel, Problem, Reason, Table } from '../ui.tsx';
import { describe } from '../values.ts';

const TONE = { pending: 'warn', approved: 'good', rejected: 'bad' } as const;

/** القرارات الكبيرة: مشرف يطلب ومشرف ثاني يعتمد، وكل خطوة في السجل باسم صاحبها. */
export function Approvals({ me }: { readonly me: AdminMeDto }) {
  const [task, setTask] = useState<{ item: ApprovalDto; approve: boolean } | null>(null);
  const query = useQuery({
    queryKey: ['approvals'],
    queryFn: () => api('adminApprovals', {}),
    refetchInterval: 15_000,
  });
  if (query.isError) return <Problem error={query.error} onRetry={() => void query.refetch()} />;
  if (query.data === undefined) return <Loading />;
  const mayDecide = (item: ApprovalDto) =>
    item.status === 'pending' &&
    me.permissions.includes(item.kind === 'compensation' ? 'compensate' : 'settings.write');
  return (
    <>
      <Panel title="المراجعة الثانية">
        <p className="muted">
          التعويض فوق حد المشرف الواحد، أو تغيير قيمة بأكثر من ربعها، ما يسري إلا باعتماد مشرف ثاني.
        </p>
        <Table
          head={['القرار', 'السبب', 'صاحب الطلب', 'الحالة', 'الإجراء']}
          empty="ما فيه قرارات تنتظر."
        >
          {query.data.items.map((item) => (
            <tr key={item.id} data-approval={item.id}>
              <td className="wrap">
                {item.kind === 'setting' ? (
                  <>
                    تغيير واسع: {item.target}
                    <br />
                    <small>
                      من {describe(item.target, item.from)} إلى {describe(item.target, item.to)}
                    </small>
                  </>
                ) : (
                  item.summary
                )}
              </td>
              <td className="wrap">{item.reason}</td>
              <td>
                {item.requestedBy} <small>{at(item.requestedAt)}</small>
              </td>
              <td className="wrap">
                <Badge tone={TONE[item.status]}>{label(`approval.${item.status}`)}</Badge>
                {item.decidedBy === null ? null : (
                  <small>
                    {' '}
                    {item.decidedBy}، {item.decisionNote}
                  </small>
                )}
              </td>
              <td className="wrap">
                {!mayDecide(item) ? null : (
                  <>
                    {item.canApprove ? (
                      <Button kind="plain" onClick={() => setTask({ item, approve: true })}>
                        اعتمد
                      </Button>
                    ) : (
                      <small>
                        {item.selfFrom === null
                          ? 'ينتظر مشرف ثاني'
                          : `ما فيه مشرف ثاني. تقدر تعتمده من ${at(item.selfFrom)}`}
                      </small>
                    )}{' '}
                    <Button kind="danger" onClick={() => setTask({ item, approve: false })}>
                      {item.mine ? 'اسحب الطلب' : 'ارفض'}
                    </Button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </Panel>
      {task === null ? null : <Decision {...task} onClose={() => setTask(null)} />}
    </>
  );
}

function Decision({
  item,
  approve,
  onClose,
}: {
  readonly item: ApprovalDto;
  readonly approve: boolean;
  readonly onClose: () => void;
}) {
  const client = useQueryClient();
  const [note, setNote] = useState('');
  const send = useMutation({
    mutationFn: () =>
      api('adminDecideApproval', {
        params: { id: item.id },
        body: { approve, note: note.trim() },
      }),
    onSuccess: async () => {
      await client.invalidateQueries();
      onClose();
    },
  });
  const title = approve ? 'اعتماد القرار' : 'رفض القرار';
  return (
    <Dialog title={title} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          send.mutate();
        }}
      >
        <p>{item.summary}</p>
        <p>
          {approve
            ? 'يتنفذ فور اعتمادك، ومرة وحدة.'
            : 'ينقفل الطلب بدون أي أثر، ويقدر صاحبه يرفع غيره.'}
        </p>
        <Reason value={note} onChange={setNote} min={5} />
        {send.isError ? <p className="error">{messageOf(send.error)}</p> : null}
        <Button
          type="submit"
          kind={approve ? 'primary' : 'danger'}
          busy={send.isPending}
          disabled={note.trim().length < 5}
        >
          {title}
        </Button>
      </form>
    </Dialog>
  );
}
