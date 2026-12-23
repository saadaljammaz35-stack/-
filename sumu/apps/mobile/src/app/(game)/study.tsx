import type { CourseDto } from '@sumu/contracts';
import { space } from '@sumu/ui';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { fieldIcon } from '../../features/jobs.tsx';
import { useAct } from '../../features/useAct.ts';
import { api } from '../../lib/api.ts';
import { useServerNow } from '../../lib/clock.ts';
import { countdown, duration, money, until } from '../../lib/format.ts';
import { useHome, useRead } from '../../lib/queries.ts';
import { t } from '../../strings/index.ts';
import { ActionSheet } from '../../ui/ActionSheet.tsx';
import { Hero, HeroText } from '../../ui/Hero.tsx';
import { Item } from '../../ui/Item.tsx';
import { Load } from '../../ui/Load.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { Progress } from '../../ui/Progress.tsx';
import { Card, Detail, Section } from '../../ui/Rows.tsx';
import { Screen } from '../../ui/Screen.tsx';
import { Segments } from '../../ui/Segments.tsx';
import { Tag, type TagTone } from '../../ui/Tag.tsx';
import { Txt } from '../../ui/Txt.tsx';

const TONES: Readonly<Record<CourseDto['status'], TagTone>> = {
  open: 'mint',
  studying: 'gold',
  done: 'gray',
  locked: 'gray',
};

export default function StudyScreen() {
  const query = useRead('study', {});
  const [field, setField] = useState('all');
  const [chosen, setChosen] = useState<string | null>(null);
  return (
    <Screen
      testID="study"
      title={t.study.title}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>
        {({ courses }) => {
          const current = courses.find((course) => course.status === 'studying');
          const fields = [
            ...new Map(courses.map((course) => [course.field.id, course.field])).values(),
          ];
          const shown = courses.filter(
            (course) =>
              course.status !== 'studying' && (field === 'all' || course.field.id === field),
          );
          const open = courses.find((course) => course.id === chosen);
          return (
            <View style={styles.body}>
              {current === undefined ? (
                <Notice icon="book" title={t.study.none} text={t.study.noneBody} />
              ) : (
                <Current course={current} onPassed={() => void query.refetch()} />
              )}
              <Segments
                label={t.study.title}
                value={field}
                onChange={setField}
                options={[
                  { value: 'all', label: t.study.all },
                  ...fields.map((item) => ({ value: item.id, label: item.name })),
                ]}
              />
              <Card>
                {shown.map((course, index) => (
                  <Item
                    key={course.id}
                    testID={`course-${course.id}`}
                    icon={course.status === 'locked' ? 'lock' : fieldIcon(course.field.id)}
                    tone={course.status === 'locked' ? 'gray' : 'green'}
                    title={course.name}
                    subtitle={`${t.study.kinds[course.kind]}، ${duration(course.hours * 3_600)}`}
                    trailing={
                      course.status === 'open' ? (
                        <Txt v="label" w="bold" c="greenLink">
                          {priceOf(course)}
                        </Txt>
                      ) : (
                        <Tag text={t.study.status[course.status]} tone={TONES[course.status]} />
                      )
                    }
                    onPress={() => setChosen(course.id)}
                    last={index === shown.length - 1}
                  />
                ))}
              </Card>
              {open === undefined ? null : (
                <CourseSheet
                  course={open}
                  busyWith={current?.name ?? null}
                  onClose={() => setChosen(null)}
                />
              )}
            </View>
          );
        }}
      </Load>
    </Screen>
  );
}

const priceOf = (course: CourseDto) =>
  course.priceMinor === '0' ? t.study.free : money(course.priceMinor, course.currency);

function Current({
  course,
  onPassed,
}: {
  readonly course: CourseDto;
  readonly onPassed: () => void;
}) {
  const now = useServerNow(1_000);
  const { startedAt, endsAt } = course;
  const passed = endsAt !== null && new Date(endsAt).getTime() <= now.getTime();
  useEffect(() => {
    if (passed) onPassed();
  }, [passed, onPassed]);
  if (startedAt === null || endsAt === null) return null;
  const from = new Date(startedAt).getTime();
  const share = (now.getTime() - from) / (new Date(endsAt).getTime() - from);
  return (
    <Hero
      testID="current-course"
      label={t.study.now}
      side={<HeroText strong>{countdown(endsAt, now)}</HeroText>}
    >
      <Txt v="heading" w="bold" c="offWhite">
        {course.name}
      </Txt>
      <Progress
        label={course.name}
        value={share}
        color="#8FD3AF"
        track="rgba(253, 248, 242, 0.18)"
      />
      <HeroText>{t.study.left(until(endsAt, now))}</HeroText>
    </Hero>
  );
}

function CourseSheet({
  course,
  busyWith,
  onClose,
}: {
  readonly course: CourseDto;
  readonly busyWith: string | null;
  readonly onClose: () => void;
}) {
  const act = useAct();
  const available = useHome().data?.account.availableMinor ?? '0';
  const { requires, requiredExperience, status } = course;
  const poor = BigInt(available) < BigInt(course.priceMinor);
  const free = course.priceMinor === '0';
  const enrol = async () => {
    const done = await act.run(
      `enrol:${course.id}`,
      (options) => api('enrol', { body: { courseId: course.id } }, options),
      { touch: ['study', 'balance', 'career'], done: t.study.enrolled, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="course-sheet"
      title={course.name}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={
        status !== 'open'
          ? undefined
          : {
              label: free ? t.study.enrol : t.study.enrolPay(priceOf(course)),
              disabled: busyWith !== null || poor,
              onPress: () => void enrol(),
            }
      }
    >
      <Card>
        <Detail label={t.study.price} value={priceOf(course)} strong />
        <Detail label={t.study.duration} value={duration(course.hours * 3_600)} />
        <Detail
          label={t.study.experience}
          value={t.jobs.experiencePoints(course.experience)}
          last
        />
      </Card>
      {course.opens.length === 0 ? (
        <Txt v="label" c="inkSoft">
          {t.study.opensNone}
        </Txt>
      ) : (
        <Section title={t.study.opens}>
          <Txt c="ink">{course.opens.join('، ')}</Txt>
        </Section>
      )}
      {requires !== null && !requires.done ? (
        <Notice tone="warning" icon="lock" text={t.study.requires(requires.name)} />
      ) : null}
      {requiredExperience !== null && requiredExperience.have < requiredExperience.need ? (
        <Notice
          tone="warning"
          icon="lock"
          text={t.study.requiresExperience(requiredExperience.have, requiredExperience.need)}
        />
      ) : null}
      {status === 'open' && busyWith !== null ? (
        <Notice tone="warning" text={`${t.study.busy}. ${t.study.now} ${busyWith}`} />
      ) : status === 'open' && poor ? (
        <Notice
          tone="warning"
          text={t.transfer.problems.funds(money(available, course.currency))}
        />
      ) : null}
    </ActionSheet>
  );
}

const styles = StyleSheet.create({ body: { gap: space.lg, paddingTop: space.sm } });
