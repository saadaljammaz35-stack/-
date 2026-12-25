import { CITY_IDS } from '@sumu/economy';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { space } from '@sumu/ui';
import { PriceLine } from '../../../features/charts.tsx';
import { Change } from '../../../features/pictures.tsx';
import { bps, money } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Item } from '../../../ui/Item.tsx';
import { useLayout } from '../../../ui/layout.ts';
import { Load } from '../../../ui/Load.tsx';
import { Card, Detail, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Txt } from '../../../ui/Txt.tsx';

/** مؤشرات العقار من الخدمات الحكومية (القسم 24): المؤشر، وسعر المتر، والصفقات الفعلية. */
export default function PropertyMarket() {
  const router = useRouter();
  const { width, margin } = useLayout();
  const [city, setCity] = useState<string | null>(null);
  const query = useRead('propertyMarket', { query: city === null ? {} : { cityId: city } });
  return (
    <Screen
      testID="property-market"
      title={t.propertyMarket.title}
      fallback="/government"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>
        {(data) => (
          <View style={styles.body}>
            <Segments
              label={t.propertyMarket.city}
              value={data.cityId}
              onChange={setCity}
              options={CITY_IDS.map((id) => ({ value: id, label: t.property.cities[id] ?? id }))}
            />
            <Card>
              <Detail label={t.propertyMarket.week} strong>
                <Change bps={data.weekBps} />
              </Detail>
              <Detail label={t.propertyMarket.index} value={bps(data.indexBps)} />
              <View style={styles.chart}>
                <PriceLine
                  points={data.history}
                  width={width - margin * 2 - 34}
                  height={96}
                  label={`${t.propertyMarket.title}، ${data.cityName}، ${t.propertyMarket.history}`}
                />
                <Txt v="caption" c="inkSoft">
                  {t.propertyMarket.history}
                </Txt>
              </View>
            </Card>
            <Section title={t.propertyMarket.districts}>
              <Txt c="inkSoft">{t.propertyMarket.deals(data.deals)}</Txt>
              <Card>
                {data.districts.map((place, at) => (
                  <Item
                    key={place.id}
                    testID={`index-${place.id}`}
                    icon="building"
                    title={place.name}
                    subtitle={
                      place.averageMinor === null
                        ? t.propertyMarket.noDeals
                        : t.propertyMarket.average(
                            t.propertyMarket.deals(place.deals),
                            money(place.averageMinor, data.currency),
                          )
                    }
                    minor={place.perMeterMinor}
                    currency={data.currency}
                    note={t.propertyMarket.perMeter}
                    last={at === data.districts.length - 1}
                  />
                ))}
              </Card>
            </Section>
            <Txt v="label" c="inkSoft">
              {t.propertyMarket.source}
            </Txt>
            <Button
              testID="open-properties"
              label={t.propertyMarket.browse}
              kind="quiet"
              onPress={() => router.push('/property')}
            />
          </View>
        )}
      </Load>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg },
  chart: { gap: space.xs, paddingVertical: space.md },
});
