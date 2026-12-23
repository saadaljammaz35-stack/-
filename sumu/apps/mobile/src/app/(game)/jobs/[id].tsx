import { space } from '@sumu/ui';
import { type Href, useLocalSearchParams, useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { fieldIcon, missingText, shiftText } from '../../../features/jobs.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { money } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Item } from '../../../ui/Item.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Progress } from '../../../ui/Progress.tsx';
import { Card, Detail, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Empty } from '../../../ui/States.tsx';
import { Tag, Tags } from '../../../ui/Tag.tsx';
import { Txt } from '../../../ui/Txt.tsx';

/** تفاصيل وظيفة: كل شرط ناقص بمقداره وطريق فتحه، والتقديم لمن اكتملت شروطه. */
export default function OpeningScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const query = useRead('careers', {});
  const act = useAct();
  const opening = query.data?.openings.find((item) => item.id === id);
  const sent = query.data?.applications.find(
    (item) => item.opening.id === id && ['review', 'interview', 'offer'].includes(item.status),
  );

  const apply = async () => {
    const application = await act.run(
      `apply:${id}`,
      (options) => api('applyForJob', { body: { openingId: id } }, options),
      { touch: ['career'] },
    );
    if (application !== undefined) {
      router.replace({ pathname: '/jobs/application/[id]', params: { id: application.id } });
    }
  };
  const wayTo: Partial<Record<string, Href>> = { course: '/study' };

  return (
    <Screen
      testID="opening"
      title={t.jobs.title}
      fallback="/jobs"
      footer={
        opening === undefined ? null : sent !== undefined ? (
          <Button
            label={t.jobs.applicationTitle}
            onPress={() =>
              router.replace({ pathname: '/jobs/application/[id]', params: { id: sent.id } })
            }
          />
        ) : opening.eligible ? (
          <Button
            testID="apply"
            label={t.jobs.apply}
            busy={act.busy !== null}
            onPress={() => void apply()}
          />
        ) : null
      }
    >
      <Load query={query}>
        {() =>
          opening === undefined ? (
            <Empty icon="briefcase" title={t.notFound.title} body={t.notFound.body} />
          ) : (
            <View style={styles.body}>
              <View style={styles.head}>
                <Txt v="title" w="bold" c="inkStrong" accessibilityRole="header">
                  {opening.title}
                </Txt>
                <Txt c="inkSoft">{opening.employer}</Txt>
                <Tags>
                  <Tag text={opening.field.name} icon={fieldIcon(opening.field.id)} />
                  <Tag text={t.jobs.seats(opening.seatsLeft)} tone="gray" />
                  {opening.byPlayer ? <Tag text={t.jobs.byPlayer} tone="gold" /> : null}
                </Tags>
              </View>
              <Card>
                <Detail
                  label={t.jobs.wage}
                  value={money(opening.dailyWageMinor, opening.currency)}
                  strong
                />
                {opening.allowanceMinor === '0' ? null : (
                  <Detail
                    label={t.jobs.allowance}
                    value={money(opening.allowanceMinor, opening.currency)}
                  />
                )}
                <Detail label={t.jobs.contractKind} value={t.jobs.kinds[opening.kind]} />
                <Detail label={t.jobs.shiftLabel} value={shiftText(opening.shift)} />
                <Detail label={t.jobs.city} value={opening.cityName} last />
              </Card>
              {opening.missing.length === 0 ? null : (
                <Section title={t.jobs.conditions}>
                  <Card>
                    {opening.missing.map((missing, index) => {
                      const { text, how, progress } = missingText(missing);
                      const href = wayTo[missing.type];
                      return (
                        <Item
                          key={text}
                          icon={missing.type === 'course' ? 'book' : 'lock'}
                          tone="gold"
                          title={text}
                          subtitle={how}
                          onPress={href === undefined ? undefined : () => router.push(href)}
                          last={index === opening.missing.length - 1}
                        >
                          {progress === null ? null : (
                            <Progress label={text} value={progress} height={6} />
                          )}
                        </Item>
                      );
                    })}
                  </Card>
                </Section>
              )}
              {opening.clashesWith === null ? null : (
                <Notice tone="warning" text={t.jobs.clash(opening.clashesWith)} />
              )}
            </View>
          )
        }
      </Load>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.xl, paddingTop: space.sm },
  head: { gap: 6 },
});
