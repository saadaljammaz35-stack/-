import { space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Reference } from '../../../../features/Reference.tsx';
import { cityClock, TRAVEL_TOUCH, TripPass } from '../../../../features/travel.tsx';
import { useAct } from '../../../../features/useAct.ts';
import { api } from '../../../../lib/api.ts';
import { dateOnly, money } from '../../../../lib/format.ts';
import { useRead } from '../../../../lib/queries.ts';
import { t } from '../../../../strings/index.ts';
import { Button } from '../../../../ui/Button.tsx';
import { ConfirmSheet } from '../../../../ui/ConfirmSheet.tsx';
import { Load } from '../../../../ui/Load.tsx';
import { Notice } from '../../../../ui/Notice.tsx';
import { Card, Detail } from '../../../../ui/Rows.tsx';
import { Screen } from '../../../../ui/Screen.tsx';

export default function TripScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const query = useRead('trip', { params: { id } }, { every: 30_000 });
  const act = useAct();
  const [asking, setAsking] = useState(false);
  const cancel = async () => {
    const done = await act.run(
      `cancel-trip:${id}`,
      (options) => api('cancelTrip', { params: { id } }, options),
      { touch: TRAVEL_TOUCH, done: t.travel.cancelled },
    );
    setAsking(false);
    if (done !== undefined) void query.refetch();
  };
  return (
    <Screen
      testID="trip"
      title={t.travel.ticket}
      fallback="/travel"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>
        {(trip) => (
          <View style={styles.body}>
            <TripPass trip={trip} />
            {trip.status === 'booked' ? <Notice icon="info" text={t.travel.digital} /> : null}
            <Card>
              {trip.mode === 'flight' ? (
                <Detail label={t.travel.flight} value={trip.flightNo} latin />
              ) : null}
              <Detail
                label={trip.mode === 'flight' ? t.travel.departs : t.travel.leaves}
                value={`${dateOnly(trip.departsAt)}، ${cityClock(trip.departsAt, trip.from.id)}`}
              />
              <Detail
                label={t.travel.arrives}
                value={`${dateOnly(trip.arrivesAt)}، ${cityClock(trip.arrivesAt, trip.to.id)}`}
              />
              <Detail label={t.travel.cabin} value={t.travel.cabins[trip.cabin]} />
              {trip.seat === '' ? null : <Detail label={t.travel.seat} value={trip.seat} latin />}
              <Detail label={t.travel.paid} value={money(trip.priceMinor, trip.currency)} strong />
              {trip.refundMinor === '0' ? null : (
                <Detail
                  label={t.travel.refunded}
                  value={money(trip.refundMinor, trip.refundCurrency)}
                />
              )}
              <Reference value={trip.reference} />
            </Card>
            {trip.refundNowMinor === null ? null : (
              <Button
                testID="cancel-trip"
                kind="secondary"
                label={t.travel.cancel}
                onPress={() => setAsking(true)}
              />
            )}
            {trip.status === 'arrived' ? (
              <Button
                kind="secondary"
                label={t.travel.browse}
                onPress={() => router.replace('/travel')}
              />
            ) : null}
            <ConfirmSheet
              open={asking}
              title={t.travel.cancelTitle}
              body={t.travel.cancelBody(money(trip.refundNowMinor ?? '0', trip.refundCurrency))}
              action={t.travel.cancel}
              danger
              onConfirm={() => void cancel()}
              onClose={() => setAsking(false)}
            />
          </View>
        )}
      </Load>
    </Screen>
  );
}

const styles = StyleSheet.create({ body: { gap: space.lg, paddingTop: space.sm } });
