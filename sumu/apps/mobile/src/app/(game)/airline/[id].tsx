import type { AirlineDetailsDto, AirlinePlaneDto, AirlineRouteDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { AIRLINE_TOUCH, Tail } from '../../../features/airline.tsx';
import { FlowBars } from '../../../features/charts.tsx';
import { HeroMoney } from '../../../features/company.tsx';
import { FareSteppers, type FareLevels, levelsOf, faresAt } from '../../../features/fares.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import {
  counted,
  dateOnly,
  dayLabel,
  duration,
  money,
  percent,
  when,
} from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { ActionSheet } from '../../../ui/ActionSheet.tsx';
import { Button } from '../../../ui/Button.tsx';
import { ConfirmSheet } from '../../../ui/ConfirmSheet.tsx';
import { Hero, HeroText } from '../../../ui/Hero.tsx';
import { Item } from '../../../ui/Item.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Options } from '../../../ui/Options.tsx';
import { Progress } from '../../../ui/Progress.tsx';
import { Card, Detail } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Empty } from '../../../ui/States.tsx';
import { Tag, Tags } from '../../../ui/Tag.tsx';
import { Txt } from '../../../ui/Txt.tsx';

type Desk = NonNullable<AirlineDetailsDto['desk']>;
type Tab = 'routes' | 'fleet' | 'network';

/** شركة طيران: شبكتها للكل، ومكتب المسارات والأسطول لمن يديرها. */
export default function Airline() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useRead('airline', { params: { id } });
  return (
    <Screen
      testID="airline"
      title={query.data?.name ?? t.airline.title}
      fallback="/travel?tab=airlines"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>{(airline) => <Page airline={airline} />}</Load>
    </Screen>
  );
}

function Page({ airline }: { readonly airline: AirlineDetailsDto }) {
  const { desk } = airline;
  const [tab, setTab] = useState<Tab>(desk === null ? 'network' : 'routes');
  return (
    <View style={styles.body}>
      <View style={styles.head}>
        <Tail code={airline.code} colour={airline.colour} size={64} />
        <View style={styles.name}>
          <Txt v="heading" w="bold" c="inkStrong">
            {airline.name}
          </Txt>
          <Txt v="label" c="inkSoft">
            {t.airline.reputation(airline.reputation)}
          </Txt>
        </View>
      </View>
      {desk === null ? null : (
        <>
          <Hero label={t.airline.cash}>
            <HeroMoney
              minor={desk.cashMinor}
              currency={airline.currency}
              label={t.airline.cash}
              testID="airline-cash"
            />
            <HeroText>
              {[
                counted(airline.planes, t.airline.planes),
                counted(airline.routes, t.airline.routesCount),
              ].join('، ')}
            </HeroText>
          </Hero>
          {desk.canSpend ? null : <Notice text={t.airline.viewOnly} />}
          <Segments<Tab>
            label={t.airline.title}
            value={tab}
            onChange={setTab}
            options={(['routes', 'fleet', 'network'] as const).map((value) => ({
              value,
              label: t.airline.tabs[value],
            }))}
          />
        </>
      )}
      {tab === 'routes' && desk !== null ? (
        <Routes airline={airline} desk={desk} onPlanes={() => setTab('fleet')} />
      ) : tab === 'fleet' && desk !== null ? (
        <Fleet airline={airline} desk={desk} />
      ) : (
        <Network airline={airline} />
      )}
    </View>
  );
}

function Network({ airline }: { readonly airline: AirlineDetailsDto }) {
  const router = useRouter();
  return (
    <>
      {airline.network.length === 0 ? (
        <Empty icon="plane" title={t.airline.noRoutes} body={t.travel.noFlightsBody} />
      ) : (
        <Card>
          {airline.network.map((route, index) => (
            <Item
              key={`${route.from.id}-${route.to.id}`}
              testID={`network-${route.from.id}-${route.to.id}`}
              icon="plane"
              title={`${route.from.name} ← ${route.to.name}`}
              subtitle={t.airline.everyTime(duration(route.everyMinutes * 60))}
              minor={route.fares.economy}
              currency={airline.currency}
              note={t.travel.cabins.economy}
              onPress={() =>
                router.push({
                  pathname: '/travel/[city]',
                  params: { city: route.to.id, carrier: airline.code },
                })
              }
              last={index === airline.network.length - 1}
            />
          ))}
        </Card>
      )}
      <Card>
        <Detail label={t.airline.company} value={airline.companyName} />
        <Detail label={t.airline.since} value={dateOnly(airline.since)} last />
      </Card>
    </>
  );
}

