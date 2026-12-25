import type { MarketGoodDto } from '@sumu/contracts';
import { convertMinor, type CurrencyCode, supplyQuote } from '@sumu/economy';
import { colors, space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { GoodSheet } from '../../features/GoodSheet.tsx';
import { MoneyField, useAmount } from '../../features/MoneyField.tsx';
import { Change, GoodPicture } from '../../features/pictures.tsx';
import { Quantity, useMarketFee } from '../../features/trade.tsx';
import { useServerNow } from '../../lib/clock.ts';
import { bps, duration, money, percent } from '../../lib/format.ts';
import { useHome, useRead } from '../../lib/queries.ts';
import { t } from '../../strings/index.ts';
import { Hero } from '../../ui/Hero.tsx';
import { Item } from '../../ui/Item.tsx';
import { useLayout } from '../../ui/layout.ts';
import { Load } from '../../ui/Load.tsx';
import { Money } from '../../ui/Money.tsx';
import { Card, Detail, NavRow, Section, ToggleRow } from '../../ui/Rows.tsx';
import { Screen } from '../../ui/Screen.tsx';
import { Segments } from '../../ui/Segments.tsx';
import { Tags } from '../../ui/Tag.tsx';
import { Txt } from '../../ui/Txt.tsx';

type Tab = keyof typeof t.trader.tabs;
const TABS: readonly Tab[] = ['profit', 'suppliers', 'prices', 'fx'];

/** القسم 5: أدوات التاجر. حاسبات بنفس معادلات الخادم وأسعاره، وما تنفذ أي عملية. */
export default function Trader() {
  const [tab, setTab] = useState<Tab>('profit');
  return (
    <Screen testID="trader" title={t.trader.title}>
      <View style={styles.body}>
        <Segments<Tab>
          label={t.trader.title}
          value={tab}
          onChange={setTab}
          options={TABS.map((value) => ({ value, label: t.trader.tabs[value] }))}
        />
        {tab === 'profit' ? (
          <Profit />
        ) : tab === 'suppliers' ? (
          <Suppliers />
        ) : tab === 'prices' ? (
          <Prices />
        ) : (
          <Fx />
        )}
        <Txt v="label" c="inkSoft">
          {t.trader.note}
        </Txt>
      </View>
    </Screen>
  );
}

const useCurrency = (): CurrencyCode => useHome().data?.city.currency ?? 'SAR';

/* ---------- الربح ---------- */

function Profit() {
  const currency = useCurrency();
  const feeBps = useMarketFee();
  const cost = useAmount(currency);
  const price = useAmount(currency);
  const extra = useAmount(currency);
  const [quantity, setQuantity] = useState(10);
  const [toPlayers, setToPlayers] = useState(false);
  const rate = toPlayers ? BigInt(feeBps ?? 0) : 0n;
  const ready = cost.minor !== null && price.minor !== null;
  const units = BigInt(quantity);
  const revenue = (price.minor ?? 0n) * units;
  const fee = (revenue * rate) / 10_000n;
  const costs = (cost.minor ?? 0n) * units + (extra.minor ?? 0n);
  const profit = revenue - fee - costs;
  // أقل سعر يغطي التكلفة بعد العمولة، مقرّب لفوق حتى ما يخسر هللة.
  const share = units * (10_000n - rate);
  const breakEven = (costs * 10_000n + share - 1n) / share;
  return (
    <>
      <MoneyField testID="trader-cost" label={t.trader.cost} input={cost} />
      <MoneyField testID="trader-price" label={t.trader.price} input={price} />
      <Quantity
        testID="trader-quantity"
        label={t.trader.quantity}
        value={quantity}
        max={100_000}
        open
        onChange={setQuantity}
      />
      <MoneyField
        testID="trader-extra"
        label={t.trader.extra}
        input={extra}
        hint={t.trader.extraHint}
      />
      {feeBps === null ? null : (
        <Card>
          <ToggleRow
            testID="trader-players"
            title={t.trader.toPlayers}
            subtitle={t.trader.toPlayersHint(bps(feeBps))}
            value={toPlayers}
            onChange={setToPlayers}
            last
          />
        </Card>
      )}
      {ready ? (
        <>
          <Hero label={profit < 0n ? t.trader.loss : t.trader.profit} testID="trader-result">
            <Money
              testID="trader-profit"
              minor={(profit < 0n ? -profit : profit).toString()}
              currency={currency}
              decimals="auto"
              size={32}
              currencySize={16}
              color={colors.offWhite}
              spokenLabel={profit < 0n ? t.trader.loss : t.trader.profit}
            />
          </Hero>
          <Card>
            <Detail label={t.trader.revenue} value={money(revenue.toString(), currency)} />
            {fee === 0n ? null : (
              <Detail label={t.trader.fee} value={money((-fee).toString(), currency)} />
            )}
            <Detail label={t.trader.costs} value={money((-costs).toString(), currency)} />
            <Detail
              label={t.trader.margin}
              value={percent(Number((profit * 1_000_000n) / revenue), 1)}
            />
            <Detail
              label={t.trader.breakEven}
              value={money(breakEven.toString(), currency)}
              strong
              last
            />
          </Card>
        </>
      ) : (
        <Txt c="inkSoft">{t.trader.fill}</Txt>
      )}
    </>
  );
}

/* ---------- الموردين ---------- */

function Suppliers() {
  const query = useRead('cityMarket', {});
  return <Load query={query}>{({ goods }) => <SupplierTable goods={goods} />}</Load>;
}

function SupplierTable({ goods }: { readonly goods: readonly MarketGoodDto[] }) {
  const cityId = useHome().data?.city.id ?? 'riyadh';
  const now = useServerNow(60_000);
  const [picked, setPicked] = useState(goods[0]?.id ?? '');
  const [quantity, setQuantity] = useState(100);
  const [choosing, setChoosing] = useState(false);
  const good = goods.find(({ id }) => id === picked);
  if (good === undefined) return null;
  const quotes = (['local', 'international'] as const).map((source) =>
    supplyQuote({ goodId: good.id, quantity, source, cityId, insured: false, at: now }),
  );
  const [a, b] = quotes;
  const best = a !== undefined && b !== undefined && b.totalMinor < a.totalMinor ? b : a;
  const gap =
    a === undefined || b === undefined
      ? 0n
      : a.totalMinor > b.totalMinor
        ? a.totalMinor - b.totalMinor
        : b.totalMinor - a.totalMinor;
  return (
    <>
      <PickedGood good={good} onPress={() => setChoosing(true)} />
      <Quantity
        testID="supplier-quantity"
        label={t.trader.quantity}
        value={quantity}
        max={100_000}
        open
        onChange={setQuantity}
      />
      {quotes.map((quote) => (
        <Section key={quote.source} title={t.trader.supplier[quote.source]}>
          <Card tone={quote === best ? 'mint' : 'plain'} testID={`supplier-${quote.source}`}>
            <Detail
              label={t.trader.unit}
              value={money(quote.unitMinor.toString(), good.currency)}
            />
            <Detail
              label={t.trader.shipping}
              value={money(quote.shippingMinor.toString(), good.currency)}
            />
            {quote.dutiesMinor === 0n ? null : (
              <Detail
                label={t.trader.duties}
                value={money(quote.dutiesMinor.toString(), good.currency)}
              />
            )}
            <Detail
              label={t.trader.total}
              value={money(quote.totalMinor.toString(), good.currency)}
            />
            <Detail
              label={t.trader.landed}
              value={money(quote.landedMinor.toString(), good.currency)}
              strong
              last
            />
          </Card>
          <Txt v="label" c="inkSoft">
            {t.trader.arrives(duration(quote.minutes * 60))}
          </Txt>
          {quote === best && gap > 0n ? (
            <Txt v="label" w="semibold" c="greenDarker">
              {t.trader.saves(money(gap.toString(), good.currency))}
            </Txt>
          ) : null}
        </Section>
      ))}
      <Card>
        <Detail label={t.trader.cityPrice} value={money(good.priceMinor, good.currency)} last />
      </Card>
      <Txt v="label" c="inkSoft">
        {t.trader.supplierNote}
      </Txt>
      <GoodSheet
        open={choosing}
        title={t.trader.pickGood}
        goods={goods}
        onClose={() => setChoosing(false)}
        onPick={(id) => {
          setPicked(id);
          setChoosing(false);
        }}
      />
    </>
  );
}

function PickedGood({
  good,
  onPress,
}: {
  readonly good: MarketGoodDto;
  readonly onPress: () => void;
}) {
  return (
    <Item
      boxed
      testID="pick-good"
      leading={<GoodPicture id={good.id} category={good.category} size={46} />}
      title={good.name}
      subtitle={t.trader.pickGood}
      onPress={onPress}
    />
  );
}

/* ---------- الأسعار ---------- */

type Mover = keyof typeof t.trader.movers;

function Prices() {
  const query = useRead('cityMarket', {});
  const router = useRouter();
  const [mover, setMover] = useState<Mover>('all');
  const { narrow } = useLayout();
  return (
    <Load query={query}>
      {({ goods }) => {
        const shown = goods
          .filter(({ changeBps }) =>
            mover === 'all' ? true : mover === 'up' ? changeBps > 0 : changeBps < 0,
          )
          .sort((a, b) =>
            mover === 'down' ? a.changeBps - b.changeBps : b.changeBps - a.changeBps,
          );
        return (
          <>
            <Segments<Mover>
              label={t.trader.tabs.prices}
              value={mover}
              onChange={setMover}
              options={(['all', 'up', 'down'] as const).map((value) => ({
                value,
                label: t.trader.movers[value],
              }))}
            />
            <Txt v="label" c="inkSoft">
              {t.trader.priceHint}
            </Txt>
            <Card>
              {shown.map((good, index) => (
                <Item
                  key={good.id}
                  testID={`price-${good.id}`}
                  leading={<GoodPicture id={good.id} category={good.category} size={42} />}
                  title={good.name}
                  subtitle={good.unit}
                  minor={good.priceMinor}
                  currency={good.currency}
                  trailing={narrow ? undefined : <Change bps={good.changeBps} />}
                  onPress={() => router.push({ pathname: '/market/[id]', params: { id: good.id } })}
                  last={index === shown.length - 1}
                >
                  {narrow ? (
                    <Tags>
                      <Change bps={good.changeBps} />
                    </Tags>
                  ) : null}
                </Item>
              ))}
            </Card>
          </>
        );
      }}
    </Load>
  );
}

/* ---------- العملات ---------- */

function Fx() {
  const query = useRead('fxRates', {}, { every: 60_000 });
  const router = useRouter();
  const local = useCurrency();
  const now = useServerNow(60_000);
  const [from, setFrom] = useState<CurrencyCode>(local);
  const [to, setTo] = useState<CurrencyCode>(local === 'SAR' ? 'AED' : 'SAR');
  const input = useAmount(from);
  return (
    <Load query={query}>
      {({ rates, spreadBps }) => {
        const options = rates.map(({ currency, name }) => ({ value: currency, label: name }));
        const amountMinor = input.minor;
        return (
          <>
            <Txt v="label" w="semibold">
              {t.trader.from}
            </Txt>
            <Segments<CurrencyCode>
              label={t.trader.from}
              value={from}
              onChange={setFrom}
              options={options}
            />
            <Txt v="label" w="semibold">
              {t.trader.to}
            </Txt>
            <Segments<CurrencyCode>
              label={t.trader.to}
              value={to}
              onChange={setTo}
              options={options}
            />
            <MoneyField testID="trader-fx" label={t.trader.amount} input={input} />
            {from === to ? (
              <Txt c="inkSoft">{t.trader.same}</Txt>
            ) : amountMinor === null ? null : (
              <Card tone="mint" testID="trader-fx-result">
                <Detail
                  label={t.trader.gives}
                  value={money(convertMinor(amountMinor, from, to, now).toString(), to)}
                />
                <Detail
                  label={t.trader.afterSpread(bps(spreadBps))}
                  value={money(convertMinor(amountMinor, from, to, now, spreadBps).toString(), to)}
                  strong
                  last
                />
              </Card>
            )}
            <Card>
              <NavRow
                testID="trader-open-fx"
                icon="swap"
                title={t.trader.openFx}
                onPress={() => router.push('/bank/fx')}
                last
              />
            </Card>
          </>
        );
      }}
    </Load>
  );
}

const styles = StyleSheet.create({ body: { gap: space.lg, paddingTop: space.sm } });
