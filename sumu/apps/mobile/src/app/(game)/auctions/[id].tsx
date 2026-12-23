import type { RouteOutput } from '@sumu/contracts';
import { space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { MoneyField, useAmount } from '../../../features/MoneyField.tsx';
import { GoodPicture } from '../../../features/pictures.tsx';
import { TRADE_TOUCH } from '../../../features/trade.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { bps, countdown, counted, money, when } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { isPast } from '../../../lib/time-left.ts';
import { t } from '../../../strings/index.ts';
import { ActionSheet } from '../../../ui/ActionSheet.tsx';
import { Button } from '../../../ui/Button.tsx';
import { Hero, HeroText } from '../../../ui/Hero.tsx';
import { Item } from '../../../ui/Item.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Money } from '../../../ui/Money.tsx';
import { Card, Detail, NavRow, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Tag, Tags } from '../../../ui/Tag.tsx';
import { Txt } from '../../../ui/Txt.tsx';
import { colors } from '@sumu/ui';

type Lot = RouteOutput<'auction'>;

/** مزاد واحد: أعلى مزايدة والباقي من وقته، والمزايدة بحجز ورسوم معروضة قبل التأكيد. */
export default function AuctionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useRead('auction', { params: { id } }, { every: 10_000 });
  const [bidding, setBidding] = useState(false);
  const now = useServerNow(1_000);
  const lot = query.data;
  const live = lot?.status === 'open' && !isPast(lot.endsAt, now);
  return (
    <Screen
      testID="auction"
      title={lot?.title ?? t.auctions.title}
      fallback="/auctions"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
      footer={
        lot === undefined || !live || lot.mine ? null : (
          <Button
            testID="bid"
            label={lot.myBidMinor === null ? t.auctions.bid : t.auctions.bidAgain}
            onPress={() => setBidding(true)}
          />
        )
      }
    >
      <Load query={query}>
        {(data) => (
          <>
            <Page lot={data} now={now} />
            {bidding ? <BidSheet lot={data} onClose={() => setBidding(false)} /> : null}
          </>
        )}
      </Load>
    </Screen>
  );
}

