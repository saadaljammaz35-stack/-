import type { CurrencyCode } from '@sumu/economy';
import { colors } from '@sumu/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, G, Path } from 'react-native-svg';
import { money, percent, spokenMoney } from '../lib/format.ts';
import { t } from '../strings/index.ts';
import { useLayout } from '../ui/layout.ts';
import { Press } from '../ui/Press.tsx';
import { Txt } from '../ui/Txt.tsx';

/**
 * ترتيب ثابت مفحوص لعمى الألوان وللتباين على الأبيض (design/DESIGN.md). اللون يتبع الشيء
 * نفسه لا ترتيبه، وما نولّد لوناً سابعاً: الباقي ينطوي في «أخرى».
 */
export const SERIES = ['#0B7A5E', '#C08327', '#3B78C2', '#B5485F', '#7A5CC0', '#5E9A2E'] as const;
const REST = '#8A9995';
const HEIGHT = 132;

export interface Bucket {
  readonly startsAt: string;
  readonly label: string;
  readonly inMinor: string;
  readonly outMinor: string;
}

/** أعمدة الداخل والخارج لكل فترة على محور واحد. الأحدث يساراً مع اتجاه القراءة. */
export function FlowBars({
  buckets,
  currency,
  hidden,
  names = { in: t.manager.in, out: t.manager.out },
}: {
  readonly buckets: readonly Bucket[];
  readonly currency: CurrencyCode;
  readonly hidden: boolean;
  /** اسم السلسلتين، مثل المبيعات والتكاليف. */
  readonly names?: { readonly in: string; readonly out: string };
}) {
  const { width, margin } = useLayout();
  const [picked, setPicked] = useState<number | null>(null);
  const top = buckets.reduce((most, item) => {
    const high = Math.max(Number(item.inMinor), Number(item.outMinor));
    return Math.max(most, high);
  }, 1);
  const slot = (width - margin * 2 - 34) / buckets.length;
  const bar = Math.max(3, Math.min(24, (slot - 6) / 2));
  const every = Math.ceil(buckets.length / Math.max(3, Math.floor((width - margin * 2 - 34) / 46)));
  const chosen = picked === null ? undefined : buckets[picked];
  const shown = (minor: string) => (hidden ? t.common.hidden : money(minor, currency));
  return (
    <View style={styles.block}>
      <View style={styles.legend}>
        <Key color={SERIES[0]} text={names.in} />
        <Key color={SERIES[1]} text={names.out} />
      </View>
      <View style={styles.plot}>
        {[0, 0.5, 1].map((line) => (
          <View key={line} style={[styles.grid, { bottom: HEIGHT * line }]} />
        ))}
        <View style={styles.bars}>
          {buckets.map((item, index) => {
            const height = (minor: string) =>
              minor === '0' ? 0 : Math.max(3, (Number(minor) / top) * HEIGHT);
            return (
              <Press
                key={item.startsAt}
                testID={`bucket-${index}`}
                dim={0.8}
                accessibilityLabel={`${item.label}، ${names.in} ${
                  hidden ? t.common.hiddenSpoken : spokenMoney(item.inMinor, currency)
                }، ${names.out} ${
                  hidden ? t.common.hiddenSpoken : spokenMoney(item.outMinor, currency)
                }`}
                accessibilityState={{ selected: picked === index }}
                onPress={() => setPicked(picked === index ? null : index)}
                style={[styles.slot, picked === index && styles.picked]}
              >
                <View style={styles.pair}>
                  <View
                    style={[
                      styles.bar,
                      { width: bar, height: height(item.inMinor), backgroundColor: SERIES[0] },
                    ]}
                  />
                  <View
                    style={[
                      styles.bar,
                      { width: bar, height: height(item.outMinor), backgroundColor: SERIES[1] },
                    ]}
                  />
                </View>
              </Press>
            );
          })}
        </View>
      </View>
      <View style={styles.labels}>
        {buckets.map((item, index) => (
          <View key={item.startsAt} style={styles.slotLabel}>
            {index % every === 0 ? (
              <Txt
                v="caption"
                c="inkSoft"
                center
                allowFontScaling={false}
                numberOfLines={1}
                style={styles.label}
              >
                {item.label}
              </Txt>
            ) : null}
          </View>
        ))}
      </View>
      <Txt v="label" c="inkSoft" accessibilityLiveRegion="polite">
        {chosen === undefined
          ? t.manager.chartHint
          : `${chosen.label}: ${names.in} ${shown(chosen.inMinor)}، ${names.out} ${shown(chosen.outMinor)}`}
      </Txt>
    </View>
  );
}

function Key({ color, text }: { readonly color: string; readonly text: string }) {
  return (
    <View style={styles.key}>
      <View style={[styles.swatch, { backgroundColor: color }]} />
      <Txt v="label" c="ink">
        {text}
      </Txt>
    </View>
  );
}

export interface Slice {
  readonly id: string;
  readonly label: string;
  readonly minor: string;
  readonly note?: string;
}

const SIZE = 148;
const THICK = 22;
const RADIUS = (SIZE - THICK) / 2;
const ROUND = 2 * Math.PI * RADIUS;
/** فاصل بلون السطح بين الشرائح. */
const GAP = 2;

