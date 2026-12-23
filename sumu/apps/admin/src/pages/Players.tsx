import { useQuery } from '@tanstack/react-query';
import { useDeferredValue, useState } from 'react';
import { api } from '../api.ts';
import { at, since } from '../format.ts';
import { label } from '../labels.ts';
import { linkTo } from '../router.ts';
import { Badge, Field, Loading, Panel, Problem, Table } from '../ui.tsx';

export const statusTone = (status: string) => (status === 'active' ? 'good' : 'bad');

export function Players() {
  const [text, setText] = useState('');
  const q = useDeferredValue(text.trim());
  const query = useQuery({
    queryKey: ['players', q],
    queryFn: ({ signal }) => api('adminPlayers', { query: { q } }, { signal }),
    placeholderData: (previous) => previous,
  });
  return (
    <Panel title="اللاعبون">
      <Field
        label="ابحث"
        type="search"
        name="q"
        placeholder="رقم اللاعب أو اسمه"
        value={text}
        onChange={(event) => setText(event.target.value)}
        hint="بدون بحث تظهر أحدث 50 شخصية."
      />
      {query.isError ? (
        <Problem error={query.error} onRetry={() => void query.refetch()} />
      ) : query.data === undefined ? (
        <Loading />
      ) : (
        <Table
          head={['الرقم', 'الاسم', 'الحالة', 'المصدر', 'البداية', 'آخر ظهور']}
          empty="ما لقينا لاعب بهالبحث."
        >
          {query.data.players.map((player) => (
            <tr key={player.publicNo}>
              <td>
                <a className="code" {...linkTo(`/players/${player.publicNo}`)}>
                  {player.publicNo}
                </a>
              </td>
              <td>{player.displayName}</td>
              <td>
                <Badge tone={statusTone(player.status)}>{label(player.status)}</Badge>
              </td>
              <td>{label(player.origin)}</td>
              <td>{at(player.createdAt)}</td>
              <td>{player.lastSeenAt === null ? '' : `قبل ${since(player.lastSeenAt)}`}</td>
            </tr>
          ))}
        </Table>
      )}
    </Panel>
  );
}
