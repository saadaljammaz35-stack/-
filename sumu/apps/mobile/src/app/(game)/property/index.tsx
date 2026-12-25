import type { PropertyDto } from '@sumu/contracts';
import { CITY_IDS } from '@sumu/economy';
import { colors, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { changeText } from '../../../features/pictures.tsx';
import { askingOf, CityMap, PropertyCard } from '../../../features/property.tsx';
import { counted, money } from '../../../lib/format.ts';
import { refresh, useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { Hero, HeroText } from '../../../ui/Hero.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Money } from '../../../ui/Money.tsx';
import { Card, NavRow } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Empty } from '../../../ui/States.tsx';
import { Txt } from '../../../ui/Txt.tsx';

type Tab = 'market' | 'mine' | 'offers';
type Sort = 'cheap' | 'big' | 'yield' | 'hq';
type View_ = 'list' | 'map';

const yieldOf = (item: PropertyDto) => Number(item.fairRentMinor) / Number(askingOf(item));
const ORDER: Readonly<Record<Sort, (a: PropertyDto, b: PropertyDto) => number>> = {
  cheap: (a, b) => Number(BigInt(askingOf(a)) - BigInt(askingOf(b))),
  big: (a, b) => b.area - a.area,
  yield: (a, b) => yieldOf(b) - yieldOf(a),
  hq: (a, b) => b.hqFactorPpm - a.hqFactorPpm,
};

export default function Property() {
  const { tab: asked, type } = useLocalSearchParams<{ tab?: Tab; type?: string }>();
  const [tab, setTab] = useState<Tab>(asked ?? 'market');
  const [busy, setBusy] = useState(false);
  const reload = async () => {
    setBusy(true);
    await refresh('property');
    setBusy(false);
  };
  return (
    <Screen
      testID="property"
      title={t.property.title}
      onRefresh={() => void reload()}
      refreshing={busy}
    >
      <View style={styles.body}>
        <Segments<Tab>
          label={t.property.title}
          value={tab}
          onChange={setTab}
          options={(['market', 'mine', 'offers'] as const).map((value) => ({
            value,
            label: t.property.tabs[value],
          }))}
        />
        {tab === 'mine' ? (
          <Mine onBrowse={() => setTab('market')} />
        ) : (
          <Browse key={tab} offers={tab === 'offers'} start={type ?? 'all'} />
        )}
      </View>
    </Screen>
  );
}

function Browse({ offers, start }: { readonly offers: boolean; readonly start: string }) {
  const router = useRouter();
  const [city, setCity] = useState<string | null>(null);
  const query = useRead('properties', { query: city === null ? {} : { cityId: city } });
  const [type, setType] = useState(start);
  const [sort, setSort] = useState<Sort>('cheap');
  const [view, setView] = useState<View_>('list');
  const [district, setDistrict] = useState<string | null>(null);
  const items = useMemo(
    () => (query.data?.items ?? []).filter((item) => !offers || item.listing !== null),
    [query.data, offers],
  );
  const shown = useMemo(
    () =>
      items
        .filter(
          (item) =>
            (type === 'all' || item.type === type) &&
            (view === 'list' || district === null || item.districtId === district),
        )
        .sort(ORDER[sort]),
    [items, type, sort, view, district],
  );
  const types = [...new Map(items.map((item) => [item.type, item.typeName]))];
  return (
    <>
      <Segments
        label={t.market.city}
        value={city ?? query.data?.cityId ?? 'riyadh'}
        onChange={(next) => {
          setCity(next);
          setDistrict(null);
          setType('all');
        }}
        options={CITY_IDS.map((id) => ({ value: id, label: t.property.cities[id] ?? id }))}
      />
      <Load query={query}>
        {(data) => (
          <>
            {types.length < 2 ? null : (
              <Segments
                label={t.property.allTypes}
                value={type}
                onChange={setType}
                options={[
                  { value: 'all', label: t.property.allTypes },
                  ...types.map(([value, label]) => ({ value, label })),
                ]}
              />
            )}
            {items.length === 0 ? null : (
              <Segments
                label={t.property.sort}
                value={sort}
                onChange={setSort}
                options={(['cheap', 'yield', 'hq', 'big'] as const).map((value) => ({
                  value,
                  label: t.property.sorts[value],
                }))}
              />
            )}
            <View style={styles.head}>
              <View style={styles.grow}>
                <Txt w="bold" c="inkStrong" accessibilityRole="header">
                  {counted(shown.length, t.property.places)}
                </Txt>
                <Txt v="caption" c="inkSoft">
                  {t.property.index(changeText(data.indexBps - 10_000))}
                </Txt>
              </View>
              <Segments<View_>
                label={t.property.map}
                value={view}
                onChange={(next) => {
                  setView(next);
                  setDistrict(null);
                }}
                options={[
                  { value: 'list', label: t.property.listView },
                  { value: 'map', label: t.property.map },
                ]}
              />
            </View>
            {view === 'map' ? (
              <>
                <CityMap
                  cityId={data.cityId}
                  items={items.filter((item) => type === 'all' || item.type === type)}
                  district={district}
                  onDistrict={setDistrict}
                />
                <Txt v="caption" c="inkSoft">
                  {t.property.mapHint}
                </Txt>
              </>
            ) : null}
            {shown.length === 0 ? (
              <Empty
                icon="building"
                title={offers ? t.property.offersEmpty : t.property.empty}
                body={offers ? t.market.playersEmptyBody : t.property.emptyBody}
              />
            ) : null}
            {shown.map((item) => (
              <PropertyCard
                key={item.id}
                item={item}
                onPress={() => router.push({ pathname: '/property/[id]', params: { id: item.id } })}
              />
            ))}
          </>
        )}
      </Load>
    </>
  );
}

function Mine({ onBrowse }: { readonly onBrowse: () => void }) {
  const router = useRouter();
  const query = useRead('myProperties', {});
  const projects = (
    <Card>
      <NavRow
        testID="open-projects"
        icon="crane"
        title={t.build.title}
        subtitle={t.property.projectsHint}
        onPress={() => router.push('/projects')}
        last
      />
    </Card>
  );
  return (
    <Load query={query}>
      {({ items, valueMinor, rentMinor, maintenanceMinor, currency }) =>
        items.length === 0 ? (
          <>
            <Empty
              icon="building"
              title={t.property.mineEmpty}
              body={t.property.mineEmptyBody}
              action={{ label: t.property.browse, onPress: onBrowse }}
            />
            {projects}
          </>
        ) : (
          <>
            <Hero label={t.property.value}>
              <Money
                testID="property-value"
                minor={valueMinor}
                currency={currency}
                decimals="auto"
                size={32}
                currencySize={16}
                color={colors.offWhite}
                spokenLabel={t.property.value}
              />
              <HeroText>
                {`${t.property.dailyRent} ${money(rentMinor, currency)}، ${t.property.upkeep} ${money(maintenanceMinor, currency)}`}
              </HeroText>
            </Hero>
            {items.map((item) => (
              <PropertyCard
                key={item.id}
                item={item}
                onPress={() => router.push({ pathname: '/property/[id]', params: { id: item.id } })}
              />
            ))}
            {projects}
          </>
        )
      }
    </Load>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  head: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.sm },
  grow: { flexGrow: 1 },
});
