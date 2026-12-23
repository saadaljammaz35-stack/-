import type { JobApplicationDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { shiftText } from '../../../../features/jobs.tsx';
import { useAct } from '../../../../features/useAct.ts';
import { api } from '../../../../lib/api.ts';
import { useServerNow } from '../../../../lib/clock.ts';
import { countdown, money, until } from '../../../../lib/format.ts';
import { useRead } from '../../../../lib/queries.ts';
import { t } from '../../../../strings/index.ts';
import { ActionSheet } from '../../../../ui/ActionSheet.tsx';
import { Button } from '../../../../ui/Button.tsx';
import { Icon } from '../../../../ui/Icon.tsx';
import { Load } from '../../../../ui/Load.tsx';
import { Notice } from '../../../../ui/Notice.tsx';
import { Options } from '../../../../ui/Options.tsx';
import { Card, Detail } from '../../../../ui/Rows.tsx';
import { Screen } from '../../../../ui/Screen.tsx';
import { Empty } from '../../../../ui/States.tsx';
import { Txt } from '../../../../ui/Txt.tsx';

const TOUCH = ['career', 'profile', 'balance'] as const;
const STEPS = ['review', 'interview', 'offer'] as const;

export default function ApplicationScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useRead('careers', {});
  const application = query.data?.applications.find((item) => item.id === id);
  return (
    <Screen testID="application" title={t.jobs.applicationTitle} fallback="/jobs">
      <Load query={query}>
        {() =>
          application === undefined ? (
            <Empty icon="briefcase" title={t.notFound.title} body={t.notFound.body} />
          ) : (
            <Application application={application} onPassed={() => void query.refetch()} />
          )
        }
      </Load>
    </Screen>
  );
}

