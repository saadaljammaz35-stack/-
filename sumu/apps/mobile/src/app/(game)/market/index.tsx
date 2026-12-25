import type { BelongingDto, ListingDto, MarketGoodDto, OfferDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Change, GoodPicture } from '../../../features/pictures.tsx';
import {
  AuctionSheet,
  ListingItem,
  ListingSheet,
  ListSheet,
  Quantity,
  TRADE_TOUCH,
} from '../../../features/trade.tsx';
import { useAct } from '../../../features/useAct.ts';
import { WantedBoard } from '../../../features/wanted.tsx';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { money } from '../../../lib/format.ts';
import { refresh, useRead } from '../../../lib/queries.ts';
import { leftUntil } from '../../../lib/time-left.ts';
import { t } from '../../../strings/index.ts';
import { ActionSheet } from '../../../ui/ActionSheet.tsx';
import { Button } from '../../../ui/Button.tsx';
import { Field } from '../../../ui/Field.tsx';
import { Hero } from '../../../ui/Hero.tsx';
import { Item } from '../../../ui/Item.tsx';
import { useLayout } from '../../../ui/layout.ts';
import { Load } from '../../../ui/Load.tsx';
import { Money } from '../../../ui/Money.tsx';
import { Press } from '../../../ui/Press.tsx';
import { Card, Detail, NavRow, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Empty } from '../../../ui/States.tsx';
import { Tag, type TagTone } from '../../../ui/Tag.tsx';
import { Txt } from '../../../ui/Txt.tsx';

type Tab = 'city' | 'players' | 'wanted' | 'mine' | 'trades';
const TABS: readonly Tab[] = ['city', 'players', 'wanted', 'mine', 'trades'];

export default function Market() {
  const { tab: asked, category } = useLocalSearchParams<{ tab?: Tab; category?: string }>();
  const [tab, setTab] = useState<Tab>(asked ?? 'city');
  const [busy, setBusy] = useState(false);
  const reload = async () => {
    setBusy(true);
    await refresh('market');
    setBusy(false);
  };
  return (
    <Screen
      testID="market"
      title={t.market.title}
      onRefresh={() => void reload()}
      refreshing={busy}
    >
      <View style={styles.body}>
        <Segments<Tab>
          label={t.market.title}
          value={tab}
          onChange={setTab}
          options={TABS.map((value) => ({
            value,
            label: value === 'wanted' ? t.wanted.tab : t.market.tabs[value],
          }))}
        />
        {tab === 'city' ? (
          <City category={category ?? 'all'} />
        ) : tab === 'players' ? (
          <Players />
        ) : tab === 'wanted' ? (
          <WantedBoard />
        ) : tab === 'mine' ? (
          <Mine onBrowse={() => setTab('city')} />
        ) : (
          <Trades onBrowse={() => setTab('mine')} />
        )}
      </View>
    </Screen>
  );
}

/* ---------- سوق المدينة ---------- */

function City({ category: first }: { readonly category: string }) {
  const query = useRead('cityMarket', {});
  const [text, setText] = useState('');
  const [category, setCategory] = useState(first);
  return (
    <Load query={query}>
      {({ goods, cityName }) => {
        const wanted = text.trim();
        const categories = [...new Set(goods.map((item) => item.category))];
        const shown = goods.filter(
          (item) =>
            (category === 'all' || item.category === category) &&
            (wanted === '' || item.name.includes(wanted)),
        );
        return (
          <>
            <Field
              testID="market-search"
              label={t.market.search}
              labelHidden
              placeholder={t.market.search}
              icon="search"
              value={text}
              onChangeText={setText}
            />
            <Segments
              label={t.market.cityTitle(cityName)}
              value={category}
              onChange={setCategory}
              options={[
                { value: 'all', label: t.common.all },
                ...categories.map((value) => ({
                  value,
                  label: t.market.categories[value] ?? value,
                })),
              ]}
            />
            <View style={styles.head}>
              <Txt w="bold" c="inkStrong" accessibilityRole="header">
                {t.market.cityTitle(cityName)}
              </Txt>
              <Txt v="caption" c="inkSoft">
                {t.market.updated}
              </Txt>
            </View>
            {shown.length === 0 ? <Empty icon="search" title={t.market.noMatch} /> : null}
            <Grid goods={shown} />
          </>
        );
      }}
    </Load>
  );
}

