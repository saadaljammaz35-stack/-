import type { ListingDto, PropertyDetailsDto } from '@sumu/contracts';
import { MAX_DEVELOPMENT, tenantWaitHours } from '@sumu/economy';
import { space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { MoneyField, useAmount } from '../../../features/MoneyField.tsx';
import { PropertyPicture } from '../../../features/pictures.tsx';
import { statusOf } from '../../../features/property.tsx';
import { AuctionSheet, ListingSheet, ListSheet, TRADE_TOUCH } from '../../../features/trade.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { days, duration, factor, money, percent, when } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { leftUntil } from '../../../lib/time-left.ts';
import { t } from '../../../strings/index.ts';
import { ActionSheet } from '../../../ui/ActionSheet.tsx';
import { Button } from '../../../ui/Button.tsx';
import { useLayout } from '../../../ui/layout.ts';
import { Load } from '../../../ui/Load.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Options } from '../../../ui/Options.tsx';
import { Progress } from '../../../ui/Progress.tsx';
import { Card, Detail, NavRow, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Stats } from '../../../ui/Stats.tsx';
import { Tag, Tags } from '../../../ui/Tag.tsx';
import { Txt } from '../../../ui/Txt.tsx';

const TOUCH = [...TRADE_TOUCH, 'freelance'] as const;
type Open = 'buy' | 'offer' | 'rent' | 'develop' | 'repair' | 'sell' | 'list' | 'auction' | null;

/** عقار واحد: قيمته وأثره كمقر وإيجاره، وإدارته لو كان ملكك أو ملك شركتك. */
export default function PropertyScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useRead('property', { params: { id } });
  const [open, setOpen] = useState<Open>(null);
  const item = query.data;
  const action =
    item === undefined || item.mine
      ? null
      : item.listing !== null
        ? { label: t.property.seeOffer, onPress: () => setOpen('offer') }
        : item.priceMinor !== null
          ? { label: t.property.buy, onPress: () => setOpen('buy') }
          : null;
  return (
    <Screen
      testID="property-page"
      title={item?.title ?? t.property.title}
      fallback="/property"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
      footer={
        action === null ? null : (
          <Button testID="buy-property" label={action.label} onPress={action.onPress} />
        )
      }
    >
      <Load query={query}>{(data) => <Page item={data} open={open} setOpen={setOpen} />}</Load>
    </Screen>
  );
}

