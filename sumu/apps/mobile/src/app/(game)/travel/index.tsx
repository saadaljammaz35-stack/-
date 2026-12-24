import type { CityCompareDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { AirlineList } from '../../../features/airline.tsx';
import { CityPicture, TripPass, TRIP_ICON } from '../../../features/travel.tsx';
import { counted, duration, money, when } from '../../../lib/format.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { refresh, useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { Item } from '../../../ui/Item.tsx';
import { useLayout } from '../../../ui/layout.ts';
import { Load } from '../../../ui/Load.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Press } from '../../../ui/Press.tsx';
import { Card, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Empty } from '../../../ui/States.tsx';
import { Tag, Tags } from '../../../ui/Tag.tsx';
import { Txt } from '../../../ui/Txt.tsx';

type Tab = 'places' | 'trips' | 'airlines';
const TABS: readonly Tab[] = ['places', 'trips', 'airlines'];

/** السفر: المقارنة بين المدن قبل الحجز، والرحلات القائمة بعدّادها، وشركات الطيران. */
export default function Travel() {
  const {
    tab: asked,
    by,
    carrier,
  } = useLocalSearchParams<{ tab?: Tab; by?: string; carrier?: string }>();
  const [tab, setTab] = useState<Tab>(asked ?? 'places');
  const [busy, setBusy] = useState(false);
  const reload = async () => {
    setBusy(true);
    await refresh('travel');
    setBusy(false);
  };
  return (
    <Screen
      testID="travel"
      title={t.travel.title}
      onRefresh={() => void reload()}
      refreshing={busy}
    >
      <View style={styles.body}>
        <Segments<Tab>
          label={t.travel.title}
          value={tab}
          onChange={setTab}
          options={TABS.map((value) => ({ value, label: t.travel.tabs[value] }))}
        />
        {tab === 'places' ? (
          <Places by={by} carrier={carrier} />
        ) : tab === 'trips' ? (
          <Trips onBrowse={() => setTab('places')} />
        ) : (
          <AirlineList />
        )}
      </View>
    </Screen>
  );
}

function Places({ by, carrier }: { readonly by?: string; readonly carrier?: string }) {
  const router = useRouter();
  const query = useRead('travel', {}, { every: 60_000 });
  return (
    <Load query={query}>
      {(data) => (
        <>
          {data.open.map((trip) => (
            <TripPass
              key={trip.id}
              trip={trip}
              onPress={() =>
                router.push({ pathname: '/travel/trip/[id]', params: { id: trip.id } })
              }
            />
          ))}
          <View>
            <Txt v="heading" w="bold" c="inkStrong" accessibilityRole="header">
              {t.travel.where}
            </Txt>
            <Txt v="label" c="inkSoft" testID="where-now">
              {data.next.city.id === data.city.id
                ? t.travel.youIn(data.city.name)
                : `${t.travel.youIn(data.city.name)}. ${t.travel.nextFrom(data.next.city.name)}`}
            </Txt>
          </View>
          {data.cities
            .filter(({ here }) => !here)
            .map((item) => (
              <Place
                key={item.city.id}
                item={item}
                onPress={() =>
                  router.push({
                    pathname: '/travel/[city]',
                    params: {
                      city: item.city.id,
                      ...(by === undefined ? {} : { by }),
                      ...(carrier === undefined ? {} : { carrier }),
                    },
                  })
                }
              />
            ))}
          <Notice title={t.travel.before} text={t.travel.beforeBody} />
        </>
      )}
    </Load>
  );
}

function Place({ item, onPress }: { readonly item: CityCompareDto; readonly onPress: () => void }) {
  const { width, margin } = useLayout();
  const inner = width - margin * 2 - 16;
  const missing = item.requirements.filter(({ met }) => !met);
  const price = item.fromMinor === null ? null : t.travel.from(money(item.fromMinor, 'SAR'));
  return (
    <Press
      testID={`city-${item.city.id}`}
      onPress={onPress}
      accessibilityLabel={[item.city.name, item.city.countryName, price]
        .filter((part) => part !== null)
        .join('، ')}
      style={styles.place}
    >
      <CityPicture id={item.city.id} width={inner} height={Math.min(150, inner * 0.32)} />
      <View style={styles.text}>
        <View style={styles.row}>
          <Txt v="heading" w="bold" c="inkStrong" style={styles.grow}>
            {item.city.name}
          </Txt>
          {price === null ? null : (
            <Txt w="bold" c="inkStrong">
              {price}
            </Txt>
          )}
        </View>
        <Txt v="label" c="inkSoft">
          {[
            item.city.countryName,
            counted(item.jobs, t.travel.jobs),
            item.fastestMinutes === null
              ? null
              : t.travel.fastest(duration(item.fastestMinutes * 60)),
          ]
            .filter((part) => part !== null)
            .join('، ')}
        </Txt>
        <Tags>
          <Tag text={t.travel.prices(`${item.pricePercent}%`)} tone="gray" />
          <Tag text={t.travel.rents(`${item.rentPercent}%`)} tone="gray" />
          {missing.length === 0 ? (
            <Tag text={t.travel.ready} icon="check" />
          ) : (
            missing.map(({ id, label }) => (
              <Tag key={id} text={t.travel.missing(label)} tone="gold" icon="alert" />
            ))
          )}
        </Tags>
      </View>
    </Press>
  );
}

function Trips({ onBrowse }: { readonly onBrowse: () => void }) {
  const router = useRouter();
  const now = useServerNow();
  const query = useRead('travel', {}, { every: 60_000 });
  const open = (id: string) => router.push({ pathname: '/travel/trip/[id]', params: { id } });
  return (
    <Load query={query}>
      {(data) =>
        data.open.length + data.past.length === 0 ? (
          <Empty
            icon="plane"
            title={t.travel.empty}
            body={t.travel.emptyBody}
            action={{ label: t.travel.browse, onPress: onBrowse }}
          />
        ) : (
          <>
            {data.open.map((trip) => (
              <TripPass key={trip.id} trip={trip} onPress={() => open(trip.id)} />
            ))}
            {data.past.length === 0 ? null : (
              <Section title={t.travel.past}>
                <Card>
                  {data.past.map((trip, index) => (
                    <Item
                      key={trip.id}
                      icon={TRIP_ICON[trip.mode]}
                      tone={trip.status === 'cancelled' ? 'gray' : 'green'}
                      title={`${trip.from.name}، ${t.travel.to(trip.to.name)}`}
                      subtitle={`${t.travel.status[trip.status]}، ${when(trip.departsAt, now)}`}
                      minor={trip.priceMinor}
                      currency={trip.currency}
                      onPress={() => open(trip.id)}
                      last={index === data.past.length - 1}
                    />
                  ))}
                </Card>
              </Section>
            )}
          </>
        )
      }
    </Load>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  place: {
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
});
