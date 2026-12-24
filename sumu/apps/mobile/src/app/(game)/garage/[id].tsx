import type { VehicleDetailsDto } from '@sumu/contracts';
import { INSPECTION_MINOR } from '@sumu/economy';
import { space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { GARAGE_TOUCH, RARITY_TONE, VehiclePicture } from '../../../features/garage.tsx';
import { AuctionSheet, ListingSheet, ListSheet } from '../../../features/trade.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { counted, dateOnly, duration, money, percent, when } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { leftUntil } from '../../../lib/time-left.ts';
import { t } from '../../../strings/index.ts';
import { ActionSheet } from '../../../ui/ActionSheet.tsx';
import { Button } from '../../../ui/Button.tsx';
import { useLayout } from '../../../ui/layout.ts';
import { Load } from '../../../ui/Load.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Options } from '../../../ui/Options.tsx';
import { Card, Detail, NavRow, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Stats } from '../../../ui/Stats.tsx';
import { Tag, Tags } from '../../../ui/Tag.tsx';
import { Txt } from '../../../ui/Txt.tsx';

type Open = 'sell' | 'list' | 'auction' | 'repair' | 'insure' | 'move' | 'inspect' | 'offer' | null;

/** مركبة وحدة: حالتها وسجلها كامل، وإدارتها لو كانت لك أو لشركتك. */
export default function VehicleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useRead('vehicle', { params: { id } });
  const [open, setOpen] = useState<Open>(null);
  const item = query.data;
  return (
    <Screen
      testID="vehicle"
      title={item?.name ?? t.garage.title}
      fallback="/garage"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
      footer={
        item === undefined || item.mine || item.listing === null ? null : (
          <Button
            testID="see-vehicle-offer"
            label={t.garage.seeOffer}
            onPress={() => setOpen('offer')}
          />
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
  readonly item: VehicleDetailsDto;
  readonly open: Open;
  readonly setOpen: (open: Open) => void;
}) {
  const { width, margin } = useLayout();
  const now = useServerNow();
  const show = (minor: string) => money(minor, item.currency);
  const close = () => setOpen(null);
  const price = item.listing?.priceMinor ?? item.valueMinor;
  const asset = {
    kind: 'vehicle' as const,
    assetId: item.id,
    title: item.name,
    currency: item.currency,
    max: 1,
    suggestedMinor: item.valueMinor,
  };
  return (
    <View style={styles.body}>
      <VehiclePicture
        image={item.image}
        rarity={item.rarity}
        width={width - margin * 2}
        height={Math.min(230, width * 0.52)}
      />
      <View style={styles.head}>
        <Txt v="title" w="bold" c="inkStrong">
          {show(price)}
        </Txt>
        <Tags>
          <Tag text={item.kindName} tone="gray" />
          <Tag text={t.garage.rarity[item.rarity]} tone={RARITY_TONE[item.rarity]} />
          <Tag text={item.city.name} tone="gray" />
          {item.mine ? <Tag text={t.garage.uses[item.use]} /> : null}
        </Tags>
      </View>
      {item.until === null || item.use === 'rented' ? null : (
        <Notice icon="truck" text={t.garage.arrives(leftUntil(item.until, now))} />
      )}
      <Stats
        items={[
          {
            label: t.garage.condition,
            value: item.conditionPpm === null ? item.condition : percent(item.conditionPpm),
            ...(item.conditionPpm === null ? {} : { hint: item.condition }),
          },
          {
            label: t.garage.mileage,
            value: t.garage.kmCount(item.mileageKm.toLocaleString('en-US')),
          },
          { label: t.garage.marketValue, value: show(item.valueMinor) },
          {
            label: t.garage.insurance,
            value: item.insuredUntil === null ? t.garage.notInsured : dateOnly(item.insuredUntil),
          },
        ]}
      />
      {item.mine ? <Manage item={item} setOpen={setOpen} /> : null}
      {!item.mine && !item.fullHistory ? (
        <Notice icon="search" title={t.garage.inspect} text={t.garage.inspectBody}>
          <Button
            testID="inspect"
            kind="secondary"
            label={t.garage.inspectFor(money(INSPECTION_MINOR.toString(), 'SAR'))}
            onPress={() => setOpen('inspect')}
          />
        </Notice>
      ) : null}
      <Section title={t.garage.vin}>
        <Card>
          <Detail label={t.garage.vin} value={item.vin} latin />
          <Detail label={t.garage.plate} value={item.plate} />
          <Detail label={t.garage.colour} value={item.colour} />
          <Detail label={t.garage.owner} value={item.owner ?? t.property.market} />
          {item.mine ? (
            <>
              <Detail label={t.garage.paid} value={show(item.costMinor)} />
              <Detail label={t.garage.upkeep} value={show(item.upkeepMinor)} />
            </>
          ) : null}
          <Detail label={t.garage.tabs.market} value={counted(item.seats, t.garage.seats)} last />
        </Card>
      </Section>
      {item.history.length === 0 ? null : (
        <Section title={t.garage.history}>
          <Card>
            {item.history.map((event, index) => (
              <Detail
                key={`${event.at}-${event.kind}-${index}`}
                label={`${t.garage.events[event.kind] ?? event.kind}${
                  event.detail === null ? '' : ` (${event.detail})`
                }${event.owner === null ? '' : `، ${event.owner}`}`}
                value={event.priceMinor === null ? when(event.at, now) : show(event.priceMinor)}
                last={index === item.history.length - 1}
              />
            ))}
          </Card>
          {item.fullHistory ? null : (
            <Txt v="label" c="inkSoft">
              {t.garage.hiddenHistory}
            </Txt>
          )}
          <Txt v="label" c="inkSoft">
            {t.garage.fines}
          </Txt>
        </Section>
      )}
      {open === 'list' ? <ListSheet asset={asset} onClose={close} /> : null}
      {open === 'auction' ? <AuctionSheet asset={asset} onClose={close} /> : null}
      {open === 'move' ? <MoveSheet item={item} onClose={close} /> : null}
      {open === 'offer' && item.listing !== null ? (
        <Offer listingId={item.listing.id} onClose={close} />
      ) : null}
      {open === 'sell' || open === 'repair' || open === 'insure' || open === 'inspect' ? (
        <Priced item={item} kind={open} onClose={close} />
      ) : null}
    </View>
  );
}

function Manage({
  item,
  setOpen,
}: {
  readonly item: VehicleDetailsDto;
  readonly setOpen: (open: Open) => void;
}) {
  const act = useAct();
  const show = (minor: string) => money(minor, item.currency);
  const { listing } = item;
  if (listing !== null) {
    return (
      <Notice icon="tag" title={t.garage.listed} text={show(listing.priceMinor)}>
        <Button
          kind="secondary"
          label={t.market.withdraw}
          busy={act.busy !== null}
          onPress={() =>
            void act.run(
              `withdraw:${listing.id}`,
              () => api('cancelListing', { params: { id: listing.id } }),
              { touch: GARAGE_TOUCH, done: t.market.withdrawn },
            )
          }
        />
      </Notice>
    );
  }
  const rented = item.use === 'rented';
  const idle = item.use === 'idle' && !item.busy;
  const rent = () =>
    act.run(
      `rent:${item.id}:${rented}`,
      () => api('rentVehicle', { params: { id: item.id }, body: { on: !rented } }),
      { touch: GARAGE_TOUCH, done: rented ? t.garage.rentStopped : t.garage.rentStarted },
    );
  const person = item.ownerKind === 'character';
  const actions = [
    ...((idle || rented) && item.rentMinor !== '0'
      ? [
          {
            id: 'rent',
            icon: 'key' as const,
            title: rented ? t.garage.stopRent : t.garage.rent,
            subtitle: t.garage.rentOn(show(item.rentMinor)),
            onPress: () => void rent(),
          },
        ]
      : []),
    ...(idle && item.repairMinor !== '0'
      ? [
          {
            id: 'repair',
            icon: 'wrench' as const,
            title: t.garage.repair,
            subtitle: show(item.repairMinor),
            onPress: () => setOpen('repair'),
          },
        ]
      : []),
    ...(item.premiumMinor === '0'
      ? []
      : [
          {
            id: 'insure',
            icon: 'shield' as const,
            title: t.garage.insure,
            subtitle: show(item.premiumMinor),
            onPress: () => setOpen('insure'),
          },
        ]),
    ...(idle && item.moves.length > 0
      ? [
          {
            id: 'move',
            icon: 'truck' as const,
            title: t.garage.move,
            subtitle: t.garage.moveHint,
            onPress: () => setOpen('move'),
          },
        ]
      : []),
    ...(idle && person
      ? [
          {
            id: 'list',
            icon: 'tag' as const,
            title: t.garage.list,
            subtitle: t.market.listHint,
            onPress: () => setOpen('list'),
          },
          ...(item.kind === 'plane'
            ? []
            : [
                {
                  id: 'auction',
                  icon: 'gavel' as const,
                  title: t.garage.auction,
                  subtitle: t.market.auctionHint,
                  onPress: () => setOpen('auction'),
                },
              ]),
        ]
      : []),
    ...(idle
      ? [
          {
            id: 'sell',
            icon: 'coins' as const,
            title: t.garage.sellNow,
            subtitle: t.garage.sellNowHint,
            onPress: () => setOpen('sell'),
          },
        ]
      : []),
  ];
  if (actions.length === 0) return null;
  return (
    <Card>
      {actions.map((action, index) => (
        <NavRow
          key={action.id}
          testID={`vehicle-${action.id}`}
          icon={action.icon}
          title={action.title}
          subtitle={action.subtitle}
          onPress={action.onPress}
          last={index === actions.length - 1}
        />
      ))}
    </Card>
  );
}

/** إجراء بسعر معلن: بيع فوري أو إصلاح أو تأمين أو فحص. */
function Priced({
  item,
  kind,
  onClose,
}: {
  readonly item: VehicleDetailsDto;
  readonly kind: 'sell' | 'repair' | 'insure' | 'inspect';
  readonly onClose: () => void;
}) {
  const router = useRouter();
  const act = useAct();
  const show = (minor: string) => money(minor, item.currency);
  const params = { id: item.id };
  const look = {
    sell: {
      title: t.garage.sellNow,
      body: t.garage.sellNowHint,
      minor: item.sellNowMinor,
      action: t.garage.sellFor(show(item.sellNowMinor)),
      done: t.garage.sold(show(item.sellNowMinor)),
      danger: true,
    },
    repair: {
      title: t.garage.repair,
      body: `${t.garage.condition} ${item.conditionPpm === null ? item.condition : percent(item.conditionPpm)}`,
      minor: item.repairMinor,
      action: `${t.garage.repair}، ${show(item.repairMinor)}`,
      done: t.garage.repaired,
      danger: false,
    },
    insure: {
      title: t.garage.insure,
      body: t.garage.insureHint,
      minor: item.premiumMinor,
      action: `${t.garage.insure}، ${show(item.premiumMinor)}`,
      done: t.garage.insured,
      danger: false,
    },
    inspect: {
      title: t.garage.inspect,
      body: t.garage.inspectBody,
      minor: INSPECTION_MINOR.toString(),
      action: t.garage.inspectFor(money(INSPECTION_MINOR.toString(), 'SAR')),
      done: t.garage.inspected,
      danger: false,
    },
  }[kind];
  const run = async () => {
    const body = { priceMinor: look.minor };
    const done = await act.run<unknown>(
      `${kind}:${item.id}:${look.minor}`,
      (options) =>
        kind === 'sell'
          ? api('sellVehicle', { params, body }, options)
          : kind === 'repair'
            ? api('repairVehicle', { params, body }, options)
            : kind === 'insure'
              ? api('insureVehicle', { params, body }, options)
              : api('inspectVehicle', { params }, options),
      { touch: GARAGE_TOUCH, done: look.done, inline: true },
    );
    if (done === undefined) return;
    onClose();
    if (kind === 'sell') router.replace('/garage');
  };
  return (
    <ActionSheet
      open
      testID={`${kind}-sheet`}
      title={look.title}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{ label: look.action, danger: look.danger, onPress: () => void run() }}
    >
      <Txt w="bold" c="inkStrong">
        {item.name}
      </Txt>
      <Txt c="inkSoft">{look.body}</Txt>
      {kind !== 'sell' ? null : (
        <Card>
          <Detail label={t.garage.marketValue} value={show(item.valueMinor)} />
          <Detail label={t.garage.paid} value={show(item.costMinor)} last />
        </Card>
      )}
    </ActionSheet>
  );
}

function MoveSheet({
  item,
  onClose,
}: {
  readonly item: VehicleDetailsDto;
  readonly onClose: () => void;
}) {
  const act = useAct();
  const [to, setTo] = useState(item.moves[0]?.city.id ?? '');
  const chosen = item.moves.find(({ city }) => city.id === to);
  const move = async () => {
    if (chosen === undefined) return;
    const body = { to, priceMinor: chosen.priceMinor };
    const done = await act.run(
      `move:${item.id}:${JSON.stringify(body)}`,
      (options) => api('moveVehicle', { params: { id: item.id }, body }, options),
      { touch: GARAGE_TOUCH, done: t.garage.moving, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="move-sheet"
      title={t.garage.move}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.garage.ship(money(chosen?.priceMinor ?? '0', item.currency)),
        disabled: chosen === undefined,
        onPress: () => void move(),
      }}
    >
      <Options
        label={t.garage.moveTo}
        testID="move-to"
        value={to}
        onChange={setTo}
        options={item.moves.map(({ city, priceMinor, minutes }) => ({
          value: city.id,
          label: city.name,
          hint: duration(minutes * 60),
          side: money(priceMinor, item.currency),
        }))}
      />
    </ActionSheet>
  );
}

function Offer({
  listingId,
  onClose,
}: {
  readonly listingId: string;
  readonly onClose: () => void;
}) {
  const query = useRead('listings', { query: { kind: 'vehicle' } });
  const listing = query.data?.items.find(({ id }) => id === listingId);
  return listing === undefined ? null : <ListingSheet listing={listing} onClose={onClose} />;
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  head: { gap: space.sm },
});
