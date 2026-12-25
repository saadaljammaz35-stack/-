import type {
  ContestCardDto,
  ContestResultDto,
  DealDto,
  HomeDto,
  RoundReviewDto,
} from '@sumu/contracts';
import { type CurrencyCode, civilAt, RIYADH } from '@sumu/economy';
import { colors } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { api } from '../lib/api.ts';
import { useServerNow } from '../lib/clock.ts';
import { bps, clock, countdown, deviceClock, money } from '../lib/format.ts';
import { isPast } from '../lib/time-left.ts';
import { t } from '../strings/index.ts';
import { Face } from '../ui/Face.tsx';
import { Icon } from '../ui/Icon.tsx';
import { Item } from '../ui/Item.tsx';
import { useLayout } from '../ui/layout.ts';
import { Press } from '../ui/Press.tsx';
import { Card, Detail } from '../ui/Rows.tsx';
import { Tag, Tags, type TagTone } from '../ui/Tag.tsx';
import { Txt } from '../ui/Txt.tsx';
import { GoodPicture } from './pictures.tsx';
import { useAct } from './useAct.ts';

export const CONTEST_TOUCH = ['contest', 'notification'] as const;

export const CONTEST_TONE: Readonly<Record<ContestCardDto['status'], TagTone>> = {
  soon: 'gray',
  open: 'mint',
  live: 'gold',
  counting: 'gold',
  paying: 'gold',
  final: 'gray',
  cancelled: 'red',
};

/** تدريب «صفقة الليلة»: يكمل الشغّال أو يفتح واحد جديد، ثم يدخل جولاته. */
export function usePractice(): {
  readonly busy: boolean;
  readonly practise: (current: ContestCardDto | null) => Promise<void>;
} {
  const router = useRouter();
  const act = useAct();
  const practise = async (current: ContestCardDto | null) => {
    const contest =
      current !== null && current.status === 'live'
        ? current
        : await act.run(
            'contest:practice',
            (options) => api('startPractice', { body: {} }, options),
            { touch: ['contest'] },
          );
    if (contest !== undefined) {
      router.push({ pathname: '/contests/play/[id]', params: { id: contest.id } });
    }
  };
  return { busy: act.busy !== null, practise };
}

/** أهم موعد جاي للفعالية: فتح التسجيل، ثم البداية، ثم النهاية. */
export function nextMoment(
  contest: ContestCardDto,
  now: Date,
): { label: string; at: string } | null {
  if (contest.status === 'final' || contest.status === 'cancelled') return null;
  if (!isPast(contest.registerAt, now)) {
    return { label: t.contests.registerIn, at: contest.registerAt };
  }
  if (!isPast(contest.startsAt, now)) return { label: t.contests.startsIn, at: contest.startsAt };
  if (!isPast(contest.endsAt, now)) return { label: t.contests.endsIn, at: contest.endsAt };
  return null;
}

/** «9:00 م بتوقيت الرياض»، ومعها توقيت الجوال إذا كان مختلف. */
export function contestClock(iso: string): string {
  const riyadh = clock(civilAt(new Date(iso), RIYADH));
  const device = deviceClock(iso);
  return riyadh === device
    ? `${riyadh} ${t.contests.riyadhTime}`
    : `${riyadh} ${t.contests.riyadhTime}، ${t.contests.yourTime(device)}`;
}

