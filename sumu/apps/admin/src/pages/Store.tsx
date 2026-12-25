import { useQuery } from '@tanstack/react-query';
import { api } from '../api.ts';
import { at, count } from '../format.ts';
import { label } from '../labels.ts';
import { Badge, Loading, Panel, Problem, Stat, Table } from '../ui.tsx';

/** المتجر: الاستحقاقات من الخادم وحده، ودفتر الجواهر يطلع متوازن، والإشعارات اللي وصلت. */
export function Store() {
  const query = useQuery({
    queryKey: ['store'],
    queryFn: () => api('adminStore', {}),
    refetchInterval: 20_000,
  });
  if (query.isError) return <Problem error={query.error} onRetry={() => void query.refetch()} />;
  if (query.data === undefined) return <Loading />;
  const { subscriptions, gems, referrals, events } = query.data;
  const gap = gems.earned + gems.refunded - gems.spent - gems.held;
  return (
    <>
      <Panel title="الاشتراكات">
        <div className="stats">
          <Stat label="فعالة" value={count(subscriptions.active)} />
          <Stat label="انتهت" value={count(subscriptions.ended)} />
          <Stat label="رجعت مبالغها" value={count(subscriptions.refunded)} />
          <Stat
            label="مدتها فاتت بدون إشعار"
            value={count(subscriptions.late)}
            note="ننتظر إشعار المتجر ثلاثة أيام ثم تنتهي"
            bad={subscriptions.late > 0}
          />
        </div>
      </Panel>
      <Panel title="الجواهر">
        <div className="stats">
          <Stat label="انكسبت" value={count(gems.earned)} />
          <Stat label="انصرفت" value={count(gems.spent)} />
          <Stat label="رجعت" value={count(gems.refunded)} />
          <Stat
            label="مع اللاعبين الحين"
            value={count(gems.held)}
            note={gap === 0 ? 'مطابق للدفتر' : `فرق ${count(gap)}`}
            bad={gap !== 0}
          />
          <Stat
            label="دعوات"
            value={count(referrals.rewarded)}
            note={`${count(referrals.open)} يكملون الشرط`}
          />
        </div>
      </Panel>
      <Panel title="آخر إشعارات المتاجر">
        <Table
          head={['المتجر', 'النوع', 'النتيجة', 'ملاحظة', 'وقته', 'وصل']}
          empty="ما وصل إشعارات. متاجر التطبيقات الحقيقية مقفلة لين يصدر قرار فتحها."
        >
          {events.map((event) => (
            <tr key={event.id}>
              <td>{label(`source.${event.store}`)}</td>
              <td>{label(`event.${event.kind}`)}</td>
              <td>
                <Badge tone={event.outcome === 'applied' ? 'good' : 'plain'}>
                  {label(`outcome.${event.outcome}`)}
                </Badge>
              </td>
              <td className="wrap">{event.note ?? '—'}</td>
              <td>{at(event.occurredAt)}</td>
              <td>{at(event.receivedAt)}</td>
            </tr>
          ))}
        </Table>
      </Panel>
    </>
  );
}
