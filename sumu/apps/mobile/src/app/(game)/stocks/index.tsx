import type { ExchangeDto, StockOfferDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { PriceLine } from '../../../features/charts.tsx';
import { OfferItem, SubscribeSheet } from '../../../features/offers.tsx';
import { Change } from '../../../features/pictures.tsx';
import { NewsItem, StockRow } from '../../../features/stocks.tsx';
import { useServerNow } from '../../../lib/clock.ts';
import { ltr } from '../../../lib/format.ts';
import { refresh, useRead } from '../../../lib/queries.ts';
import { leftUntil } from '../../../lib/time-left.ts';
import { t } from '../../../strings/index.ts';
import { Field } from '../../../ui/Field.tsx';
import { Hero, HeroText } from '../../../ui/Hero.tsx';
import { IconButton } from '../../../ui/IconButton.tsx';
import { useLayout } from '../../../ui/layout.ts';
import { Load } from '../../../ui/Load.tsx';
import { Card } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Empty } from '../../../ui/States.tsx';
import { Tag, Tags } from '../../../ui/Tag.tsx';
import { Txt } from '../../../ui/Txt.tsx';

type Tab = 'market' | 'offers' | 'news';
type Market = ExchangeDto['id'];
type Sort = 'value' | 'rising' | 'falling' | 'volume' | 'name';

/** سوق الأسهم: المؤشر وحالة الجلسة، والأسهم بالبحث والترتيب، والطروحات والإفصاحات. */
export default function Stocks() {
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: Tab; exchange?: Market }>();
  const [tab, setTab] = useState<Tab>(params.tab ?? 'market');
  const [exchange, setExchange] = useState<Market>(params.exchange ?? 'riyadh');
  const [busy, setBusy] = useState(false);
  const reload = async () => {
    setBusy(true);
    await refresh('stocks');
    setBusy(false);
  };
  return (
    <Screen
      testID="stocks"
      title={t.stocks.title}
      onRefresh={() => void reload()}
      refreshing={busy}
      action={
        <IconButton
          testID="open-portfolio"
          icon="briefcase"
          label={t.stocks.portfolio}
          onPress={() => router.push('/stocks/portfolio')}
        />
      }
    >
      <View style={styles.body}>
        <Segments<Tab>
          label={t.stocks.title}
          value={tab}
          onChange={setTab}
          options={(['market', 'offers', 'news'] as const).map((value) => ({
            value,
            label: t.stocks.tabs[value],
          }))}
        />
        {tab === 'market' ? (
          <MarketTab exchange={exchange} onExchange={setExchange} />
        ) : tab === 'offers' ? (
          <Offers />
        ) : (
          <News />
        )}
      </View>
    </Screen>
  );
}

function MarketTab({
  exchange,
  onExchange,
}: {
  readonly exchange: Market;
  readonly onExchange: (exchange: Market) => void;
}) {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<Sort>('value');
  const [watched, setWatched] = useState(false);
  const exchanges = useRead('exchanges', {}, { every: 60_000 });
  const query = useRead(
    'stocks',
    {
      query: {
        exchange,
        sort,
        ...(q.trim() === '' ? {} : { q: q.trim() }),
        ...(watched ? { watched: '1' as const } : {}),
      },
    },
    { every: 60_000 },
  );
  return (
    <>
      <Segments<Market>
        label={t.stocks.title}
        value={exchange}
        onChange={onExchange}
        options={(['riyadh', 'dubai', 'london'] as const).map((value) => ({
          value,
          label: t.stocks.exchanges[value],
        }))}
      />
      <Load query={exchanges}>
        {({ items }) => {
          const market = items.find(({ id }) => id === exchange);
          return market === undefined ? null : <Session market={market} />;
        }}
      </Load>
      <Field
        testID="stock-search"
        label={t.stocks.search}
        labelHidden
        placeholder={t.stocks.search}
        icon="search"
        value={q}
        onChangeText={setQ}
        autoCorrect={false}
        maxLength={40}
      />
      <Segments<Sort | 'watched'>
        label={t.stocks.sort}
        value={watched ? 'watched' : sort}
        onChange={(next) => {
          setWatched(next === 'watched');
          if (next !== 'watched') setSort(next);
        }}
        options={[
          ...(['value', 'rising', 'falling', 'volume', 'name'] as const).map((value) => ({
            value,
            label: t.stocks.sorts[value],
          })),
          { value: 'watched' as const, label: t.stocks.watched },
        ]}
      />
      <Load query={query}>
        {({ items }) =>
          items.length === 0 ? (
            <Empty icon="search" title={t.stocks.noStocks} body={t.stocks.noStocksBody} />
          ) : (
            <Card>
              {items.map((stock, index) => (
                <StockRow
                  key={stock.id}
                  stock={stock}
                  onPress={() =>
                    router.push({ pathname: '/stocks/[id]', params: { id: stock.id } })
                  }
                  last={index === items.length - 1}
                />
              ))}
            </Card>
          )
        }
      </Load>
    </>
  );
}

