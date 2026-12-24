import { BANK_COLOURS, BANK_EMBLEMS } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { BANK_COLOUR, BankLogo, emblemIcon } from '../../../../features/banks.tsx';
import { useAct } from '../../../../features/useAct.ts';
import { api } from '../../../../lib/api.ts';
import { money } from '../../../../lib/format.ts';
import { useRead } from '../../../../lib/queries.ts';
import { t } from '../../../../strings/index.ts';
import { Button } from '../../../../ui/Button.tsx';
import { Field } from '../../../../ui/Field.tsx';
import { Icon } from '../../../../ui/Icon.tsx';
import { Load } from '../../../../ui/Load.tsx';
import { Notice } from '../../../../ui/Notice.tsx';
import { Press } from '../../../../ui/Press.tsx';
import { Screen } from '../../../../ui/Screen.tsx';
import { ConfirmSheet } from '../../../../ui/ConfirmSheet.tsx';
import { Txt } from '../../../../ui/Txt.tsx';

/** تأسيس بنك: اسم وشعار ولون، ثم تأكيد رأس المال. الشروط تُراجع من جديد على الخادم. */
export default function FoundBank() {
  const router = useRouter();
  const act = useAct();
  const query = useRead('banks', {});
  const [name, setName] = useState('');
  const [slogan, setSlogan] = useState('');
  const [colour, setColour] = useState<(typeof BANK_COLOURS)[number]>('navy');
  const [emblem, setEmblem] = useState<(typeof BANK_EMBLEMS)[number]>('falcon');
  const [sure, setSure] = useState(false);
  const found = async () => {
    const body = { name: name.trim(), slogan: slogan.trim(), colour, emblem };
    const bank = await act.run(
      `found-bank:${JSON.stringify(body)}`,
      (options) => api('foundBank', { body }, options),
      { touch: ['balance', 'banking'], done: t.banks.founded },
    );
    setSure(false);
    if (bank !== undefined) {
      router.replace({ pathname: '/bank/banks/desk/[id]', params: { id: bank.id } });
    }
  };
  return (
    <Screen
      testID="found-bank-screen"
      title={t.banks.found}
      fallback="/bank/banks"
      background={colors.bankPaper}
    >
      <Load query={query}>
        {({ founding }) => (
          <View style={styles.body}>
            <View style={styles.logo}>
              <BankLogo bank={{ colour, emblem }} size={88} />
              <Txt v="heading" w="bold" c="inkStrong" center>
                {name.trim() === '' ? t.banks.name : name.trim()}
              </Txt>
            </View>
            <Field
              testID="bank-name"
              label={t.banks.name}
              hint={t.banks.nameHint}
              value={name}
              onChangeText={setName}
              maxLength={24}
            />
            <Field
              testID="bank-slogan"
              label={t.banks.slogan}
              value={slogan}
              onChangeText={setSlogan}
              maxLength={60}
            />
            <Txt v="label" w="semibold">
              {`${t.banks.colour}: ${t.banks.colours[colour]}`}
            </Txt>
            <View
              accessibilityRole="radiogroup"
              accessibilityLabel={t.banks.colour}
              style={styles.choices}
            >
              {BANK_COLOURS.map((value) => (
                <Press
                  key={value}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: value === colour, selected: value === colour }}
                  accessibilityLabel={t.banks.colours[value]}
                  onPress={() => setColour(value)}
                  style={[styles.choice, value === colour && styles.picked]}
                >
                  <View style={[styles.paint, { backgroundColor: BANK_COLOUR[value] }]} />
                </Press>
              ))}
            </View>
            <Txt v="label" w="semibold">
              {`${t.banks.emblem}: ${t.banks.emblems[emblem]}`}
            </Txt>
            <View
              accessibilityRole="radiogroup"
              accessibilityLabel={t.banks.emblem}
              style={styles.choices}
            >
              {BANK_EMBLEMS.map((value) => (
                <Press
                  key={value}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: value === emblem, selected: value === emblem }}
                  accessibilityLabel={t.banks.emblems[value]}
                  onPress={() => setEmblem(value)}
                  style={[styles.choice, value === emblem && styles.picked]}
                >
                  <Icon name={emblemIcon(value)} size={26} color={colors.greenDarker} />
                </Press>
              ))}
            </View>
            <Notice icon="info" text={t.banks.capitalNote} />
            <Button
              testID="confirm-found"
              label={t.banks.foundFor(money(founding.capitalMinor, 'SAR'))}
              disabled={!founding.canFound || name.trim().length < 3}
              hint={founding.canFound ? undefined : t.banks.notReady}
              busy={act.busy !== null}
              onPress={() => setSure(true)}
            />
            <ConfirmSheet
              open={sure}
              title={t.banks.found}
              body={t.banks.capitalNote}
              action={t.banks.foundFor(money(founding.capitalMinor, 'SAR'))}
              onConfirm={found}
              onClose={() => setSure(false)}
            />
          </View>
        )}
      </Load>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  logo: { alignItems: 'center', gap: space.sm },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 },
  choice: {
    width: 52,
    height: 52,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: 'transparent',
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  picked: { borderColor: colors.greenDarker },
  paint: { width: 36, height: 36, borderRadius: 11 },
});
