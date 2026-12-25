import type { MembershipDto, TierDto } from '@sumu/contracts';
import { COSMETICS, tierCovers } from '@sumu/economy';
import { space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { CosmeticPreview } from '../../features/store.tsx';
import { useAct } from '../../features/useAct.ts';
import { api } from '../../lib/api.ts';
import { dateOnly, money } from '../../lib/format.ts';
import { useRead } from '../../lib/queries.ts';
import { t } from '../../strings/index.ts';
import { Button } from '../../ui/Button.tsx';
import { ConfirmSheet } from '../../ui/ConfirmSheet.tsx';
import { Hero, HeroText } from '../../ui/Hero.tsx';
import { Item } from '../../ui/Item.tsx';
import { useLayout } from '../../ui/layout.ts';
import { Load } from '../../ui/Load.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { Options } from '../../ui/Options.tsx';
import { Card, Section } from '../../ui/Rows.tsx';
import { Screen } from '../../ui/Screen.tsx';
import { Segments } from '../../ui/Segments.tsx';
import { Txt } from '../../ui/Txt.tsx';

const TOUCH = ['membership', 'freelance', 'store'] as const;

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
  const router = useRouter();
  const { width, margin } = useLayout();
  const cell = Math.floor((width - margin * 2 - 20) / 3);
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
          <Button
            testID="cancel-membership"
            kind="light"
            label={t.membership.cancel}
            onPress={() => setStopping(true)}
          />
        ) : data.subscription !== null ? (
          <Button
            testID="resume-membership"
            kind="light"
            label={t.membership.resume}
            busy={act.busy === 'membership:resume'}
            onPress={() =>
              void act.run('membership:resume', () => api('resumeMembership', {}), {
                touch: TOUCH,
                done: t.membership.resumed,
              })
            }
          />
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
      <Section
        title={t.membership.includes(t.membership.tiers[tier])}
        action={{ label: t.membership.openStore, onPress: () => router.push('/store') }}
      >
        <View style={styles.looks}>
          {COSMETICS.filter((item) => item.tier !== null && tierCovers(tier, item.tier)).map(
            (item) => (
              <View key={item.id} style={{ width: cell }}>
                <CosmeticPreview item={item} width={cell} />
                <Txt v="caption" c="inkSoft" center style={styles.lookName}>
                  {item.name}
                </Txt>
              </View>
            ),
          )}
        </View>
      </Section>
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
          {data.subscription === null ? null : (
            <Card>
              <Item icon="wrench" tone="gray" title={t.membership.testing} last />
              <Txt v="label" c="inkSoft">
                {t.membership.testingBody}
              </Txt>
              <View style={styles.sandbox}>
                {(['renew', 'expire', 'refund'] as const).map((action) => (
                  <Button
                    key={action}
                    testID={`sandbox-${action}`}
                    kind="secondary"
                    label={t.membership.sandbox[action]}
                    busy={act.busy === `sandbox:${action}`}
                    disabled={act.busy !== null}
                    onPress={() =>
                      void act.run(
                        `sandbox:${action}`,
                        (options) => api('sandboxMembership', { body: { action } }, options),
                        { touch: TOUCH, done: t.membership.sandboxDone },
                      )
                    }
                  />
                ))}
              </View>
            </Card>
          )}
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
  looks: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  lookName: { paddingTop: 5 },
  sandbox: { gap: 8, paddingVertical: 12 },
});
