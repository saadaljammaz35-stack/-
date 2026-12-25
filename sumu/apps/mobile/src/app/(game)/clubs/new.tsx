import type { ClubsHomeDto, DisciplineId } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { CLUB_TOUCH, Crest } from '../../../features/clubs.tsx';
import { MoneyField, useAmount } from '../../../features/MoneyField.tsx';
import { COMPANY_COLOURS } from '../../../features/pictures.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { money } from '../../../lib/format.ts';
import { useHome, useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Field } from '../../../ui/Field.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Options } from '../../../ui/Options.tsx';
import { Press } from '../../../ui/Press.tsx';
import { Card, Detail } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Txt } from '../../../ui/Txt.tsx';

/** تأسيس النادي: اسمه وشعاره وأول فريق ورأس ماله. */
export default function NewClub() {
  const query = useRead('clubs', {});
  return (
    <Screen testID="new-club" title={t.clubs.newTitle} fallback="/clubs">
      <Load query={query}>{(data) => <Form data={data} />}</Load>
    </Screen>
  );
}

function Form({ data: { founding, disciplines } }: { readonly data: ClubsHomeDto }) {
  const router = useRouter();
  const act = useAct();
  const home = useHome();
  const least = BigInt(founding.minCapitalMinor);
  const [name, setName] = useState('');
  const [crest, setCrest] = useState(founding.crests[0] ?? 'falcon');
  const [colour, setColour] = useState<string>(COMPANY_COLOURS[0]);
  const [discipline, setDiscipline] = useState<DisciplineId>(disciplines[0]?.id ?? 'football');
  const capital = useAmount(founding.currency, least);
  const total = capital.minor === null ? null : capital.minor + BigInt(founding.licenceMinor);
  const have = home.data === undefined ? null : BigInt(home.data.account.availableMinor);
  const short = total !== null && have !== null && total > have;
  const small = capital.minor !== null && capital.minor < least;
  const clean = name.trim().replace(/\s+/g, ' ');

  const found = async () => {
    if (capital.minor === null) return;
    const capitalMinor = capital.minor.toString();
    const club = await act.run(
      'foundClub',
      (options) =>
        api(
          'foundClub',
          {
            body: {
              name: clean,
              crest,
              colour,
              discipline,
              capitalMinor,
              licenceMinor: founding.licenceMinor,
            },
          },
          options,
        ),
      { touch: CLUB_TOUCH, done: t.clubs.created, inline: true },
    );
    if (club !== undefined) {
      router.replace({ pathname: '/clubs/[id]', params: { id: club.id } });
    }
  };

  return (
    <View style={styles.body}>
      <View style={styles.preview}>
        <Crest crest={crest} colour={colour} size={96} />
        <Txt v="title" center>
          {clean === '' ? t.clubs.name : clean}
        </Txt>
      </View>
      <Field
        testID="club-name"
        label={t.clubs.name}
        hint={t.clubs.nameHint}
        value={name}
        onChangeText={setName}
        maxLength={24}
      />
      <Txt v="label" w="semibold">
        {t.clubs.crest}
      </Txt>
      <View
        style={styles.choices}
        accessibilityRole="radiogroup"
        accessibilityLabel={t.clubs.crest}
      >
        {founding.crests.map((id) => (
          <Press
            key={id}
            testID={`crest-${id}`}
            accessibilityRole="radio"
            accessibilityState={{ checked: id === crest, selected: id === crest }}
            accessibilityLabel={t.clubs.crests[id] ?? id}
            onPress={() => setCrest(id)}
            style={[styles.choice, id === crest && styles.picked]}
          >
            <Crest crest={id} colour={colour} size={44} />
          </Press>
        ))}
      </View>
      <Txt v="label" w="semibold">
        {t.clubs.colour}
      </Txt>
      <View
        style={styles.choices}
        accessibilityRole="radiogroup"
        accessibilityLabel={t.clubs.colour}
      >
        {COMPANY_COLOURS.map((value, index) => (
          <Press
            key={value}
            accessibilityRole="radio"
            accessibilityState={{ checked: value === colour, selected: value === colour }}
            accessibilityLabel={t.clubs.colourName(index + 1)}
            onPress={() => setColour(value)}
            style={[styles.choice, value === colour && styles.picked]}
          >
            <View style={[styles.colour, { backgroundColor: value }]} />
          </Press>
        ))}
      </View>
      <Txt v="heading">{t.clubs.firstTeam}</Txt>
      <Options<DisciplineId>
        testID="discipline"
        label={t.clubs.firstTeam}
        value={discipline}
        onChange={setDiscipline}
        options={disciplines.map((item) => ({
          value: item.id,
          label: item.name,
          hint: item.about,
          side: t.clubs.starters(item.starters),
        }))}
      />
      <MoneyField
        testID="club-capital"
        label={t.clubs.capital}
        input={capital}
        hint={t.clubs.capitalHint(money(founding.minCapitalMinor, founding.currency))}
        problem={
          small
            ? t.clubs.capitalHint(money(founding.minCapitalMinor, founding.currency))
            : short
              ? t.clubs.notEnough
              : null
        }
        presets={[1n, 2n, 5n].map((times) => ({ minor: least * times }))}
      />
      <Card>
        <Detail label={t.clubs.licence} value={money(founding.licenceMinor, founding.currency)} />
        <Detail
          label={t.clubs.total}
          value={total === null ? '–' : money(total.toString(), founding.currency)}
          strong
          last
        />
      </Card>
      {act.error === null ? null : <Notice tone="danger" text={act.error} />}
      <Button
        testID="create-club"
        label={t.clubs.create}
        busy={act.busy !== null}
        disabled={clean.length < 3 || capital.minor === null || small || short}
        onPress={() => void found()}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  preview: { alignItems: 'center', gap: 10 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: {
    width: 62,
    height: 62,
    borderRadius: 18,
    borderWidth: 2,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  picked: { borderColor: colors.green, backgroundColor: colors.mintRow },
  colour: { width: 40, height: 40, borderRadius: 20 },
});
