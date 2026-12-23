import { useInfiniteQuery } from '@tanstack/react-query';
import { api } from '../api.ts';
import { at } from '../format.ts';
import { label } from '../labels.ts';
import { Button, Loading, Panel, Problem, Table } from '../ui.tsx';

export function Audit() {
  const query = useInfiniteQuery({
    queryKey: ['audit'],
    queryFn: ({ pageParam }) =>
      api('adminAudit', {
        query: { limit: 50, ...(pageParam === null ? {} : { cursor: pageParam }) },
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
  });
  return (
    <Panel title="سجل الإدارة">
      <p className="muted">السجل يُضاف له فقط. ما فيه تعديل ولا حذف حتى للمالك.</p>
      {query.isError ? (
        <Problem error={query.error} onRetry={() => void query.refetch()} />
      ) : query.data === undefined ? (
        <Loading />
      ) : (
        <Table
          head={['الوقت', 'المشرف', 'الإجراء', 'على', 'السبب', 'التفاصيل']}
          empty="السجل فاضي."
        >
          {query.data.pages
            .flatMap((page) => page.items)
            .map((entry) => (
              <tr key={entry.id}>
                <td>{at(entry.at)}</td>
                <td>{entry.admin ?? 'سطر الأوامر'}</td>
                <td>{label(entry.action)}</td>
                <td className="code">{entry.target}</td>
                <td className="wrap">{entry.reason}</td>
                <td className="wrap code">
                  {Object.keys(entry.details).length === 0 ? '' : JSON.stringify(entry.details)}
                </td>
              </tr>
            ))}
        </Table>
      )}
      {query.hasNextPage ? (
        <Button
          kind="plain"
          busy={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          أقدم
        </Button>
      ) : null}
    </Panel>
  );
}
