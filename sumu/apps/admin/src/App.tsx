import type { AdminMeDto } from '@sumu/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { api, auth, can, useToken } from './api.ts';
import { label } from './labels.ts';
import { Approvals } from './pages/Approvals.tsx';
import { Audit } from './pages/Audit.tsx';
import { Banks } from './pages/Banks.tsx';
import { Clubs } from './pages/Clubs.tsx';
import { Content } from './pages/Content.tsx';
import { Contests } from './pages/Contests.tsx';
import { Economy } from './pages/Economy.tsx';
import { Exchange } from './pages/Exchange.tsx';
import { Jobs } from './pages/Jobs.tsx';
import { Ledger } from './pages/Ledger.tsx';
import { Login } from './pages/Login.tsx';
import { Market } from './pages/Market.tsx';
import { Modules } from './pages/Modules.tsx';
import { Overview } from './pages/Overview.tsx';
import { Player } from './pages/Player.tsx';
import { Players } from './pages/Players.tsx';
import { Reports } from './pages/Reports.tsx';
import { Settings } from './pages/Settings.tsx';
import { Store } from './pages/Store.tsx';
import { linkTo, navigate, usePath } from './router.ts';
import { Button, Loading, Problem } from './ui.tsx';

interface Page {
  readonly path: string;
  readonly title: string;
  /** صلاحية وحدة، أو أي وحدة من مجموعة. */
  readonly permission: string | readonly string[];
  readonly render: (me: AdminMeDto) => ReactNode;
}

const PAGES: readonly Page[] = [
  {
    path: '/',
    title: 'الحالة',
    permission: 'overview',
    render: (me) => <Overview me={me} />,
  },
  { path: '/players', title: 'اللاعبون', permission: 'players.read', render: () => <Players /> },
  { path: '/ledger', title: 'الدفتر', permission: 'ledger.read', render: () => <Ledger /> },
  { path: '/economy', title: 'الاقتصاد', permission: 'ledger.read', render: () => <Economy /> },
  { path: '/market', title: 'السوق', permission: 'market.read', render: () => <Market /> },
  { path: '/banks', title: 'البنوك', permission: 'banks.read', render: (me) => <Banks me={me} /> },
  {
    path: '/exchange',
    title: 'الأسهم',
    permission: 'exchange.read',
    render: (me) => <Exchange me={me} />,
  },
  {
    path: '/reports',
    title: 'البلاغات والقضايا',
    permission: 'reports.read',
    render: (me) => <Reports me={me} />,
  },
  {
    path: '/content',
    title: 'المحتوى',
    permission: 'content.read',
    render: (me) => <Content me={me} />,
  },
  {
    path: '/contests',
    title: 'الفعاليات',
    permission: 'contests.read',
    render: (me) => <Contests me={me} />,
  },
  {
    path: '/clubs',
    title: 'الأندية',
    permission: 'content.read',
    render: (me) => <Clubs me={me} />,
  },
  { path: '/store', title: 'المتجر', permission: 'store.read', render: () => <Store /> },
  {
    path: '/modules',
    title: 'الوحدات',
    permission: 'modules.read',
    render: (me) => <Modules me={me} />,
  },
  {
    path: '/approvals',
    title: 'المراجعة',
    permission: ['compensate', 'settings.write', 'audit.read'],
    render: (me) => <Approvals me={me} />,
  },
  { path: '/jobs', title: 'المهام', permission: 'jobs.read', render: (me) => <Jobs me={me} /> },
  {
    path: '/settings',
    title: 'الإعدادات',
    permission: 'settings.read',
    render: (me) => <Settings me={me} />,
  },
  { path: '/audit', title: 'السجل', permission: 'audit.read', render: () => <Audit /> },
];

export function App() {
  const token = useToken();
  const me = useQuery({
    queryKey: ['me', token],
    queryFn: () => api('adminMe', {}),
    enabled: token !== null,
    staleTime: Infinity,
  });
  if (token === null) return <Login />;
  if (me.isError) return <Problem error={me.error} onRetry={() => void me.refetch()} />;
  if (me.data === undefined) return <Loading />;
  return <Shell me={me.data} />;
}

function Shell({ me }: { readonly me: AdminMeDto }) {
  const path = usePath();
  const client = useQueryClient();
  // يظهر لكل دور ما يملكه فقط، والخادم يتحقق من كل طلب بنفسه.
  const pages = PAGES.filter(({ permission }) => [permission].flat().some((one) => can(me, one)));
  const publicNo = /^\/players\/(\d{7})$/.exec(path)?.[1];
  const current =
    pages.find((page) => page.path === path) ??
    (publicNo === undefined ? pages[0] : pages.find((page) => page.path === '/players'));

  return (
    <div className="shell">
      <header className="top">
        <strong>إدارة سُمُوّ</strong>
        <nav aria-label="أقسام الإدارة">
          {pages.map((page) => (
            <a
              key={page.path}
              {...linkTo(page.path)}
              aria-current={page === current ? 'page' : undefined}
            >
              {page.title}
            </a>
          ))}
        </nav>
        <span className="who">
          {me.name}، {me.roles.map(label).join(' و')}
        </span>
        <Button
          kind="plain"
          onClick={() => {
            void api('adminLogout', {}).catch(() => undefined);
            client.clear();
            auth.set(null);
            navigate('/');
          }}
        >
          خروج
        </Button>
      </header>
      <main>
        {current === undefined ? (
          <p className="empty">حسابك ما له أقسام في اللوحة. كلّم المالك يعطيك دور.</p>
        ) : publicNo === undefined ? (
          current.render(me)
        ) : (
          <Player key={publicNo} me={me} publicNo={publicNo} />
        )}
      </main>
    </div>
  );
}
