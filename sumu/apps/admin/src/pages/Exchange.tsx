import type { AdminExchangeDto, AdminMeDto } from '@sumu/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, can, messageOf } from '../api.ts';
import { at, count, money } from '../format.ts';
import { label } from '../labels.ts';
import { Badge, Button, Dialog, Loading, Panel, Problem, Reason, Table } from '../ui.tsx';

type Stock = AdminExchangeDto['stocks'][number];
type Flag = AdminExchangeDto['flags'][number];
type Task =
  | { readonly kind: 'halt' | 'resume'; readonly stock: Stock }
  | { readonly kind: 'cleared' | 'confirmed'; readonly flag: Flag };

const TONE = {
  offering: 'plain',
  listed: 'good',
  halted: 'warn',
  delisted: 'plain',
  cancelled: 'plain',
} as const;

/** رقابة السوق: تداول اللاعبين مفصول عن النظام، والبلاغ يبدأ مراجعة وما يعاقب أحد من نفسه. */
export function Exchange({ me }: { readonly me: AdminMeDto }) {
  const [task, setTask] = useState<Task | null>(null);
  const query = useQuery({
    queryKey: ['exchange'],
    queryFn: () => api('adminExchange', {}),
    refetchInterval: 15_000,
  });
  const mayOrder = can(me, 'exchange.order');
  if (query.isError) {
    return <Problem error={query.error} onRetry={() => void query.refetch()} />;
  }
  if (query.data === undefined) return <Loading />;
  const { stocks, flags } = query.data;
  return (
    <>
      <Panel title="بلاغات التداول">
        <Table
          head={['السهم', 'النوع', 'الأطراف', 'الأسهم', 'القيمة', 'الوقت', 'النتيجة']}
          empty="ما فيه بلاغات."
        >
          {flags.map((flag) => (
            <tr key={flag.id}>
              <td>
                {flag.name} <small>{flag.code}</small>
              </td>
              <td>{label(flag.kind)}</td>
              <td className="wrap">{flag.parties.join('، ')}</td>
              <td>
                {count(Number(flag.shares))} <small>{count(flag.trades)} صفقة</small>
              </td>
              <td>{money(flag.valueMinor, flag.currency)}</td>
              <td>{at(flag.createdAt)}</td>
              <td className="wrap">
                {flag.status === 'open' && mayOrder ? (
                  <>
                    <Button kind="plain" onClick={() => setTask({ kind: 'cleared', flag })}>
                      سليم
                    </Button>
                    <Button kind="danger" onClick={() => setTask({ kind: 'confirmed', flag })}>
                      مؤكد
                    </Button>
                  </>
                ) : (
                  <>
                    <Badge tone={flag.status === 'confirmed' ? 'bad' : 'plain'}>
                      {label(`flag.${flag.status}`)}
                    </Badge>
                    {flag.note === null ? null : <small> {flag.note}</small>}
                  </>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </Panel>
      <Panel title="الأسهم">
        <Table
          head={[
            'السهم',
            'السوق',
            'الحالة',
            'آخر سعر',
            'التغير',
            'تداول اللاعبين',
            'تداول النظام',
            'أوامر مفتوحة',
            'آخر جولة',
            'قرار',
          ]}
          empty="ما فيه أسهم."
        >
          {stocks.map((stock) => (
            <tr key={stock.id}>
              <td>
                {stock.name} <small>{stock.code}</small>
                {stock.playerOwned ? <small> شركة لاعبين</small> : null}
              </td>
              <td>{label(`market.${stock.exchange}`)}</td>
              <td className="wrap">
                <Badge tone={TONE[stock.status]}>{label(`stock.${stock.status}`)}</Badge>
                {stock.haltReason === null ? null : <small> {stock.haltReason}</small>}
              </td>
              <td>{money(stock.lastMinor, stock.currency)}</td>
              <td dir="ltr">{(stock.changeBps / 100).toFixed(2)}%</td>
              <td>{count(Number(stock.playerVolume))}</td>
              <td>{count(Number(stock.systemVolume))}</td>
              <td>{count(stock.openOrders)}</td>
              <td>{at(stock.tickedAt)}</td>
              <td>
                {!mayOrder || (stock.status !== 'listed' && stock.status !== 'halted') ? null : (
                  <Button
                    kind={stock.status === 'listed' ? 'danger' : 'plain'}
                    onClick={() =>
                      setTask({ kind: stock.status === 'listed' ? 'halt' : 'resume', stock })
                    }
                  >
                    {stock.status === 'listed' ? 'أوقف التداول' : 'رجّع التداول'}
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </Panel>
      {task === null ? null : <TaskDialog task={task} onClose={() => setTask(null)} />}
    </>
  );
}

const EFFECT = {
  halt: 'يوقف كل أمر جديد وكل تنفيذ على السهم، والسبب يطلع للكل في صفحته. الأوامر المفتوحة تبقى ويقدر أصحابها يلغونها.',
  resume: 'يرجع التداول الحين، والسبب يطلع للكل في صفحة السهم.',
  cleared: 'يقفل البلاغ بدون أي أثر على أصحابه.',
  confirmed:
    'يرفع الملف للمحكمة الجزائية على كل لاعب فيه. العقوبة بحكمها بعد رد اللاعب واستئنافه، مو من هنا.',
} as const;

function TaskDialog({ task, onClose }: { readonly task: Task; readonly onClose: () => void }) {
  const client = useQueryClient();
  const [reason, setReason] = useState('');
  const send = useMutation({
    mutationFn: () => {
      const text = reason.trim();
      return 'stock' in task
        ? api('adminOrderStock', {
            params: { id: task.stock.id },
            body: { action: task.kind, reason: text },
          })
        : api('adminCloseStockFlag', {
            params: { id: task.flag.id },
            body: { outcome: task.kind, note: text },
          });
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['exchange'] });
      onClose();
    },
  });
  const title =
    'stock' in task
      ? `${task.kind === 'halt' ? 'إيقاف تداول' : 'استئناف تداول'} ${task.stock.name}`
      : `${task.kind === 'cleared' ? 'إقفال البلاغ: سليم' : 'إقفال البلاغ: مؤكد'} (${task.flag.name})`;
  return (
    <Dialog title={title} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          send.mutate();
        }}
      >
        <p>{EFFECT[task.kind]}</p>
        <Reason value={reason} onChange={setReason} min={10} />
        {send.isError ? <p className="error">{messageOf(send.error)}</p> : null}
        <Button
          type="submit"
          kind={task.kind === 'halt' || task.kind === 'confirmed' ? 'danger' : 'primary'}
          busy={send.isPending}
          disabled={reason.trim().length < 10}
        >
          {title}
        </Button>
      </form>
    </Dialog>
  );
}