function Page({ lot, now }: { readonly lot: Lot; readonly now: Date }) {
  const router = useRouter();
  const act = useAct();
  const show = (minor: string) => money(minor, lot.currency);
  const open = lot.status === 'open';
  return (
    <View style={styles.body}>
      {lot.goodId === null ? null : <GoodPicture id={lot.goodId} size={170} wide />}
      <Hero
        label={lot.topMinor === null ? t.auctions.start : t.auctions.top}
        side={
          <Txt w="bold" style={styles.onDark} testID="auction-clock">
            {open ? countdown(lot.endsAt, now) : t.auctions.status[lot.status]}
          </Txt>
        }
      >
        <Money
          testID="auction-top"
          minor={lot.topMinor ?? lot.startMinor}
          currency={lot.currency}
          decimals="auto"
          size={34}
          currencySize={17}
          color={colors.offWhite}
          spokenLabel={t.auctions.top}
        />
        <HeroText>
          {lot.bids === 0 ? t.auctions.noBids : counted(lot.bids, t.auctions.bids)}
        </HeroText>
      </Hero>
      <Tags>
        {lot.weekly ? <Tag text={t.auctions.weekly} tone="gold" /> : null}
        {lot.leading ? (
          <Tag text={open ? t.auctions.leading : t.auctions.won(show(lot.topMinor ?? '0'))} />
        ) : lot.myBidMinor === null || !open ? null : (
          <Tag text={t.auctions.outbid} tone="red" />
        )}
        {lot.bids === 0 ? null : (
          <Tag
            text={lot.reserveMet ? t.auctions.reserveMet : t.auctions.reserve}
            tone={lot.reserveMet ? 'mint' : 'gray'}
          />
        )}
      </Tags>
      {lot.detail === '' ? null : <Txt c="inkSoft">{lot.detail}</Txt>}
      <Card>
        <Detail label={t.auctions.seller} value={lot.seller} />
        <Detail label={t.auctions.increment} value={show(lot.incrementMinor)} />
        <Detail label={t.auctions.fee} value={bps(lot.feeBps)} />
        <Detail label={t.auctions.ends} value={when(lot.endsAt, now)} />
        <Detail label={t.market.reference} value={lot.reference} latin last />
      </Card>
      {lot.kind === 'property' && lot.assetId !== null ? (
        <Card>
          <NavRow
            icon="building"
            title={t.property.manage}
            subtitle={lot.title}
            onPress={() =>
              router.push({ pathname: '/property/[id]', params: { id: lot.assetId ?? '' } })
            }
            last
          />
        </Card>
      ) : null}
      {open ? (
        <Txt v="label" c="inkSoft">
          {t.auctions.extend}
        </Txt>
      ) : null}
      {lot.log.length === 0 ? null : (
        <Section title={t.auctions.log}>
          <Card>
            {lot.log.map((bid, index) => (
              <Item
                key={`${bid.at}-${bid.amountMinor}`}
                icon={bid.mine ? 'person' : 'gavel'}
                tone={index === 0 ? 'gold' : 'gray'}
                title={bid.mine ? t.auctions.me : bid.bidder}
                subtitle={when(bid.at, now)}
                minor={bid.amountMinor}
                currency={lot.currency}
                last={index === lot.log.length - 1}
              />
            ))}
          </Card>
        </Section>
      )}
      {lot.mine && open && lot.bids === 0 ? (
        <Button
          kind="secondary"
          label={t.auctions.cancel}
          busy={act.busy !== null}
          onPress={() =>
            void act.run(
              `auction-cancel:${lot.id}`,
              () => api('cancelAuction', { params: { id: lot.id } }),
              { touch: TRADE_TOUCH, done: t.auctions.cancelled },
            )
          }
        />
      ) : null}
    </View>
  );
}

function BidSheet({ lot, onClose }: { readonly lot: Lot; readonly onClose: () => void }) {
  const act = useAct();
  const next = BigInt(lot.nextMinor);
  const step = BigInt(lot.incrementMinor);
  const price = useAmount(lot.currency, next);
  const show = (minor: bigint | string) => money(minor.toString(), lot.currency);
  const low = price.minor !== null && price.minor < next;
  const fee = price.minor === null ? 0n : (price.minor * BigInt(lot.feeBps)) / 10_000n;
  const send = async () => {
    if (price.minor === null) return;
    const body = { amountMinor: price.minor.toString() };
    const done = await act.run(
      `bid:${lot.id}:${body.amountMinor}`,
      (options) => api('bid', { params: { id: lot.id }, body }, options),
      { touch: TRADE_TOUCH, done: t.auctions.placed, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="bid-sheet"
      title={t.auctions.yourBid}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: `${t.auctions.bid} ${price.minor === null ? '' : show(price.minor)}`.trim(),
        disabled: price.minor === null || low,
        onPress: () => void send(),
      }}
    >
      <MoneyField
        testID="bid-amount"
        label={t.auctions.yourBid}
        input={price}
        hint={t.auctions.minimum(show(next))}
        problem={low ? t.auctions.minimum(show(next)) : null}
        presets={[next, next + step, next + step * 4n].map((minor) => ({ minor }))}
      />
      <Card tone="mint">
        <Detail
          label={t.auctions.held}
          value={price.minor === null ? '' : show(price.minor + fee)}
          strong
        />
        <Detail label={t.auctions.fee} value={`${show(fee)} (${bps(lot.feeBps)})`} last />
      </Card>
      <Txt v="label" c="inkSoft">
        {t.auctions.heldHint}
      </Txt>
    </ActionSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  onDark: { color: colors.offWhite, fontSize: 18 },
});
