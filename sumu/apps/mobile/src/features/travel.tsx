import type { HomeDto, TripDto } from '@sumu/contracts';
import { CITY_ZONES, civilAt, isCityId } from '@sumu/economy';
import { colors, space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { Image, StyleSheet, View } from 'react-native';
import { useServerNow } from '../lib/clock.ts';
import { clock, countdown } from '../lib/format.ts';
import { t } from '../strings/index.ts';
import { cityPictures } from '../theme/art.ts';
import { Icon } from '../ui/Icon.tsx';
import { Inset } from '../ui/inset.ts';
import { useLayout } from '../ui/layout.ts';
import { Press } from '../ui/Press.tsx';
import { Tag } from '../ui/Tag.tsx';
import { Txt } from '../ui/Txt.tsx';

export const TRAVEL_TOUCH = ['balance', 'travel', 'garage', 'government'] as const;

export const TRIP_ICON = { flight: 'plane', train: 'layers', bus: 'truck', car: 'car' } as const;

export const zoneOf = (cityId: string): string =>
  isCityId(cityId) ? CITY_ZONES[cityId] : CITY_ZONES.riyadh;

/** وقت المدينة نفسها، لا وقت الجوال. */
export const cityClock = (iso: string, cityId: string): string =>
  clock(civilAt(new Date(iso), zoneOf(cityId)));

const SKY: Readonly<Record<string, string>> = {
  riyadh: '#F8EEDC',
  jeddah: '#E1F1F4',
  dammam: '#E3EEF7',
  dubai: '#FBEBDD',
  london: '#E9EDF0',
};

/** أفق المدينة. زخرفة، والاسم مكتوب بجنبه. */
export function CityPicture({
  id,
  width,
  height,
  round = 16,
}: {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly round?: number;
}) {
  return (
    <View
      aria-hidden
      style={{
        width,
        height,
        borderRadius: round,
        overflow: 'hidden',
        justifyContent: 'flex-end',
        backgroundColor: SKY[id] ?? colors.mintPill,
      }}
    >
      {cityPictures[id] === undefined ? null : (
        <Image
          source={cityPictures[id]}
          style={{ width, height }}
          resizeMode="cover"
          accessible={false}
          fadeDuration={0}
        />
      )}
    </View>
  );
}

/** حالة الرحلة الآن: قبل الإقلاع، أو في الجو بنسبة ما قطعته، أو وصلت. */
export function progressOf(trip: TripDto, now: Date) {
  const start = new Date(trip.departsAt).getTime();
  const end = new Date(trip.arrivesAt).getTime();
  if (trip.status !== 'booked') return { phase: trip.status, share: 1 } as const;
  if (now.getTime() < start) return { phase: 'waiting', share: 0 } as const;
  if (now.getTime() >= end) return { phase: 'landing', share: 1 } as const;
  return { phase: 'moving', share: (now.getTime() - start) / (end - start) } as const;
}

export function useTripText(trip: TripDto) {
  const now = useServerNow(1_000);
  const state = progressOf(trip, now);
  const text =
    state.phase === 'waiting'
      ? {
          label: trip.mode === 'flight' ? t.travel.boarding : t.travel.leaving,
          value: countdown(trip.departsAt, now),
        }
      : state.phase === 'moving'
        ? { label: t.travel.flying, value: countdown(trip.arrivesAt, now) }
        : state.phase === 'landing'
          ? { label: t.travel.landing, value: '' }
          : { label: t.travel.status[trip.status], value: '' };
  return { ...state, ...text };
}

/** تذكرة خضراء بعدّاد حي: من وإلى، والوقت بتوقيت كل مدينة، والتقدم. */
export function TripPass({
  trip,
  onPress,
}: {
  readonly trip: TripDto;
  readonly onPress?: () => void;
}) {
  const { width, margin, cramped } = useLayout();
  const inner = width - margin * 2 - 36;
  const { label, value, share, phase } = useTripText(trip);
  const body = (
    <Inset value={36}>
      <View style={styles.head}>
        <Txt v="label" w="medium" style={styles.soft}>
          {trip.mode === 'flight' ? `${trip.carrier}، ${trip.flightNo}` : t.travel.modes[trip.mode]}
        </Txt>
        <Tag text={t.travel.cabins[trip.cabin]} tone="dark" />
      </View>
      <View style={[styles.ends, cramped && styles.stacked]}>
        <End name={trip.from.name} time={cityClock(trip.departsAt, trip.from.id)} />
        <Icon name={TRIP_ICON[trip.mode]} size={28} color={colors.goldBright} />
        <End name={trip.to.name} time={cityClock(trip.arrivesAt, trip.to.id)} end />
      </View>
      {phase === 'cancelled' ? null : (
        <View style={[styles.track, { width: inner }]}>
          <View style={[styles.fill, { width: Math.max(6, inner * share) }]} />
        </View>
      )}
      <View style={styles.head}>
        <Txt v="label" w="medium" style={styles.soft}>
          {label}
        </Txt>
        {value === '' ? null : (
          <Txt w="bold" latin style={styles.timer} testID="trip-countdown">
            {value}
          </Txt>
        )}
      </View>
    </Inset>
  );
  if (onPress === undefined) return <View style={styles.pass}>{body}</View>;
  return (
    <Press
      testID={`trip-${trip.reference}`}
      onPress={onPress}
      accessibilityLabel={`${trip.from.name}، ${trip.to.name}، ${label} ${value}`}
      style={styles.pass}
    >
      {body}
    </Press>
  );
}

/** رحلتك القائمة على الرئيسية بعدّادها، وتفتح التذكرة. */
export function TripNow({ trip }: { readonly trip: NonNullable<HomeDto['trip']> }) {
  const router = useRouter();
  const now = useServerNow(1_000);
  const moving = now.getTime() >= new Date(trip.departsAt).getTime();
  const landed = now.getTime() >= new Date(trip.arrivesAt).getTime();
  const flight = trip.mode === 'flight';
  const label = landed
    ? t.travel.landing
    : moving
      ? t.travel.flying
      : flight
        ? t.travel.boarding
        : t.travel.leaving;
  const left = landed ? '' : countdown(moving ? trip.arrivesAt : trip.departsAt, now);
  return (
    <Press
      testID="home-trip"
      accessibilityLabel={`${t.travel.to(trip.to)}، ${label} ${left}`}
      onPress={() => router.push({ pathname: '/travel/trip/[id]', params: { id: trip.id } })}
      style={styles.now}
    >
      <View style={styles.nowRow}>
        <Icon name={flight ? 'plane' : 'car'} size={24} color={colors.goldBright} />
        <View style={styles.nowText}>
          <Txt w="bold" style={styles.city}>
            {t.travel.to(trip.to)}
          </Txt>
          <Txt v="label" style={styles.soft}>
            {label}
          </Txt>
        </View>
        <Txt w="bold" latin style={styles.timer}>
          {left}
        </Txt>
      </View>
    </Press>
  );
}

const End = ({
  name,
  time,
  end = false,
}: {
  readonly name: string;
  readonly time: string;
  readonly end?: boolean;
}) => (
  <View style={[styles.end, end && styles.endSide]}>
    <Txt v="title" w="bold" style={styles.city}>
      {name}
    </Txt>
    <Txt v="label" style={styles.soft}>
      {time}
    </Txt>
  </View>
);

const styles = StyleSheet.create({
  pass: {
    borderRadius: 24,
    backgroundColor: colors.greenDeep,
    paddingHorizontal: 18,
    paddingVertical: 15,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  ends: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
    paddingVertical: 10,
  },
  stacked: { flexDirection: 'column', alignItems: 'flex-start' },
  end: { flexShrink: 1 },
  endSide: { alignItems: 'flex-end' },
  city: { color: colors.offWhite },
  soft: { color: 'rgba(253, 248, 242, 0.86)' },
  timer: { color: colors.goldBright, fontSize: 21, lineHeight: 31 },
  track: {
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(253, 248, 242, 0.2)',
    marginBottom: 9,
  },
  fill: { height: 6, borderRadius: 3, backgroundColor: colors.goldBright },
  now: {
    borderRadius: 19,
    backgroundColor: colors.greenDeep,
    paddingHorizontal: 15,
    paddingVertical: 11,
  },
  nowRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  nowText: { flex: 1 },
});