const GAP = 10;

function Grid({ goods }: { readonly goods: readonly MarketGoodDto[] }) {
  const { width, margin, cramped } = useLayout();
  const across = cramped ? 1 : 2;
  const cell = (width - margin * 2 - GAP * (across - 1)) / across;
  return (
    <View style={styles.grid}>
      {goods.map((item) => (
        <GoodCard key={item.id} item={item} width={cell} />
      ))}
    </View>
  );
}

function GoodCard({ item, width }: { readonly item: MarketGoodDto; readonly width: number }) {
  const router = useRouter();
  const price = money(item.priceMinor, item.currency);
  return (
    <Press
      testID={`good-${item.id}`}
      accessibilityLabel={`${item.name}، ${price}`}
      onPress={() => router.push({ pathname: '/market/[id]', params: { id: item.id } })}
      style={[styles.card, { width }]}
    >
      <GoodPicture id={item.id} category={item.category} size={96} wide />
      <View style={styles.cardText}>
        <Txt w="semibold" c="inkStrong" numberOfLines={1}>
          {item.name}
        </Txt>
        <View style={styles.priceRow}>
          <Txt w="bold" c="inkStrong">
            {price}
          </Txt>
          <Change bps={item.changeBps} />
        </View>
        <Txt v="caption" c="inkSoft" numberOfLines={1}>
          {item.fromMinor === null
            ? item.unit
            : t.market.from(money(item.fromMinor, item.currency))}
        </Txt>
      </View>
    </Press>
  );
}

/* ---------- عروض اللاعبين ---------- */

const KINDS = ['all', 'belonging', 'stock', 'shares', 'branch'] as const;

function Players() {
  const [kind, setKind] = useState<(typeof KINDS)[number]>('all');
  const [text, setText] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const query = useRead('listings', { query: kind === 'all' ? {} : { kind } });
  const items = useMemo(() => {
    const wanted = text.trim();
    return (query.data?.items ?? []).filter(
      ({ title, seller }) => wanted === '' || title.includes(wanted) || seller.includes(wanted),
    );
  }, [query.data, text]);
  const chosen = items.find(({ id }) => id === open);
  return (
    <>
      <Field
        testID="listing-search"
        label={t.market.searchPlayers}
        labelHidden
        placeholder={t.market.searchPlayers}
        icon="search"
        value={text}
        onChangeText={setText}
      />
      <Segments
        label={t.market.tabs.players}
        value={kind}
        onChange={setKind}
        options={KINDS.map((value) => ({ value, label: t.market.kinds[value] }))}
      />
      <Load query={query}>
        {() =>
          items.length === 0 ? (
            <Empty icon="tag" title={t.market.playersEmpty} body={t.market.playersEmptyBody} />
          ) : (
            <Card>
              {items.map((listing, index) => (
                <ListingItem
                  key={listing.id}
                  listing={listing}
                  onPress={() => setOpen(listing.id)}
                  last={index === items.length - 1}
                />
              ))}
            </Card>
          )
        }
      </Load>
      {chosen === undefined ? null : (
        <ListingSheet key={chosen.id} listing={chosen} onClose={() => setOpen(null)} />
      )}
    </>
  );
}

/* ---------- مقتنياتي ---------- */

function Mine({ onBrowse }: { readonly onBrowse: () => void }) {
  const query = useRead('belongings', {});
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Load query={query}>
      {({ items, totalMinor, currency }) =>
        items.length === 0 ? (
          <Empty
            icon="box"
            title={t.market.mineEmpty}
            body={t.market.mineEmptyBody}
            action={{ label: t.market.browse, onPress: onBrowse }}
          />
        ) : (
          <>
            <Hero label={t.market.mineTotal}>
              <Money
                testID="belongings-total"
                minor={totalMinor}
                currency={currency}
                decimals="auto"
                size={32}
                currencySize={16}
                color={colors.offWhite}
                spokenLabel={t.market.mineTotal}
              />
            </Hero>
            <Card>
              {items.map((item, index) => (
                <Item
                  key={item.id}
                  testID={`belonging-${item.goodId}`}
                  leading={<GoodPicture id={item.goodId} category={item.category} size={50} />}
                  title={item.name}
                  subtitle={
                    item.reserved > 0
                      ? t.market.held(item.reserved.toLocaleString('en-US'))
                      : t.market.paid(money(item.costMinor, item.currency))
                  }
                  value={`${item.quantity.toLocaleString('en-US')} ${item.unit}`}
                  onPress={() => setOpen(item.id)}
                  last={index === items.length - 1}
                />
              ))}
            </Card>
            {items
              .filter(({ id }) => id === open)
              .map((item) => (
                <BelongingSheet key={item.id} item={item} onClose={() => setOpen(null)} />
              ))}
          </>
        )
      }
    </Load>
  );
}

