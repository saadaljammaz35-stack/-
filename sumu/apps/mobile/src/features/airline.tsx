import type { AirlineCardDto } from '@sumu/contracts';
import { SYSTEM_AIRLINES } from '@sumu/economy';
import { colors, space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '../lib/api.ts';
import { counted, duration, money } from '../lib/format.ts';
import { useRead } from '../lib/queries.ts';
import { t } from '../strings/index.ts';
import { ActionSheet } from '../ui/ActionSheet.tsx';
import { Button } from '../ui/Button.tsx';
import { Field } from '../ui/Field.tsx';
import { Icon } from '../ui/Icon.tsx';
import { Item } from '../ui/Item.tsx';
import { Load } from '../ui/Load.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Press } from '../ui/Press.tsx';
import { Card, Section } from '../ui/Rows.tsx';
import { Segments } from '../ui/Segments.tsx';
import { Txt } from '../ui/Txt.tsx';
import { COMPANY_COLOURS } from './pictures.tsx';
import { useAct } from './useAct.ts';

export const AIRLINE_TOUCH = ['balance', 'company', 'garage', 'travel'] as const;

/** ذيل طيارة بلون الشركة ورمزها. */
export const Tail = ({
  code,
  colour,
  size = 46,
}: {
  readonly code: string;
  readonly colour: string;
  readonly size?: number;
}) => (
  <View
    aria-hidden
    style={[
      styles.tail,
      { width: size, height: size, borderRadius: size * 0.3, backgroundColor: colour },
    ]}
  >
    <Icon name="plane" size={size * 0.38} color={colors.offWhite} weight={1.9} />
    <Txt
      w="bold"
      latin
      allowFontScaling={false}
      style={{ fontSize: size * 0.27, lineHeight: size * 0.36, color: colors.offWhite }}
    >
      {code}
    </Txt>
  </View>
);

const subtitle = (item: AirlineCardDto) =>
  [
    counted(item.planes, t.airline.planes),
    counted(item.routes, t.airline.routesCount),
    t.airline.reputation(item.reputation),
  ].join('، ');

/** شركات الطيران: شركات النظام، وشركات اللاعبين، وتأسيس شركتك. */
export function AirlineList() {
  const router = useRouter();
  const query = useRead('airlines', {});
  const [founding, setFounding] = useState(false);
  return (
    <Load query={query}>
      {(data) => {
        const mine = data.items.filter(({ id }) => data.mine.includes(id));
        const others = data.items.filter(({ id }) => !data.mine.includes(id));
        const rows = (items: readonly AirlineCardDto[]) => (
          <Card>
            {items.map((item, index) => (
              <Item
                key={item.id}
                testID={`airline-${item.code}`}
                leading={<Tail code={item.code} colour={item.colour} />}
                title={item.name}
                subtitle={subtitle(item)}
                onPress={() => router.push({ pathname: '/airline/[id]', params: { id: item.id } })}
                last={index === items.length - 1}
              />
            ))}
          </Card>
        );
        return (
          <>
            {mine.length === 0 ? null : <Section title={t.airline.mine}>{rows(mine)}</Section>}
            <Section title={t.travel.systemAirlines}>
              <Card>
                {SYSTEM_AIRLINES.map((item, index) => (
                  <Item
                    key={item.code}
                    leading={<Tail code={item.code} colour={item.colour} />}
                    title={item.name}
                    subtitle={t.travel.schedule(duration(item.everyMinutes * 60))}
                    onPress={() =>
                      router.replace({ pathname: '/travel', params: { carrier: item.code } })
                    }
                    last={index === SYSTEM_AIRLINES.length - 1}
                  />
                ))}
              </Card>
            </Section>
            <Section title={t.airline.players}>
              {others.length === 0 ? <Txt c="inkSoft">{t.airline.noPlayers}</Txt> : rows(others)}
            </Section>
            <Section title={t.airline.found}>
              <Txt c="inkSoft">{t.airline.foundBody}</Txt>
              {data.founding.companies.length === 0 ? (
                <Notice
                  icon="briefcase"
                  text={t.airline.needSector(data.founding.sectors.join(' أو '))}
                >
                  <Button
                    testID="airline-company"
                    kind="secondary"
                    label={t.airline.openCompany}
                    onPress={() =>
                      router.push({ pathname: '/company/new', params: { sector: 'transport' } })
                    }
                  />
                </Notice>
              ) : (
                <Button
                  testID="found-airline"
                  label={t.airline.found}
                  onPress={() => setFounding(true)}
                />
              )}
            </Section>
            {founding ? (
              <Found companies={data.founding.companies} onClose={() => setFounding(false)} />
            ) : null}
          </>
        );
      }}
    </Load>
  );
}

type Firm = { id: string; name: string; currency: 'SAR' | 'AED' | 'GBP'; feeMinor: string };

function Found({
  companies,
  onClose,
}: {
  readonly companies: readonly Firm[];
  readonly onClose: () => void;
}) {
  const router = useRouter();
  const act = useAct();
  const [companyId, setCompany] = useState(companies[0]?.id ?? '');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [colour, setColour] = useState<string>(COMPANY_COLOURS[0]);
  const firm = companies.find(({ id }) => id === companyId);
  const fee = firm === undefined ? '' : money(firm.feeMinor, firm.currency);
  const found = async () => {
    if (firm === undefined) return;
    const body = { companyId, name: name.trim(), code, colour, feeMinor: firm.feeMinor };
    const done = await act.run(
      `airline:${JSON.stringify(body)}`,
      (options) => api('foundAirline', { body }, options),
      { touch: AIRLINE_TOUCH, done: t.airline.founded, inline: true },
    );
    if (done === undefined) return;
    onClose();
    router.push({ pathname: '/airline/[id]', params: { id: done.id } });
  };
  return (
    <ActionSheet
      open
      testID="found-airline-sheet"
      title={t.airline.found}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.airline.foundFor(fee),
        disabled: firm === undefined || name.trim().length < 2 || !/^[A-Z]{2}$/.test(code),
        onPress: () => void found(),
      }}
    >
      {companies.length < 2 ? null : (
        <Segments
          label={t.airline.under}
          value={companyId}
          onChange={setCompany}
          options={companies.map(({ id, name: label }) => ({ value: id, label }))}
        />
      )}
      <Field
        testID="airline-name"
        label={t.airline.name}
        value={name}
        onChangeText={setName}
        maxLength={40}
      />
      <Field
        testID="airline-code"
        label={t.airline.code}
        hint={t.airline.codeHint}
        latin
        value={code}
        onChangeText={(text) => setCode(text.toUpperCase().replaceAll(/[^A-Z]/g, ''))}
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={2}
      />
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={t.airline.colour}
        style={styles.colours}
      >
        {COMPANY_COLOURS.map((value) => (
          <Press
            key={value}
            accessibilityRole="radio"
            accessibilityState={{ checked: value === colour, selected: value === colour }}
            accessibilityLabel={`${t.airline.colour} ${COMPANY_COLOURS.indexOf(value) + 1}`}
            onPress={() => setColour(value)}
            style={[styles.colour, value === colour && styles.picked]}
          >
            <View style={[styles.paint, { backgroundColor: value }]} />
          </Press>
        ))}
      </View>
      <View style={styles.sample}>
        <Tail code={code === '' ? '··' : code} colour={colour} size={64} />
      </View>
    </ActionSheet>
  );
}

const styles = StyleSheet.create({
  tail: { alignItems: 'center', justifyContent: 'center' },
  colours: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  colour: {
    width: 46,
    height: 46,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  picked: { borderColor: colors.greenDarker },
  paint: { width: 34, height: 34, borderRadius: 10 },
  sample: { alignItems: 'center', padding: space.sm },
});
