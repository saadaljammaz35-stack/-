import type { AdminBankDto, AdminMeDto } from '@sumu/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, can, messageOf } from '../api.ts';
import { at, count, money } from '../format.ts';
import { label } from '../labels.ts';
import { linkTo } from '../router.ts';
import { Badge, Button, Dialog, Loading, Panel, Problem, Reason, Table } from '../ui.tsx';

const TONE = { open: 'good', restricted: 'warn', closed: 'plain' } as const;
const ACTIVITIES = ['lending', 'deposits', 'accounts'] as const;
type Activity = (typeof ACTIVITIES)[number];
type Order =
  | { readonly action: 'restrict' | 'lift'; readonly activity: Activity }
  | { readonly action: 'liquidate' };

export function Banks({ me }: { readonly me: AdminMeDto }) {
  const [open, setOpen] = useState<{ bank: AdminBankDto; order: Order } | null>(null);
  const query = useQuery({
    queryKey: ['banks'],
    queryFn: () => api('adminBanks', {}),
    refetchInterval: 15_000,
  });
  return (
    <Panel title="رقابة البنوك">
      {query.isError ? (
        <Problem error={query.error} onRetry={() => void query.refetch()} />
      ) : query.data === undefined ? (
        <Loading />
      ) : (
        <Table
          head={[
            'البنك',
            'الحالة',
            'ماله',
            'أرصدة العملاء',
            'التمويل',
            'المتعثر',
            'القيود',
            'قرار',
          ]}
          empty="ما فيه بنوك."
        >
          {query.data.items.map((bank) => (
            <tr key={bank.id}>
              <td>
                {bank.name}
                <small> {label(bank.kind)}</small>
                {bank.founder === null ? null : (
                  <small>
                    {' '}
                    <a {...linkTo(`/players/${bank.founder.publicNo}`)}>{bank.founder.name}</a>
                  </small>
                )}
              </td>
              <td>
                <Badge tone={TONE[bank.status]}>{label(bank.status)}</Badge>
              </td>
              <td>{money(bank.ownMinor)}</td>
              <td>
                {money(bank.depositsMinor)}
                <small> {count(bank.accounts)} حساب</small>
              </td>
              <td>
                {money(bank.lentMinor)}
                {bank.kind === 'system' ? null : <small> من {money(bank.lendingLimitMinor)}</small>}
              </td>
              <td>{money(bank.badMinor)}</td>
              <td className="wrap">
                {bank.restrictions.map((item) => (
                  <div key={item.activity}>
                    <strong>{label(item.activity)}</strong>: {item.reason}
                    <small>
                      {' '}
                      {at(item.since)}
                      {item.reviewing ? '، عليه طلب مراجعة' : ''}
                    </small>
                  </div>
                ))}
              </td>
              <td>
                {bank.kind === 'system' ||
                bank.status === 'closed' ||
                !can(me, 'banks.order') ? null : (
                  <>
                    {ACTIVITIES.map((activity) => {
                      const limited = bank.restrictions.some((item) => item.activity === activity);
                      return (
                        <Button
                          key={activity}
                          kind="plain"
                          onClick={() =>
                            setOpen({
                              bank,
                              order: { action: limited ? 'lift' : 'restrict', activity },
                            })
                          }
                        >
                          {limited ? `ارفع قيد ${label(activity)}` : `قيّد ${label(activity)}`}
                        </Button>
                      );
                    })}
                    <Button
                      kind="danger"
                      onClick={() => setOpen({ bank, order: { action: 'liquidate' } })}
                    >
                      صفّ البنك
                    </Button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </Table>
      )}
      {open === null ? null : (
        <OrderDialog bank={open.bank} order={open.order} onClose={() => setOpen(null)} />
      )}
    </Panel>
  );
}

const TITLE = { restrict: 'تقييد', lift: 'رفع قيد', liquidate: 'تصفية' } as const;
const EFFECT = {
  restrict:
    'يوقف هالنشاط للعقود الجديدة فقط. العقود القائمة تكمل بشروطها، والمؤسس يشوف السبب ويقدر يطلب مراجعة.',
  lift: 'يرجع النشاط الحين، والمؤسس يشوف السبب.',
  liquidate:
    'قرار نهائي: يقفل البنك، وكل مودع يستلم المضمون ونصيبه من التصفية لحساب بديل، والتمويلات تنتقل لبنك سمو.',
} as const;

function OrderDialog({
  bank,
  order,
  onClose,
}: {
  readonly bank: AdminBankDto;
  readonly order: Order;
  readonly onClose: () => void;
}) {
  const client = useQueryClient();
  const [reason, setReason] = useState('');
  const send = useMutation({
    mutationFn: () =>
      api('adminOrderBank', { params: { id: bank.id }, body: { ...order, reason: reason.trim() } }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['banks'] });
      onClose();
    },
  });
  const title =
    order.action === 'liquidate'
      ? `${TITLE.liquidate} ${bank.name}`
      : `${TITLE[order.action]} ${label(order.activity)} في ${bank.name}`;
  return (
    <Dialog title={title} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          send.mutate();
        }}
      >
        <p>{EFFECT[order.action]}</p>
        <Reason value={reason} onChange={setReason} min={10} />
        {send.isError ? <p className="error">{messageOf(send.error)}</p> : null}
        <Button
          type="submit"
          kind={order.action === 'lift' ? 'primary' : 'danger'}
          busy={send.isPending}
          disabled={reason.trim().length < 10}
        >
          {title}
        </Button>
      </form>
    </Dialog>
  );
}