function Page({
  item,
  open,
  setOpen,
}: {
  readonly item: PropertyDetailsDto;
  readonly open: Open;
  readonly setOpen: (open: Open) => void;
}) {
  const { width, margin } = useLayout();
  const now = useServerNow();
  const show = (minor: string) => money(minor, item.currency);
  const tag = statusOf(item);
  const close = () => setOpen(null);
  const asset = {
    kind: 'property' as const,
    assetId: item.id,
    title: item.title,
    currency: item.currency,
    max: 1,
    suggestedMinor: item.valueMinor,
    ...(item.companyId === null ? {} : { companyId: item.companyId }),
  };
  const router = useRouter();
  return (
    <View style={styles.body}>
      <PropertyPicture type={item.type} cityId={item.cityId} width={width - margin * 2} />
      <View style={styles.head}>
        <Txt v="title" w="bold" c="inkStrong" testID="property-price">
          {show(
            item.mine
              ? item.valueMinor
              : (item.listing?.priceMinor ?? item.priceMinor ?? item.valueMinor),
          )}
        </Txt>
        <Tags>
          <Tag text={item.typeName} tone="gray" />
          <Tag text={`${item.districtName}، ${item.cityName}`} tone="gray" />
          {item.mine ? <Tag text={tag.text} tone={tag.tone} /> : null}
          {item.listing !== null && !item.mine && item.owner !== null ? (
            <Tag text={t.property.sellerOffer(item.owner)} tone="gold" />
          ) : null}
        </Tags>
      </View>
      {item.developsUntil === null ? null : (
        <Notice
          tone="info"
          icon="crane"
          text={t.property.developing(leftUntil(item.developsUntil, now))}
        />
      )}
      <Stats
        items={[
          {
            label: t.property.areaLabel,
            value: t.property.area(item.area.toLocaleString('en-US')),
          },
          { label: t.property.condition, value: percent(item.conditionPpm) },
          {
            label: t.property.development,
            value: t.property.level(item.development, MAX_DEVELOPMENT),
          },
          {
            label: t.property.fairRent,
            value: item.fairRentMinor === '0' ? t.property.noRent : show(item.fairRentMinor),
          },
        ]}
      />
      {!item.mine && item.priceMinor !== null && item.currency === 'SAR' ? (
        <Card>
          <NavRow
            testID="finance-property"
            icon="coins"
            title={t.financing.buyWith}
            subtitle={t.financing.buyWithHint}
            onPress={() =>
              router.push({
                pathname: '/bank/finance/apply',
                params: { product: 'property', ref: item.id, title: item.title },
              })
            }
            last
          />
        </Card>
      ) : null}
      {item.mine ? <Manage item={item} setOpen={setOpen} /> : null}
      {item.type === 'land' ? null : <Headquarters item={item} />}
      <Section title={t.property.marketValue}>
        <Card>
          <Detail label={t.property.marketValue} value={show(item.valueMinor)} strong />
          {item.priceMinor === null || item.feeMinor === null ? null : (
            <>
              <Detail label={t.property.fee} value={show(item.feeMinor)} />
              <Detail label={t.property.total} value={show(item.priceMinor)} />
            </>
          )}
          {item.fairRentMinor === '0' ? null : (
            <Detail label={t.property.upkeep} value={show(item.maintenanceMinor)} />
          )}
          <Detail label={t.property.owner} value={item.owner ?? t.property.market} />
          <Detail label={t.property.number} value={item.publicNo} latin last />
        </Card>
      </Section>
      {item.history.length === 0 ? null : (
        <Section title={t.property.history}>
          <Card>
            {item.history.map((event, index) => (
              <Detail
                key={`${event.at}-${event.kind}`}
                label={`${t.property.events[event.kind] ?? event.kind}${event.detail === null ? '' : ` (${event.detail})`}`}
                value={event.priceMinor === null ? when(event.at, now) : show(event.priceMinor)}
                last={index === item.history.length - 1}
              />
            ))}
          </Card>
        </Section>
      )}

      {open === 'buy' && item.priceMinor !== null ? <BuySheet item={item} onClose={close} /> : null}
      {open === 'offer' && item.listing !== null ? (
        <OfferSheet listingId={item.listing.id} onClose={close} />
      ) : null}
      {open === 'rent' ? <RentSheet item={item} onClose={close} /> : null}
      {open === 'develop' && item.develop !== null ? (
        <DevelopSheet item={item} develop={item.develop} onClose={close} />
      ) : null}
      {open === 'repair' ? <RepairSheet item={item} onClose={close} /> : null}
      {open === 'sell' ? <SellSheet item={item} onClose={close} /> : null}
      {open === 'list' ? <ListSheet asset={asset} onClose={close} /> : null}
      {open === 'auction' ? <AuctionSheet asset={asset} onClose={close} /> : null}
    </View>
  );
}

/* ---------- المقر ---------- */

function Headquarters({ item }: { readonly item: PropertyDetailsDto }) {
  const act = useAct();
  const { hq } = item;
  const personal = item.ownerKind !== 'company';
  const isHq = item.use === 'hq';
  const set = (on: boolean) =>
    act.run(
      `hq:${item.id}:${on}`,
      () => api('setHeadquarters', { params: { id: item.id }, body: { on } }),
      { touch: TOUCH, done: on ? t.property.hqDone : t.property.hqLeft },
    );
  const parts = [
    ['location', hq.location],
    ['area', hq.area],
    ['type', hq.type],
    ['development', hq.development],
  ] as const;
  return (
    <Section title={isHq ? t.property.uses.hq : t.property.hqTitle}>
      <Card>
        <View style={styles.hq}>
          <Txt v="label" c="inkSoft">
            {t.property.hqBody}
          </Txt>
          {parts.map(([part, value]) => (
            <View key={part} style={styles.part}>
              <Txt v="label" style={styles.partName}>
                {t.property.parts[part]}
              </Txt>
              <View style={styles.grow}>
                <Progress value={value} label={t.property.parts[part]} height={7} />
              </View>
              <Txt v="label" w="semibold" style={styles.partValue}>
                {Math.round(value * 100)}
              </Txt>
            </View>
          ))}
        </View>
        {isHq ? null : <Detail label={t.property.hqNow} value={money(hq.dayNowMinor, 'SAR')} />}
        <Detail
          label={isHq ? t.property.hqNow : t.property.hqAfter}
          value={`${money(hq.dayAfterMinor, 'SAR')}  ${factor(item.hqFactorPpm)}`}
          strong
          last
        />
      </Card>
      {isHq || hq.currentLabel === null ? null : (
        <Txt v="label" c="inkSoft">
          {t.property.hqInstead(hq.currentLabel)}
        </Txt>
      )}
      {item.mine && personal && (isHq || item.use === 'idle') ? (
        <Button
          testID="set-hq"
          kind="secondary"
          label={isHq ? t.property.leaveHq : t.property.setHq}
          busy={act.busy !== null}
          disabled={item.busy}
          onPress={() => void set(!isHq)}
        />
      ) : null}
    </Section>
  );
}

