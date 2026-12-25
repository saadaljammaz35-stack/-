import type { HomeDto, ModuleId } from '@sumu/contracts';
import { colors, radius, space } from '@sumu/ui';
import { useIsFocused, useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { AppGlyph, AppTile, GRID_MARGIN } from '../../features/AppTile.tsx';
import { HomeCard } from '../../features/BalanceCards.tsx';
import { changePhone, useToggleHidden } from '../../features/phone.ts';
import { moduleOf, preview } from '../../features/preview.ts';
import { useOpenModule } from '../../features/PreviewSheet.tsx';
import { HomeWidgets } from '../../features/widgets.tsx';
import { useServerNow } from '../../lib/clock.ts';
import { connection } from '../../lib/connection.ts';
import { money, until, when } from '../../lib/format.ts';
import { useHome } from '../../lib/queries.ts';
import { OPENED_AT } from '../../lib/query.ts';
import { useStore } from '../../lib/store.ts';
import { transferRun } from '../../lib/transfer.ts';
import { t } from '../../strings/index.ts';
import { appIcons } from '../../theme/art.ts';
import { Face } from '../../ui/Face.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { useLayout } from '../../ui/layout.ts';
import { Logo } from '../../ui/Logo.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { Press } from '../../ui/Press.tsx';
import { Card, NavRow } from '../../ui/Rows.tsx';
import { Screen } from '../../ui/Screen.tsx';
import { Txt } from '../../ui/Txt.tsx';

export default function Home() {
  const query = useHome();
  const home = query.data;
  const router = useRouter();
  const { width, margin } = useLayout();
  const online = useStore(connection, (state) => state.online);
  const checking = useStore(transferRun, ({ phase }) => phase === 'checking');
  const toggle = useToggleHidden();
  // النسخة المحفوظة ممكن تكون قبل اختياره، فما نرجّعه لشاشة البداية إلا بكلام الخادم.
  const greet =
    query.dataUpdatedAt >= OPENED_AT && home?.world.kind === 'play' && !home.phone.welcomeDone;
  const greeted = useRef(false);
  const focused = useIsFocused();
  // أول دخول: رسالة «وش ودّك تبدأ فيه؟» مرة واحدة، ويرجع لها من «يومك في سُمُوّ».
  // من فتح شاشة داخلية من رابط يشوف وجهته أول، والرسالة تنتظره في الرئيسية.
  useEffect(() => {
    if (!greet || !focused || greeted.current) return;
    greeted.current = true;
    router.push('/start');
  }, [greet, focused, router]);
  if (home === undefined) return null;

  const hidden = home.phone.hideBalances;
  const featured = home.modules.filter(
    ({ id, status }) => status !== 'hidden' && moduleOf(id).placement === 'featured',
  );

  return (
    <Screen
      testID="home"
      back={false}
      header={<Header home={home} />}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
      style={styles.flush}
      wallpaper
    >
      <View style={[styles.stack, { paddingHorizontal: margin + 1 }]}>
        {checking ? (
          <Press testID="pending-transfer" onPress={() => router.push('/transfer/status')}>
            <Notice tone="warning" icon="clock" text={t.home.pendingTransfer} />
          </Press>
        ) : null}
        <HomeCard
          home={home}
          hidden={hidden}
          width={width - (margin + 1) * 2}
          onToggle={toggle}
          onOpen={() => router.push('/bank')}
          onFindJob={() => router.push('/jobs?tab=open')}
        />
        {online ? null : <LastUpdate at={query.dataUpdatedAt} />}
        {home.paused.map((area) => (
          <Notice
            key={area.area}
            testID="paused-notice"
            tone="warning"
            icon="wrench"
            title={t.paused.title(area.name)}
            text={`${area.note} ${t.paused.more}`}
          />
        ))}
        {featured.length > 0 ? (
          <Featured ids={featured.map(({ id }) => id)} />
        ) : (
          <NextStep home={home} />
        )}
        <HomeWidgets home={home} hidden={hidden} />
      </View>
      <Apps home={home} />
      <View style={[styles.stack, styles.day, { paddingHorizontal: margin + 1 }]}>
        <YourDay home={home} />
      </View>
    </Screen>
  );
}

function LastUpdate({ at }: { readonly at: number }) {
  const now = useServerNow();
  if (at === 0) return null;
  return (
    <Txt v="label" c="inkSoft" center>
      {t.common.lastUpdate(when(new Date(at).toISOString(), now))}
    </Txt>
  );
}

/** الشعار يميناً، ويساره المدينة ثم التنبيهات ثم اللاعب (الصورة 03). */
function Header({ home }: { readonly home: HomeDto }) {
  const router = useRouter();
  const { margin, scale, narrow } = useLayout();
  const { city, character, unreadNotifications: unread } = home;
  const demo = home.world.kind === 'demo';
  const round = [styles.round, narrow && styles.roundNarrow];
  return (
    <View style={[styles.header, narrow && styles.headerNarrow, { paddingHorizontal: margin + 1 }]}>
      <Press
        testID="open-about"
        accessibilityLabel={t.home.openAbout}
        onPress={() => router.push('/about')}
        style={styles.logo}
      >
        <Logo width={86 * Math.min(1.15, scale)} />
      </Press>
      {demo ? (
        <Press
          testID="demo-tag"
          accessibilityLabel={`${t.home.demo}، ${t.home.demoBody}`}
          onPress={() => preview.set({ title: t.home.demo, body: t.home.demoBody })}
        >
          <View style={styles.demo}>
            <Txt v="caption" w="bold" c="warning" allowFontScaling={false}>
              {t.home.demoTag}
            </Txt>
          </View>
        </Press>
      ) : null}
      <View style={styles.grow} />
      <Press
        testID="open-city"
        accessibilityLabel={t.home.openCity(city.name)}
        onPress={() => router.push('/city')}
        style={styles.city}
      >
        <View style={styles.cityRow}>
          {narrow && demo ? null : <Icon name="pin" size={20} color={colors.ink} />}
          <Txt numberOfLines={1} maxFontSizeMultiplier={narrow ? 1 : 1.3} style={styles.cityName}>
            {city.name}
          </Txt>
        </View>
      </Press>
      <Press
        testID="open-inbox"
        accessibilityLabel={t.home.openInbox(unread)}
        onPress={() => router.push('/inbox')}
        style={round}
      >
        <View style={styles.bell}>
          <Icon name="bell" size={23} color={colors.ink} />
          {unread > 0 ? <View style={styles.dot} testID="unread-dot" /> : null}
        </View>
      </Press>
      <Press
        testID="open-profile"
        accessibilityLabel={`${t.home.openProfile}، ${character.displayName}`}
        onPress={() => router.push('/profile')}
        style={round}
      >
        <Face player={character} size={41} />
      </Press>
    </View>
  );
}

const FEATURED: Partial<Readonly<Record<ModuleId, { back: string; subtitle: string }>>> = {
  city_market: { back: colors.featuredBlue, subtitle: t.home.featured.market },
  real_estate: { back: colors.featuredGreen, subtitle: t.home.featured.estate },
  aviation: { back: colors.featuredGray, subtitle: t.home.featured.aviation },
};

function Featured({ ids }: { readonly ids: readonly ModuleId[] }) {
  const open = useOpenModule();
  const { scale } = useLayout();
  return (
    <View style={styles.featured}>
      {ids.map((id) => {
        const { name } = moduleOf(id);
        const look = FEATURED[id];
        return (
          <Press
            key={id}
            testID={`featured-${id}`}
            accessibilityLabel={`${name}، ${look?.subtitle ?? ''}`}
            onPress={() => open(id)}
            style={[styles.featuredCard, { minHeight: 137 * scale, backgroundColor: look?.back }]}
          >
            <AppGlyph id={id} size={63 * scale} />
            <Txt
              w="bold"
              c="inkStrong"
              center
              maxFontSizeMultiplier={1.4}
              style={{
                fontSize: Math.max(13, 15.5 * Math.min(1.1, scale)),
                lineHeight: 24,
                marginTop: 7,
              }}
            >
              {name}
            </Txt>
            <Txt c="inkSoft" center maxFontSizeMultiplier={1.4} style={styles.featuredText}>
              {look?.subtitle}
            </Txt>
          </Press>
        );
      })}
    </View>
  );
}

/** لاعب جديد: أول خطوة واضحة لأول دخل. تختفي بعد إنجازها. */
function NextStep({ home }: { readonly home: HomeDto }) {
  const router = useRouter();
  const { task } = home;
  if (task === null || task.status === 'completed') return null;
  return (
    <Press
      testID="next-step"
      onPress={() => router.push({ pathname: '/tasks/[id]', params: { id: task.id } })}
      style={styles.next}
    >
      <View style={styles.nextRow}>
        <Image
          source={appIcons.tasks}
          style={styles.nextIcon}
          accessible={false}
          fadeDuration={0}
        />
        <View style={styles.nextText}>
          <Txt w="bold" c="inkStrong" style={styles.nextTitle}>
            {t.home.nextStep}
          </Txt>
          <Txt v="label" c="inkSoft">
            {t.home.nextStepBody(money(task.rewardMinor, task.currency))}
          </Txt>
          <Txt v="label" w="bold" c="greenLink">
            {task.status === 'accepted' ? t.tasks.continue : t.home.nextStepAction}
          </Txt>
        </View>
        <Icon name="forward" size={20} color={colors.greenLink} />
      </View>
    </Press>
  );
}

function Apps({ home }: { readonly home: HomeDto }) {
  const router = useRouter();
  const open = useOpenModule();
  const { margin } = useLayout();
  const { apps, other } = home.phone.layout;
  const badges: Partial<Record<ModuleId, number>> = {
    notifications: home.unreadNotifications,
    messages: home.unreadMessages,
  };

  const paused = new Set(home.paused.flatMap(({ modules }) => modules));

  const grid = (ids: readonly ModuleId[]) => (
    <View style={styles.grid}>
      {ids.map((id) => (
        <AppTile
          key={id}
          id={id}
          badge={badges[id] ?? 0}
          paused={paused.has(id)}
          onPress={() => open(id)}
        />
      ))}
    </View>
  );

  return (
    <View style={styles.apps}>
      <View style={[styles.sectionHead, { paddingHorizontal: margin + 1 }]}>
        <SectionTitle title={t.home.apps} count={apps.length} />
        <Press
          testID="open-arrange"
          accessibilityLabel={t.arrange.title}
          onPress={() => router.push('/arrange')}
        >
          <View style={styles.arrange}>
            <Icon name="grid" size={18} color={colors.greenDarker} />
            <Txt v="label" w="bold" c="greenDarker" maxFontSizeMultiplier={1.4}>
              {t.home.arrange}
            </Txt>
          </View>
        </Press>
      </View>
      {grid(apps)}
      {other.length === 0 ? null : (
        <>
          <View style={[styles.divider, { marginHorizontal: margin + 1 }]} />
          <View style={[styles.sectionHead, { paddingHorizontal: margin + 1 }]}>
            <SectionTitle title={t.home.other} count={other.length} />
          </View>
          {grid(other)}
        </>
      )}
    </View>
  );
}

function SectionTitle({ title, count }: { readonly title: string; readonly count: number }) {
  return (
    <View
      accessible
      accessibilityRole="header"
      accessibilityLabel={`${title}، ${t.home.count(count)}`}
      style={styles.titleRow}
    >
      <Txt v="heading" w="bold" c="inkStrong">
        {title}
      </Txt>
      <View style={styles.count}>
        <Txt v="label" w="bold" c="greenDarker" allowFontScaling={false}>
          {count}
        </Txt>
      </View>
    </View>
  );
}

function YourDay({ home }: { readonly home: HomeDto }) {
  const router = useRouter();
  const now = useServerNow();
  const { nextSalary, task } = home;
  const taskLine =
    task === null || task.status === 'completed'
      ? t.home.taskNone
      : task.status === 'accepted'
        ? t.home.taskAccepted
        : t.home.taskOpen(money(task.rewardMinor, task.currency));
  return (
    <>
      <Txt v="heading" w="bold" c="inkStrong" accessibilityRole="header">
        {t.home.yourDay}
      </Txt>
      <Card>
        {nextSalary === null ? null : (
          <NavRow
            icon="briefcase"
            title={t.home.salary}
            subtitle={t.home.salaryAt(until(nextSalary.at, now))}
            onPress={() => router.push('/bank/salary')}
          />
        )}
        {home.world.kind === 'demo' && task === null ? null : (
          <NavRow
            icon="tasks"
            title={t.home.tasks}
            subtitle={taskLine}
            onPress={() => router.push('/tasks')}
          />
        )}
        {home.world.kind === 'demo' ? null : (
          <NavRow
            testID="open-start"
            icon="star"
            title={t.home.startPoint}
            subtitle={t.home.startPointBody}
            onPress={() => {
              if (!home.phone.welcomeDone) void changePhone({ welcomeDone: true });
              router.push('/start');
            }}
          />
        )}
        <NavRow
          testID="open-all-apps"
          icon="grid"
          title={t.home.allApps}
          onPress={() => router.push('/apps')}
          last
        />
      </Card>
    </>
  );
}

const styles = StyleSheet.create({
  flush: { paddingHorizontal: 0 },
  stack: { gap: space.lg, paddingTop: space.sm },
  grow: { flex: 1 },
  header: {
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  headerNarrow: { gap: 2 },
  logo: { paddingVertical: 4 },
  demo: {
    borderRadius: 8,
    backgroundColor: colors.warningSoft,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  city: { flexShrink: 1, paddingHorizontal: 4 },
  cityRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  cityName: { fontSize: 15.5, flexShrink: 1 },
  round: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  roundNarrow: { width: 44 },
  bell: {
    width: 41,
    height: 41,
    borderRadius: 21,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: {
    position: 'absolute',
    top: 8,
    start: 9,
    width: 9,
    height: 9,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: colors.surface,
    backgroundColor: colors.gold,
  },
  featured: { flexDirection: 'row', gap: 10 },
  featuredCard: {
    flex: 1,
    borderRadius: 19,
    alignItems: 'center',
    paddingHorizontal: 6,
    paddingTop: 13,
    paddingBottom: 12,
  },
  featuredText: { fontSize: 13.5, lineHeight: 20 },
  next: {
    borderRadius: radius.tile,
    borderWidth: 1.5,
    borderColor: '#CBE3D4',
    backgroundColor: colors.mint,
    paddingHorizontal: 15,
    paddingVertical: 13,
  },
  nextRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  nextIcon: { width: 56, height: 56 },
  nextText: { flex: 1, gap: 1 },
  nextTitle: { fontSize: 17 },
  apps: { paddingTop: space.xl },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
    marginBottom: 11,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  count: {
    minWidth: 28,
    height: 26,
    borderRadius: 9,
    paddingHorizontal: 7,
    backgroundColor: colors.mintPill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  arrange: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 33,
    borderRadius: 17,
    paddingHorizontal: 13,
    backgroundColor: colors.mintPill,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: GRID_MARGIN },
  divider: { height: 1, backgroundColor: colors.lineWarm, marginTop: 2, marginBottom: 8 },
  day: { paddingTop: space.sm },
});
