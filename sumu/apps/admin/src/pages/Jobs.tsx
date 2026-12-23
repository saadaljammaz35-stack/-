import type { AdminJobDto, AdminMeDto } from '@sumu/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, can, messageOf } from '../api.ts';
import { at, since } from '../format.ts';
import { label } from '../labels.ts';
import { Badge, Button, Dialog, Loading, Panel, Problem, Reason, Table } from '../ui.tsx';

const FILTERS = ['all', 'queued', 'running', 'dead', 'done'] as const;
const TONE = { queued: 'plain', running: 'warn', done: 'good', dead: 'bad' } as const;

export function Jobs({ me }: { readonly me: AdminMeDto }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all');
  const [retrying, setRetrying] = useState<AdminJobDto | null>(null);
  const query = useQuery({
    queryKey: ['jobs', filter],
    queryFn: () => api('adminJobs', { query: filter === 'all' ? {} : { status: filter } }),
    refetchInterval: 10_000,
  });
  return (
    <Panel title="المهام المجدولة">
      <div className="filters" role="group" aria-label="الحالة">
        {FILTERS.map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
          >
            {value === 'all' ? 'الكل' : label(value)}
          </button>
        ))}
      </div>
      {query.isError ? (
        <Problem error={query.error} onRetry={() => void query.refetch()} />
      ) : query.data === undefined ? (
        <Loading />
      ) : (
        <Table
          head={['المهمة', 'الحالة', 'موعدها', 'المحاولات', 'آخر خطأ', 'إجراء']}
          empty="ما فيه مهام بهالحالة."
        >
          {query.data.jobs.map((job) => (
            <tr key={job.id}>
              <td>{label(job.kind)}</td>
              <td>
                <Badge tone={TONE[job.status]}>{label(job.status)}</Badge>
              </td>
              <td>
                {at(job.runAt)}
                {job.status === 'queued' && new Date(job.runAt).getTime() < Date.now() ? (
                  <small> متأخرة {since(job.runAt)}</small>
                ) : null}
              </td>
              <td>{job.attempts}</td>
              <td className="wrap">{job.lastError}</td>
              <td>
                {job.status === 'dead' && can(me, 'jobs.retry') ? (
                  <Button kind="plain" onClick={() => setRetrying(job)}>
                    أعد التشغيل
                  </Button>
                ) : null}
              </td>
            </tr>
          ))}
        </Table>
      )}
      {retrying === null ? null : <RetryDialog job={retrying} onClose={() => setRetrying(null)} />}
    </Panel>
  );
}

function RetryDialog({
  job,
  onClose,
}: {
  readonly job: AdminJobDto;
  readonly onClose: () => void;
}) {
  const client = useQueryClient();
  const [reason, setReason] = useState('');
  const retry = useMutation({
    mutationFn: () => api('adminRetryJob', { params: { id: job.id }, body: { reason } }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['jobs'] });
      onClose();
    },
  });
  return (
    <Dialog title={`إعادة ${label(job.kind)}`} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          retry.mutate();
        }}
      >
        <p>كل مهمة لها مفتاح يمنع تكرار أثرها، فالإعادة ما تصرف شي مرتين.</p>
        <Reason value={reason} onChange={setReason} min={5} />
        {retry.isError ? <p className="error">{messageOf(retry.error)}</p> : null}
        <Button type="submit" busy={retry.isPending} disabled={reason.trim().length < 5}>
          أعد التشغيل
        </Button>
      </form>
    </Dialog>
  );
}
