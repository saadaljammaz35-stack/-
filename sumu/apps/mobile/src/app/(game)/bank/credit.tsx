import type { CreditEventDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { CreditGauge } from '../../../features/loans.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { ltr, money, when } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { ActionSheet } from '../../../ui/ActionSheet.tsx';
import { Field } from '../../../ui/Field.tsx';
import { Hero, HeroText } from '../../../ui/Hero.tsx';
import { Item } from '../../../ui/Item.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Card, Detail, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Empty } from '../../../ui/States.tsx';
import { Tag, Tags } from '../../../ui/Tag.tsx';
import { Txt } from '../../../ui/Txt.tsx';

const signed = (points: number) =>
  ltr(`${points > 0 ? '+' : points < 0 ? '−' : ''}${Math.abs(points)}`);

/** السجل الائتماني: الدرجة وأسبابها، وطريق «ممتاز»، وكل حدث مع حق الاعتراض عليه. */
export default function CreditScreen() {
  const { companyId } = useLocalSearchParams<{ companyId?: string }>();
  const query = useRead('credit', { query: companyId === undefined ? {} : { companyId } });
  const now = useServerNow();
  const [appeal, setAppeal] = useState<CreditEventDto | null>(null);
  return (
    <Screen
      testID="credit"
      title={t.credit.title}
      fallback="/bank/finance"
      background={colors.bankPaper}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>
        {(data) => (
          <View style={styles.body}>
            <Hero label={data.holder}>
              <CreditGauge
                onDark
                grade={data.grade}
                score={data.score}
                min={data.min}
                max={data.max}
              />
              <HeroText>{t.credit.not}</HeroText>
            </Hero>
            <Section title={t.credit.factors}>
              <Card>
                {data.factors.map((factor) => (
                  <Detail
                    key={factor.id}
                    label={t.credit.factor[factor.id]}
                    value={t.credit.points(signed(factor.points))}
                  />
                ))}
                <Detail label={t.credit.debt} value={money(data.debtMinor, 'SAR')} last />
              </Card>
            </Section>
            <Section title={t.credit.road}>
              <Card>
                {data.goals.map((goal, index) => (
                  <Detail
                    key={goal.label}
                    label={goal.label}
                    last={index === data.goals.length - 1}
                  >
                    <Tag
                      text={t.credit.goal(goal.have, goal.need)}
                      tone={goal.met ? 'mint' : 'gray'}
                      {...(goal.met ? { icon: 'check' as const } : {})}
                    />
                  </Detail>
                ))}
              </Card>
            </Section>
            {data.tips.length === 0 ? null : (
              <Notice icon="star" title={t.credit.tips} text={data.tips.join('\n')} />
            )}
            <Section title={t.credit.events}>
              {data.events.length === 0 ? (
                <Empty icon="history" title={t.credit.noEvents} body={t.credit.noEventsBody} />
              ) : (
                <Card>
                  {data.events.map((event, index) => (
                    <Item
                      key={event.id}
                      testID={`credit-event-${event.kind}`}
                      icon={event.points >= 0 ? 'up' : 'down'}
                      tone={event.voided ? 'gray' : event.points >= 0 ? 'green' : 'red'}
                      title={t.credit.kinds[event.kind]}
                      subtitle={`${event.subject}، ${when(event.at, now)}`}
                      value={signed(event.points)}
                      onPress={event.canAppeal ? () => setAppeal(event) : undefined}
                      last={index === data.events.length - 1}
                    >
                      {event.voided ||
                      event.appealing ||
                      event.canAppeal ||
                      event.reply !== null ? (
                        <Tags>
                          {event.voided ? <Tag text={t.credit.voided} tone="mint" /> : null}
                          {event.appealing ? <Tag text={t.credit.appealing} tone="gold" /> : null}
                          {event.canAppeal ? <Tag text={t.credit.appeal} tone="gray" /> : null}
                        </Tags>
                      ) : null}
                      {event.reply === null ? null : (
                        <Txt v="label" c="inkSoft">
                          {event.reply}
                        </Txt>
                      )}
                    </Item>
                  ))}
                </Card>
              )}
            </Section>
            {appeal === null ? null : <Appeal event={appeal} onClose={() => setAppeal(null)} />}
          </View>
        )}
      </Load>
    </Screen>
  );
}

function Appeal({
  event,
  onClose,
}: {
  readonly event: CreditEventDto;
  readonly onClose: () => void;
}) {
  const act = useAct();
  const [note, setNote] = useState('');
  const send = async () => {
    const done = await act.run(
      `credit-appeal:${event.id}`,
      () => api('appealCredit', { params: { id: event.id }, body: { note: note.trim() } }),
      { touch: ['banking'], done: t.credit.appealed, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="appeal-sheet"
      title={t.credit.appeal}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.credit.appeal,
        disabled: note.trim().length < 3,
        onPress: () => void send(),
      }}
    >
      <Txt w="bold" c="inkStrong">
        {`${t.credit.kinds[event.kind]}، ${event.subject}`}
      </Txt>
      <Field
        testID="note"
        label={t.government.note}
        hint={t.credit.appealHint}
        value={note}
        onChangeText={setNote}
        maxLength={200}
        multiline
      />
    </ActionSheet>
  );
}

const styles = StyleSheet.create({ body: { gap: space.xl, paddingTop: space.sm } });