/* ---------- الإدارة ---------- */

function Manage({
  item,
  setOpen,
}: {
  readonly item: PropertyDetailsDto;
  readonly setOpen: (open: Open) => void;
}) {
  const router = useRouter();
  const act = useAct();
  const now = useServerNow();
  const show = (minor: string) => money(minor, item.currency);
  const free = !item.busy && (item.use === 'idle' || item.use === 'lease');
  const rent = item.rent;
  const listing = item.listing;
  if (listing !== null) {
    return (
      <Notice tone="info" icon="tag" title={t.property.listed} text={show(listing.priceMinor)}>
        <Button
          kind="secondary"
          label={t.market.withdraw}
          busy={act.busy !== null}
          onPress={() =>
            void act.run(
              `withdraw:${listing.id}`,
              () => api('cancelListing', { params: { id: listing.id } }),
              { touch: TOUCH, done: t.market.withdrawn },
            )
          }
        />
      </Notice>
    );
  }
  const actions = [
    ...(item.type !== 'land' && free
      ? [
          {
            id: 'rent' as const,
            icon: 'key' as const,
            title: rent === null ? t.property.offerRent : t.property.rentTitle,
            subtitle:
              rent === null
                ? `${t.property.fairRent} ${show(item.fairRentMinor)}`
                : rent.tenant === null
                  ? t.property.waiting
                  : t.property.tenant(rent.tenant),
          },
        ]
      : []),
    ...(item.develop === null || item.busy
      ? []
      : [
          {
            id: 'develop' as const,
            icon: 'crane' as const,
            title: t.property.develop,
            subtitle: show(item.develop.priceMinor),
          },
        ]),
    ...(item.repairMinor === '0' || item.busy
      ? []
      : [
          {
            id: 'repair' as const,
            icon: 'wrench' as const,
            title: t.property.repair,
            subtitle: show(item.repairMinor),
          },
        ]),
    ...(free
      ? [
          {
            id: 'list' as const,
            icon: 'tag' as const,
            title: t.property.list,
            subtitle: t.market.listHint,
          },
          {
            id: 'auction' as const,
            icon: 'gavel' as const,
            title: t.property.auction,
            subtitle: t.market.auctionHint,
          },
          {
            id: 'sell' as const,
            icon: 'coins' as const,
            title: t.property.sellNow,
            subtitle: show(item.sellNowMinor),
          },
        ]
      : []),
  ];
  return (
    <Section title={t.property.manage}>
      {item.type === 'land' && item.use === 'idle' && !item.busy ? (
        <Card tone="mint">
          <NavRow
            testID="build-here"
            icon="crane"
            title={t.build.land}
            subtitle={t.build.landHint}
            onPress={() => router.push({ pathname: '/projects/new', params: { id: item.id } })}
            last
          />
        </Card>
      ) : item.use === 'building' ? (
        <Card>
          <NavRow
            testID="open-projects"
            icon="crane"
            title={t.build.title}
            onPress={() => router.push('/projects')}
            last
          />
        </Card>
      ) : null}
      {rent === null || rent.tenant === null ? null : (
        <Card tone="mint">
          <Detail
            label={t.property.tenant(rent.tenant)}
            value={show(rent.rentMinor ?? rent.askedMinor)}
            strong
          />
          <Detail
            label={t.property.rentTitle}
            value={rent.at === null ? '' : t.property.contractEnds(when(rent.at, now))}
            last
          />
        </Card>
      )}
      {actions.length === 0 ? (
        item.companyId === null || item.use !== 'branch' ? (
          <Txt c="inkSoft">{t.property.cantManage}</Txt>
        ) : null
      ) : (
        <Card>
          {actions.map(({ id, ...row }, index) => (
            <NavRow
              key={id}
              testID={`manage-${id}`}
              {...row}
              onPress={() => setOpen(id)}
              last={index === actions.length - 1 && item.companyId === null}
            />
          ))}
          {item.companyId === null ? null : (
            <NavRow
              icon="briefcase"
              title={t.property.openCompany}
              subtitle={item.owner ?? undefined}
              onPress={() =>
                router.push({
                  pathname: '/company/[id]',
                  params: { id: item.companyId ?? '' },
                })
              }
              last
            />
          )}
        </Card>
      )}
    </Section>
  );
}