function Session({ market }: { readonly market: ExchangeDto }) {
  const now = useServerNow();
  const { width, margin } = useLayout();
  const { index } = market;
  const points = index.history.map(({ value }) => value);
  return (
    <>
      <Hero
        label={index.name}
        side={
          <Tag
            text={
              market.open
                ? t.stocks.closesIn(leftUntil(market.closesAt, now))
                : t.stocks.opensIn(leftUntil(market.opensAt, now))
            }
            tone="dark"
          />
        }
      >
        <View style={styles.index}>
          <Txt v="title" w="bold" latin testID="index-value" style={{ color: colors.offWhite }}>
            {ltr((index.value / 100).toLocaleString('en-US', { minimumFractionDigits: 2 }))}
          </Txt>
          <Tag
            text={ltr(`${index.changeBps >= 0 ? '+' : ''}${(index.changeBps / 100).toFixed(2)}%`)}
            tone="dark"
          />
        </View>
        <HeroText>
          {`${market.open ? t.stocks.open : t.stocks.closed}، ${t.stocks.hours(market.hours.opens, market.hours.closes)}`}
        </HeroText>
      </Hero>
      {points.length < 2 ? null : (
        <Card>
          <View style={styles.chart}>
            <PriceLine
              points={points}
              width={width - margin * 2 - 34}
              height={80}
              label={index.name}
            />
          </View>
        </Card>
      )}
      <Tags>
        <Tag text={t.stocks.rising(market.rising)} tone="mint" icon="up" />
        <Tag text={t.stocks.falling(market.falling)} tone="red" icon="down" />
        <Change bps={index.changeBps} />
      </Tags>
    </>
  );
}

function Offers() {
  const query = useRead('stockOffers', {}, { every: 60_000 });
  const [pick, setPick] = useState<StockOfferDto | null>(null);
  return (
    <Load query={query}>
      {({ items }) => (
        <>
          {items.length === 0 ? (
            <Empty icon="chart" title={t.stocks.noOffers} body={t.stocks.noOffersBody} />
          ) : (
            items.map((offer) => (
              <OfferItem key={offer.id} offer={offer} onPress={() => setPick(offer)} />
            ))
          )}
          {pick === null ? null : <SubscribeSheet offer={pick} onClose={() => setPick(null)} />}
        </>
      )}
    </Load>
  );
}

function News() {
  const router = useRouter();
  const query = useRead('stockNews', { query: {} });
  return (
    <Load query={query}>
      {({ items }) =>
        items.length === 0 ? (
          <Empty icon="megaphone" title={t.stocks.noNews} />
        ) : (
          <Card>
            {items.map((item, index) => (
              <NewsItem
                key={item.id}
                item={item}
                onPress={() =>
                  router.push({ pathname: '/stocks/[id]', params: { id: item.stockId } })
                }
                last={index === items.length - 1}
              />
            ))}
          </Card>
        )
      }
    </Load>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  index: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  chart: { paddingVertical: 12 },
});
