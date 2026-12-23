import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../api.ts';
import { at, money } from '../format.ts';
import { label } from '../labels.ts';
import { linkTo } from '../router.ts';
import { Badge, Button, Field, Loading, Panel, Problem } from '../ui.tsx';

export function Ledger() {
  const [text, setText] = useState('');
  const [reference, setReference] = useState('');
  const query = useInfiniteQuery({
    queryKey: ['transactions', reference],
    queryFn: ({ pageParam }) =>
      api('adminTransactions', {
        query: {
          limit: 30,
          ...(reference === '' ? {} : { reference }),
          ...(pageParam === null ? {} : { cursor: pageParam }),
        },
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
  });
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <Panel title="معاملات الدفتر">
      <form
        className="search"
        onSubmit={(event) => {
          event.preventDefault();
          setReference(text.trim());
        }}
      >
        <Field
          label="المرجع"
          type="search"
          name="reference"
          dir="ltr"
          placeholder="SM-XXXXX-XXXXX"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            if (event.target.value === '') setReference('');
          }}
          hint="المرجع نفسه اللي يظهر للاعب في الإيصال."
        />
        <Button type="submit">ابحث</Button>
      </form>
      {query.isError ? (
        <Problem error={query.error} onRetry={() => void query.refetch()} />
      ) : query.isPending ? (
        <Loading />
      ) : items.length === 0 ? (
        <p className="empty">ما فيه معاملة بهالمرجع.</p>
      ) : (
        <ul className="ledger">
          {items.map((item) => (
            <li key={item.id}>
              <details open={reference !== ''}>
                <summary>
                  <span className="code">{item.reference}</span>
                  <span>{label(item.kind)}</span>
                  {item.worldKind === 'demo' ? <Badge>عرض</Badge> : null}
                  {item.reversedBy === null ? null : <Badge tone="warn">معكوسة</Badge>}
                  <time dateTime={item.occurredAt}>{at(item.occurredAt)}</time>
                </summary>
                <div className="scroll">
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">الحساب</th>
                        <th scope="col">اللاعب</th>
                        <th scope="col">القيد</th>
                        <th scope="col">الرصيد بعده</th>
                      </tr>
                    </thead>
                    <tbody>
                      {item.postings.map((posting, index) => (
                        // القيود ثابتة الترتيب ولا تتغير بعد حفظها.
                        <tr key={index}>
                          <td>{label(posting.accountKind)}</td>
                          <td>
                            {posting.owner === null ? null : (
                              <a className="code" {...linkTo(`/players/${posting.owner}`)}>
                                {posting.owner}
                              </a>
                            )}
                          </td>
                          <td>{money(posting.amountMinor, posting.currency)}</td>
                          <td>{money(posting.balanceAfterMinor, posting.currency)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {item.reversalOf === null ? null : (
                  <p className="muted">تعكس المعاملة {item.reversalOf}</p>
                )}
                {item.reversedBy === null ? null : (
                  <p className="muted">انعكست بالمعاملة {item.reversedBy}</p>
                )}
              </details>
            </li>
          ))}
        </ul>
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
