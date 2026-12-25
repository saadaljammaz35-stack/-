import type { HomeDto, HomeWidget } from '@sumu/contracts';
import { colors, type IconName, radius, space } from '@sumu/ui';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { api } from '../lib/api.ts';
import { useServerNow } from '../lib/clock.ts';
import { amount, money, when } from '../lib/format.ts';
import { useRead } from '../lib/queries.ts';
import { t } from '../strings/index.ts';
import { Icon } from '../ui/Icon.tsx';
import { Press } from '../ui/Press.tsx';
import { Skeleton } from '../ui/States.tsx';
import { Txt } from '../ui/Txt.tsx';
import { ContestNow } from './contests.tsx';
import { IncomeNow } from './IncomeNow.tsx';
import { TripNow } from './travel.tsx';

export const WIDGET_ICON: Readonly<Record<HomeWidget, IconName>> = {
  trip: 'plane',
  contest: 'trophy',
  income: 'coins',
  stocks: 'chart',
  news: 'megaphone',
};

/** بطاقات الرئيسية بالترتيب اللي اختاره اللاعب. البطاقة اللي ما عندها شي تقوله ما تاخذ مكان. */
export function HomeWidgets({
  home,
  hidden,
}: {
  readonly home: HomeDto;
  readonly hidden: boolean;
}) {
  // عالم العرض معزول: لا دخل يتحرك فيه ولا سوق.
  const demo = home.world.kind === 'demo';
  return home.phone.widgets.map((id) => {
    switch (id) {
      case 'trip':
        return home.trip === null ? null : <TripNow key={id} trip={home.trip} />;
      case 'contest':
        return home.contest === null ? null : <ContestNow key={id} contest={home.contest} />;
      case 'income':
        return demo ? null : <IncomeNow key={id} home={home} hidden={hidden} />;
      case 'stocks':
        return demo ? null : <StocksNow key={id} hidden={hidden} />;
      case 'news':
        return demo ? null : <NewsNow key={id} />;
    }
  });
}

function StocksNow({ hidden }: { readonly hidden: boolean }) {
  const router = useRouter();
  const { data } = useRead('portfolio', { query: {} });
  if (data === undefined) return <Skeleton height={78} round={radius.tile} />;
  const empty = data.items.length === 0;
  const today = BigInt(data.todayMinor);
  const value = hidden ? t.common.hidden : money(data.valueMinor, 'SAR');
  return (
    <Press
      testID="widget-stocks"
      accessibilityLabel={`${t.widget.stocks}، ${empty ? t.widget.noStocks : value}`}
      onPress={() => router.push(empty ? '/stocks' : '/stocks/portfolio')}
      style={styles.card}
    >
      <View style={styles.row}>
        <View style={styles.disc}>
          <Icon name="chart" size={22} color={colors.greenDarker} />
        </View>
        <View style={styles.text}>
          <Txt v="label" w="semibold" c="inkSoft">
            {t.widget.stocks}
          </Txt>
          <Txt w="bold" c="inkStrong">
            {empty ? t.widget.noStocks : value}
          </Txt>
        </View>
        {empty || hidden || today === 0n ? (
          <Icon name="forward" size={20} color={colors.greenLink} />
        ) : (
          <Txt v="label" w="bold" c={today > 0n ? 'positive' : 'danger'}>
            {t.widget.today(amount(data.todayMinor, 'SAR', { sign: 'always', decimals: 'auto' }))}
          </Txt>
        )}
      </View>
    </Press>
  );
}

function NewsNow() {
  const router = useRouter();
  const now = useServerNow();
  const { data } = useQuery({
    queryKey: ['news', 'home'],
    staleTime: 60_000,
    queryFn: ({ signal }) => api('news', { query: {} }, { signal }),
  });
  if (data === undefined) return <Skeleton height={112} round={radius.tile} />;
  const items = data.items.slice(0, 2);
  return (
    <View testID="widget-news" style={styles.news}>
      <Press
        testID="widget-news-all"
        accessibilityLabel={t.widget.allNews}
        onPress={() => router.push('/news')}
        style={styles.newsHead}
      >
        <View style={styles.row}>
          <Icon name="megaphone" size={19} color={colors.greenLink} />
          <Txt v="label" w="semibold" c="inkSoft" style={styles.text}>
            {t.widget.news}
          </Txt>
          <Icon name="forward" size={18} color={colors.greenLink} />
        </View>
      </Press>
      {items.length === 0 ? (
        <Txt c="inkSoft" style={styles.item}>
          {t.widget.noNews}
        </Txt>
      ) : null}
      {items.map((item) => (
        <Press
          key={item.id}
          testID="widget-news-item"
          accessibilityLabel={item.title}
          onPress={() => router.push({ pathname: '/news', params: { id: item.id } })}
          style={styles.item}
        >
          <Txt w="semibold" c="inkStrong" numberOfLines={2}>
            {item.title}
          </Txt>
          <Txt v="caption" c="inkSoft">
            {`${item.topicName}، ${when(item.happenedAt, now)}`}
          </Txt>
        </Press>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.tile,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  disc: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.mintCircle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { flex: 1 },
  news: {
    borderRadius: radius.tile,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    paddingBottom: space.sm,
  },
  newsHead: { paddingHorizontal: 14 },
  item: { paddingHorizontal: 14, paddingVertical: 6 },
});
