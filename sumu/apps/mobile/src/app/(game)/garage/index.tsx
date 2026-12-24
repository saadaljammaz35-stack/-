import type { ListingDto, VehicleOfferDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  GARAGE_TOUCH,
  RARITY_TONE,
  VehicleCard,
  VehiclePicture,
} from '../../../features/garage.tsx';
import { ListingItem } from '../../../features/trade.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { counted, money } from '../../../lib/format.ts';
import { refresh, useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { ActionSheet } from '../../../ui/ActionSheet.tsx';
import { Hero, HeroText } from '../../../ui/Hero.tsx';
import { useLayout } from '../../../ui/layout.ts';
import { Load } from '../../../ui/Load.tsx';
import { Money } from '../../../ui/Money.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Press } from '../../../ui/Press.tsx';
import { Card, Detail, NavRow } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Empty } from '../../../ui/States.tsx';
import { Tag, Tags } from '../../../ui/Tag.tsx';
import { Txt } from '../../../ui/Txt.tsx';

type Tab = 'mine' | 'market' | 'offers';

export default function Garage() {
  const { tab: asked } = useLocalSearchParams<{ tab?: Tab }>();
  const [tab, setTab] = useState<Tab>(asked ?? 'mine');
  const [busy, setBusy] = useState(false);
  const reload = async () => {
    setBusy(true);
    await refresh('garage');
    setBusy(false);
  };
  return (
    <Screen
      testID="garage"
      title={t.garage.title}
      onRefresh={() => void reload()}
      refreshing={busy}
    >
      <View style={styles.body}>
        <Segments<Tab>
          label={t.garage.title}
          value={tab}
          onChange={setTab}
          options={(['mine', 'market', 'offers'] as const).map((value) => ({
            value,
            label: t.garage.tabs[value],
          }))}
        />
        {tab === 'mine' ? (
          <Mine onBrowse={() => setTab('market')} />
        ) : tab === 'market' ? (
          <Dealers onBought={() => setTab('mine')} />
        ) : (
          <Offers />
        )}
      </View>
    </Screen>
  );
}

function Mine({ onBrowse }: { readonly onBrowse: () => void }) {
  const router = useRouter();
  const { width, margin } = useLayout();
  const query = useRead('garage', {});
  return (
    <Load query={query}>
      {(data) =>
        data.items.length === 0 ? (
          <Empty
            icon="car"
            title={t.garage.empty}
            body={t.garage.emptyBody}
            action={{ label: t.garage.browse, onPress: onBrowse }}
          />
        ) : (
          <>
            <Hero label={t.garage.value}>
              <Money
                testID="garage-value"
                minor={data.valueMinor}
                currency={data.currency}
                decimals="auto"
                size={32}
                currencySize={16}
                color={colors.offWhite}
                spokenLabel={t.garage.value}
              />
              <HeroText>{`${t.garage.rentDay} ${money(data.rentMinor, data.currency)}`}</HeroText>
            </Hero>
            {data.items.map((item) => (
              <VehicleCard
                key={item.id}
                item={item}
                width={width - margin * 2}
                onPress={() => router.push({ pathname: '/garage/[id]', params: { id: item.id } })}
              />
            ))}
          </>
        )
      }
    </Load>
  );
}

function Dealers({ onBought }: { readonly onBought: () => void }) {
  const query = useRead('vehicleMarket', {});
  const { width, margin } = useLayout();
  const [kind, setKind] = useState('all');
  const [pick, setPick] = useState<VehicleOfferDto | null>(null);
  const tile = width - margin * 2;
  return (
    <Load query={query}>
      {(data) => {
        const kinds = [...new Map(data.items.map((item) => [item.kind, item.kindName]))];
        const shown = data.items.filter((item) => kind === 'all' || item.kind === kind);
        return (
          <>
            <Segments
              label={t.garage.title}
              value={kind}
              onChange={setKind}
              options={[
                { value: 'all', label: t.common.all },
                ...kinds.map(([value, label]) => ({ value: value as string, label })),
              ]}
            />
            <Txt w="bold" c="inkStrong" accessibilityRole="header">
              {t.garage.inCity(data.city.name)}
            </Txt>
            {shown.map((item) => (
              <Press
                key={item.model}
                testID={`offer-${item.model}`}
                onPress={() => setPick(item)}
                accessibilityLabel={`${item.name}، ${money(item.totalMinor, item.currency)}`}
                style={styles.offer}
              >
                <VehiclePicture
                  image={item.image}
                  rarity={item.rarity}
                  width={tile - 16}
                  height={Math.min(170, tile * 0.4)}
                />
                <View style={styles.text}>
                  <View style={styles.row}>
                    <Txt w="bold" c="inkStrong" style={styles.grow}>
                      {item.name}
                    </Txt>
                    <Txt w="bold" c="inkStrong">
                      {money(item.totalMinor, item.currency)}
                    </Txt>
                  </View>
                  <Txt v="label" c="inkSoft">
                    {`${item.about}، ${counted(item.seats, t.garage.seats)}`}
                  </Txt>
                  <Tags>
                    <Tag text={t.garage.rarity[item.rarity]} tone={RARITY_TONE[item.rarity]} />
                    {item.companyOnly ? <Tag text={t.garage.company} tone="gray" /> : null}
                    {item.left === null ? null : (
                      <Tag
                        text={item.left === 0 ? t.garage.soldOut : t.garage.left(String(item.left))}
                        tone={item.left === 0 ? 'red' : 'gold'}
                      />
                    )}
                  </Tags>
                </View>
              </Press>
            ))}
            {pick === null ? null : (
              <BuySheet
                item={pick}
                colours={data.colours}
                onClose={() => setPick(null)}
                onDone={() => {
                  setPick(null);
                  onBought();
                }}
              />
            )}
          </>
        );
      }}
    </Load>
  );
}