/** بطاقة الفعالية في الرئيسية: عد تنازلي قبلها، وباب الجولات وقتها. */
export function ContestNow({ contest }: { readonly contest: NonNullable<HomeDto['contest']> }) {
  const router = useRouter();
  const now = useServerNow(1_000);
  const { narrow, cramped } = useLayout();
  const live = isPast(contest.startsAt, now);
  if (isPast(contest.endsAt, now)) return null;
  const time = countdown(live ? contest.endsAt : contest.startsAt, now);
  const label = live ? t.contests.endsIn : t.contests.startsIn;
  // العداد ينزل تحت الجوائز بالشاشات الضيقة، لأن جائزة السنة رقمها طويل.
  const below = narrow || cramped;
  const timer = (
    <View style={below ? styles.nowBelow : styles.nowSide}>
      <Txt v="caption" c="inkSoft">
        {label}
      </Txt>
      <Txt w="bold" c="inkStrong" style={styles.nowClock} maxFontSizeMultiplier={1.4}>
        {time}
      </Txt>
    </View>
  );
  return (
    <Press
      testID="contest-now"
      onPress={() => router.push({ pathname: '/contests/[id]', params: { id: contest.id } })}
      accessibilityLabel={`${contest.name}، ${label} ${time}`}
      style={styles.now}
    >
      <View style={styles.nowRow}>
        <View style={styles.cup}>
          <Icon name="trophy" size={25} color="#8A5A0E" weight={1.9} />
        </View>
        <View style={styles.nowText}>
          <Txt w="bold" c="inkStrong">
            {contest.name}
          </Txt>
          <Txt v="label" c="inkSoft">
            {`${t.contests.pool} ${money(contest.poolMinor, contest.currency)}`}
          </Txt>
          {below ? timer : null}
          {contest.joined ? (
            <Tags>
              <Tag text={t.contests.joined} icon="check" />
            </Tags>
          ) : null}
        </View>
        {below ? null : timer}
      </View>
    </Press>
  );
}

/** عرض واحد بأرقامه الأربعة. الصافي ما يبان إلا بعد ما تقفل الجولة. */
export function DealCard({
  deal,
  currency,
  state,
  net,
  onPress,
  disabled = false,
}: {
  readonly deal: DealDto;
  readonly currency: CurrencyCode;
  readonly state: 'idle' | 'chosen' | 'best' | 'dim';
  readonly net?: string;
  readonly onPress?: () => void;
  readonly disabled?: boolean;
}) {
  const show = (minor: string) => money(minor, currency);
  const facts = [
    [t.contests.buy, show(deal.buyMinor)],
    [t.contests.ship, show(deal.shipMinor)],
    [t.contests.sale, show(deal.saleMinor)],
    [t.contests.spoil, deal.spoilBps === 0 ? t.contests.noSpoil : bps(deal.spoilBps)],
  ] as const;
  const chosen = state === 'chosen';
  const body = (
    <>
      <View style={styles.dealHead}>
        <GoodPicture id={deal.goodId} size={42} />
        <View style={styles.nowText}>
          <Txt w="bold" c="inkStrong">
            {deal.name}
          </Txt>
          <Txt v="caption" c="inkSoft">
            {t.contests.units(deal.units)}
          </Txt>
        </View>
        {chosen ? (
          <View style={styles.mark}>
            <Icon name="check" size={15} color={colors.surface} weight={3} />
          </View>
        ) : state === 'best' ? (
          <Tag text={t.contests.best} tone="gold" icon="star" />
        ) : null}
      </View>
      <View style={styles.facts}>
        {facts.map(([label, value]) => (
          <View key={label} style={styles.fact}>
            <Txt v="caption" c="inkSoft">
              {label}
            </Txt>
            <Txt v="label" w="semibold" c="inkStrong">
              {value}
            </Txt>
          </View>
        ))}
      </View>
      {net === undefined ? null : (
        <View style={styles.net}>
          <Txt v="label" c="inkSoft">
            {t.contests.net}
          </Txt>
          <Txt w="bold" c={net.startsWith('-') ? 'danger' : 'greenDarker'}>
            {show(net)}
          </Txt>
        </View>
      )}
    </>
  );
  const style = [
    styles.deal,
    chosen && styles.chosen,
    state === 'best' && styles.best,
    state === 'dim' && styles.dim,
  ];
  if (onPress === undefined) return <View style={style}>{body}</View>;
  return (
    <Press
      testID={`deal-${deal.id}`}
      accessibilityRole="radio"
      accessibilityState={{ checked: chosen, selected: chosen, disabled }}
      accessibilityLabel={[deal.name, ...facts.map(([label, value]) => `${label} ${value}`)].join(
        '، ',
      )}
      disabled={disabled}
      onPress={onPress}
      style={style}
    >
      {body}
    </Press>
  );
}

