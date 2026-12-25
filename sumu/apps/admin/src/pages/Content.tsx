import type { AdminContentDto, AdminMeDto } from '@sumu/contracts';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, can } from '../api.ts';
import { Decide } from '../Decide.tsx';
import { at, count, money } from '../format.ts';
import { label } from '../labels.ts';
import { linkTo } from '../router.ts';
import { Badge, Button, Field, Loading, Panel, Problem, Stat, Table } from '../ui.tsx';

type Verification = AdminContentDto['verifications'][number];
type Appeal = AdminContentDto['appeals'][number];
type AdminPost = AdminContentDto['posts'][number];
type Task =
  | { readonly kind: 'verify'; readonly row: Verification }
  | { readonly kind: 'appeal'; readonly row: Appeal }
  | { readonly kind: 'post'; readonly row: AdminPost }
  | { readonly kind: 'revoke' };

/** المحتوى: التوثيق، واعتراضات الإزالة، والمنشورات. كل قرار بسبب يوصل صاحبه. */
export function Content({ me }: { readonly me: AdminMeDto }) {
  const [draft, setDraft] = useState('');
  const [q, setQ] = useState('');
  const [task, setTask] = useState<Task | null>(null);
  const query = useQuery({
    queryKey: ['content', q],
    queryFn: () => api('adminContent', { query: q === '' ? {} : { q } }),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });
  const moderates = can(me, 'content.moderate');
  if (query.isError) return <Problem error={query.error} onRetry={() => void query.refetch()} />;
  if (query.data === undefined) return <Loading />;
  const { verifications, appeals, posts, campaigns } = query.data;
  const close = () => setTask(null);
  return (
    <>
      <Panel
        title="المحتوى"
        action={
          moderates ? (
            <Button kind="plain" onClick={() => setTask({ kind: 'revoke' })}>
              سحب توثيق
            </Button>
          ) : undefined
        }
      >
        <div className="stats">
          <Stat label="طلبات توثيق" value={count(verifications.length)} />
          <Stat label="اعتراضات إزالة" value={count(appeals.length)} />
          <Stat label="إعلانات شغالة" value={count(campaigns.active)} />
          <Stat label="محجوز للإعلانات" value={money(campaigns.heldMinor)} />
        </div>
      </Panel>
      <Panel title="طلبات التوثيق">
        <Table
          head={['الطلب', 'اللاعب', 'الشركة', 'المتابعين', 'كلامه', 'الوقت', 'القرار']}
          empty="ما فيه طلبات."
        >
          {verifications.map((row) => (
            <tr key={row.id}>
              <td dir="ltr">{row.reference}</td>
              <td>
                <a {...linkTo(`/players/${row.player.publicNo}`)}>{row.player.displayName}</a>
              </td>
              <td>{row.companyName ?? '—'}</td>
              <td>{count(row.followers)}</td>
              <td className="wrap">{row.note}</td>
              <td>{at(row.createdAt)}</td>
              <td>
                {moderates ? (
                  <Button onClick={() => setTask({ kind: 'verify', row })}>قرار</Button>
                ) : (
                  '—'
                )}
              </td>
            </tr>
          ))}
        </Table>
      </Panel>
      <Panel title="اعتراضات على إزالة">
        <Table
          head={['صاحب المنشور', 'النص', 'سبب الإزالة', 'اعتراضه', 'الوقت', 'القرار']}
          empty="ما فيه اعتراضات."
        >
          {appeals.map((row) => (
            <tr key={row.id}>
              <td>{row.author}</td>
              <td className="wrap">{row.body}</td>
              <td className="wrap">{row.reason}</td>
              <td className="wrap">{row.note}</td>
              <td>{at(row.createdAt)}</td>
              <td>
                {moderates ? (
                  <Button onClick={() => setTask({ kind: 'appeal', row })}>رد</Button>
                ) : (
                  '—'
                )}
              </td>
            </tr>
          ))}
        </Table>
      </Panel>
      <Panel title="المنشورات">
        <form
          className="search"
          onSubmit={(event) => {
            event.preventDefault();
            setQ(draft.trim());
          }}
        >
          <Field
            label="ابحث في النص أو برقم اللاعب"
            type="search"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          <Button type="submit" busy={query.isFetching}>
            ابحث
          </Button>
        </form>
        <Table
          head={['الكاتب', 'النص', 'الصور', 'الإعجاب', 'الردود', 'الحالة', 'الوقت', '']}
          empty="ما فيه منشورات."
        >
          {posts.map((row) => (
            <tr key={row.id}>
              <td>
                <a {...linkTo(`/players/${row.author.publicNo}`)}>{row.author.displayName}</a>
                {row.companyName === null ? null : <small> باسم {row.companyName}</small>}
              </td>
              <td className="wrap">{row.body}</td>
              <td>
                <div className="thumbs">
                  {row.pictures.map((picture) => (
                    <a key={picture.path} href={picture.path} target="_blank" rel="noreferrer">
                      <img src={picture.path} alt="صورة المنشور" width={56} height={56} />
                    </a>
                  ))}
                </div>
              </td>
              <td>{count(row.likes)}</td>
              <td>{count(row.replies)}</td>
              <td>
                <Badge tone={row.status === 'removed' ? 'bad' : 'plain'}>
                  {label(`post.${row.status}`)}
                </Badge>
              </td>
              <td>{at(row.createdAt)}</td>
              <td>
                {moderates && row.status === 'live' ? (
                  <Button kind="danger" onClick={() => setTask({ kind: 'post', row })}>
                    إزالة
                  </Button>
                ) : null}
              </td>
            </tr>
          ))}
        </Table>
      </Panel>
      {task === null ? null : task.kind === 'revoke' ? (
        <Revoke onClose={close} />
      ) : task.kind === 'verify' ? (
        <Decide
          title={`توثيق ${task.row.companyName ?? task.row.player.displayName}`}
          effect="القبول يحط علامة التوثيق جنب الاسم. الرفض يوصل بسببه ويقدر يقدم من جديد."
          refresh="content"
          choices={[true, false].map((accepted) => ({
            label: accepted ? 'اقبل التوثيق' : 'ارفض',
            danger: !accepted,
            send: (decision) =>
              api('adminDecideVerification', {
                params: { id: task.row.id },
                body: { accepted, decision },
              }),
          }))}
          onClose={close}
        >
          <blockquote>{task.row.note}</blockquote>
        </Decide>
      ) : task.kind === 'appeal' ? (
        <Decide
          title={`اعتراض ${task.row.author}`}
          effect="القبول يرجّع المنشور للجميع. الرفض نهائي، وسببه يوصله."
          refresh="content"
          choices={[true, false].map((accepted) => ({
            label: accepted ? 'رجّع المنشور' : 'ارفض الاعتراض',
            danger: !accepted,
            send: (decision) =>
              api('adminDecideRemoval', {
                params: { id: task.row.id },
                body: { accepted, decision },
              }),
          }))}
          onClose={close}
        >
          <blockquote>{task.row.body}</blockquote>
          <p>{task.row.note}</p>
        </Decide>
      ) : (
        <Decide
          title="إزالة منشور"
          effect="يختفي من الموجز والبحث، ويبقى عند صاحبه مع السبب ويقدر يعترض مرة وحدة."
          refresh="content"
          choices={[
            {
              label: 'أزل المنشور',
              danger: true,
              send: (reason) =>
                api('adminRemovePost', { params: { id: task.row.id }, body: { reason } }),
            },
          ]}
          onClose={close}
        >
          <blockquote>{task.row.body}</blockquote>
        </Decide>
      )}
    </>
  );
}

function Revoke({ onClose }: { readonly onClose: () => void }) {
  const [publicNo, setPublicNo] = useState('');
  return (
    <Decide
      title="سحب توثيق لاعب"
      effect="علامة التوثيق تختفي من كل مكان، والسبب يوصل صاحبها."
      refresh="content"
      ready={/^\d{7}$/.test(publicNo)}
      choices={[
        {
          label: 'اسحب التوثيق',
          danger: true,
          send: (reason) =>
            api('adminRevokeVerification', { body: { target: { publicNo }, reason } }),
        },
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