function Routes({
  airline,
  desk,
  onPlanes,
}: {
  readonly airline: AirlineDetailsDto;
  readonly desk: Desk;
  readonly onPlanes: () => void;
}) {
  const router = useRouter();
  const live = desk.routes.filter(({ status }) => status !== 'closed');
  const free = desk.planes.some(({ routeId }) => routeId === null);
  const plan = () =>
    free ? router.push({ pathname: '/airline/plan', params: { id: airline.id } }) : onPlanes();
  return (
    <>
      {live.length === 0 ? (
        <Empty
          icon="globe"
          title={t.airline.noRoutes}
          body={t.airline.noRoutesBody}
          action={{ label: free ? t.airline.openRoute : t.airline.needPlane, onPress: plan }}
        />
      ) : (
        <>
          {live.map((route) => (
            <Route key={route.id} airline={airline} desk={desk} route={route} />
          ))}
          <Button
            testID="open-route"
            kind="secondary"
            label={free ? t.airline.openRoute : t.airline.addPlane}
            onPress={plan}
          />
        </>
      )}
    </>
  );
}

function Route({
  airline,
  desk,
  route,
}: {
  readonly airline: AirlineDetailsDto;
  readonly desk: Desk;
  readonly route: AirlineRouteDto;
}) {
  const act = useAct();
  const now = useServerNow();
  const [open, setOpen] = useState<'fares' | 'close' | null>(null);
  const [more, setMore] = useState(false);
  const params = { airlineId: airline.id, routeId: route.id };
  const show = (minor: string) => money(minor, airline.currency);
  const { today } = route;
  const active = route.status === 'active';
  const toggle = () =>
    act.run(
      `route:${route.id}:${route.status}`,
      (options) =>
        api('editRoute', { params, body: { status: active ? 'paused' : 'active' } }, options),
      { touch: AIRLINE_TOUCH, done: active ? t.airline.paused : t.airline.resumed },
    );
  return (
    <Item
      boxed
      testID={`route-${route.from.id}-${route.to.id}`}
      icon="plane"
      tone={active ? 'green' : 'gray'}
      title={`${route.from.name} ← ${route.to.name}`}
      subtitle={`${route.planeName}، ${t.airline.everyTime(duration(route.everyMinutes * 60))}`}
      minor={today.netMinor}
      currency={airline.currency}
      note={t.airline.today}
    >
      <Tags>
        <Tag text={t.airline.status[route.status]} tone={active ? 'mint' : 'gray'} />
        <Tag text={`${t.airline.passengers} ${today.passengers} / ${today.seats}`} tone="gray" />
        {route.booked === 0 ? null : (
          <Tag text={counted(route.booked, t.airline.booked)} tone="gold" />
        )}
      </Tags>
      {route.reason === null ? null : <Notice tone="warning" text={route.reason} />}
      {more ? (
        <>
          <Card>
            <Detail label={t.airline.revenue} value={show(today.revenueMinor)} />
            <Detail label={t.airline.fuel} value={show(today.fuelMinor)} />
            <Detail label={t.airline.crew} value={show(today.crewMinor)} />
            <Detail label={t.airline.airport} value={show(today.airportMinor)} />
            <Detail label={t.airline.leaseCost} value={show(today.leaseMinor)} />
            <Detail label={t.airline.net} value={show(today.netMinor)} strong last />
          </Card>
          {route.week.length < 2 ? null : (
            <FlowBars
              currency={airline.currency}
              hidden={false}
              names={{ in: t.airline.revenue, out: t.manager.out }}
              buckets={route.week.map((day) => ({
                startsAt: day.day,
                label: dayLabel(day.day, now),
                inMinor: day.revenueMinor,
                outMinor: (BigInt(day.revenueMinor) - BigInt(day.netMinor)).toString(),
              }))}
            />
          )}
          {route.next.length === 0 ? null : (
            <Card>
              {route.next.map((flight, index) => (
                <Detail
                  key={flight.flightNo + flight.departsAt}
                  label={`${flight.from.name} ← ${flight.to.name}`}
                  value={when(flight.departsAt, now)}
                  last={index === route.next.length - 1}
                />
              ))}
            </Card>
          )}
          {desk.canSpend ? (
            <View style={styles.actions}>
              <Button
                testID="edit-fares"
                kind="secondary"
                label={t.airline.editFares}
                onPress={() => setOpen('fares')}
              />
              <Button
                testID="toggle-route"
                kind="quiet"
                label={active ? t.airline.pause : t.airline.resume}
                busy={act.busy !== null}
                onPress={() => void toggle()}
              />
              <Button
                testID="close-route"
                kind="quiet"
                label={t.airline.close}
                onPress={() => setOpen('close')}
              />
            </View>
          ) : null}
        </>
      ) : null}
      <Button
        testID="route-more"
        kind="quiet"
        label={more ? t.common.less : t.common.more}
        onPress={() => setMore(!more)}
      />
      {open === 'fares' ? (
        <Fares
          airline={airline}
          route={route}
          plane={desk.planes.find(({ id }) => id === route.planeId)}
          onClose={() => setOpen(null)}
        />
      ) : null}
      <ConfirmSheet
        open={open === 'close'}
        danger
        title={t.airline.closeTitle}
        body={t.airline.closeBody}
        action={t.airline.close}
        onConfirm={async () => {
          await act.run(
            `close-route:${route.id}`,
            (options) => api('closeRoute', { params }, options),
            { touch: AIRLINE_TOUCH, done: t.airline.closed },
          );
          setOpen(null);
        }}
        onClose={() => setOpen(null)}
      />
    </Item>
  );
}

