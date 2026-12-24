import type { StockDto, StockNewsDto, StockOrderDto } from '@sumu/contracts';
import type { CurrencyCode } from '@sumu/economy';
import { colors, space } from '@sumu/ui';
import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useServerNow } from '../lib/clock.ts';
import { ltr, money, when } from '../lib/format.ts';
import { t } from '../strings/index.ts';
import { Item } from '../ui/Item.tsx';
import { Press } from '../ui/Press.tsx';
import { Tag, Tags, type TagTone } from '../ui/Tag.tsx';
import { Txt } from '../ui/Txt.tsx';
import { Change } from './pictures.tsx';

export const STOCK_TOUCH = ['balance', 'stocks', 'company'] as const;

export const count = (value: string | number): string => ltr(Number(value).toLocaleString('en-US'));
export const signedMoney = (minor: string, currency: CurrencyCode): string =>
  minor.startsWith('-') || minor === '0'
    ? money(minor, currency)
    : ltr(`+${money(minor, currency)}`);

/** خط صغير من آخر الأسعار. زخرفة بجنب نسبة التغير المكتوبة. */
function Spark({ points, up }: { readonly points: readonly number[]; readonly up: boolean }) {
  if (points.length < 2) return null;
  const low = Math.min(...points);
  const span = Math.max(...points) - low || 1;
  const d = points
    .map((value, index) => {
      const x = 54 - (index / (points.length - 1)) * 54;
      return `${index === 0 ? 'M' : 'L'}${x} ${2 + (1 - (value - low) / span) * 20}`;
    })
    .join('');
  return (
    <Svg width={54} height={24} aria-hidden>
      <Path
        d={d}
        fill="none"
        stroke={up ? colors.positive : colors.danger}
        strokeWidth={1.8}
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function StockRow({
  stock,
  onPress,
  last,
}: {
  readonly stock: StockDto;
  readonly onPress: () => void;
  readonly last: boolean;
}) {
  const price = money(stock.lastMinor, stock.currency);
  return (
    <Press
      testID={`stock-${stock.code}`}
      onPress={onPress}
      accessibilityLabel={`${stock.name}، ${price}`}
      style={[styles.row, last && styles.last]}
    >
      <View style={styles.name}>
        <Txt w="bold" c="inkStrong" numberOfLines={1}>
          {stock.name}
        </Txt>
        <Txt v="label" c="inkSoft" numberOfLines={1}>
          {[
            stock.code,
            stock.status === 'halted' ? t.stocks.halted : stock.sector,
            ...(stock.playerOwned ? [t.stocks.playerOwned] : []),
          ].join('، ')}
        </Txt>
      </View>
      <Spark points={stock.spark} up={stock.changeBps >= 0} />
      <View style={styles.price}>
        <Txt w="bold" c="inkStrong">
          {price}
        </Txt>
        {stock.traded ? (
          <Change bps={stock.changeBps} />
        ) : (
          <Txt v="caption" c="inkSoft">
            {t.stocks.listingPrice}
          </Txt>
        )}
      </View>
    </Press>
  );
}

const ORDER_TONE: Readonly<Record<StockOrderDto['status'], TagTone>> = {
  open: 'gold',
  filled: 'mint',
  cancelled: 'gray',
  expired: 'gray',
};

export function OrderItem({
  order,
  onPress,
  last,
}: {
  readonly order: StockOrderDto;
  readonly onPress?: (() => void) | undefined;
  readonly last: boolean;
}) {
  const now = useServerNow();
  const buy = order.side === 'buy';
  return (
    <Item
      testID={`order-${order.code}-${order.status}`}
      icon={buy ? 'arrowIn' : 'arrowOut'}
      tone={buy ? 'green' : 'gold'}
      title={t.stocks.order(buy ? t.stocks.buy : t.stocks.sell, order.name)}
      subtitle={[
        t.stocks.orderLine(count(order.filled), count(order.shares)),
        ...(order.company === null ? [] : [order.company]),
        when(order.closedAt ?? order.createdAt, now),
      ].join('، ')}
      minor={order.averageMinor ?? order.priceMinor}
      currency={order.currency}
      onPress={onPress}
      last={last}
    >
      <Tags>
        <Tag text={t.stocks.orderStatus[order.status]} tone={ORDER_TONE[order.status]} />
        <Tag text={order.kind === 'limit' ? t.stocks.limit : t.stocks.market} tone="gray" />
        {order.heldMinor === '0' ? null : (
          <Tag text={`${t.stocks.held} ${money(order.heldMinor, order.currency)}`} tone="gray" />
        )}
      </Tags>
      {order.reason === null ? null : (
        <Txt v="label" c="inkSoft">
          {order.reason}
        </Txt>
      )}
    </Item>
  );
}

const NEWS_TONE: Readonly<Record<StockNewsDto['kind'], TagTone>> = {
  listing: 'mint',
  results: 'gray',
  dividend: 'mint',
  owner: 'gray',
  management: 'gray',
  halt: 'red',
  trouble: 'red',
  offer: 'gold',
};

export function NewsItem({
  item,
  onPress,
  last,
}: {
  readonly item: StockNewsDto;
  readonly onPress?: (() => void) | undefined;
  readonly last: boolean;
}) {
  const now = useServerNow();
  return (
    <Item
      icon="megaphone"
      tone="gray"
      title={item.title}
      subtitle={`${item.name}، ${when(item.at, now)}`}
      onPress={onPress}
      last={last}
    >
      <Txt v="label" c="inkSoft">
        {item.body}
      </Txt>
      <Tags>
        <Tag text={t.stocks.newsKinds[item.kind]} tone={NEWS_TONE[item.kind]} />
      </Tags>
    </Item>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 66,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  last: { borderBottomWidth: 0 },
  name: { flex: 1, minWidth: 90 },
  price: { alignItems: 'flex-end', minWidth: 88 },
});
