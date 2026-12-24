import type { StockOfferDto, StockOrderDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { HeroMoney } from '../../../features/company.tsx';
import { OfferItem, SubscribeSheet } from '../../../features/offers.tsx';
import { Change } from '../../../features/pictures.tsx';
import { count, OrderItem, signedMoney, STOCK_TOUCH } from '../../../features/stocks.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { money } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { ConfirmSheet } from '../../../ui/ConfirmSheet.tsx';
import { Hero, HeroText } from '../../../ui/Hero.tsx';
import { Item } from '../../../ui/Item.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Card, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Empty } from '../../../ui/States.tsx';
import { Stats } from '../../../ui/Stats.tsx';
import { Tag, Tags } from '../../../ui/Tag.tsx';

/** محفظة الأسهم: الملكية والأوامر والاكتتابات، لي أو لشركة أديرها. */
export default function PortfolioScreen() {
  const router = useRouter();
  const { companyId: asked } = useLocalSearchParams<{ companyId?: string }>();
  const [holder, setHolder] = useState(asked ?? 'me');
  const companies = useRead('companies', {});
  const query = useRead(
    'portfolio',
    { query: holder === 'me' ? {} : { companyId: holder } },
    { every: 60_000 },
  );
  const [cancelling, setCancelling] = useState<StockOrderDto | null>(null);
  const [offer, setOffer] = useState<StockOfferDto | null>(null);
  const act = useAct();
  const firms = (companies.data?.companies ?? []).filter(({ status }) => status === 'active');
  return (
    <Screen
      testID="portfolio"
      title={t.stocks.portfolio}
      fallback="/stocks"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <View style={styles.body}>
        {firms.length === 0 ? null : (
          <Segments
            label={t.stocks.asWho}
            value={holder}
            onChange={setHolder}
            options={[
              { value: 'me', label: t.stocks.me },
              ...firms.map(({ id, name }) => ({ value: id, label: name })),
            ]}
          />
        )}
        <Load query={query}>
          {(data) => (
            <>
              <Hero label={t.stocks.portfolioValue}>
                <HeroMoney
                  testID="portfolio-value"
                  minor={data.valueMinor}
                  currency="SAR"
                  label={t.stocks.portfolioValue}
                />
                <HeroText>{`${t.stocks.today} ${signedMoney(data.todayMinor, 'SAR')}`}</HeroText>
              </Hero>
              {data.items.length === 0 ? (
                <Empty
                  icon="chart"
                  title={t.stocks.empty}
                  body={t.stocks.emptyBody}
                  action={{ label: t.stocks.browse, onPress: () => router.push('/stocks') }}
                />
              ) : (
                <>
                  <Stats
                    items={[
                      {
                        label: t.stocks.unrealised,
                        minor: data.unrealisedMinor,
                        currency: 'SAR',
                      },
                      { label: t.stocks.realised, minor: data.realisedMinor, currency: 'SAR' },
                      { label: t.stocks.cost, minor: data.costMinor, currency: 'SAR' },
                      { label: t.stocks.dividends, minor: data.dividendsMinor, currency: 'SAR' },
                    ]}
                  />
                  <Card>
                    {data.items.map(({ stock, position }, index) => (
                      <Item
                        key={stock.id}
                        testID={`holding-${stock.code}`}
                        icon="chart"
                        title={stock.name}
                        subtitle={`${t.stocks.shares(count(position.shares))}، ${t.stocks.average} ${money(position.averageMinor, stock.currency)}`}
                        minor={position.valueMinor}
                        currency={stock.currency}
                        onPress={() =>
                          router.push({ pathname: '/stocks/[id]', params: { id: stock.id } })
                        }
                        last={index === data.items.length - 1}
                      >
                        <Tags>
                          <Tag
                            text={signedMoney(position.unrealisedMinor, stock.currency)}
                            tone={position.unrealisedMinor.startsWith('-') ? 'red' : 'mint'}
                          />
                          <Change bps={stock.changeBps} />
                        </Tags>
                      </Item>
                    ))}
                  </Card>
                </>
              )}
              {data.orders.length === 0 ? null : (
                <Section title={t.stocks.orders}>
                  <Card>
                    {data.orders.map((order, index) => (
                      <OrderItem
                        key={order.id}
                        order={order}
                        onPress={() => setCancelling(order)}
                        last={index === data.orders.length - 1}
                      />
                    ))}
                  </Card>
                </Section>
              )}
              {data.offers.length === 0 ? null : (
                <Section title={t.stocks.offers}>
                  {data.offers.map((item) => (
                    <OfferItem key={item.id} offer={item} onPress={() => setOffer(item)} />
                  ))}
                </Section>
              )}
              {data.history.length === 0 ? null : (
                <Section title={t.stocks.history}>
                  <Card>
                    {data.history.map((order, index) => (
                      <OrderItem
                        key={order.id}
                        order={order}
                        onPress={() =>
                          router.push({ pathname: '/stocks/[id]', params: { id: order.stockId } })
                        }
                        last={index === data.history.length - 1}
                      />
                    ))}
                  </Card>
                </Section>
              )}
            </>
          )}
        </Load>
        {offer === null ? null : <SubscribeSheet offer={offer} onClose={() => setOffer(null)} />}
        <ConfirmSheet
          open={cancelling !== null}
          title={t.stocks.cancel}
          body={
            cancelling === null
              ? ''
              : `${cancelling.name}، ${t.stocks.orderLine(count(cancelling.filled), count(cancelling.shares))}`
          }
          action={t.stocks.cancel}
          onConfirm={async () => {
            if (cancelling === null) return;
            await act.run(
              `cancel-order:${cancelling.id}`,
              () => api('cancelOrder', { params: { id: cancelling.id } }),
              { touch: STOCK_TOUCH, done: t.stocks.cancelled },
            );
            setCancelling(null);
          }}
          onClose={() => setCancelling(null)}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  soft: { color: colors.inkSoft },
});
