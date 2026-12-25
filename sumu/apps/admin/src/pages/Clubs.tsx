import type { AdminMeDto } from '@sumu/contracts';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, can } from '../api.ts';
import { Decide } from '../Decide.tsx';
import { at, count, money } from '../format.ts';
import { linkTo } from '../router.ts';
import { Button, Field, Loading, Panel, Problem, Stat, Table } from '../ui.tsx';

/** الأندية: وضعها المالي ومبارياتها العالقة، وتغيير الاسم المخالف بسبب. */
export function Clubs({ me }: { readonly me: AdminMeDto }) {
  const [draft, setDraft] = useState('');
  const [q, setQ] = useState('');
  const [rename, setRename] = useState<{ id: string; name: string } | null>(null);
  const query = useQuery({
    queryKey: ['clubs', q],
    queryFn: () => api('adminClubs', { query: q === '' ? {} : { q } }),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });
  if (query.isError) return <Problem error={query.error} onRetry={() => void query.refetch()} />;
  if (query.data === undefined) return <Loading />;
  const { items, stuck, running } = query.data;
  return (
    <>
      <Panel title="الأندية">
        <div className="stats">
          <Stat label="بطولات شغالة" value={count(running)} />
          <Stat
            label="مباريات فات وقتها وما بدت"
            value={count(stuck)}
            note={stuck === 0 ? 'كل المباريات بوقتها' : 'راجع مهمة بداية المباريات'}
            bad={stuck > 0}
          />
        </div>
        <form
          className="search"
          onSubmit={(event) => {
            event.preventDefault();
            setQ(draft.trim());
          }}
        >
          <Field
            label="ابحث باسم النادي"
            type="search"
            maxLength={24}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          <Button type="submit" busy={query.isFetching}>
            ابحث
          </Button>
        </form>
        <Table
          head={['النادي', 'المالك', 'الفرق', 'الجمهور', 'الخزينة', 'متأخرات', 'التأسيس', '']}
          empty="ما فيه أندية."
        >
          {items.map((club) => (
            <tr key={club.id}>
              <td>{club.name}</td>
              <td>
                <a {...linkTo(`/players/${club.publicNo}`)}>{club.owner}</a>
              </td>
              <td>{club.teams}</td>
              <td>{count(club.fans)}</td>
              <td>{money(club.balanceMinor)}</td>
              <td className={club.owedMinor === '0' ? '' : 'error'}>{money(club.owedMinor)}</td>
              <td>{at(club.foundedAt)}</td>
              <td>
                {can(me, 'content.moderate') ? (
                  <Button kind="plain" onClick={() => setRename({ id: club.id, name: club.name })}>
                    غيّر الاسم
                  </Button>
                ) : null}
              </td>
            </tr>
          ))}
        </Table>
      </Panel>
      {rename === null ? null : <Rename club={rename} onClose={() => setRename(null)} />}
    </>
  );
}

function Rename({
  club,
  onClose,
}: {
  readonly club: { readonly id: string; readonly name: string };
  readonly onClose: () => void;
}) {
  const [name, setName] = useState('');
  return (
    <Decide
      title={`تغيير اسم ${club.name}`}
      effect="الاسم الجديد يظهر في كل مكان، والسبب يوصل المالك. النتائج والعقود ما تتأثر."
      refresh="clubs"
      ready={name.trim().length >= 3 && name.trim() !== club.name}
      choices={[
        {
          label: 'غيّر الاسم',
          danger: true,
          send: (reason) =>
            api('adminRenameClub', {
              params: { id: club.id },
              body: { name: name.trim(), reason },
            }),
        },
      ]}
      onClose={onClose}
    >
      <Field
        label="الاسم الجديد"
        name="name"
        maxLength={24}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
    </Decide>
  );
}
