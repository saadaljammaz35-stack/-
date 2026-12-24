import type { AuctionDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { GoodPicture } from '../../../features/pictures.tsx';
import { useServerNow } from '../../../lib/clock.ts';
import { countdown, counted, dateOnly, money } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { Hero, HeroText } from '../../../ui/Hero.tsx';
import { Item } from '../../../ui/Item.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Card } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Empty } from '../../../ui/States.tsx';
import { Tag, Tags } from '../../../ui/Tag.tsx';
import { Txt } from '../../../ui/Txt.tsx';

type Tab = 'open' | 'mine' | 'closed';
const EMPTY = {
  open: { title: t.auctions.empty, body: t.auctions.emptyBody },
  mine: { title: t.auctions.emptyMine, body: t.auctions.emptyBody },
  closed: { title: t.auctions.emptyClosed },
} as const;

/** المزادات: عدّاد مزاد الجمعة، والمفتوحة الآن، ومزاداتي، والمنتهية بنتيجتها. */
export default function Auctions() {
  const query = useRead('auctions', {}, { every: 20_000 });
  const [tab, setTab] = useState<Tab>('open');
  const now = useServerNow(1_000);
  return (
    <Screen
      testID="auctions"
      title={t.auctions.title}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>
        {(data) => {
          const items = data[tab];
          return (
            <View style={styles.body}>
              <Hero label={t.auctions.weekly}>
                <Txt v="title" w="bold" style={styles.clock} testID="weekly-countdown">
                  {countdown(data.weeklyAt, now)}
                </Txt>
                <HeroText>{`${dateOnly(data.weeklyAt)}، ${t.auctions.weeklyBody}`}</HeroText>
              </Hero>
              <Segments<Tab>
                label={t.auctions.title}
                value={tab}
                onChange={setTab}
                options={(['open', 'mine', 'closed'] as const).map((value) => ({
                  value,
                  label: t.auctions.tabs[value],
                }))}
              />
              {items.length === 0 ? (
                <Empty icon="gavel" {...EMPTY[tab]} />
              ) : (
                <Card>
                  {items.map((auction, index) => (
                    <Row
                      key={auction.id}
                      auction={auction}
                      now={now}
                      last={index === items.length - 1}
                    />
                  ))}
                </Card>
              )}
            </View>
          );
        }}
      </Load>
    </Screen>
  );
}

const ICON = { property: 'building', belonging: 'box', vehicle: 'car' } as const;

function Row({
  auction,
  now,
  last,
}: {
  readonly auction: AuctionDto;
  readonly now: Date;
  readonly last: boolean;
}) {
  const router = useRouter();
  const open = auction.status === 'open';
  return (
    <Item
      testID={`auction-${auction.reference}`}
      {...(auction.goodId === null
        ? { icon: ICON[auction.kind], tone: 'gold' as const }
        : { leading: <GoodPicture id={auction.goodId} size={48} /> })}
      title={auction.title}
      subtitle={
        open
          ? `${t.auctions.left} ${countdown(auction.endsAt, now)}`
          : t.auctions.status[auction.status]
      }
      minor={auction.topMinor ?? auction.startMinor}
      currency={auction.currency}
      note={auction.topMinor === null ? t.auctions.start : counted(auction.bids, t.auctions.bids)}
      onPress={() => router.push({ pathname: '/auctions/[id]', params: { id: auction.id } })}
      last={last}
    >
      {auction.weekly || auction.leading || auction.myBidMinor !== null ? (
        <View style={styles.tags}>
          <Tags>
            {auction.weekly ? <Tag text={t.auctions.weekly} tone="gold" /> : null}
            {auction.leading ? (
              <Tag
                text={
                  open
                    ? t.auctions.leading
                    : t.auctions.won(money(auction.topMinor ?? '0', auction.currency))
                }
              />
            ) : auction.myBidMinor !== null && open ? (
              <Tag text={t.auctions.outbid} tone="red" />
            ) : null}
          </Tags>
        </View>
      ) : null}
    </Item>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  clock: { color: colors.offWhite, fontSize: 34, lineHeight: 46 },
  tags: { paddingTop: 6 },
});
