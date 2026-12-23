import type { MembershipDto, TierDto } from '@sumu/contracts';
import { space } from '@sumu/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useAct } from '../../features/useAct.ts';
import { api } from '../../lib/api.ts';
import { dateOnly, money } from '../../lib/format.ts';
import { useRead } from '../../lib/queries.ts';
import { t } from '../../strings/index.ts';
import { Button } from '../../ui/Button.tsx';
import { ConfirmSheet } from '../../ui/ConfirmSheet.tsx';
import { Hero, HeroText } from '../../ui/Hero.tsx';
import { Item } from '../../ui/Item.tsx';
import { Load } from '../../ui/Load.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { Options } from '../../ui/Options.tsx';
import { Card, Section } from '../../ui/Rows.tsx';
import { Screen } from '../../ui/Screen.tsx';
import { Segments } from '../../ui/Segments.tsx';
import { Txt } from '../../ui/Txt.tsx';

const TOUCH = ['membership', 'freelance'] as const;

export default function MembershipScreen() {
  const query = useRead('membership', {});
  return (
    <Screen testID="membership" title={t.membership.title} fallback="/freelance">
      <Load query={query}>{(data) => <Packages data={data} />}</Load>
    </Screen>
  );
}

function Packages({ data }: { readonly data: MembershipDto }) {
  const act = useAct();
  const [tier, setTier] = useState<TierDto>(data.tier ?? 'silver');
  const [period, setPeriod] = useState<'month' | 'year'>('month');
  const [stopping, setStopping] = useState(false);
  const { packages, trialAvailable, trialDays, simulated } = data;

  return (
    <View style={styles.body}>
      <Hero
        label={
          data.tier === null
            ? t.membership.none
            : t.membership.active(t.membership.tiers[data.tier])
        }
      >
        <HeroText>
          {data.endsAt === null
            ? t.membership.intro
            : `${t.membership.until(dateOnly(data.endsAt))}، ${data.renews ? t.membership.renews : t.membership.ends}`}
        </HeroText>
        {data.renews ? (
          <Button kind="light" label={t.membership.cancel} onPress={() => setStopping(true)} />
        ) : null}
      </Hero>
      <Section title={t.membership.perks}>
        <Card>
          <Item icon="refresh" title={t.membership.perk.auto} />
          <Item icon="card" title={t.membership.perk.look} />
          <Item icon="chart" title={t.membership.perk.reports} last />
        </Card>
        <Txt v="label" c="inkSoft">
          {t.membership.same}
        </Txt>
      </Section>
      <Segments
        label={t.membership.title}
        value={period}
        onChange={setPeriod}
        options={[
          { value: 'month', label: t.membership.month },
          { value: 'year', label: t.membership.year },
        ]}
      />
      <Options
        label={t.membership.title}
        testID="tier"
        value={tier}
        onChange={setTier}
        options={packages.map((offer) => ({
          value: offer.tier,
          label: t.membership.tiers[offer.tier],
          icon: 'crown' as const,
          side: money(period === 'month' ? offer.monthlyMinor : offer.yearlyMinor, offer.currency),
        }))}
      />
      {trialAvailable && data.tier === null ? (
        <View style={styles.actions}>
          <Button
            testID="start-trial"
            label={t.membership.trial(trialDays)}
            busy={act.busy === `trial:${tier}`}
            onPress={() =>
              void act.run(
                `trial:${tier}`,
                (options) => api('startTrial', { body: { tier } }, options),
                { touch: TOUCH, done: t.membership.trialDone },
              )
            }
          />
          <Txt v="label" c="inkSoft" center>
            {t.membership.trialHint}
          </Txt>
        </View>
      ) : null}
      {simulated ? (
        <View style={styles.actions}>
          <Button
            testID="simulate-membership"
            kind="secondary"
            label={t.membership.simulate}
            busy={act.busy === `simulate:${tier}:${period}`}
            onPress={() =>
              void act.run(
                `simulate:${tier}:${period}`,
                (options) => api('simulateMembership', { body: { tier, period } }, options),
                { touch: TOUCH, done: t.membership.simulated },
              )
            }
          />
          <Notice text={t.membership.simulateHint} />
        </View>
      ) : (
        <Notice icon="lock" text={t.membership.closed} />
      )}
      <ConfirmSheet
        open={stopping}
        title={t.membership.cancel}
        body={t.membership.cancelBody}
        action={t.membership.cancel}
        onClose={() => setStopping(false)}
        onConfirm={async () => {
          await act.run('membership:cancel', () => api('cancelMembership', {}), {
            touch: TOUCH,
            done: t.membership.cancelled,
          });
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.xl, paddingTop: space.sm },
  actions: { gap: 10 },
});
