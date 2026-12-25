import type { RouteOutput } from '@sumu/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../api.ts';
import { count, money } from '../format.ts';
import { label } from '../labels.ts';
import { Loading, Panel, Problem, Stat, Table } from '../ui.tsx';

type Report = RouteOutput<'adminEconomy'>;
const PERIODS = [7, 30, 90] as const;
/** جوائز الفعاليات تنعرض لحالها، لأن المقارنة معها هي المقصودة. */
const PRIZES = new Set(['contest_prize', 'contest_recovery']);

/** من وين تجي الفلوس ووين تروح. الأيام المنتهية بس، ومحسوبة من الدفتر. */
export function Economy() {
  const [days, setDays] = useState<number>(7);
  const query = useQuery({
    queryKey: ['economy', days],
    queryFn: () => api('adminEconomy', { query: { days } }),
  });
  return (
    <>
      <div className="filters">
        {PERIODS.map((period) => (
          <button
            key={period}
            type="button"
            aria-pressed={period === days}
            onClick={() => setDays(period)}
          >
            آخر {period} {period === 7 ? 'أيام' : 'يوم'}
          </button>
        ))}
      </div>
      {query.isError ? (
        <Problem error={query.error} onRetry={() => void query.refetch()} />
      ) : query.data === undefined ? (
        <Loading />
      ) : (
        <Sheet report={query.data} />
      )}
    </>
  );
}

function Sheet({ report }: { readonly report: Report }) {
  const { days, flows, currency, prizesPerDayMinor } = report;
  const first = days[0];
  const last = days.at(-1);
  if (first === undefined || last === undefined) {
    return (
      <Panel title="الاقتصاد">
        <p className="empty">ما اكتمل أول يوم للحين. المؤشرات تتسجل بعد نص الليل بتوقيت الرياض.</p>
      </Panel>
    );
  }
  const sources = flows.filter((flow) => BigInt(flow.netMinor) > 0n);
  const sinks = flows.filter((flow) => BigInt(flow.netMinor) < 0n).toReversed();
  const ordinary = sources
    .filter(({ kind }) => !PRIZES.has(kind))
    .reduce((sum, { netMinor }) => sum + BigInt(netMinor), 0n);
  const perDay = ordinary / BigInt(days.length);
  const visits = days.reduce((sum, { activePlayers }) => sum + activePlayers, 0);
  const each = visits === 0 ? 0n : ordinary / BigInt(visits);
  const needed = each === 0n ? null : Number(BigInt(prizesPerDayMinor) / each);
  const change = BigInt(last.supplyMinor) - BigInt(first.supplyMinor);
  return (
    <>
      <Panel title="المختصر">
        <div className="stats">
          <Stat
            label="مع اللاعبين وشركاتهم"
            value={money(last.supplyMinor, currency)}
            note={`${change >= 0n ? 'زاد' : 'نقص'} ${money(String(change < 0n ? -change : change), currency)} خلال الفترة`}
          />
          <Stat
            label="دخلهم باليوم بدون الجوائز"
            value={money(String(perDay), currency)}
            note={`${money(String(each), currency)} لكل لاعب نشط`}
          />
          <Stat label="لاعبين نشطين آخر يوم" value={count(last.activePlayers)} />
          <Stat
            label="الجوائز المعتمدة باليوم"
            value={money(prizesPerDayMinor, currency)}
            note={
              needed === null
                ? 'ما فيه دخل نقارنه'
                : `تساوي دخل ${count(needed)} لاعب، والنشطين ${count(last.activePlayers)}`
            }
            bad={needed !== null && needed > last.activePlayers}
          />
        </div>
      </Panel>
      <Panel title="من وين دخلت">
        <Flows items={sources} currency={currency} empty="ما دخل شي خلال الفترة." />
      </Panel>
      <Panel title="وين راحت">
        <Flows items={sinks} currency={currency} empty="ما طلع شي خلال الفترة." />
      </Panel>
      <Panel title="يوم بيوم">
        <Table head={['اليوم', 'معهم بنهايته', 'لاعبين نشطين']} empty="">
          {days.toReversed().map((day) => (
            <tr key={day.day}>
              <td className="code">{day.day}</td>
              <td>{money(day.supplyMinor, currency)}</td>
              <td>{count(day.activePlayers)}</td>
            </tr>
          ))}
        </Table>
      </Panel>
    </>
  );
}

function Flows({
  items,
  currency,
  empty,
}: {
  readonly items: Report['flows'];
  readonly currency: string;
  readonly empty: string;
}) {
  const size = (netMinor: string) => Math.abs(Number(netMinor));
  const total = items.reduce((sum, { netMinor }) => sum + size(netMinor), 0);
  return (
    <Table head={['الحركة', 'المجموع', 'النسبة', 'العمليات']} empty={empty}>
      {items.map(({ kind, netMinor, entries }) => (
        <tr key={kind}>
          <td>{label(kind)}</td>
          <td>{money(netMinor.replace('-', ''), currency)}</td>
          <td>{((size(netMinor) / total) * 100).toFixed(1)}%</td>
          <td>{count(entries)}</td>
        </tr>
      ))}
    </Table>
  );
}
