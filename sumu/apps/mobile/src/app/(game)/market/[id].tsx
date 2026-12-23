import type { MarketGoodDetailsDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { PriceLine } from '../../../features/charts.tsx';
import {
  Change,
  changeText,
  CompanyLogo,
  GoodPicture,
} from '../../../features/pictures.tsx';
import { Quantity, TRADE_TOUCH } from '../../../features/trade.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { duration, money } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { ActionSheet } from '../../../ui/ActionSheet.tsx';
import { Button } from '../../../ui/Button.tsx';
import { IconButton } from '../../../ui/IconButton.tsx';
import { Item } from '../../../ui/Item.tsx';
import { useLayout } from '../../../ui/layout.ts';
import { Load } from '../../../ui/Load.tsx';
import { Options } from '../../../ui/Options.tsx';
import { Card, Detail, NavRow, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Txt } from '../../../ui/Txt.tsx';

/** سلعة واحدة: سعر اليوم وتاريخه، ومتاجر اللاعبين اللي تبيعها، والشراء بمراجعة قبل الدفع. */
export default function GoodScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useRead('marketGood', { params: { id } });
  const act = useAct();
  const [buying, setBuying] = useState<string | null>(null);
  const good = query.data;
  const watch = (on: boolean) =>
    act.run(`watch:${id}`, () => api('watch', { body: { kind: 'good', ref: id, on } }), {
      touch: ['market'],
      ...(on ? { done: t.market.watching } : {}),
    });
  return (
    <Screen
      testID="good"
      title={good?.name ?? t.market.title}
      fallback="/market"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
      action={
        good === undefined ? undefined : (
          <IconButton
            icon={good.watched ? 'heartFull' : 'heart'}
            label={good.watched ? t.market.watching : t.market.watch}
            onPress={() => void watch(!good.watched)}
          />
        )
      }
      footer={
        good === undefined ? null : (
          <Button testID="buy-good" label={t.market.buy} onPress={() => setBuying('city')} />
        )
      }
    >
      <Load query={query}>
        {(data) => (
          <>
            <Good good={data} onStore={setBuying} />
            {buying === null ? null : (
              <BuySheet good={data} from={buying} onClose={() => setBuying(null)} />
            )}
          </>
        )}
      </Load>
    </Screen>
  );
}

function Good({
  good,
  onStore,
}: {
  readonly good: MarketGoodDetailsDto;
  readonly onStore: (branchId: string) => void;
}) {
  const router = useRouter();
  const { width, margin } = useLayout();
  const show = (minor: string) => money(minor, good.currency);
  const points = good.history.map(({ priceMinor }) => Number(priceMinor));
  const high = Math.max(...points, Number(good.priceMinor));
  const low = Math.min(...points, Number(good.priceMinor));
  return (
    <View style={styles.body}>
      <GoodPicture id={good.id} category={good.category} size={190} wide />
      <View style={styles.price}>
        <View style={styles.grow}>
          <Txt v="label" c="inkSoft">
            {t.market.priceToday}
          </Txt>
          <Txt v="title" w="bold" c="inkStrong" testID="good-price">
            {show(good.priceMinor)}
          </Txt>
        </View>
        <Change bps={good.changeBps} />
      </View>
      {points.length < 2 ? null : (
        <Section title={t.market.history}>
          <Card>
            <View style={styles.chart}>
              <PriceLine
                points={points}
                width={width - margin * 2 - 34}
                label={`${t.market.history}، ${t.market.lowest} ${show(String(low))}، ${t.market.highest} ${show(String(high))}`}
              />
            </View>
            <Detail label={t.market.highest} value={show(String(high))} />
            <Detail label={t.market.lowest} value={show(String(low))} last />
          </Card>
        </Section>
      )}
      <Card>
        {good.owned === 0 ? (
          <Detail
            label={t.market.owned}
            value={`${good.owned} ${good.unit}`}
          />
        ) : (
          <NavRow
            testID="good-owned"
            icon="box"
            title={t.market.owned}
            value={`${good.owned.toLocaleString('en-US')} ${good.unit}`}
            onPress={() => router.push({ pathname: '/market', params: { tab: 'mine' } })}
          />
        )}
        <Detail label={t.market.resale} value={show(good.resaleMinor)} last />
      </Card>
      <Section title={t.market.stores}>
        {good.stores.length === 0 ? (
          <Txt c="inkSoft">{t.market.noStores}</Txt>
        ) : (
          <Card>
            {good.stores.map((store, index) => (
              <Item
                key={store.branchId}
                testID="store-offer"
                leading={<CompanyLogo logo={store.logo} colour={store.colour} size={46} />}
                title={store.company}
                subtitle={`${store.district}، ${t.market.left(store.left.toLocaleString('en-US'))}`}
                minor={store.priceMinor}
                currency={good.currency}
                note={changeText(
                  Math.round(
                    (Number(store.priceMinor) / Number(good.priceMinor) - 1) * 10_000,
                  ),
                )}
                {...(store.mine ? {} : { onPress: () => onStore(store.branchId) })}
                last={index === good.stores.length - 1}
              />
            ))}
          </Card>
        )}
      </Section>
    </View>
  );
}

