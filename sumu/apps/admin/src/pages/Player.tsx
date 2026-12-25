import type { AdminMeDto, AdminPlayerDetailsDto } from '@sumu/contracts';
import { parseAmountInput } from '@sumu/economy';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, can, messageOf } from '../api.ts';
import { at, money } from '../format.ts';
import { label } from '../labels.ts';
import { linkTo } from '../router.ts';
import {
  Badge,
  Button,
  Dialog,
  Field,
  Loading,
  Panel,
  Problem,
  Reason,
  Stat,
  Table,
} from '../ui.tsx';
import { statusTone } from './Players.tsx';

export function Player({ me, publicNo }: { readonly me: AdminMeDto; readonly publicNo: string }) {
  const [open, setOpen] = useState<'status' | 'compensate' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const query = useQuery({
    queryKey: ['player', publicNo],
    queryFn: () => api('adminPlayer', { params: { publicNo } }),
  });
  if (query.data === undefined) {
    return query.isError ? (
      <Problem error={query.error} onRetry={() => void query.refetch()} />
    ) : (
      <Loading />
    );
  }
  const player = query.data;
  const close = (message?: string) => {
    setOpen(null);
    if (message !== undefined) setNotice(message);
  };
  return (
    <>
      <p>
        <a {...linkTo('/players')}>اللاعبون</a> / {player.publicNo}
      </p>
      {notice === null ? null : (
        <p className="note good" role="status">
          {notice}
        </p>
      )}
      <Panel
        title={player.displayName}
        action={
          player.status === 'deleted' ? undefined : (
            <div className="actions">
              {can(me, 'compensate') ? (
                <Button kind="plain" onClick={() => setOpen('compensate')}>
                  تعويض ببلاغ
                </Button>
              ) : null}
              {can(me, 'players.suspend') ? (
                <Button
                  kind={player.status === 'active' ? 'danger' : 'primary'}
                  onClick={() => setOpen('status')}
                >
                  {player.status === 'active' ? 'إيقاف الحساب' : 'تفعيل الحساب'}
                </Button>
              ) : null}
            </div>
          )
        }
      >
        <div className="stats">
          <Stat label="رقم اللاعب" value={<span className="code">{player.publicNo}</span>} />
          <Stat
            label="الحالة"
            value={<Badge tone={statusTone(player.status)}>{label(player.status)}</Badge>}
          />
          <Stat label="البداية" value={at(player.createdAt)} />
          <Stat
            label="آخر ظهور"
            value={player.lastSeenAt === null ? 'ما دخل' : at(player.lastSeenAt)}
          />
        </div>
      </Panel>
      <Panel title="الحسابات">
        {player.accounts === null ? (
          <p className="empty">الأرصدة تظهر لصلاحية المال فقط.</p>
        ) : (
          <Table
            head={['الحساب', 'الحالة', 'المتاح', 'المحجوز', 'الدفتري']}
            empty="ما عنده حسابات."
          >
            {player.accounts.map((account) => (
              <tr key={account.id}>
                <td className="code">{account.accountNo}</td>
                <td>{account.status === 'open' ? 'مفتوح' : 'مجمّد'}</td>
                <td>{money(account.availableMinor, account.currency)}</td>
                <td>{money(account.heldMinor, account.currency)}</td>
                <td>{money(account.ledgerMinor, account.currency)}</td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>
      <Panel title="الخط الزمني">
        <Table head={['الوقت', 'الحدث', 'المرجع']} empty="ما فيه أحداث.">
          {player.timeline.map((event) => (
            <tr key={`${event.at}${event.type}${event.reference ?? ''}`}>
              <td>{at(event.at)}</td>
              <td>{event.title}</td>
              <td className="code">{event.reference}</td>
            </tr>
          ))}
        </Table>
      </Panel>
      {open === 'status' ? <StatusDialog player={player} onClose={close} /> : null}
      {open === 'compensate' ? <CompensateDialog player={player} onClose={close} /> : null}
    </>
  );
}

interface DialogProps {
  readonly player: AdminPlayerDetailsDto;
  readonly onClose: (message?: string) => void;
}

function StatusDialog({ player, onClose }: DialogProps) {
  const client = useQueryClient();
  const [reason, setReason] = useState('');
  const suspend = player.status === 'active';
  const change = useMutation({
    mutationFn: () =>
      api('adminSuspend', {
        params: { publicNo: player.publicNo },
        body: { status: suspend ? 'suspended' : 'active', reason },
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['player', player.publicNo] });
      onClose(suspend ? 'توقف الحساب.' : 'رجع الحساب يشتغل.');
    },
  });
  return (
    <Dialog
      title={suspend ? `إيقاف ${player.displayName}` : `تفعيل ${player.displayName}`}
      onClose={() => onClose()}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          change.mutate();
        }}
      >
        <p>
          {suspend
            ? 'ما يقدر يدخل ولا يحوّل لين يتفعّل. أمواله وأملاكه تبقى مكانها، ويشوف أن النظام أوقف حسابه.'
            : 'يرجع يدخل بنفس كلمة مروره وأرصدته.'}
        </p>
        <Reason value={reason} onChange={setReason} min={5} />
        {change.isError ? <p className="error">{messageOf(change.error)}</p> : null}
        <Button
          type="submit"
          kind={suspend ? 'danger' : 'primary'}
          busy={change.isPending}
          disabled={reason.trim().length < 5}
        >
          {suspend ? 'أوقف الحساب' : 'فعّل الحساب'}
        </Button>
      </form>
    </Dialog>
  );
}

function CompensateDialog({ player, onClose }: DialogProps) {
  const client = useQueryClient();
  // مفتاح واحد لكل نافذة: لو انقطعت الشبكة وانضغط الزر مرة ثانية ما يتكرر القيد.
  const [key] = useState(() => crypto.randomUUID());
  const [amount, setAmount] = useState('');
  const [ticket, setTicket] = useState('');
  const [reason, setReason] = useState('');
  const parsed = parseAmountInput(amount);
  const minor = parsed.ok && parsed.minor > 0n ? parsed.minor : null;
  const pay = useMutation({
    mutationFn: () =>
      api(
        'adminCompensate',
        {
          params: { publicNo: player.publicNo },
          body: { amountMinor: String(minor), ticket: ticket.trim(), reason: reason.trim() },
        },
        { idempotencyKey: key },
      ),
    onSuccess: async ({ reference }) => {
      await client.invalidateQueries({ queryKey: ['player', player.publicNo] });
      onClose(
        reference === null
          ? 'انرفع الطلب للمراجعة الثانية. ينزل المبلغ بعد اعتماد مشرف ثاني.'
          : `نزل التعويض بمرجع ${reference}.`,
      );
    },
  });
  const ready = minor !== null && ticket.trim().length >= 3 && reason.trim().length >= 10;
  return (
    <Dialog title={`تعويض ${player.displayName}`} onClose={() => onClose()}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) pay.mutate();
        }}
      >
        <p>قيد جديد من حساب الإصدار مرتبط ببلاغ. الرصيد نفسه ما ينعدّل من هنا.</p>
        <Field
          label="المبلغ بالريال"
          name="amount"
          inputMode="decimal"
          dir="ltr"
          required
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          error={amount !== '' && minor === null ? 'اكتب مبلغ صحيح مثل 150 أو 150.50' : null}
          hint="فوق 100,000 ينتظر اعتماد مشرف ثاني"
        />
        <Field
          label="رقم البلاغ"
          name="ticket"
          required
          maxLength={60}
          value={ticket}
          onChange={(event) => setTicket(event.target.value)}
        />
        <Reason value={reason} onChange={setReason} min={10} />
        {pay.isError ? <p className="error">{messageOf(pay.error)}</p> : null}
        <Button type="submit" busy={pay.isPending} disabled={!ready}>
          {minor === null ? 'سجّل التعويض' : `سجّل تعويض ${money(minor.toString())}`}
        </Button>
      </form>
    </Dialog>
  );
}
