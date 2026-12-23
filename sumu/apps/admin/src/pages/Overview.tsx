import type { AdminMeDto, LedgerCheckDto } from '@sumu/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, can } from '../api.ts';
import { age, at, count, money, since } from '../format.ts';
import { label } from '../labels.ts';
import { linkTo } from '../router.ts';
import { Badge, Button, Loading, Panel, Problem, Stat, Table } from '../ui.tsx';

/** العامل ينبض كل ثوانٍ. أطول من هذا يعني أنه واقف. */
const WORKER_SILENT_MS = 60_000;
/** مهمة حان وقتها من أكثر من خمس دقائق تأخرت فعلاً. */
const LATE_SECONDS = 300;

export function Overview({ me }: { readonly me: AdminMeDto }) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ['overview'],
    queryFn: () => api('adminOverview', {}),
    refetchInterval: 10_000,
  });
  const check = useMutation({
    mutationFn: () => api('adminLedgerCheck', {}),
    onSettled: () => client.invalidateQueries({ queryKey: ['overview'] }),
  });
  if (query.data === undefined) {
    return query.isError ? (
      <Problem error={query.error} onRetry={() => void query.refetch()} />
    ) : (
      <Loading />
    );
  }
  const {
    serverTime,
    database,
    players,
    transfers24h,
    jobs,
    holds,
    demoWorlds,
    moneySupply,
    lastReconciliation,
  } = query.data;
  const silent =
    jobs.workerSeenAt === null ||
    new Date(serverTime).getTime() - new Date(jobs.workerSeenAt).getTime() > WORKER_SILENT_MS;
  const late = (jobs.oldestDueSeconds ?? 0) > LATE_SECONDS;
  const differs =
    lastReconciliation !== null &&
    (lastReconciliation.drifted > 0 || lastReconciliation.unbalanced > 0);

  return (
    <>
      {query.isError ? <Problem error={query.error} onRetry={() => void query.refetch()} /> : null}
      <Panel title="الخادم" action={<span className="muted">آخر تحديث {at(serverTime)}</span>}>
        <div className="stats">
          <Stat
            label="قاعدة البيانات"
            value={database.ok ? 'شغّالة' : 'واقفة'}
            note={`${Math.round(database.latencyMs)} مللي ثانية`}
            bad={!database.ok}
          />
          <Stat
            label="عامل المهام"
            value={silent ? 'ما ينبض' : 'شغّال'}
            note={
              jobs.workerSeenAt === null
                ? 'ما اشتغل للحين'
                : `آخر نبضة قبل ${since(jobs.workerSeenAt, serverTime)}`
            }
            bad={silent}
          />
          <Stat
            label="أقدم مهمة مستحقة"
            value={jobs.oldestDueSeconds === null ? 'ما فيه' : age(jobs.oldestDueSeconds)}
            note={`${count(jobs.queued)} بالانتظار، ${count(jobs.running)} تشتغل`}
            bad={late}
          />
          <Stat
            label="مهام متوقفة"
            value={count(jobs.dead)}
            note="تحتاج مشرف"
            bad={jobs.dead > 0}
          />
          <Stat
            label="حجوزات عالقة"
            value={count(holds.stale)}
            note={`من ${count(holds.active)} حجز فعّال`}
            bad={holds.stale > 0}
          />
        </div>
      </Panel>
      <Panel title="آخر 24 ساعة">
        <div className="stats">
          <Stat
            label="اللاعبون"
            value={count(players.total)}
            note={`${count(players.last24h)} جديد، ${count(players.activeSessions)} جلسة فعّالة`}
          />
          <Stat
            label="حوالات منفّذة"
            value={count(transfers24h.posted)}
            note={`مجموعها ${money(transfers24h.volumeMinor)}`}
          />
          <Stat label="حوالات مرفوضة" value={count(transfers24h.rejected)} />
          <Stat label="عوالم عرض" value={count(demoWorlds)} note="معزولة عن الاقتصاد" />
        </div>
      </Panel>
      <Panel
        title="الدفتر"
        action={
          can(me, 'ledger.check') ? (
            <Button busy={check.isPending} onClick={() => check.mutate()}>
              افحص الدفتر الآن
            </Button>
          ) : undefined
        }
      >
        <p>
          {lastReconciliation === null ? (
            'ما انفحص الدفتر للحين.'
          ) : (
            <>
              <Badge tone={differs ? 'bad' : 'good'}>{differs ? 'فيه فروق' : 'مطابق'}</Badge> آخر
              فحص {at(lastReconciliation.at)} على {count(lastReconciliation.accounts)} حساب.
              {differs
                ? ` ${count(lastReconciliation.drifted)} رصيد مختلف و${count(lastReconciliation.unbalanced)} معاملة غير متوازنة.`
                : ''}
            </>
          )}
        </p>
        {check.isError ? <Problem error={check.error} /> : null}
        {check.data === undefined ? null : <Findings result={check.data} />}
        <Table head={['العملة', 'المُصدر', 'عند اللاعبين', 'حسابات النظام', 'الفرق']} empty="">
          {moneySupply.map((row) => (
            <tr key={row.currency}>
              <td>{row.currency}</td>
              <td>{money(row.issuedMinor, row.currency)}</td>
              <td>{money(row.playersMinor, row.currency)}</td>
              <td>{money(row.systemMinor, row.currency)}</td>
              <td>
                <Badge tone={row.imbalanceMinor === '0' ? 'good' : 'bad'}>
                  {money(row.imbalanceMinor, row.currency)}
                </Badge>
              </td>
            </tr>
          ))}
        </Table>
      </Panel>
    </>
  );
}

function Findings({ result }: { readonly result: LedgerCheckDto }) {
  if (result.drifted.length === 0 && result.unbalanced.length === 0) {
    return (
      <p className="note good" role="status">
        فحصنا {count(result.accounts)} حساب و{count(result.transactions)} معاملة الآن: كل رصيد يطابق
        قيوده، وكل معاملة مجموعها صفر.
      </p>
    );
  }
  return (
    <div className="note bad" role="alert">
      <p>لا تعدّل رصيد بيدك. القيود هي المرجع، والتصحيح يكون بقيد عكسي له سبب.</p>
      <Table head={['الحساب', 'النوع', 'المخزن', 'المحسوب من القيود']} empty="الأرصدة كلها مطابقة.">
        {result.drifted.map((row) => (
          <tr key={row.accountId}>
            <td className="code">{row.accountId}</td>
            <td>{label(row.kind)}</td>
            <td>{money(row.storedMinor)}</td>
            <td>{money(row.computedMinor)}</td>
          </tr>
        ))}
      </Table>
      <Table head={['المرجع', 'العملة', 'المجموع']} empty="المعاملات كلها متوازنة.">
        {result.unbalanced.map((row) => (
          <tr key={row.transactionId}>
            <td>
              <a className="code" {...linkTo('/ledger')}>
                {row.reference}
              </a>
            </td>
            <td>{row.currency}</td>
            <td>{money(row.sumMinor, row.currency)}</td>
          </tr>
        ))}
      </Table>
    </div>
  );
}