function Fares({
  airline,
  route,
  plane,
  onClose,
}: {
  readonly airline: AirlineDetailsDto;
  readonly route: AirlineRouteDto;
  readonly plane: AirlinePlaneDto | undefined;
  readonly onClose: () => void;
}) {
  const act = useAct();
  const [levels, setLevels] = useState<FareLevels>(() =>
    levelsOf(route.fares, route.referenceFares),
  );
  const fares = faresAt(levels, route.referenceFares);
  const save = async () => {
    const done = await act.run(
      `fares:${route.id}:${JSON.stringify(fares)}`,
      (options) =>
        api(
          'editRoute',
          { params: { airlineId: airline.id, routeId: route.id }, body: { fares } },
          options,
        ),
      { touch: AIRLINE_TOUCH, done: t.airline.faresSaved, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="fares-sheet"
      title={t.airline.editFares}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{ label: t.airline.editFares, onPress: () => void save() }}
    >
      <FareSteppers
        levels={levels}
        reference={route.referenceFares}
        currency={airline.currency}
        seats={plane?.seats ?? { economy: 1, business: 1, first: 1 }}
        onChange={setLevels}
      />
    </ActionSheet>
  );
}

function Fleet({ airline, desk }: { readonly airline: AirlineDetailsDto; readonly desk: Desk }) {
  const act = useAct();
  const now = useServerNow();
  const [adding, setAdding] = useState(false);
  const show = (minor: string) => money(minor, airline.currency);
  const run = (plane: AirlinePlaneDto, kind: 'service' | 'return') => {
    const params = { airlineId: airline.id, planeId: plane.id };
    return act.run<unknown>(
      `${kind}:${plane.id}`,
      (options) =>
        kind === 'service'
          ? api('servicePlane', { params, body: { priceMinor: plane.serviceMinor } }, options)
          : api('returnPlane', { params }, options),
      {
        touch: AIRLINE_TOUCH,
        done: kind === 'service' ? t.airline.serviced : t.airline.returned,
      },
    );
  };
  return (
    <>
      {desk.planes.length === 0 ? (
        <Empty icon="plane" title={t.airline.noFleet} body={t.airline.noFleetBody} />
      ) : (
        desk.planes.map((plane) => (
          <Item
            key={plane.id}
            boxed
            testID={`plane-${plane.registration}`}
            icon="plane"
            tone={plane.routeId === null ? 'gray' : 'green'}
            title={plane.name}
            subtitle={`${plane.registration}، ${plane.layoutName}`}
          >
            <Txt v="label" c="inkSoft">
              {t.airline.seatsLine(plane.seats.economy, plane.seats.business, plane.seats.first)}
            </Txt>
            <Tags>
              <Tag
                text={plane.leased ? t.airline.leased : t.airline.owned}
                tone={plane.leased ? 'gold' : 'mint'}
              />
              <Tag
                text={plane.routeId === null ? t.airline.idle : t.airline.working}
                tone={plane.routeId === null ? 'gray' : 'mint'}
              />
              {plane.leased ? (
                <Tag text={t.garage.rentOn(show(plane.leaseMinor))} tone="gray" />
              ) : null}
            </Tags>
            {plane.leased ? (
              plane.nextLeaseAt === null ? null : (
                <Txt v="label" c="inkSoft">
                  {`${t.airline.leaseDay}: ${when(plane.nextLeaseAt, now)}`}
                </Txt>
              )
            ) : (
              <Progress
                value={plane.conditionPpm / 1_000_000}
                label={`${t.garage.condition} ${percent(plane.conditionPpm)}`}
              />
            )}
            {!desk.canSpend ? null : (
              <View style={styles.actions}>
                {plane.serviceMinor === '0' ? null : (
                  <Button
                    testID="service-plane"
                    kind="secondary"
                    label={t.airline.service(show(plane.serviceMinor))}
                    busy={act.busy === `service:${plane.id}`}
                    onPress={() => void run(plane, 'service')}
                  />
                )}
                {plane.routeId !== null ? null : (
                  <Button
                    testID="return-plane"
                    kind="quiet"
                    label={plane.leased ? t.airline.return : t.airline.remove}
                    busy={act.busy === `return:${plane.id}`}
                    onPress={() => void run(plane, 'return')}
                  />
                )}
              </View>
            )}
          </Item>
        ))
      )}
      {desk.canSpend && desk.planes.length < desk.maxPlanes ? (
        <Button testID="add-plane" label={t.airline.addPlane} onPress={() => setAdding(true)} />
      ) : null}
      {adding ? <AddPlane airline={airline} desk={desk} onClose={() => setAdding(false)} /> : null}
    </>
  );
}

function AddPlane({
  airline,
  desk,
  onClose,
}: {
  readonly airline: AirlineDetailsDto;
  readonly desk: Desk;
  readonly onClose: () => void;
}) {
  const act = useAct();
  const [source, setSource] = useState<'lease' | 'own'>('lease');
  const [model, setModel] = useState(desk.models[0]?.model ?? '');
  const [vehicleId, setVehicle] = useState(desk.free[0]?.vehicleId ?? '');
  const [layout, setLayout] = useState(desk.layouts[0]?.id ?? 'economy');
  const show = (minor: string) => money(minor, airline.currency);
  const chosen = desk.models.find((item) => item.model === model);
  const total =
    chosen === undefined
      ? '0'
      : (BigInt(chosen.leaseMinor) + BigInt(chosen.depositMinor)).toString();
  const add = async () => {
    const body = source === 'own' ? { vehicleId, layout } : { model, layout, priceMinor: total };
    const done = await act.run(
      `plane:${desk.planes.length}:${JSON.stringify(body)}`,
      (options) => api('addPlane', { params: { airlineId: airline.id }, body }, options),
      { touch: AIRLINE_TOUCH, done: t.airline.added, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="add-plane-sheet"
      title={t.airline.addPlane}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: source === 'own' ? t.airline.addOwn : t.airline.addFor(show(total)),
        disabled: source === 'own' ? vehicleId === '' : chosen === undefined,
        onPress: () => void add(),
      }}
    >
      {desk.free.length === 0 ? null : (
        <Segments<'lease' | 'own'>
          label={t.airline.addPlane}
          value={source}
          onChange={setSource}
          options={[
            { value: 'lease', label: t.airline.lease },
            { value: 'own', label: t.airline.own },
          ]}
        />
      )}
      {source === 'own' ? (
        <Options
          label={t.airline.own}
          testID="own-plane"
          value={vehicleId}
          onChange={setVehicle}
          options={desk.free.map((item) => ({
            value: item.vehicleId,
            label: item.name,
            hint: `${item.plate}، ${t.garage.condition} ${percent(item.conditionPpm)}`,
          }))}
        />
      ) : (
        <Options
          label={t.airline.lease}
          testID="lease-plane"
          value={model}
          onChange={setModel}
          options={desk.models.map((item) => ({
            value: item.model,
            label: item.name,
            hint: `${counted(item.seats, t.travel.seats)}، ${t.airline.range} ${t.travel.km(item.rangeKm.toLocaleString('en-US'))}`,
            side: t.garage.rentOn(show(item.leaseMinor)),
          }))}
        />
      )}
      <Txt v="label" w="semibold">
        {t.airline.layout}
      </Txt>
      <Segments
        label={t.airline.layout}
        value={layout}
        onChange={setLayout}
        options={desk.layouts.map(({ id, name }) => ({ value: id, label: name }))}
      />
      {source === 'own' || chosen === undefined ? null : (
        <Card>
          <Detail label={t.airline.leaseDay} value={show(chosen.leaseMinor)} />
          <Detail label={t.airline.deposit} value={show(chosen.depositMinor)} />
          <Detail label={t.airline.payNow} value={show(total)} strong last />
        </Card>
      )}
    </ActionSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  name: { flex: 1, gap: 4 },
  actions: { gap: 6 },
  hint: { color: colors.inkSoft },
});