function Application({
  application,
  onPassed,
}: {
  readonly application: JobApplicationDto;
  readonly onPassed: () => void;
}) {
  const router = useRouter();
  const act = useAct();
  const now = useServerNow(1_000);
  const [picked, setPicked] = useState<number | null>(null);
  const [signing, setSigning] = useState(false);
  const { id, status, opening, question, offerWageMinor } = application;
  const reviewing = status === 'review';
  const passed = reviewing && new Date(application.reviewUntil).getTime() <= now.getTime();
  useEffect(() => {
    if (passed) onPassed();
  }, [passed, onPassed]);

  const answer = async () => {
    if (picked === null) return;
    await act.run(
      `interview:${id}`,
      () => api('interview', { params: { id }, body: { option: picked } }),
      { touch: TOUCH },
    );
  };
  const accept = async () => {
    const contract = await act.run(
      `accept:${id}`,
      (options) =>
        api(
          'acceptOffer',
          { params: { id }, body: { leaveCurrent: opening.clashesWith !== null } },
          options,
        ),
      { touch: TOUCH, done: t.jobs.accepted, inline: true },
    );
    if (contract === undefined) return;
    setSigning(false);
    router.dismissTo('/jobs');
  };
  const leave = async () => {
    const done = await act.run(`decline:${id}`, () => api('declineOffer', { params: { id } }), {
      touch: ['career'],
      done: t.jobs.declined,
    });
    if (done !== undefined) router.dismissTo('/jobs');
  };
  const step = STEPS.indexOf(status as (typeof STEPS)[number]);

  return (
    <View style={styles.body}>
      <View>
        <Txt v="title" w="bold" c="inkStrong" accessibilityRole="header">
          {opening.title}
        </Txt>
        <Txt c="inkSoft">{opening.employer}</Txt>
      </View>
      {step === -1 ? null : <Steps at={step} />}

      {reviewing ? (
        <Empty
          icon="clock"
          title={t.jobs.review}
          body={t.jobs.reviewBody(until(application.reviewUntil, now))}
        />
      ) : null}

      {status === 'interview' && question !== null ? (
        <View style={styles.block}>
          <Txt v="heading" w="bold" c="inkStrong">
            {question.prompt}
          </Txt>
          <Txt v="label" c="inkSoft">
            {t.jobs.interviewBody}
          </Txt>
          <Options
            label={t.jobs.interview}
            testID="answer"
            value={picked}
            onChange={setPicked}
            options={question.options.map((label, value) => ({ value, label }))}
          />
          <Button
            testID="send-answer"
            label={t.jobs.answer}
            disabled={picked === null}
            hint={t.jobs.pickAnswer}
            busy={act.busy !== null}
            onPress={() => void answer()}
          />
        </View>
      ) : null}

      {status === 'offer' && offerWageMinor !== null ? (
        <View style={styles.block}>
          <Card tone="mint">
            <Detail
              label={t.jobs.wage}
              value={money(offerWageMinor, opening.currency)}
              strong
              testID="offer-wage"
            />
            <Detail label={t.jobs.contractKind} value={t.jobs.kinds[opening.kind]} />
            <Detail label={t.jobs.shiftLabel} value={shiftText(opening.shift)} />
            {application.offerExpiresAt === null ? null : (
              <Detail
                label={t.jobs.offer}
                value={t.jobs.offerUntil(countdown(application.offerExpiresAt, now))}
                last
              />
            )}
          </Card>
          {opening.clashesWith === null ? null : (
            <Notice tone="warning" text={t.jobs.clash(opening.clashesWith)} />
          )}
          <Button testID="sign-offer" label={t.jobs.accept} onPress={() => setSigning(true)} />
          {application.canNegotiate ? (
            <Button
              testID="negotiate"
              kind="secondary"
              label={t.jobs.negotiate}
              hint={t.jobs.negotiateHint}
              busy={act.busy === `negotiate:${id}`}
              onPress={() =>
                void act.run(`negotiate:${id}`, () => api('negotiateOffer', { params: { id } }), {
                  touch: ['career'],
                  done: (offer) =>
                    t.jobs.negotiated(money(offer.offerWageMinor ?? '0', opening.currency)),
                })
              }
            />
          ) : null}
        </View>
      ) : null}

      {status === 'rejected' ? (
        <Empty
          icon="info"
          title={t.jobs.rejected}
          {...(application.reason === null ? {} : { body: application.reason })}
          action={{ label: t.jobs.browse, onPress: () => router.dismissTo('/jobs?tab=open') }}
        />
      ) : null}
      {status === 'expired' || status === 'declined' ? (
        <Empty
          icon="clock"
          title={status === 'expired' ? t.jobs.expired : t.jobs.declined}
          action={{ label: t.jobs.browse, onPress: () => router.dismissTo('/jobs?tab=open') }}
        />
      ) : null}
      {status === 'accepted' ? (
        <Empty
          icon="check"
          title={t.jobs.accepted}
          action={{ label: t.jobs.tabs.mine, onPress: () => router.dismissTo('/jobs?tab=mine') }}
        />
      ) : null}
      {step === -1 ? null : (
        <Button
          kind="quiet"
          label={status === 'offer' ? t.jobs.decline : t.jobs.withdraw}
          busy={act.busy === `decline:${id}`}
          onPress={() => void leave()}
        />
      )}

      <ActionSheet
        open={signing}
        title={t.jobs.acceptTitle}
        onClose={() => setSigning(false)}
        busy={act.busy !== null}
        error={act.error}
        action={{
          label: opening.clashesWith === null ? t.jobs.accept : t.jobs.acceptLeave,
          onPress: () => void accept(),
        }}
        secondary={{ label: t.common.cancel, onPress: () => setSigning(false) }}
      >
        <Txt>
          {t.jobs.acceptBody(opening.title, money(offerWageMinor ?? '0', opening.currency))}
        </Txt>
        {opening.clashesWith === null ? null : (
          <Notice tone="warning" text={t.jobs.clash(opening.clashesWith)} />
        )}
      </ActionSheet>
    </View>
  );
}

function Steps({ at }: { readonly at: number }) {
  return (
    <View style={styles.steps} accessible accessibilityLabel={t.jobs.steps[STEPS[at] ?? 'review']}>
      {STEPS.map((step, index) => {
        const done = index < at;
        const active = index === at;
        return (
          <View key={step} style={styles.step}>
            <View style={[styles.bullet, (done || active) && styles.bulletOn]}>
              {done ? (
                <Icon name="check" size={15} color={colors.surface} weight={3} />
              ) : (
                <Txt
                  v="caption"
                  w="bold"
                  allowFontScaling={false}
                  style={{ color: active ? colors.surface : colors.inkSoft }}
                >
                  {index + 1}
                </Txt>
              )}
            </View>
            <Txt v="label" w={active ? 'bold' : 'regular'} c={active ? 'inkStrong' : 'inkSoft'}>
              {t.jobs.steps[step]}
            </Txt>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.xl, paddingTop: space.sm },
  block: { gap: space.md },
  steps: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  step: { flex: 1, alignItems: 'center', gap: 6 },
  bullet: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#E4EAE7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bulletOn: { backgroundColor: colors.greenDeep },
});