interface SheetProps {
  readonly item: PropertyDetailsDto;
  readonly onClose: () => void;
}

function BuySheet({ item, onClose }: SheetProps) {
  const act = useAct();
  const mine = useRead('companies', {});
  const firms = (mine.data?.companies ?? []).filter(
    ({ status, role, currency }) =>
      status === 'active' && currency === item.currency && (role === 'owner' || role === 'ceo'),
  );
  const [buyer, setBuyer] = useState('me');
  const total = item.priceMinor ?? '0';
  const rent = BigInt(item.fairRentMinor) - BigInt(item.maintenanceMinor);
  const show = (minor: string) => money(minor, item.currency);
  const buy = async () => {
    const body = { priceMinor: total, ...(buyer === 'me' ? {} : { companyId: buyer }) };
    const done = await act.run(
      `property-buy:${item.id}:${JSON.stringify(body)}`,
      (options) => api('buyProperty', { params: { id: item.id }, body }, options),
      { touch: TOUCH, done: t.property.bought, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="property-sheet"
      title={t.property.buyTitle}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{ label: t.market.pay(show(total)), onPress: () => void buy() }}
    >
      <Card tone="mint">
        <Detail label={t.property.price} value={show(item.valueMinor)} />
        <Detail label={t.property.fee} value={show(item.feeMinor ?? '0')} />
        <Detail label={t.property.total} value={show(total)} strong />
        {rent <= 0n ? null : (
          <Detail
            label={t.property.payback}
            value={days(Math.ceil(Number(total) / Number(rent)))}
          />
        )}
        <Detail label={t.property.upkeep} value={show(item.maintenanceMinor)} last />
      </Card>
      {firms.length === 0 ? null : (
        <Options
          label={t.market.buyAs}
          testID="buyer"
          value={buyer}
          onChange={setBuyer}
          options={[
            { value: 'me', label: t.market.me, icon: 'person' },
            ...firms.map(({ id, name, cashMinor, currency }) => ({
              value: id,
              label: name,
              side: money(cashMinor, currency),
              icon: 'briefcase' as const,
            })),
          ]}
        />
      )}
    </ActionSheet>
  );
}

function OfferSheet({
  listingId,
  onClose,
}: {
  readonly listingId: string;
  readonly onClose: () => void;
}) {
  const query = useRead('listings', { query: { kind: 'property' } });
  const listing: ListingDto | undefined = query.data?.items.find(({ id }) => id === listingId);
  if (listing !== undefined) return <ListingSheet listing={listing} onClose={onClose} />;
  return (
    <ActionSheet open title={t.property.seeOffer} onClose={onClose}>
      <Load query={query}>{() => <Txt c="inkSoft">{t.property.offersEmpty}</Txt>}</Load>
    </ActionSheet>
  );
}

function RentSheet({ item, onClose }: SheetProps) {
  const act = useAct();
  const offered = item.rent !== null;
  const price = useAmount(item.currency, BigInt(item.rent?.askedMinor ?? item.fairRentMinor));
  const fair = Number(item.fairRentMinor);
  const wait =
    price.minor === null
      ? undefined
      : tenantWaitHours(price.minor, BigInt(item.fairRentMinor), item.id);
  const ratio = price.minor === null ? 1 : Number(price.minor) / fair;
  const save = async (rentMinor: string | null) => {
    const done = await act.run(
      `rent:${item.id}:${rentMinor}`,
      () => api('rentProperty', { params: { id: item.id }, body: { rentMinor } }),
      {
        touch: TOUCH,
        done: rentMinor === null ? t.property.rentStopped : t.property.rentOffered,
        inline: true,
      },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="rent-sheet"
      title={t.property.rentTitle}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: offered ? t.property.changeRent : t.property.offerRent,
        disabled: price.minor === null || wait === null,
        onPress: () => void save(price.minor?.toString() ?? null),
      }}
      {...(offered
        ? { secondary: { label: t.property.stopRent, onPress: () => void save(null) } }
        : {})}
    >
      <Txt c="inkSoft">{t.property.rentBody}</Txt>
      <MoneyField
        testID="rent-price"
        label={t.property.rentPrice}
        input={price}
        hint={`${t.property.fairRent} ${money(item.fairRentMinor, item.currency)}`}
      />
      {price.minor === null ? null : (
        <Notice
          tone={wait === null ? 'danger' : ratio > 1.08 ? 'warning' : 'success'}
          text={
            wait === null
              ? t.property.rentNever
              : ratio > 1.08
                ? t.property.rentSlow
                : t.property.rentGood
          }
        />
      )}
    </ActionSheet>
  );
}