function BuySheet({
  good,
  from,
  onClose,
}: {
  readonly good: MarketGoodDetailsDto;
  /** «city» أو رقم فرع لاعب. */
  readonly from: string;
  readonly onClose: () => void;
}) {
  const act = useAct();
  const store = good.stores.find(({ branchId }) => branchId === from);
  const [quantity, setQuantity] = useState(1);
  const [way, setWay] = useState<'pickup' | 'delivery'>('pickup');
  const unitMinor = store?.priceMinor ?? good.priceMinor;
  const goods = BigInt(unitMinor) * BigInt(quantity);
  const fee = way === 'delivery' ? BigInt(good.deliveryMinor) : 0n;
  const show = (minor: bigint | string) => money(minor.toString(), good.currency);
  const buy = async () => {
    const body = {
      goodId: good.id,
      quantity,
      unitMinor,
      branchId: store?.branchId ?? null,
      delivery: way === 'delivery',
    };
    const done = await act.run(
      `good:${JSON.stringify(body)}`,
      (options) => api('buyGood', { body }, options),
      {
        touch: [...TRADE_TOUCH, 'cards'],
        done: way === 'delivery' ? t.market.ordered : t.market.bought,
        inline: true,
      },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="buy-sheet"
      title={t.market.buyFrom(store?.company ?? t.market.cityStores)}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{ label: t.market.pay(show(goods + fee)), onPress: () => void buy() }}
    >
      <Item
        leading={<GoodPicture id={good.id} category={good.category} size={54} />}
        title={good.name}
        subtitle={good.unit}
        minor={unitMinor}
        currency={good.currency}
        last
      />
      <Quantity value={quantity} max={Math.min(500, store?.left ?? 500)} onChange={setQuantity} />
      <Options
        label={t.market.receive}
        testID="receive"
        value={way}
        onChange={setWay}
        options={[
          { value: 'pickup', label: t.market.pickup, hint: t.market.pickupHint, icon: 'store' },
          {
            value: 'delivery',
            label: t.market.delivery,
            hint: t.market.deliveryHint(duration(good.deliveryMinutes * 60)),
            side: show(good.deliveryMinor),
            icon: 'truck',
          },
        ]}
      />
      <Card tone="mint">
        <Detail label={t.market.goods} value={show(goods)} />
        {fee === 0n ? null : <Detail label={t.market.deliveryFee} value={show(fee)} />}
        <Detail label={t.market.total} value={show(goods + fee)} strong last />
      </Card>
      <Txt v="label" c="inkSoft">
        {t.market.fromCard}
      </Txt>
    </ActionSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  price: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  grow: { flex: 1 },
  chart: { paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.lineWarm },
});