function BuySheet({
  item,
  colours,
  onClose,
  onDone,
}: {
  readonly item: VehicleOfferDto;
  readonly colours: readonly string[];
  readonly onClose: () => void;
  readonly onDone: () => void;
}) {
  const router = useRouter();
  const act = useAct();
  const { width, margin } = useLayout();
  const [colour, setColour] = useState(colours[0] ?? '');
  const companies = useRead('companies', {});
  const firms = (companies.data?.companies ?? []).filter(
    ({ status, role, currency }) =>
      status === 'active' && (role === 'owner' || role === 'ceo') && currency === item.currency,
  );
  const [buyer, setBuyer] = useState(item.companyOnly ? '' : 'me');
  const chosen = buyer === '' ? (firms[0]?.id ?? '') : buyer;
  const blocked = item.left === 0 || chosen === '';
  const buy = async () => {
    const body = {
      model: item.model,
      colour,
      totalMinor: item.totalMinor,
      ...(chosen === 'me' ? {} : { companyId: chosen }),
    };
    const done = await act.run(
      `vehicle:${JSON.stringify(body)}`,
      (options) => api('buyVehicle', { body }, options),
      { touch: [...GARAGE_TOUCH, 'company'], done: t.garage.bought, inline: true },
    );
    if (done !== undefined) onDone();
  };
  return (
    <ActionSheet
      open
      testID="buy-vehicle-sheet"
      title={item.name}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label:
          item.left === 0 ? t.garage.soldOut : t.garage.buy(money(item.totalMinor, item.currency)),
        disabled: blocked,
        onPress: () => void buy(),
      }}
    >
      <VehiclePicture
        image={item.image}
        rarity={item.rarity}
        width={width - margin * 2}
        height={150}
      />
      <Txt v="label" w="semibold">
        {`${t.garage.colour}: ${colour}`}
      </Txt>
      <View accessibilityRole="radiogroup" accessibilityLabel={t.garage.colour} style={styles.dots}>
        {colours.map((name) => (
          <Press
            key={name}
            accessibilityRole="radio"
            accessibilityState={{ checked: name === colour, selected: name === colour }}
            accessibilityLabel={name}
            onPress={() => setColour(name)}
            style={[styles.dot, name === colour && styles.picked]}
          >
            <View
              style={[
                styles.paint,
                { backgroundColor: t.garage.colourHex[name] ?? colors.inkFaint },
              ]}
            />
          </Press>
        ))}
      </View>
      {item.companyOnly && firms.length === 0 ? (
        <Notice tone="warning" text={t.garage.companyOnly} />
      ) : null}
      {firms.length === 0 ? null : (
        <Segments
          label={t.garage.buyAs}
          value={chosen}
          onChange={setBuyer}
          options={[
            ...(item.companyOnly ? [] : [{ value: 'me', label: t.garage.me }]),
            ...firms.map(({ id, name }) => ({ value: id, label: name })),
          ]}
        />
      )}
      <Card>
        <Detail label={t.garage.price} value={money(item.priceMinor, item.currency)} />
        <Detail
          label={t.garage.registration}
          value={money(
            (BigInt(item.totalMinor) - BigInt(item.priceMinor)).toString(),
            item.currency,
          )}
        />
        <Detail label={t.garage.total} value={money(item.totalMinor, item.currency)} strong last />
      </Card>
      {item.rentMinor === '0' ? null : (
        <Txt v="label" c="inkSoft">
          {t.garage.rentHint(money(item.rentMinor, item.currency))}
        </Txt>
      )}
      {item.kind === 'plane' || item.currency !== 'SAR' ? null : (
        <Card>
          <NavRow
            testID="finance-vehicle"
            icon="calendar"
            title={t.garage.finance}
            subtitle={t.garage.financeBody}
            onPress={() => {
              onClose();
              router.push({
                pathname: '/bank/finance/apply',
                params: { product: 'vehicle', ref: item.model, colour, title: item.name },
              });
            }}
            last
          />
        </Card>
      )}
    </ActionSheet>
  );
}

function Offers() {
  const router = useRouter();
  const query = useRead('listings', { query: { kind: 'vehicle' } });
  const show = (listing: ListingDto) =>
    router.push({ pathname: '/garage/[id]', params: { id: listing.assetId } });
  return (
    <Load query={query}>
      {({ items }) =>
        items.length === 0 ? (
          <Empty icon="car" title={t.garage.offersEmpty} body={t.garage.offersEmptyBody} />
        ) : (
          <Card>
            {items.map((listing, index) => (
              <ListingItem
                key={listing.id}
                listing={listing}
                onPress={() => show(listing)}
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
  offer: {
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    padding: 7,
    gap: 9,
  },
  text: { gap: 6, paddingHorizontal: 7, paddingBottom: 7 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  grow: { flexGrow: 1 },
  dots: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 },
  dot: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 2,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  picked: { borderColor: colors.greenDarker },
  paint: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.fieldBorder,
  },
});