/** حلقة النسب ومعها القائمة نفسها بالأرقام، فاللون ما هو الدليل الوحيد. */
export function Ring({
  slices,
  currency,
  hidden,
  label,
  values = true,
}: {
  readonly slices: readonly Slice[];
  readonly currency: CurrencyCode;
  readonly hidden: boolean;
  readonly label: string;
  /** false = نسب فقط، والمبالغ مكتوبة في مكان ثاني. */
  readonly values?: boolean;
}) {
  const sorted = slices.filter(({ minor }) => BigInt(minor) > 0n);
  const main = sorted.slice(0, sorted.length > SERIES.length ? SERIES.length - 1 : SERIES.length);
  const rest = sorted.slice(main.length);
  const folded: readonly (Slice & { color: string })[] = [
    ...main.map((slice, index) => ({ ...slice, color: SERIES[index] ?? REST })),
    ...(rest.length === 0
      ? []
      : [
          {
            id: 'rest',
            label: t.statement.categories.other,
            minor: rest.reduce((sum, { minor }) => sum + BigInt(minor), 0n).toString(),
            color: REST,
          },
        ]),
  ];
  const total = folded.reduce((sum, { minor }) => sum + Number(minor), 0);
  let start = 0;
  return (
    <View style={styles.ringRow}>
      <View accessible accessibilityRole="image" accessibilityLabel={label}>
        <Svg width={SIZE} height={SIZE} aria-hidden>
          <G rotation={-90} origin={`${SIZE / 2}, ${SIZE / 2}`}>
            {folded.map((slice) => {
              const share = (Number(slice.minor) / total) * ROUND;
              const from = start;
              start += share;
              const gap = folded.length === 1 ? 0 : GAP;
              return (
                <Circle
                  key={slice.id}
                  cx={SIZE / 2}
                  cy={SIZE / 2}
                  r={RADIUS}
                  fill="none"
                  stroke={slice.color}
                  strokeWidth={THICK}
                  strokeDasharray={`${Math.max(1, share - gap)} ${ROUND}`}
                  strokeDashoffset={-from}
                />
              );
            })}
          </G>
        </Svg>
      </View>
      <View style={styles.ringList}>
        {folded.map((slice) => (
          <View
            key={slice.id}
            accessible
            accessibilityLabel={[
              slice.label,
              percent((Number(slice.minor) / total) * 1_000_000),
              ...(values
                ? [hidden ? t.common.hiddenSpoken : spokenMoney(slice.minor, currency)]
                : []),
            ].join('، ')}
            style={styles.ringItem}
          >
            <View style={[styles.swatch, styles.swatchTop, { backgroundColor: slice.color }]} />
            <View style={styles.ringText}>
              <Txt v="label" w="semibold" c="inkStrong">
                {`${slice.label} ${percent((Number(slice.minor) / total) * 1_000_000)}`}
              </Txt>
              {values ? (
                <Txt v="label" c="inkSoft">
                  {hidden ? t.common.hidden : money(slice.minor, currency)}
                </Txt>
              ) : null}
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

/** خط سعر من نقاط حقيقية. نقطة واحدة ما تكفي لخط، والشاشة تقولها بالنص. */
export function PriceLine({
  points,
  width,
  height = 120,
  label,
}: {
  readonly points: readonly number[];
  readonly width: number;
  readonly height?: number;
  readonly label: string;
}) {
  const low = Math.min(...points);
  const high = Math.max(...points);
  const span = high - low || 1;
  const step = width / Math.max(1, points.length - 1);
  const y = (value: number) => 6 + (1 - (value - low) / span) * (height - 12);
  // الزمن يمشي مع القراءة: الأقدم يميناً والأحدث يساراً.
  const d = points
    .map((value, index) => `${index === 0 ? 'M' : 'L'}${width - index * step} ${y(value)}`)
    .join('');
  const last = points.at(-1) ?? low;
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={label}>
      <Svg width={width} height={height} aria-hidden>
        <Path d={d} fill="none" stroke={SERIES[0]} strokeWidth={2} strokeLinejoin="round" />
        <Circle
          cx={5}
          cy={y(last)}
          r={4.5}
          fill={SERIES[0]}
          stroke={colors.surface}
          strokeWidth={2}
        />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: 8 },
  legend: { flexDirection: 'row', gap: 16 },
  key: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 12, height: 12, borderRadius: 4 },
  swatchTop: { marginTop: 6 },
  plot: { height: HEIGHT + 4, justifyContent: 'flex-end' },
  grid: { position: 'absolute', start: 0, end: 0, height: 1, backgroundColor: colors.lineWarm },
  bars: { flexDirection: 'row', height: HEIGHT + 4 },
  slot: { flex: 1, minHeight: 0, justifyContent: 'flex-end', borderRadius: 6 },
  picked: { backgroundColor: colors.mint },
  pair: { flexDirection: 'row', justifyContent: 'center', alignItems: 'flex-end', gap: 2 },
  bar: { borderTopStartRadius: 4, borderTopEndRadius: 4 },
  labels: { flexDirection: 'row' },
  slotLabel: { flex: 1, alignItems: 'center', overflow: 'visible' },
  label: { width: 52, textAlign: 'center' },
  ringRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 16 },
  ringList: { flex: 1, minWidth: 150, gap: 8 },
  ringItem: { flexDirection: 'row', gap: 8 },
  ringText: { flex: 1 },
});