function DevelopSheet({
  item,
  develop,
  onClose,
}: SheetProps & { readonly develop: NonNullable<PropertyDetailsDto['develop']> }) {
  const act = useAct();
  const show = (minor: string) => money(minor, item.currency);
  const start = async () => {
    const done = await act.run(
      `develop:${item.id}:${develop.priceMinor}`,
      (options) =>
        api(
          'developProperty',
          { params: { id: item.id }, body: { priceMinor: develop.priceMinor } },
          options,
        ),
      { touch: TOUCH, done: t.property.developed, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      title={t.property.develop}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: `${t.property.develop}  ${show(develop.priceMinor)}`,
        onPress: () => void start(),
      }}
    >
      <Txt c="inkSoft">{t.property.developBody}</Txt>
      <Card tone="mint">
        <Detail
          label={t.property.development}
          value={t.property.level(item.development + 1, MAX_DEVELOPMENT)}
        />
        <Detail label={t.property.developTime} value={duration(develop.hours * 3_600)} />
        <Detail label={t.property.marketValue} value={show(item.valueMinor)} />
        <Detail label={t.property.valueAfter} value={show(develop.valueAfterMinor)} strong />
        <Detail label={t.property.hqAfterDevelop} value={factor(develop.hqFactorAfterPpm)} last />
      </Card>
    </ActionSheet>
  );
}

function RepairSheet({ item, onClose }: SheetProps) {
  const act = useAct();
  const repair = async () => {
    const body = { priceMinor: item.repairMinor };
    const done = await act.run(
      `repair:${item.id}:${item.repairMinor}`,
      (options) => api('repairProperty', { params: { id: item.id }, body }, options),
      { touch: TOUCH, done: t.property.repaired, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      title={t.property.repair}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: `${t.property.repair}  ${money(item.repairMinor, item.currency)}`,
        onPress: () => void repair(),
      }}
    >
      <Txt c="inkSoft">{t.property.repairBody}</Txt>
      <Card tone="mint">
        <Detail label={t.property.condition} value={percent(item.conditionPpm)} last />
      </Card>
    </ActionSheet>
  );
}

function SellSheet({ item, onClose }: SheetProps) {
  const router = useRouter();
  const act = useAct();
  const sell = async () => {
    const done = await act.run(
      `property-sell:${item.id}:${item.sellNowMinor}`,
      (options) =>
        api(
          'sellProperty',
          { params: { id: item.id }, body: { priceMinor: item.sellNowMinor } },
          options,
        ),
      { touch: TOUCH, done: t.property.sold, inline: true },
    );
    if (done !== undefined) {
      onClose();
      router.replace({ pathname: '/property', params: { tab: 'mine' } });
    }
  };
  return (
    <ActionSheet
      open
      title={t.property.sellNow}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.market.sellNowAction(money(item.sellNowMinor, item.currency)),
        danger: true,
        onPress: () => void sell(),
      }}
    >
      <Txt c="inkSoft">{t.property.sellNowBody}</Txt>
      <Card tone="mint">
        <Detail label={t.property.marketValue} value={money(item.valueMinor, item.currency)} last />
      </Card>
    </ActionSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  head: { gap: space.sm },
  hq: { gap: 9, paddingVertical: 12 },
  part: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  partName: { width: 62 },
  partValue: { width: 34 },
  grow: { flex: 1 },
});
