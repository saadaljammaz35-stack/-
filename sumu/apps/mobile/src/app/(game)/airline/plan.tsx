import type { AirlineDetailsDto } from '@sumu/contracts';
import { space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { AIRLINE_TOUCH } from '../../../features/airline.tsx';
import { type FareLevels, FareSteppers, faresAt } from '../../../features/fares.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api, messageOf } from '../../../lib/api.ts';
import { counted, duration, money, percent } from '../../../lib/format.ts';
import { usePreview, useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Options } from '../../../ui/Options.tsx';
import { Card, Detail, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Skeleton } from '../../../ui/States.tsx';
import { Stats } from '../../../ui/Stats.tsx';
import { Stepper } from '../../../ui/Stepper.tsx';
import { Tag, Tags } from '../../../ui/Tag.tsx';
import { Txt } from '../../../ui/Txt.tsx';

/** مخطط المسار: طيارة ومدينتان وجدول وأسعار، والتوقع يتغير مع كل اختيار قبل الفتح. */
export default function Plan() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useRead('airline', { params: { id } });
  return (
    <Screen
      testID="route-plan"
      title={t.airline.plan}
      fallback={{ pathname: '/airline/[id]', params: { id } }}
    >
      <Load query={query}>
        {(airline) =>
          airline.desk === null ? null : <Planner airline={airline} desk={airline.desk} />
        }
      </Load>
    </Screen>
  );
}

function Planner({
  airline,
  desk,
}: {
  readonly airline: AirlineDetailsDto;
  readonly desk: NonNullable<AirlineDetailsDto['desk']>;
}) {
  const router = useRouter();
  const act = useAct();
  const planes = desk.planes.filter(({ routeId }) => routeId === null);
  const [planeId, setPlane] = useState(planes[0]?.id ?? '');
  const [from, setFrom] = useState(desk.cities[0]?.id ?? 'riyadh');
  const [to, setTo] = useState(desk.cities[1]?.id ?? 'jeddah');
  const [every, setEvery] = useState(120);
  const [levels, setLevels] = useState<FareLevels>({
    economy: 15_000,
    business: 15_000,
    first: 15_000,
  });
  const plane = planes.find((item) => item.id === planeId);
  const base = { planeId, from, to };
  const params = { airlineId: airline.id };
  const enabled = plane !== undefined && from !== to;
  // الأسعار المتعارفة أول، ثم التوقع بالجدول والأسعار المختارة.
  const start = usePreview('previewRoute', { params, body: base }, enabled);
  const reference = start.data?.referenceFares;
  const interval =
    start.data === undefined
      ? every
      : Math.max(start.data.shortestMinutes, Math.min(start.data.longestMinutes, every));
  const fares = reference === undefined ? undefined : faresAt(levels, reference);
  const plan = usePreview(
    'previewRoute',
    {
      params,
      body: { ...base, everyMinutes: interval, ...(fares === undefined ? {} : { fares }) },
    },
    enabled && fares !== undefined,
  );
  const show = (minor: string) => money(minor, airline.currency);
  const problem = start.error ?? plan.error;
  const open = async () => {
    if (fares === undefined) return;
    const body = { ...base, everyMinutes: interval, fares };
    const done = await act.run(
      `open-route:${JSON.stringify(body)}`,
      (options) => api('openRoute', { params, body }, options),
      { touch: AIRLINE_TOUCH, done: t.airline.opened },
    );
    if (done !== undefined) {
      router.replace({ pathname: '/airline/[id]', params: { id: airline.id } });
    }
  };
  const cities = desk.cities.map(({ id, name }) => ({ value: id, label: name }));
  const step = 15;
  const shortest = start.data?.shortestMinutes ?? step;
  return (
    <View style={styles.body}>
      <Section title={t.airline.plane}>
        <Options
          label={t.airline.plane}
          testID="route-plane"
          value={planeId}
          onChange={setPlane}
          options={planes.map((item) => ({
            value: item.id,
            label: item.name,
            hint: t.airline.seatsLine(item.seats.economy, item.seats.business, item.seats.first),
            side: t.travel.km(item.rangeKm.toLocaleString('en-US')),
          }))}
        />
      </Section>
      <Section title={t.airline.from}>
        <Segments label={t.airline.from} value={from} onChange={setFrom} options={cities} />
      </Section>
      <Section title={t.airline.to}>
        <Segments
          label={t.airline.to}
          value={to}
          onChange={setTo}
          options={cities.filter(({ value }) => value !== from)}
        />
      </Section>
      {problem !== null && problem !== undefined ? (
        <Notice tone="warning" text={messageOf(problem)} />
      ) : reference === undefined ? (
        <Skeleton height={220} />
      ) : (
        <>
          <Section title={t.airline.fares}>
            <Stepper
              testID="every"
              label={t.airline.every}
              value={interval}
              min={shortest}
              max={start.data?.longestMinutes ?? 720}
              step={step}
              onChange={setEvery}
              format={(value) => t.airline.everyTime(duration(value * 60))}
            />
            <FareSteppers
              levels={levels}
              reference={reference}
              currency={airline.currency}
              seats={plane?.seats ?? { economy: 1, business: 0, first: 0 }}
              onChange={setLevels}
            />
          </Section>
          {plan.data === undefined ? (
            <Skeleton height={200} />
          ) : (
            <Section title={t.airline.forecast}>
              <Tags>
                <Tag
                  text={
                    plan.data.rivals === 0
                      ? t.airline.noRivals
                      : counted(plan.data.rivals, t.airline.rivals)
                  }
                  tone={plan.data.rivals === 0 ? 'mint' : 'gold'}
                />
                <Tag text={duration(plan.data.minutes * 60)} tone="gray" icon="clock" />
              </Tags>
              <Stats
                items={[
                  {
                    testID: 'plan-net',
                    label: t.airline.net,
                    minor: plan.data.forecast.netMinor,
                    currency: airline.currency,
                  },
                  { label: t.airline.flights, value: String(plan.data.forecast.flights) },
                  {
                    label: t.airline.load,
                    value: percent(plan.data.forecast.loadPpm),
                    hint: `${t.airline.breakEven} ${percent(plan.data.forecast.breakEvenPpm)}`,
                  },
                  {
                    label: t.airline.passengers,
                    value: plan.data.forecast.passengers.toLocaleString('en-US'),
                  },
                ]}
              />
              <Card>
                <Detail label={t.airline.revenue} value={show(plan.data.forecast.revenueMinor)} />
                <Detail label={t.airline.fuel} value={show(plan.data.forecast.fuelMinor)} />
                <Detail label={t.airline.crew} value={show(plan.data.forecast.crewMinor)} />
                <Detail label={t.airline.airport} value={show(plan.data.forecast.airportMinor)} />
                <Detail
                  label={t.airline.leaseCost}
                  value={show(plan.data.forecast.leaseMinor)}
                  last
                />
              </Card>
              <Txt v="label" c="inkSoft">
                {t.airline.notPromise}
              </Txt>
              <Button
                testID="confirm-route"
                label={t.airline.open}
                busy={act.busy !== null}
                disabled={!desk.canSpend}
                onPress={() => void open()}
              />
            </Section>
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({ body: { gap: space.xl, paddingTop: space.sm } });
