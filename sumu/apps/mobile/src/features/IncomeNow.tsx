import type { HomeDto } from '@sumu/contracts';
import { colors, type IconName } from '@sumu/ui';
import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '../lib/api.ts';
import { useServerNow } from '../lib/clock.ts';
import { countdown, money } from '../lib/format.ts';
import { t } from '../strings/index.ts';
import { Icon } from '../ui/Icon.tsx';
import { Money } from '../ui/Money.tsx';
import { Press } from '../ui/Press.tsx';
import { Progress } from '../ui/Progress.tsx';
import { Txt } from '../ui/Txt.tsx';
import { useAct } from './useAct.ts';

/** دخل اللاعب الحين على الرئيسية: أرباح جاهزة تنجمع بضغطة، وعدّاد الراتب القادم. */
export function IncomeNow({ home, hidden }: { readonly home: HomeDto; readonly hidden: boolean }) {
  return (
    <View style={styles.row}>
      <Freelance home={home} hidden={hidden} />
      <Salary home={home} hidden={hidden} />
    </View>
  );
}

function Tile({
  icon,
  title,
  onPress,
  label,
  testID,
  children,
}: {
  readonly icon: IconName;
  readonly title: string;
  readonly onPress: () => void;
  readonly label: string;
  readonly testID: string;
  readonly children: ReactNode;
}) {
  return (
    <Press testID={testID} onPress={onPress} accessibilityLabel={label} style={styles.tile}>
      <View style={styles.head}>
        <Icon name={icon} size={19} color={colors.greenLink} />
        <Txt v="label" w="semibold" c="inkSoft" maxFontSizeMultiplier={1.3} style={styles.title}>
          {title}
        </Txt>
      </View>
      {children}
    </Press>
  );
}

function Freelance({ home, hidden }: { readonly home: HomeDto; readonly hidden: boolean }) {
  const router = useRouter();
  const act = useAct();
  const { freelance } = home;
  if (freelance === null) {
    return (
      <Tile
        testID="home-freelance"
        icon="laptop"
        title={t.income.freelanceReady}
        label={`${t.income.startFreelance}، ${t.income.startFreelanceBody}`}
        onPress={() => router.push('/freelance')}
      >
        <Txt w="bold" c="inkStrong">
          {t.income.startFreelance}
        </Txt>
        <Txt v="label" c="inkSoft">
          {t.income.startFreelanceBody}
        </Txt>
      </Tile>
    );
  }
  const ready = freelance.readyMinor !== '0';
  const collect = () =>
    void act.run('freelance:collect', (options) => api('collectFreelance', {}, options), {
      touch: ['balance', 'freelance'],
      done: (result) => t.freelance.collected(money(result.collectedNowMinor, freelance.currency)),
    });
  return (
    <View style={styles.tile}>
      <Press
        testID="home-freelance"
        onPress={() => router.push('/freelance')}
        accessibilityLabel={`${t.income.freelanceReady}، ${hidden ? t.common.hiddenSpoken : money(freelance.readyMinor, freelance.currency)}`}
        style={styles.open}
      >
        <View style={styles.head}>
          <Icon name="laptop" size={19} color={colors.greenLink} />
          <Txt v="label" w="semibold" c="inkSoft" maxFontSizeMultiplier={1.3} style={styles.title}>
            {t.income.freelanceReady}
          </Txt>
        </View>
        <Money
          testID="home-freelance-ready"
          minor={freelance.readyMinor}
          currency={freelance.currency}
          decimals="auto"
          hidden={hidden}
          size={21}
          color={colors.inkStrong}
        />
        <Progress
          label={t.freelance.storageLabel}
          value={freelance.usedPpm / 1_000_000}
          color={freelance.full ? colors.gold : colors.green}
          height={6}
        />
      </Press>
      <Press
        testID="home-collect"
        disabled={!ready || act.busy !== null}
        onPress={collect}
        style={[styles.collect, !ready && styles.waiting]}
      >
        <Txt v="label" w="bold" center style={{ color: ready ? colors.offWhite : colors.inkSoft }}>
          {t.income.collect}
        </Txt>
      </Press>
    </View>
  );
}

function Salary({ home, hidden }: { readonly home: HomeDto; readonly hidden: boolean }) {
  const router = useRouter();
  const now = useServerNow(1_000);
  const { nextSalary } = home;
  if (nextSalary === null) {
    return (
      <Tile
        testID="home-find-job"
        icon="briefcase"
        title={t.jobs.nextSalary}
        label={`${t.income.findJob}، ${t.income.findJobBody}`}
        onPress={() => router.push('/jobs?tab=open')}
      >
        <Txt w="bold" c="inkStrong">
          {t.income.findJob}
        </Txt>
        <Txt v="label" c="inkSoft">
          {t.income.findJobBody}
        </Txt>
      </Tile>
    );
  }
  return (
    <Tile
      testID="home-salary"
      icon="clock"
      title={t.jobs.nextSalary}
      label={`${t.jobs.nextSalary}، ${countdown(nextSalary.at, now)}`}
      onPress={() => router.push('/jobs?tab=mine')}
    >
      <Txt w="bold" c="inkStrong" latin maxFontSizeMultiplier={1.2} style={styles.count}>
        {countdown(nextSalary.at, now)}
      </Txt>
      <Txt v="label" w="semibold" c="greenLink">
        {hidden ? t.common.hidden : money(nextSalary.amountMinor, nextSalary.currency)}
      </Txt>
    </Tile>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: {
    flexGrow: 1,
    flexBasis: 150,
    borderRadius: 19,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    paddingHorizontal: 13,
    paddingVertical: 12,
    gap: 4,
    justifyContent: 'flex-start',
  },
  open: { gap: 5, justifyContent: 'flex-start' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { flexShrink: 1 },
  collect: {
    marginTop: 5,
    borderRadius: 13,
    backgroundColor: colors.greenDeep,
    minHeight: 44,
  },
  waiting: { backgroundColor: '#E8EEEA' },
  count: { fontSize: 25, lineHeight: 37 },
});
