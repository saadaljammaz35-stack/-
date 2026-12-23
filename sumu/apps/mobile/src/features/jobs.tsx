import type { ContractDto, JobApplicationDto, OpeningDto } from '@sumu/contracts';
import { colors, type IconName } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useServerNow } from '../lib/clock.ts';
import { countdown, hourOf, money, percent } from '../lib/format.ts';
import { t } from '../strings/index.ts';
import { Button } from '../ui/Button.tsx';
import { Hero, HeroText } from '../ui/Hero.tsx';
import { Item } from '../ui/Item.tsx';
import { Progress } from '../ui/Progress.tsx';
import { Tag, type TagTone } from '../ui/Tag.tsx';
import { Txt } from '../ui/Txt.tsx';

const FIELD_ICONS: Readonly<Record<string, IconName>> = {
  retail: 'store',
  logistics: 'truck',
  hospitality: 'bed',
  tech: 'laptop',
  finance: 'bank',
  health: 'crossMedical',
  education: 'book',
  engineering: 'wrench',
  media: 'megaphone',
  management: 'briefcase',
};
export const fieldIcon = (id: string): IconName => FIELD_ICONS[id] ?? 'briefcase';

export const shiftText = ([from, to]: readonly [number, number]) =>
  t.jobs.shift(hourOf(from), hourOf(to));

/** الشرط الناقص بكلمة، وشريط تقدمه إن كان له مقدار، وطريق فتحه. */
export function missingText(missing: OpeningDto['missing'][number]): {
  readonly text: string;
  readonly how: string;
  readonly progress: number | null;
} {
  const { need } = t.jobs;
  switch (missing.type) {
    case 'experience':
      return {
        text: need.experience(missing.have, missing.need),
        how: need.experienceHow,
        progress: missing.need === 0 ? 1 : missing.have / missing.need,
      };
    case 'course':
      return {
        text: need.course(missing.name),
        how: need.courseHow,
        progress: missing.progress,
      };
    case 'city':
      return { text: need.city(missing.cityName), how: need.cityHow, progress: null };
    case 'seats':
      return { text: need.seats, how: need.seatsHow, progress: null };
  }
}

export function OpeningItem({
  opening,
  last,
}: {
  readonly opening: OpeningDto;
  readonly last: boolean;
}) {
  const router = useRouter();
  const [first] = opening.missing;
  return (
    <Item
      testID={`opening-${opening.title}`}
      icon={first === undefined ? fieldIcon(opening.field.id) : 'lock'}
      tone={first === undefined ? 'green' : 'gray'}
      title={opening.title}
      subtitle={
        first === undefined
          ? `${opening.employer}، ${t.jobs.kinds[opening.kind]}`
          : missingText(first).text
      }
      minor={opening.dailyWageMinor}
      currency={opening.currency}
      note={t.jobs.perDay}
      last={last}
      onPress={() => router.push({ pathname: '/jobs/[id]', params: { id: opening.id } })}
    />
  );
}

const TONES: Readonly<Record<JobApplicationDto['status'], TagTone>> = {
  review: 'gray',
  interview: 'gold',
  offer: 'mint',
  accepted: 'mint',
  rejected: 'red',
  declined: 'gray',
  expired: 'gray',
};

export function ApplicationItem({
  application,
  last,
}: {
  readonly application: JobApplicationDto;
  readonly last: boolean;
}) {
  const router = useRouter();
  return (
    <Item
      testID={`application-${application.status}`}
      icon={fieldIcon(application.opening.field.id)}
      title={application.opening.title}
      subtitle={application.opening.employer}
      trailing={
        <Tag text={t.jobs.status[application.status] ?? ''} tone={TONES[application.status]} />
      }
      last={last}
      onPress={() =>
        router.push({ pathname: '/jobs/application/[id]', params: { id: application.id } })
      }
    />
  );
}

/** الوظيفة الحالية: عدّاد الراتب القادم، والإنتاجية، ومهام الدوام. */
export function JobHero({ contract }: { readonly contract: ContractDto }) {
  const router = useRouter();
  const now = useServerNow(1_000);
  const { nextSalaryAt, nextSalaryMinor, currency } = contract;
  const left = contract.tasksDone < contract.tasksMax;
  return (
    <Hero
      testID={`job-${contract.title}`}
      label={contract.title}
      side={<Tag text={t.jobs.kinds[contract.kind]} tone="dark" />}
    >
      <HeroText>{contract.employer}</HeroText>
      {nextSalaryAt === null || nextSalaryMinor === null ? null : (
        <View style={styles.clock}>
          <View>
            <HeroText>{t.jobs.nextSalary}</HeroText>
            <Txt w="bold" latin style={styles.count} testID="salary-countdown">
              {countdown(nextSalaryAt, now)}
            </Txt>
          </View>
          <View style={styles.end}>
            <HeroText>{t.jobs.expected}</HeroText>
            <Txt w="bold" style={styles.expected}>
              {money(nextSalaryMinor, currency)}
            </Txt>
          </View>
        </View>
      )}
      <View style={styles.productivity}>
        <Progress
          label={t.jobs.productivity}
          value={contract.productivityPpm / 1_000_000}
          color="#8FD3AF"
          track="rgba(253, 248, 242, 0.18)"
        />
        <View style={styles.between}>
          <HeroText>{`${t.jobs.productivity} ${percent(contract.productivityPpm)}`}</HeroText>
          <HeroText>{t.jobs.workTasks(contract.tasksDone, contract.tasksMax)}</HeroText>
        </View>
      </View>
      <Button
        kind="light"
        testID="do-work-task"
        label={left ? t.jobs.doTask : t.jobs.tasksDone}
        disabled={!left}
        onPress={() => router.push({ pathname: '/jobs/work/[id]', params: { id: contract.id } })}
      />
      <HeroText>{t.jobs.bonus(money(contract.taskBonusMinor, currency))}</HeroText>
    </Hero>
  );
}

const styles = StyleSheet.create({
  clock: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    columnGap: 12,
    marginVertical: 6,
  },
  count: { color: colors.offWhite, fontSize: 31, lineHeight: 44 },
  expected: { color: colors.offWhite, fontSize: 19, lineHeight: 32 },
  end: { alignItems: 'flex-end' },
  productivity: { gap: 5, marginBottom: 8 },
  between: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    columnGap: 10,
  },
});
