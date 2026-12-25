import {
  CASHIER_NOTES,
  CASHIER_SECONDS,
  type CashierCustomer,
  cashierPoints,
  nextCustomer,
} from '@sumu/economy';
import { colors, radius, space } from '@sumu/ui';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { bestOf, keepBest, randomShare } from '../../../features/cashier.ts';
import { success, tick } from '../../../lib/haptics.ts';
import { money } from '../../../lib/format.ts';
import { useHome } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Hero, HeroText } from '../../../ui/Hero.tsx';
import { Icon } from '../../../ui/Icon.tsx';
import { Press } from '../../../ui/Press.tsx';
import { Progress } from '../../../ui/Progress.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Txt } from '../../../ui/Txt.tsx';

const riyals = (value: number) => money((BigInt(value) * 100n).toString(), 'SAR');

interface Round {
  readonly endsAt: number;
  readonly customer: CashierCustomer;
  readonly served: number;
  readonly streak: number;
  readonly score: number;
}

/** لعبة الكاشير: دقيقة وحدة، وكل زبون ينخدم صح بنقطة. النتيجة في الجهاز وما لها جائزة. */
export default function Cashier() {
  const no = useHome().data?.character.publicNo ?? '';
  const [round, setRound] = useState<Round | null>(null);
  const [given, setGiven] = useState(0);
  const [wrong, setWrong] = useState<'short' | 'over' | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [best, setBest] = useState(0);
  const [record, setRecord] = useState(false);
  useEffect(() => {
    void bestOf(no).then(setBest);
  }, [no]);

  const left = round === null ? 0 : Math.max(0, Math.ceil((round.endsAt - now) / 1_000));
  const playing = round !== null && left > 0;
  useEffect(() => {
    if (!playing) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [playing]);

  // نهاية الدقيقة: نحفظ الرقم لو كان أعلى.
  const score = round?.score ?? 0;
  const finished = round !== null && !playing;
  useEffect(() => {
    if (!finished) return;
    void keepBest(no, score).then((isNew) => {
      setRecord(isNew);
      if (isNew) {
        success();
        setBest(score);
      }
    });
  }, [finished, no, score]);

  const start = () => {
    const at = Date.now();
    setNow(at);
    setGiven(0);
    setWrong(null);
    setRecord(false);
    setRound({
      endsAt: at + CASHIER_SECONDS * 1_000,
      customer: nextCustomer(0, randomShare),
      served: 0,
      streak: 0,
      score: 0,
    });
  };

  const give = () => {
    if (round === null) return;
    const change = round.customer.paid - round.customer.due;
    if (given !== change) {
      setWrong(given < change ? 'short' : 'over');
      setRound({ ...round, streak: 0 });
      return;
    }
    tick();
    setGiven(0);
    setWrong(null);
    setRound({
      ...round,
      customer: nextCustomer(round.served + 1, randomShare),
      served: round.served + 1,
      streak: round.streak + 1,
      score: round.score + cashierPoints(round.streak),
    });
  };

  if (round === null || !playing) {
    return (
      <Screen
        testID="cashier"
        title={t.games.cashier}
        fallback="/games"
        footer={
          <Button
            testID="cashier-start"
            label={round === null ? t.games.start : t.games.again}
            onPress={start}
          />
        }
      >
        <View style={styles.body}>
          <Hero label={round === null ? t.games.cashier : t.games.over60}>
            <HeroText strong>
              {round === null ? t.games.cashierBody : t.games.score(round.score)}
            </HeroText>
            {round === null ? null : <HeroText>{t.games.result(round.served)}</HeroText>}
          </Hero>
          {record ? (
            <Txt w="bold" c="greenDarker" center>
              {t.games.newBest}
            </Txt>
          ) : best === 0 ? null : (
            <Txt c="inkSoft" center>
              {t.games.best(best)}
            </Txt>
          )}
          <Txt v="label" c="inkSoft" center>
            {t.games.note}
          </Txt>
        </View>
      </Screen>
    );
  }

  const { customer, streak } = round;
  return (
    <Screen
      testID="cashier"
      title={t.games.cashier}
      fallback="/games"
      footer={
        <Button testID="give-change" label={t.games.give} disabled={given === 0} onPress={give} />
      }
    >
      <View style={styles.body}>
        <View style={styles.status}>
          <Txt w="bold" c="inkStrong" testID="cashier-score">
            {t.games.score(round.score)}
          </Txt>
          {streak > 1 ? (
            <Txt v="label" w="semibold" c="greenDarker">
              {t.games.streak(streak)}
            </Txt>
          ) : null}
          <View style={styles.clock}>
            <Icon name="clock" size={20} color={colors.greenDarker} />
            <Txt w="bold" c="inkStrong">
              {left}
            </Txt>
          </View>
        </View>
        <Progress value={left / CASHIER_SECONDS} label={t.games.timeLeft} />
        <View style={styles.bill}>
          <Line label={t.games.due} value={riyals(customer.due)} testID="cashier-due" />
          <Line label={t.games.paid} value={riyals(customer.paid)} testID="cashier-paid" />
        </View>
        <View style={[styles.tray, wrong !== null && styles.trayWrong]}>
          <Txt v="label" c="inkSoft">
            {t.games.change}
          </Txt>
          <Txt w="bold" c="inkStrong" style={styles.given} testID="cashier-given">
            {riyals(given)}
          </Txt>
          {wrong === null ? null : (
            <Txt v="label" w="semibold" c="danger" accessibilityLiveRegion="polite">
              {t.games[wrong]}
            </Txt>
          )}
        </View>
        <View style={styles.notes}>
          {CASHIER_NOTES.map((note) => (
            <Press
              key={note}
              testID={`note-${note}`}
              accessibilityLabel={t.games.addNote(String(note))}
              onPress={() => {
                setWrong(null);
                setGiven((value) => value + note);
              }}
              style={styles.note}
            >
              <Txt w="bold" c="greenDarker" center style={styles.noteText}>
                {note}
              </Txt>
            </Press>
          ))}
          <Press
            testID="clear-notes"
            accessibilityLabel={t.games.clear}
            onPress={() => {
              setWrong(null);
              setGiven(0);
            }}
            style={[styles.note, styles.clear]}
          >
            <View style={styles.center}>
              <Icon name="repeat" size={22} color={colors.inkSoft} />
            </View>
          </Press>
        </View>
      </View>
    </Screen>
  );
}

function Line({
  label,
  value,
  testID,
}: {
  readonly label: string;
  readonly value: string;
  readonly testID: string;
}) {
  return (
    <View style={styles.line}>
      <Txt c="inkSoft">{label}</Txt>
      <Txt w="bold" c="inkStrong" style={styles.big} testID={testID}>
        {value}
      </Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  status: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
  clock: { flexDirection: 'row', alignItems: 'center', gap: 6, marginStart: 'auto' },
  bill: {
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    paddingHorizontal: 18,
    paddingVertical: 12,
    gap: 6,
  },
  line: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  big: { fontSize: 22, lineHeight: 34 },
  tray: {
    borderRadius: radius.card,
    borderWidth: 1.5,
    borderColor: '#CBE3D4',
    backgroundColor: colors.mint,
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: 14,
  },
  trayWrong: { borderColor: colors.danger, backgroundColor: colors.dangerSoft },
  given: { fontSize: 30, lineHeight: 44 },
  notes: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  note: {
    flexGrow: 1,
    flexBasis: '21%',
    minHeight: 62,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.greenLink,
    backgroundColor: colors.surface,
  },
  noteText: { fontSize: 22, lineHeight: 34 },
  clear: { borderColor: colors.fieldBorder, backgroundColor: colors.field },
  center: { alignItems: 'center' },
});
