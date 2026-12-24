import type { RouteOutput } from '@sumu/contracts';
import { space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { COMPANY_TOUCH, ForecastCard } from '../../../../features/company.tsx';
import { useAct } from '../../../../features/useAct.ts';
import { api } from '../../../../lib/api.ts';
import { money } from '../../../../lib/format.ts';
import { useRead } from '../../../../lib/queries.ts';
import { t } from '../../../../strings/index.ts';
import { Button } from '../../../../ui/Button.tsx';
import { Field } from '../../../../ui/Field.tsx';
import { Load } from '../../../../ui/Load.tsx';
import { Notice } from '../../../../ui/Notice.tsx';
import { Options } from '../../../../ui/Options.tsx';
import { Section } from '../../../../ui/Rows.tsx';
import { Screen } from '../../../../ui/Screen.tsx';

/** فتح فرع: موقع مملوك أو مستأجر، ثم التوقع كامل قبل دفع التجهيز. */
export default function NewBranch() {
  const { company: id } = useLocalSearchParams<{ company: string }>();
  const premises = useRead('premises', { params: { id } });
  const company = useRead('company', { params: { id } });
  return (
    <Load query={company}>
      {({ company: card, branches }) => (
        <Load query={premises}>
          {(data) => (
            <Wizard
              id={id}
              premises={data}
              currency={card.currency}
              first={branches.length === 0 ? card.name : ''}
            />
          )}
        </Load>
      )}
    </Load>
  );
}

function Wizard({
  id,
  premises: { owned, districts },
  currency,
  first,
}: {
  readonly id: string;
  readonly premises: RouteOutput<'premises'>;
  readonly currency: RouteOutput<'company'>['company']['currency'];
  readonly first: string;
}) {
  const router = useRouter();
  const act = useAct();
  const places = [
    ...owned.map((item) => ({
      value: item.id,
      districtId: item.districtId,
      propertyId: item.id,
      label: item.title,
      hint: `${item.districtName}، ${t.property.area(item.area.toLocaleString('en-US'))}`,
      side: t.branch.placeOwned,
      icon: 'key' as const,
    })),
    ...districts.map((place) => ({
      value: place.id,
      districtId: place.id,
      propertyId: undefined,
      label: place.name,
      hint: t.branch.score(String(Math.round(place.score * 100))),
      side: t.branch.rentPerDay(money(place.rentMinor, currency)),
      icon: 'pin' as const,
    })),
  ];
  const [picked, setPicked] = useState(places[0]?.value ?? '');
  const [name, setName] = useState(first);
  const place = places.find(({ value }) => value === picked);
  const forecast = useRead(
    'branchForecast',
    {
      params: { id },
      query: {
        districtId: place?.districtId ?? '',
        ...(place?.propertyId === undefined ? {} : { propertyId: place.propertyId }),
      },
    },
    { enabled: place !== undefined },
  );
  const setup = forecast.data?.setupMinor;
  const open = async () => {
    if (place === undefined || setup === undefined) return;
    const body = {
      name: name.trim() === '' ? place.label : name.trim(),
      districtId: place.districtId,
      setupMinor: setup,
      ...(place.propertyId === undefined ? {} : { propertyId: place.propertyId }),
    };
    const done = await act.run(
      `branch:${id}:${JSON.stringify(body)}`,
      (options) => api('openBranch', { params: { id }, body }, options),
      { touch: COMPANY_TOUCH, done: t.branch.opened, inline: true },
    );
    if (done !== undefined) {
      router.replace({ pathname: '/company/branch/[id]', params: { id: done.id } });
    }
  };
  return (
    <Screen
      testID="new-branch"
      title={t.branch.open}
      fallback={{ pathname: '/company/[id]', params: { id } }}
      footer={
        <View style={styles.footer}>
          {act.error === null ? null : <Notice tone="danger" text={act.error} />}
          <Button
            testID="open-branch"
            label={
              setup === undefined ? t.company.openBranch : t.branch.start(money(setup, currency))
            }
            disabled={setup === undefined}
            busy={act.busy !== null}
            onPress={() => void open()}
          />
        </View>
      }
    >
      <View style={styles.body}>
        <Field
          testID="branch-name"
          label={t.branch.name}
          value={name}
          onChangeText={setName}
          maxLength={30}
        />
        <Section title={t.branch.place}>
          <Options
            label={t.branch.place}
            testID="place"
            value={picked}
            onChange={(next) => {
              setPicked(next);
              act.clear();
            }}
            options={places.map(({ value, label, hint, side, icon }) => ({
              value,
              label,
              hint,
              side,
              icon,
            }))}
          />
        </Section>
        {owned.length === 0 ? null : (
          <Notice tone="info" icon="key" text={t.branch.placeOwnedHint} />
        )}
        <Section title={t.branch.forecast}>
          <Load query={forecast}>
            {(data) => <ForecastCard forecast={data} currency={currency} />}
          </Load>
        </Section>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  footer: { gap: 8 },
});
