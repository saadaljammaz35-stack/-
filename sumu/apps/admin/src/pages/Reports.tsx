import type { AdminCaseDto, AdminMeDto, AdminReportDto } from '@sumu/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, can, messageOf } from '../api.ts';
import { at, money } from '../format.ts';
import { label } from '../labels.ts';
import { Badge, Button, Dialog, Field, Loading, Panel, Problem, Reason, Table } from '../ui.tsx';

type Action = 'dismiss' | 'warning' | 'suspension' | 'removal' | 'case';

/** البلاغات والقضايا: القرار بسبب مكتوب، والإيقاف مؤقت، والبلاغ الحساس لصاحب صلاحيته فقط. */
export function Reports({ me }: { readonly me: AdminMeDto }) {
  const [status, setStatus] = useState<'open' | 'closed'>('open');
  const [task, setTask] = useState<AdminReportDto | null>(null);
  const reports = useQuery({
    queryKey: ['reports', status],
    queryFn: () => api('adminReports', { query: { status } }),
    refetchInterval: 15_000,
  });
  const cases = useQuery({
    queryKey: ['cases'],
    queryFn: () => api('adminCases', {}),
    enabled: can(me, 'courts.read'),
    refetchInterval: 30_000,
  });
  const mayDecide = can(me, 'reports.decide');
  if (reports.isError) {
    return <Problem error={reports.error} onRetry={() => void reports.refetch()} />;
  }
  if (reports.data === undefined) return <Loading />;
  return (
    <>
      <Panel
        title={status === 'open' ? 'بلاغات تنتظر' : 'بلاغات انتهت'}
        action={
          <Button kind="plain" onClick={() => setStatus(status === 'open' ? 'closed' : 'open')}>
            {status === 'open' ? 'اعرض المنتهية' : 'اعرض المفتوحة'}
          </Button>
        }
      >
        <Table
          head={['البلاغ', 'النوع', 'على', 'من', 'التفاصيل', 'الوقت', 'النتيجة']}
          empty="ما فيه بلاغات."
        >
          {reports.data.items.map((item) => (
            <tr key={item.id}>
              <td dir="ltr">{item.reference}</td>
              <td>
                {item.categoryName} {item.sensitive ? <Badge tone="warn">حساس</Badge> : null}
                <small> {label(`track.${item.track}`)}</small>
              </td>
              <td>
                {item.target.name} <small dir="ltr">{item.target.publicNo ?? ''}</small>
                {item.priors > 0 ? <small> ثبت عليه من قبل: {item.priors}</small> : null}
              </td>
              <td>
                {item.reporter.name} <small dir="ltr">{item.reporter.publicNo}</small>
              </td>
              <td className="wrap">
                {item.note}
                {item.content === null ? null : <blockquote>{item.content}</blockquote>}
                {item.findings.length === 0 ? null : (
                  <small> التحقيق: {item.findings.join('، ')}</small>
                )}
                {item.appealNote === null ? null : <small> الاعتراض: {item.appealNote}</small>}
              </td>
              <td>{at(item.createdAt)}</td>
              <td className="wrap">
                {item.status === 'review' && mayDecide ? (
                  <Button kind="primary" onClick={() => setTask(item)}>
                    قرار
                  </Button>
                ) : (
                  <>
                    <Badge tone={item.status === 'acted' ? 'bad' : 'plain'}>
                      {label(`report.${item.status}`)}
                    </Badge>
                    {item.action === null || item.action === 'none' ? null : (
                      <small> {label(`action.${item.action}`)}</small>
                    )}
                    {item.decision === null ? null : <small> {item.decision}</small>}
                  </>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </Panel>
      {cases.data === undefined ? null : <Cases items={cases.data.items} />}
      {task === null ? null : <Decision me={me} report={task} onClose={() => setTask(null)} />}
    </>
  );
}

const Cases = ({ items }: { readonly items: readonly AdminCaseDto[] }) => (
  <Panel title="القضايا">
    <Table
      head={[
        'الرقم',
        'المحكمة',
        'الموضوع',
        'المدعي',
        'المدعى عليه',
        'الحالة',
        'المطلوب',
        'المحكوم به',
        'المسدد',
        'الموعد الجاي',
      ]}
      empty="ما فيه قضايا."
    >
      {items.map((item) => (
        <tr key={item.id}>
          <td dir="ltr">{item.reference}</td>
          <td>{item.courtName}</td>
          <td className="wrap">
            {item.claimName} <small>{item.title}</small>
          </td>
          <td>{item.plaintiff}</td>
          <td>{item.defendant}</td>
          <td>
            <Badge tone={item.status === 'enforcing' ? 'warn' : 'plain'}>
              {label(`case.${item.status}`)}
            </Badge>
          </td>
          <td>{money(item.askedMinor, item.currency)}</td>
          <td>{item.awardMinor === null ? '—' : money(item.awardMinor, item.currency)}</td>
          <td>{money(item.paidMinor, item.currency)}</td>
          <td>{item.nextAt === null ? '—' : at(item.nextAt)}</td>
        </tr>
      ))}
    </Table>
  </Panel>
);

const EFFECT: Readonly<Record<Action, string>> = {
  dismiss: 'ينحفظ البلاغ، والسبب يوصل للمبلّغ ويقدر يعترض مرة وحدة.',
  warning: 'يوصل الطرف تنبيه بالنص المكتوب، بدون أي قيد.',
  suspension: 'يوقف الحساب للمدة المحددة ويرجع لحاله بعدها. السبب يوصله.',
  removal: 'ينشال المحتوى المبلّغ عنه، والسبب يوصل صاحبه.',
  case: 'النيابة ترفع قضية جزائية بالقيمة المكتوبة. العقوبة بحكم المحكمة بعد الرد والاستئناف.',
};

function Decision({
  me,
  report,
  onClose,
}: {
  readonly me: AdminMeDto;
  readonly report: AdminReportDto;
  readonly onClose: () => void;
}) {
  const client = useQueryClient();
  const [action, setAction] = useState<Action>('dismiss');
  const [reason, setReason] = useState('');
  const [days, setDays] = useState('1');
  const [value, setValue] = useState('');
  const choices: readonly Action[] = [
    'dismiss',
    'warning',
    ...(can(me, 'players.suspend') ? (['suspension'] as const) : []),
    ...(report.refKind === null ? [] : (['removal'] as const)),
    ...(report.track === 'world' ? (['case'] as const) : []),
  ];
  const riyals = /^\d{1,9}$/.test(value) ? Number(value) : 0;
  const send = useMutation({
    mutationFn: () =>
      api('adminDecideReport', {
        params: { id: report.id },
        body: {
          action,
          note: reason.trim(),
          ...(action === 'suspension' ? { days: Number(days) } : {}),
          ...(action === 'case' ? { valueMinor: String(riyals * 100) } : {}),
        },
      }),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['reports'] }),
        client.invalidateQueries({ queryKey: ['cases'] }),
      ]);
      onClose();
    },
  });
  const ready =
    reason.trim().length >= 10 &&
    (action !== 'suspension' || /^([1-9]|[12]\d|30)$/.test(days)) &&
    (action !== 'case' || riyals > 0);
  return (
    <Dialog title={`قرار البلاغ ${report.reference}`} onClose={onClose}>
      <p>
        {report.categoryName} على {report.target.name}
      </p>
      <fieldset>
        <legend>القرار</legend>
        {choices.map((item) => (
          <label key={item}>
            <input
              type="radio"
              name="action"
              checked={action === item}
              onChange={() => setAction(item)}
            />
            {label(`action.${item}`)}
          </label>
        ))}
      </fieldset>
      <p>{EFFECT[action]}</p>
      {action === 'suspension' ? (
        <Field
          label="المدة بالأيام (1 إلى 30)"
          inputMode="numeric"
          dir="ltr"
          value={days}
          onChange={(event) => setDays(event.target.value)}
        />
      ) : null}
      {action === 'case' ? (
        <Field
          label="قيمة المخالفة الثابتة بالريال"
          inputMode="numeric"
          dir="ltr"
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
      ) : null}
      <Reason value={reason} onChange={setReason} min={10} />
      {send.isError ? <p className="error">{messageOf(send.error)}</p> : null}
      <Button
        kind={action === 'dismiss' || action === 'warning' ? 'primary' : 'danger'}
        busy={send.isPending}
        disabled={!ready}
        onClick={() => send.mutate()}
      >
        نفّذ القرار
      </Button>
    </Dialog>
  );
}
