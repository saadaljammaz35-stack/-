import type { AdminAppealDto, AdminContestDto, AdminMeDto } from '@sumu/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, can } from '../api.ts';
import { Decide } from '../Decide.tsx';
import { at, count, money } from '../format.ts';
import { label } from '../labels.ts';
import { linkTo } from '../router.ts';
import { Badge, Button, Field, Loading, Panel, Problem, Stat, Table } from '../ui.tsx';

type Task =
  | { readonly kind: 'cancel'; readonly contest: AdminContestDto }
  | { readonly kind: 'correct'; readonly contest: AdminContestDto }
  | { readonly kind: 'appeal'; readonly appeal: AdminAppealDto };

/** الفعاليات: الصناديق والجوائز المستحقة، والاعتراضات بأدلتها، وتصحيح ما يمسح النتيجة السابقة. */
export function Contests({ me }: { readonly me: AdminMeDto }) {
  const [task, setTask] = useState<Task | null>(null);
  const query = useQuery({
    queryKey: ['contests'],
    queryFn: () => api('adminContests', {}),
    refetchInterval: 20_000,
  });
  const manages = can(me, 'contests.manage');
  if (query.isError) return <Problem error={query.error} onRetry={() => void query.refetch()} />;
  if (query.data === undefined) return <Loading />;
  const { items, funds, appeals, lastRun } = query.data;
  const late = items.filter((item) => item.status === 'paying' && item.duePrizes > 0);
  return (
    <>
      <Panel title="صناديق الجوائز">
        <div className="stats">
          {funds.map((fund) => (
            <Stat
              key={fund.cycle}
              label={label(`cycle.${fund.cycle}`)}
              value={money(fund.balanceMinor)}
            />
          ))}
          <Stat
            label="فعاليات تصرف جوائزها"
            value={count(late.length)}
            note={late.length === 0 ? 'ما فيه متأخر' : late.map((item) => item.name).join('، ')}
            bad={late.length > 1}
          />
          <Stat
            label="آخر تحديث للصدارة"
            value={lastRun === null ? '—' : at(lastRun.at)}
            {...(lastRun === null
              ? {}
              : { note: `${count(lastRun.players)} لاعب في ${count(lastRun.tookMs)} م.ث` })}
          />
        </div>
      </Panel>
      <Panel title="اعتراضات تنتظر">
        <Table
          head={['النوع', 'على', 'اللاعب', 'كلامه', 'المسجل عندنا', 'الوقت', 'القرار']}
          empty="ما فيه اعتراضات."
        >
          {appeals.map((appeal) => (
            <tr key={appeal.id}>
              <td>{label(`appeal.${appeal.kind}`)}</td>
              <td>{appeal.subject}</td>
              <td>
                <a {...linkTo(`/players/${appeal.player.publicNo}`)}>{appeal.player.displayName}</a>{' '}
                <small dir="ltr">{appeal.player.publicNo}</small>
              </td>
              <td className="wrap">{appeal.note}</td>
              <td className="wrap">
                {appeal.facts.map((fact) => (
                  <div key={fact.label}>
                    <small>{fact.label}:</small> {fact.value}
                  </div>
                ))}
              </td>
              <td>{at(appeal.createdAt)}</td>
              <td>
                {manages ? (
                  <Button onClick={() => setTask({ kind: 'appeal', appeal })}>رد</Button>
                ) : (
                  '—'
                )}
              </td>
            </tr>
          ))}
        </Table>
      </Panel>
      <Panel title="الفعاليات">
        <Table
          head={[
            'الفعالية',
            'الحالة',
            'البداية',
            'النهاية',
            'المشاركين',
            'الجوائز',
            'المصروف',
            'باقي',
            'النسخة',
            '',
          ]}
          empty="ما فيه فعاليات."
        >
          {items.map((contest) => (
            <tr key={contest.id}>
              <td>{contest.name}</td>
              <td>
                <Badge
                  tone={
                    contest.status === 'live'
                      ? 'good'
                      : contest.status === 'cancelled'
                        ? 'bad'
                        : 'plain'
                  }
                >
                  {label(`contest.${contest.status}`)}
                </Badge>
              </td>
              <td>{at(contest.startsAt)}</td>
              <td>{at(contest.endsAt)}</td>
              <td>{count(contest.entries)}</td>
              <td>{money(contest.poolMinor)}</td>
              <td>{money(contest.paidMinor)}</td>
              <td>{count(contest.duePrizes)}</td>
              <td>{contest.revision}</td>
              <td>
                {!manages ? null : contest.status === 'soon' || contest.status === 'open' ? (
                  <Button kind="danger" onClick={() => setTask({ kind: 'cancel', contest })}>
                    إلغاء
                  </Button>
                ) : contest.status === 'paying' || contest.status === 'final' ? (
                  <Button kind="plain" onClick={() => setTask({ kind: 'correct', contest })}>
                    تصحيح
                  </Button>
                ) : null}
              </td>
            </tr>
          ))}
        </Table>
      </Panel>
      {task === null ? null : task.kind === 'cancel' ? (
        <Decide
          title={`إلغاء ${task.contest.name}`}
          effect="الفعالية تتوقف قبل بدايتها، والسبب يوصل كل المسجلين، ومبلغ الجوائز يرجع للصندوق."
          refresh="contests"
          choices={[
            {
              label: 'ألغِ الفعالية',
              danger: true,
              send: (reason) =>
                api('adminCancelContest', { params: { id: task.contest.id }, body: { reason } }),
            },
          ]}
          onClose={() => setTask(null)}
        />
      ) : task.kind === 'correct' ? (
        <Correct contest={task.contest} onClose={() => setTask(null)} />
      ) : (
        <Decide
          title={`اعتراض ${task.appeal.player.displayName}`}
          effect="القبول يفتح الباب لتصحيح النتيجة أو إعادة التقييم. الرد يوصل اللاعب بنصه."
          refresh="contests"
          choices={[true, false].map((accepted) => ({
            label: accepted ? 'اقبل الاعتراض' : 'ارفض الاعتراض',
            danger: !accepted,
            send: (decision) =>
              api('adminDecideAppeal', {
                params: { id: task.appeal.id },
                body: { accepted, decision },
              }),
          }))}
          onClose={() => setTask(null)}
        >
          <blockquote>{task.appeal.note}</blockquote>
        </Decide>
      )}
    </>
  );
}

function Correct({
  contest,
  onClose,
}: {
  readonly contest: AdminContestDto;
  readonly onClose: () => void;
}) {
  const [publicNo, setPublicNo] = useState('');
  const correct = (action: 'exclude' | 'restore') => (reason: string) =>
    api('adminCorrectContest', {
      params: { id: contest.id },
      body: { publicNo, action, reason },
    });
  return (
    <Decide
      title={`تصحيح ${contest.name}`}
      effect="الترتيب ينحسب من جديد بنسخة جديدة، والنسخة السابقة تبقى. اللي زادت جايزته يستلم الفرق، وما نسحب من لاعب ما أخطأ."
      refresh="contests"
      ready={/^\d{7}$/.test(publicNo)}
      choices={[
        { label: 'استبعد اللاعب', danger: true, send: correct('exclude') },
        { label: 'رجّعه للنتيجة', send: correct('restore') },
      ]}
      onClose={onClose}
    >
      <Field
        label="رقم اللاعب"
        name="publicNo"
        inputMode="numeric"
        dir="ltr"
        maxLength={7}
        value={publicNo}
        onChange={(event) => setPublicNo(event.target.value.trim())}
      />
    </Decide>
  );
}