function BelongingSheet({
  item,
  onClose,
}: {
  readonly item: BelongingDto;
  readonly onClose: () => void;
}) {
  const act = useAct();
  const [step, setStep] = useState<'menu' | 'sell' | 'list' | 'auction'>('menu');
  const free = item.quantity - item.reserved;
  const [quantity, setQuantity] = useState(1);
  const asset = {
    kind: 'belonging' as const,
    assetId: item.id,
    title: item.name,
    currency: item.currency,
    suggestedMinor: item.resaleMinor,
  };
  if (step === 'list') return <ListSheet asset={{ ...asset, max: free }} onClose={onClose} />;
  if (step === 'auction') return <AuctionSheet asset={{ ...asset, max: 1 }} onClose={onClose} />;
  const total = BigInt(item.resaleMinor) * BigInt(quantity);
  const sell = async () => {
    const body = { quantity, unitMinor: item.resaleMinor };
    const done = await act.run(
      `sell:${item.id}:${JSON.stringify(body)}`,
      (options) => api('sellBelonging', { params: { id: item.id }, body }, options),
      {
        touch: TRADE_TOUCH,
        done: ({ totalMinor }) => t.market.sold(money(totalMinor, item.currency)),
        inline: true,
      },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="belonging-sheet"
      title={item.name}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      {...(step === 'sell'
        ? {
            action: {
              label: t.market.sellNowAction(money(total.toString(), item.currency)),
              onPress: () => void sell(),
            },
            secondary: { label: t.common.back, onPress: () => setStep('menu') },
          }
        : {})}
    >
      <Card tone="mint">
        <Detail label={t.market.resale} value={money(item.resaleMinor, item.currency)} />
        <Detail
          label={t.market.quantity}
          value={`${free.toLocaleString('en-US')} ${item.unit}`}
          last
        />
      </Card>
      {step === 'sell' ? (
        <>
          <Quantity value={quantity} max={Math.max(1, free)} onChange={setQuantity} />
          <Txt v="label" c="inkSoft">
            {t.market.sellNowHint}
          </Txt>
        </>
      ) : free === 0 ? (
        <Txt c="inkSoft">{t.market.held(item.reserved.toLocaleString('en-US'))}</Txt>
      ) : (
        <Card>
          <NavRow
            testID="sell-now"
            icon="coins"
            title={t.market.sellNow}
            subtitle={t.market.sellNowHint}
            onPress={() => setStep('sell')}
          />
          <NavRow
            testID="list-it"
            icon="tag"
            title={t.market.list}
            subtitle={t.market.listHint}
            onPress={() => setStep('list')}
          />
          <NavRow
            testID="auction-it"
            icon="gavel"
            title={t.market.auction}
            subtitle={t.market.auctionHint}
            onPress={() => setStep('auction')}
            last
          />
        </Card>
      )}
    </ActionSheet>
  );
}

/* ---------- عروضي ---------- */

const OFFER_TONE: Readonly<Record<OfferDto['status'], TagTone>> = {
  open: 'gold',
  accepted: 'mint',
  rejected: 'red',
  cancelled: 'gray',
  expired: 'gray',
};
const LISTING_TONE: Readonly<Record<ListingDto['status'], TagTone>> = {
  open: 'mint',
  sold: 'gold',
  cancelled: 'gray',
};

function Trades({ onBrowse }: { readonly onBrowse: () => void }) {
  const query = useRead('trading', {});
  const [open, setOpen] = useState<ListingDto | null>(null);
  return (
    <Load query={query}>
      {({ listings, received, sent }) =>
        listings.length + received.length + sent.length === 0 ? (
          <Empty
            icon="tag"
            title={t.market.tradesEmpty}
            body={t.market.tradesEmptyBody}
            action={{ label: t.market.tabs.mine, onPress: onBrowse }}
          />
        ) : (
          <>
            {received.length === 0 ? null : (
              <Section title={t.market.received}>
                {received.map((offer) => (
                  <ReceivedOffer key={offer.id} offer={offer} />
                ))}
              </Section>
            )}
            {listings.length === 0 ? null : (
              <Section title={t.market.listings}>
                <Card>
                  {listings.map((listing, index) => (
                    <ListingItem
                      key={listing.id}
                      listing={listing}
                      onPress={() => setOpen(listing)}
                      trailing={
                        <Tag
                          text={t.market.listingStatus[listing.status]}
                          tone={LISTING_TONE[listing.status]}
                        />
                      }
                      last={index === listings.length - 1}
                    />
                  ))}
                </Card>
              </Section>
            )}
            {sent.length === 0 ? null : (
              <Section title={t.market.sent}>
                <Card>
                  {sent.map((offer, index) => (
                    <SentOffer key={offer.id} offer={offer} last={index === sent.length - 1} />
                  ))}
                </Card>
              </Section>
            )}
            {open === null ? null : (
              <ListingSheet key={open.id} listing={open} onClose={() => setOpen(null)} />
            )}
          </>
        )
      }
    </Load>
  );
}

function ReceivedOffer({ offer }: { readonly offer: OfferDto }) {
  const act = useAct();
  const now = useServerNow();
  const { listing } = offer;
  const answer = (accept: boolean) =>
    act.run(
      `answer:${offer.id}:${accept}`,
      (options) => api('answerOffer', { params: { id: offer.id }, body: { accept } }, options),
      { touch: TRADE_TOUCH, done: accept ? t.market.accepted : t.market.rejected },
    );
  return (
    <Item
      boxed
      testID="received-offer"
      icon="tag"
      tone="gold"
      title={listing.title}
      subtitle={`${t.market.offeredBy(offer.buyer)}، ${t.market.endsIn(leftUntil(offer.expiresAt, now))}`}
      minor={offer.totalMinor}
      currency={listing.currency}
    >
      <View style={styles.answer}>
        <View style={styles.half}>
          <Button
            testID="accept-offer"
            label={t.market.accept}
            busy={act.busy?.endsWith('true') === true}
            disabled={act.busy !== null}
            onPress={() => void answer(true)}
          />
        </View>
        <View style={styles.half}>
          <Button
            kind="secondary"
            testID="reject-offer"
            label={t.market.reject}
            busy={act.busy?.endsWith('false') === true}
            disabled={act.busy !== null}
            onPress={() => void answer(false)}
          />
        </View>
      </View>
    </Item>
  );
}

function SentOffer({ offer, last }: { readonly offer: OfferDto; readonly last: boolean }) {
  const act = useAct();
  const { listing } = offer;
  return (
    <Item
      icon="send"
      title={listing.title}
      subtitle={listing.seller}
      minor={offer.totalMinor}
      currency={listing.currency}
      trailing={
        offer.status === 'open' ? (
          <Press
            testID="withdraw-offer"
            accessibilityLabel={t.market.withdraw}
            disabled={act.busy !== null}
            onPress={() =>
              void act.run(
                `offer-cancel:${offer.id}`,
                () => api('cancelOffer', { params: { id: offer.id } }),
                { touch: TRADE_TOUCH, done: t.market.offerWithdrawn },
              )
            }
          >
            <Tag text={t.market.withdraw} tone="gray" />
          </Press>
        ) : (
          <Tag text={t.market.offerStatus[offer.status]} tone={OFFER_TONE[offer.status]} />
        )
      }
      last={last}
    />
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  head: { gap: 2 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP },
  card: {
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    padding: 8,
    justifyContent: 'flex-start',
  },
  cardText: { paddingHorizontal: 6, paddingTop: 8, paddingBottom: 4, gap: 3 },
  priceRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  answer: { flexDirection: 'row', gap: 10, marginTop: 10 },
  half: { flex: 1 },
});
