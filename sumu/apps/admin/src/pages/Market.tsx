import { GOOD_CATEGORIES, type GoodCategory } from '@sumu/economy';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../api.ts';
import { count, money } from '../format.ts';
import { Loading, Panel, Problem, Table } from '../ui.tsx';

/** السلع في مدينة: سعر المورد والمتاجر، ومخزون اللاعبين، وبيع اليوم، والطلب اللي ما انخدم. */
export function Market() {
  const [cityId, setCityId] = useState('riyadh');
  const query = useQuery({
    queryKey: ['market', cityId],
    queryFn: () => api('adminMarket', { query: { cityId } }),
    refetchInterval: 30_000,
    placeholderData: (previous) => previous,
  });
  if (query.isError) return <Problem error={query.error} onRetry={() => void query.refetch()} />;
  if (query.data === undefined) return <Loading />;
  const { cities, goods, currency } = query.data;
  return (
    <Panel
      title="السوق والمخزون"
      action={
        <div className="filters">
          <label>
            المدينة{' '}
            <select
              name="city"
              value={cityId}
              onChange={(event) => setCityId(event.target.value)}
              aria-label="المدينة"
            >
              {cities.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        </div>
      }
    >
      <p className="muted">
        أرقام مجمّعة بدون أسماء. «ما انخدم» زبائن طلبوا وما لقوا مخزون أو فريق كافي اليوم.
      </p>
      <Table
        head={[
          'السلعة',
          'سعر المتاجر',
          'الجملة',
          'التغير',
          'فروع تبيعها',
          'المخزون',
          'بالطريق',
          'انباع اليوم',
          'قيمته',
          'ما انخدم',
          'عروض وطلبات',
        ]}
        empty="ما فيه سلع."
      >
        {goods.map((good) => (
          <tr key={good.id}>
            <td>
              {good.name} <small>{GOOD_CATEGORIES[good.category as GoodCategory]}</small>
            </td>
            <td>{money(good.priceMinor, currency)}</td>
            <td>{money(good.wholesaleMinor, currency)}</td>
            <td dir="ltr">{(good.changeBps / 100).toFixed(2)}%</td>
            <td>{count(good.sellers)}</td>
            <td>{count(good.stockUnits)}</td>
            <td>{count(good.transitUnits)}</td>
            <td>{count(good.soldUnits)}</td>
            <td>{money(good.soldMinor, currency)}</td>
            <td>{count(good.missedUnits)}</td>
            <td>
              {count(good.listings)} <small>عرض</small> {count(good.wanted)} <small>طلب</small>
            </td>
          </tr>
        ))}
      </Table>
    </Panel>
  );
}