/** شرح جولة تقفلت: صافي كل عرض، والأعلى، واختيار اللاعب، والفرق بينهم. */
export function ReviewCard({
  review,
  currency,
  title,
}: {
  readonly review: RoundReviewDto;
  readonly currency: CurrencyCode;
  readonly title?: string;
}) {
  const best = review.deals.find(({ id }) => id === review.bestId);
  const mine = review.deals.find(({ id }) => id === review.mineId);
  const gap =
    best === undefined || mine === undefined
      ? null
      : (BigInt(best.netMinor) - BigInt(mine.netMinor)).toString();
  const right = mine !== undefined && mine.id === review.bestId;
  return (
    <Card>
      <View style={styles.reviewHead}>
        <Txt w="bold" c="inkStrong" style={styles.grow}>
          {title}
        </Txt>
        {review.mineId === null ? null : (
          <Tag
            text={right ? t.contests.gotIt : t.contests.lost(money(gap ?? '0', currency))}
            tone={right ? 'mint' : 'red'}
          />
        )}
      </View>
      {review.deals.map((deal, index) => (
        <Detail
          key={deal.id}
          label={deal.name}
          value={money(deal.netMinor, currency)}
          last={index === review.deals.length - 1}
        >
          <View style={styles.reviewRow}>
            <View style={styles.reviewTags}>
              {deal.id === review.bestId ? <Tag text={t.contests.best} tone="gold" /> : null}
              {deal.id === review.mineId ? <Tag text={t.contests.mine} tone="gray" /> : null}
              <Txt w="bold" c={deal.netMinor.startsWith('-') ? 'danger' : 'inkStrong'}>
                {money(deal.netMinor, currency)}
              </Txt>
            </View>
            <Txt v="caption" c="inkSoft">
              {`${money(deal.saleMinor, currency)} − ${money(deal.buyMinor, currency)} − ${money(deal.shipMinor, currency)}${
                deal.lossMinor === '0'
                  ? ''
                  : ` − ${money(deal.lossMinor, currency)} ${t.contests.waste}`
              }`}
            </Txt>
          </View>
        </Detail>
      ))}
    </Card>
  );
}

/** صف في ترتيب الفعالية: المركز واللاعب ومجموعه وجائزته. */
export function ResultRow({
  row,
  currency,
  last,
}: {
  readonly row: ContestResultDto;
  readonly currency: CurrencyCode;
  readonly last: boolean;
}) {
  const router = useRouter();
  const { player } = row;
  return (
    <Item
      testID={`result-${row.place}`}
      leading={
        <View style={styles.standing}>
          <Txt w="bold" c={row.place <= 3 ? 'warning' : 'inkSoft'} style={styles.place}>
            {row.place}
          </Txt>
          <Face player={player} size={40} />
        </View>
      }
      title={row.me ? `${player.displayName} (${t.contests.me})` : player.displayName}
      subtitle={`${t.contests.total} ${money(row.netMinor, currency)}`}
      minor={row.prizeMinor === '0' ? undefined : row.prizeMinor}
      currency={currency}
      onPress={() =>
        router.push({ pathname: '/community/player/[no]', params: { no: player.publicNo } })
      }
      last={last}
    />
  );
}

const styles = StyleSheet.create({
  standing: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  place: { minWidth: 24, textAlign: 'center' },
  now: {
    borderRadius: 18,
    borderWidth: 1.5,
    borderColor: '#EBD9B4',
    backgroundColor: '#FDF6E8',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  nowRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  cup: {
    width: 46,
    height: 46,
    borderRadius: 15,
    backgroundColor: '#FAEBCB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  nowText: { flex: 1, gap: 2 },
  nowSide: { alignItems: 'flex-end' },
  nowBelow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: 6 },
  nowClock: { fontSize: 20, lineHeight: 30 },
  deal: {
    borderRadius: 17,
    borderWidth: 1,
    borderColor: colors.fieldBorder,
    backgroundColor: colors.surface,
    padding: 13,
    gap: 10,
  },
  chosen: { borderWidth: 2, borderColor: colors.greenDarker, backgroundColor: '#EFF8F1' },
  best: { borderWidth: 2, borderColor: colors.gold, backgroundColor: '#FDF8EC' },
  dim: { opacity: 0.62 },
  dealHead: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  mark: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: colors.greenDarker,
    alignItems: 'center',
    justifyContent: 'center',
  },
  facts: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  fact: { flexGrow: 1, flexBasis: '40%', gap: 1 },
  net: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: colors.lineWarm,
    paddingTop: 8,
  },
  reviewHead: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    paddingTop: 13,
    paddingBottom: 4,
  },
  grow: { flexGrow: 1 },
  reviewRow: { alignItems: 'flex-end', gap: 2, flexShrink: 1 },
  reviewTags: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
});
