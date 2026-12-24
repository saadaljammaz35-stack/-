import type { FlightOptionDto, GroundOptionDto, JetOptionDto } from '@sumu/contracts';
import type { CurrencyCode } from '@sumu/economy';
import { space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { CityPicture, cityClock, TRAVEL_TOUCH, TRIP_ICON } from '../../../features/travel.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { counted, duration, money } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { leftUntil } from '../../../lib/time-left.ts';
import { t } from '../../../strings/index.ts';
import { ActionSheet } from '../../../ui/ActionSheet.tsx';
import { Item } from '../../../ui/Item.tsx';
import { useLayout } from '../../../ui/layout.ts';
import { Load } from '../../../ui/Load.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Options } from '../../../ui/Options.tsx';
import { Button } from '../../../ui/Button.tsx';
import { Card, Detail, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Empty } from '../../../ui/States.tsx';
import { Tag, Tags } from '../../../ui/Tag.tsx';
import { Txt } from '../../../ui/Txt.tsx';

type By = 'flights' | 'ground' | 'jets';
type Pick =
  | { readonly kind: 'flight'; readonly flight: FlightOptionDto }
  | { readonly kind: 'ground'; readonly option: GroundOptionDto }
  | { readonly kind: 'jet'; readonly option: JetOptionDto };

/** كل طريقة توصلك لمدينة، بسعرها ومدتها وشروطها قبل الدفع. */
export default function Destination() {
  const router = useRouter();
  const {
    city,
    by: asked,
    carrier,
  } = useLocalSearchParams<{ city: string; by?: By; carrier?: string }>();
  const query = useRead('travelOptions', { params: { id: city } }, { every: 60_000 });
  const [by, setBy] = useState<By>(asked ?? 'flights');
  const [only, setOnly] = useState<string | null>(carrier ?? null);
  const [pick, setPick] = useState<Pick | null>(null);
  const { width, margin } = useLayout();
  const now = useServerNow();
  return (
    <Screen
      testID="destination"
      title={query.data === undefined ? t.travel.title : t.travel.to(query.data.to.name)}
      fallback="/travel"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>
        {(data) => {
          const missing = data.requirements.filter(({ met }) => !met);
          const flights = data.flights.filter(
            ({ flightNo }) => only === null || flightNo.startsWith(only),
          );
          const name = flights[0]?.carrier ?? only ?? '';
          return (
            <View style={styles.body}>
              <CityPicture
                id={data.to.id}
                width={width - margin * 2}
                height={Math.min(170, width * 0.36)}
                round={20}
              />
              <View>
                <Txt v="heading" w="bold" c="inkStrong">
                  {`${data.from.name}، ${t.travel.to(data.to.name)}`}
                </Txt>
                <Txt v="label" c="inkSoft">
                  {t.travel.km(data.km.toLocaleString('en-US'))}
                </Txt>
              </View>
              {data.requirements.length === 0 ? null : (
                <Section title={t.travel.requirements}>
                  <Tags>
                    {data.requirements.map(({ id, label, met }) => (
                      <Tag
                        key={id}
                        text={label}
                        tone={met ? 'mint' : 'gold'}
                        icon={met ? 'check' : 'alert'}
                      />
                    ))}
                  </Tags>
                  {missing.length === 0 ? null : (
                    <Button
                      testID="get-document"
                      kind="secondary"
                      label={t.travel.getDocument}
                      onPress={() => router.push('/government')}
                    />
                  )}
                </Section>
              )}
              <Segments<By>
                label={t.travel.title}
                value={by}
                onChange={setBy}
                options={(['flights', 'ground', 'jets'] as const).map((value) => ({
                  value,
                  label: t.travel.by[value],
                }))}
              />
              {by === 'flights' ? (
                <Section
                  title={only === null ? t.travel.flights : t.travel.onlyCarrier(name)}
                  {...(only === null
                    ? {}
                    : { action: { label: t.travel.allCarriers, onPress: () => setOnly(null) } })}
                >
                  {flights.length === 0 ? (
                    <Empty icon="plane" title={t.travel.noFlights} body={t.travel.noFlightsBody} />
                  ) : (
                    <Card>
                      {flights.map((flight, index) => {
                        const economy = flight.cabins[0];
                        return (
                          <Item
                            key={flight.key}
                            testID={`flight-${flight.flightNo}`}
                            icon="plane"
                            tone={flight.playerOwned ? 'gold' : 'green'}
                            title={flight.carrier}
                            subtitle={`${flight.flightNo}، ${t.travel.departs} ${cityClock(
                              flight.departsAt,
                              data.from.id,
                            )} (${leftUntil(flight.departsAt, now)})`}
                            minor={economy?.priceMinor}
                            currency={flight.currency}
                            note={
                              economy === undefined ? undefined : duration(economy.minutes * 60)
                            }
                            onPress={() => setPick({ kind: 'flight', flight })}
                            last={index === flights.length - 1}
                          >
                            {flight.playerOwned ? (
                              <Tags>
                                <Tag text={t.travel.playerAirline} tone="gold" />
                              </Tags>
                            ) : null}
                          </Item>
                        );
                      })}
                    </Card>
                  )}
                </Section>
              ) : by === 'ground' ? (
                data.ground.length === 0 ? (
                  <Empty icon="car" title={t.travel.noGround} body={t.travel.noGroundBody} />
                ) : (
                  <Card>
                    {data.ground.map((option, index) => (
                      <Item
                        key={`${option.mode}-${option.vehicleId ?? ''}`}
                        testID={`ground-${option.mode}`}
                        icon={TRIP_ICON[option.mode]}
                        tone={option.problem === null ? 'green' : 'gray'}
                        title={option.name}
                        subtitle={option.problem ?? duration(option.minutes * 60)}
                        minor={option.priceMinor}
                        currency="SAR"
                        onPress={
                          option.problem === null
                            ? () => setPick({ kind: 'ground', option })
                            : undefined
                        }
                        last={index === data.ground.length - 1}
                      />
                    ))}
                  </Card>
                )
              ) : data.jets.length === 0 ? (
                <Empty
                  icon="plane"
                  title={t.travel.noJets}
                  body={t.travel.noJetsBody}
                  action={{ label: t.garage.title, onPress: () => router.push('/garage') }}
                />
              ) : (
                <Card>
                  {data.jets.map((option, index) => (
                    <Item
                      key={option.vehicleId ?? option.name}
                      testID="jet-option"
                      icon="plane"
                      tone="gold"
                      title={option.name}
                      subtitle={duration(option.minutes * 60)}
                      minor={option.priceMinor}
                      currency="SAR"
                      onPress={() => setPick({ kind: 'jet', option })}
                      last={index === data.jets.length - 1}
                    />
                  ))}
                </Card>
              )}
              <Section title={t.travel.refund}>
                <Card>
                  {data.refunds.map(({ minutesBefore, percent }, index) => (
                    <Detail
                      key={minutesBefore}
                      label={
                        minutesBefore === 0
                          ? t.travel.beforeDeparture
                          : t.travel.beforeMinutes(duration(minutesBefore * 60))
                      }
                      value={`${percent}%`}
                      last={index === data.refunds.length - 1}
                    />
                  ))}
                </Card>
                <Txt v="label" c="inkSoft">
                  {t.travel.noRefund}
                </Txt>
              </Section>
              {pick === null ? null : (
                <Book
                  pick={pick}
                  from={data.from}
                  to={data.to}
                  blocked={missing[0]?.label ?? null}
                  onClose={() => setPick(null)}
                  onDone={(id) => {
                    setPick(null);
                    router.replace({ pathname: '/travel/trip/[id]', params: { id } });
                  }}
                />
              )}
            </View>
          );
        }}
      </Load>
    </Screen>
  );
}

function Book({
  pick,
  from,
  to,
  blocked,
  onClose,
  onDone,
}: {
  readonly pick: Pick;
  readonly from: { readonly id: string; readonly name: string };
  readonly to: { readonly id: string; readonly name: string };
  readonly blocked: string | null;
  readonly onClose: () => void;
  readonly onDone: (id: string) => void;
}) {
  const act = useAct();
  const cabins = pick.kind === 'flight' ? pick.flight.cabins : [];
  const [cabin, setCabin] = useState(cabins.find(({ left }) => left > 0)?.id ?? 'economy');
  const chosen = cabins.find(({ id }) => id === cabin);
  const currency: CurrencyCode = pick.kind === 'flight' ? pick.flight.currency : 'SAR';
  const priceMinor = pick.kind === 'flight' ? (chosen?.priceMinor ?? '0') : pick.option.priceMinor;
  const minutes = pick.kind === 'flight' ? (chosen?.minutes ?? 0) : pick.option.minutes;
  const departsAt = pick.kind === 'flight' ? pick.flight.departsAt : pick.option.departsAt;
  const arrivesAt = new Date(new Date(departsAt).getTime() + minutes * 60_000).toISOString();
  const book = async () => {
    const body =
      pick.kind === 'flight'
        ? {
            kind: 'flight' as const,
            key: pick.flight.key,
            cabin: cabin === 'jet' ? ('economy' as const) : cabin,
            priceMinor,
          }
        : pick.kind === 'ground'
          ? {
              kind: 'ground' as const,
              to: to.id,
              mode: pick.option.mode,
              vehicleId: pick.option.vehicleId,
              priceMinor,
            }
          : { kind: 'jet' as const, to: to.id, vehicleId: pick.option.vehicleId, priceMinor };
    const trip = await act.run(
      `trip:${JSON.stringify(body)}`,
      (options) => api('bookTrip', { body }, options),
      { touch: TRAVEL_TOUCH, done: t.travel.booked, inline: true },
    );
    if (trip !== undefined) onDone(trip.id);
  };
  return (
    <ActionSheet
      open
      testID="book-sheet"
      title={`${from.name}، ${t.travel.to(to.name)}`}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.travel.book(money(priceMinor, currency)),
        disabled: blocked !== null || (pick.kind === 'flight' && (chosen?.left ?? 0) === 0),
        onPress: () => void book(),
      }}
    >
      {pick.kind === 'flight' ? (
        <>
          <Txt v="label" c="inkSoft">
            {`${pick.flight.carrier}، ${pick.flight.flightNo}. ${t.travel.faster}`}
          </Txt>
          <Options
            label={t.travel.chooseCabin}
            testID="cabin"
            value={cabin}
            onChange={setCabin}
            options={cabins.map(({ id, name, minutes: time, priceMinor: price, left }) => ({
              value: id,
              label: name,
              hint: `${duration(time * 60)}، ${
                left === 0 ? t.travel.full : t.travel.left(counted(left, t.travel.seats))
              }`,
              side: money(price, currency),
              disabled: left === 0,
            }))}
          />
        </>
      ) : null}
      <Card>
        <Detail
          label={pick.kind === 'flight' ? t.travel.departs : t.travel.leaves}
          value={cityClock(departsAt, from.id)}
        />
        <Detail label={t.travel.arrives} value={cityClock(arrivesAt, to.id)} />
        <Detail label={t.travel.duration} value={duration(minutes * 60)} />
        <Detail label={t.travel.price} value={money(priceMinor, currency)} strong last />
      </Card>
      {blocked === null ? (
        <Txt v="label" c="inkSoft">
          {pick.kind === 'flight' ? t.travel.fromCard : t.travel.fromAccount}
        </Txt>
      ) : (
        <Notice tone="warning" text={t.travel.missing(blocked)} />
      )}
    </ActionSheet>
  );
}

const styles = StyleSheet.create({ body: { gap: space.lg, paddingTop: space.sm } });
