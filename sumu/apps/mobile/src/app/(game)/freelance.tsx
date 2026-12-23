import type { FreelanceDto, FreelanceUpgradeDto } from '@sumu/contracts';
import { colors, type IconName, space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useHidden } from '../../features/phone.ts';
import { type Act, useAct } from '../../features/useAct.ts';
import { api } from '../../lib/api.ts';
import { useServerNow } from '../../lib/clock.ts';
import { countdown, duration, factor, money, until } from '../../lib/format.ts';
import { useHome, useRead } from '../../lib/queries.ts';
import { t } from '../../strings/index.ts';
import { ActionSheet } from '../../ui/ActionSheet.tsx';
import { Button } from '../../ui/Button.tsx';
import { Hero, HeroText } from '../../ui/Hero.tsx';
import { Item } from '../../ui/Item.tsx';
import { Load } from '../../ui/Load.tsx';
import { Money } from '../../ui/Money.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { Progress } from '../../ui/Progress.tsx';
import { Card, Detail, Section, ToggleRow } from '../../ui/Rows.tsx';
import { Screen } from '../../ui/Screen.tsx';
import { Empty } from '../../ui/States.tsx';
import { Stats } from '../../ui/Stats.tsx';
import { Txt } from '../../ui/Txt.tsx';

const TOUCH = ['balance', 'freelance'] as const;

export default function FreelanceScreen() {
  const query = useRead('freelance', {});
  const act = useAct();
  return (
    <Screen
      testID="freelance"
      title={t.freelance.title}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>
        {(station) =>
          station.started ? (
            <Station station={station} act={act} onPassed={() => void query.refetch()} />
          ) : (
            <Empty icon="laptop" title={t.freelance.introTitle} body={t.freelance.introBody}>
              <View style={styles.start}>
                <Button
                  testID="start-freelance"
                  label={t.freelance.start}
                  busy={act.busy !== null}
                  onPress={() =>
                    void act.run('freelance:start', () => api('startFreelance', {}), {
                      touch: TOUCH,
                      done: t.freelance.started,
                    })
                  }
                />
              </View>
            </Empty>
          )
        }
      </Load>
    </Screen>
  );
}

function Station({
  station,
  act,
  onPassed,
}: {
  readonly station: FreelanceDto;
  readonly act: Act;
  readonly onPassed: () => void;
}) {
  const router = useRouter();
  const hidden = useHidden();
  const [upgrading, setUpgrading] = useState<FreelanceUpgradeDto['kind'] | null>(null);
  const { currency } = station;
  const chosen = station.upgrades.find((upgrade) => upgrade.kind === upgrading);

  const collect = () =>
    void act.run('freelance:collect', (options) => api('collectFreelance', {}, options), {
      touch: TOUCH,
      done: (result) => t.freelance.collected(money(result.collectedNowMinor, currency)),
    });
  const auto = (on: boolean) => {
    if (!station.autoCollectAllowed && on) {
      router.push('/membership');
      return;
    }
    void act.run('freelance:auto', () => api('autoCollect', { body: { on } }), { touch: TOUCH });
  };

  return (
    <View style={styles.body}>
      <Ready station={station} hidden={hidden} act={act} onCollect={collect} onPassed={onPassed} />
      <Card>
        <ToggleRow
          testID="auto-collect"
          title={t.freelance.auto}
          subtitle={
            station.autoCollect
              ? t.freelance.autoOn
              : station.autoCollectAllowed
                ? t.freelance.autoOff
                : t.freelance.autoLocked
          }
          value={station.autoCollect}
          onChange={auto}
          last
        />
      </Card>
      <Stats
        items={[
          { label: t.freelance.perHour, minor: station.perHourMinor, currency, icon: 'clock' },
          { label: t.freelance.perCycle, minor: station.cyclePayMinor, currency, icon: 'coins' },
          { label: t.freelance.perDay, minor: station.perDayMinor, currency, icon: 'chart' },
          { label: t.freelance.cycle, value: duration(station.cycleSeconds), icon: 'refresh' },
        ]}
      />
      <Section title={t.freelance.factors}>
        <Stats
          columns={3}
          items={[
            { label: t.freelance.skill, value: factor(station.skillFactorPpm), icon: 'star' },
            {
              label: t.freelance.equipment,
              value: factor(station.equipmentFactorPpm),
              icon: 'laptop',
            },
            {
              label: t.freelance.hq,
              value: factor(station.hqFactorPpm),
              icon: 'building',
              hint: station.hqLabel ?? t.freelance.noHq,
            },
          ]}
        />
        {station.hqLabel === null ? <Notice icon="building" text={t.freelance.noHqHint} /> : null}
      </Section>
      <Section title={t.freelance.upgrades}>
        <View style={styles.list}>
          {station.upgrades.map((upgrade) => (
            <UpgradeItem
              key={upgrade.kind}
              upgrade={upgrade}
              currency={currency}
              onPress={() => {
                act.clear();
                setUpgrading(upgrade.kind);
              }}
            />
          ))}
        </View>
      </Section>
      <Section title={t.freelance.history}>
        <Card>
          <Detail
            label={t.freelance.totalCollected}
            value={hidden ? t.common.hidden : money(station.collectedMinor, currency)}
          />
          <Detail
            label={t.freelance.totalSpent}
            value={hidden ? t.common.hidden : money(station.spentMinor, currency)}
            last
          />
        </Card>
      </Section>
      {chosen === undefined ? null : (
        <UpgradeSheet
          open={upgrading !== null}
          upgrade={chosen}
          currency={currency}
          act={act}
          onClose={() => setUpgrading(null)}
        />
      )}
    </View>
  );
}

function Ready({
  station,
  hidden,
  act,
  onCollect,
  onPassed,
}: {
  readonly station: FreelanceDto;
  readonly hidden: boolean;
  readonly act: Act;
  readonly onCollect: () => void;
  readonly onPassed: () => void;
}) {
  const now = useServerNow(1_000);
  const { cycleEndsAt, currency, storageSeconds, full } = station;
  const passed = cycleEndsAt !== null && new Date(cycleEndsAt).getTime() <= now.getTime();
  // الخادم يحسب الدورة المكتملة. العداد هنا للعرض، وأول ما يوصل صفر نسأل عن الرقم الجديد.
  useEffect(() => {
    if (passed) onPassed();
  }, [passed, onPassed]);
  const running =
    cycleEndsAt === null
      ? 0
      : station.cycleSeconds - (new Date(cycleEndsAt).getTime() - now.getTime()) / 1_000;
  const base = station.storageUsedSeconds;
  // المستخدم وقت السؤال يشمل جزء الدورة الجارية، ونكمّله بما مضى بعده.
  const since = (now.getTime() - new Date(station.serverTime).getTime()) / 1_000;
  const used = full ? storageSeconds : Math.min(storageSeconds, base + Math.max(0, since));
  const nothing = station.readyCycles === 0;
  return (
    <Hero
      testID="freelance-ready"
      label={t.freelance.ready}
      side={
        cycleEndsAt === null ? undefined : <HeroText strong>{countdown(cycleEndsAt, now)}</HeroText>
      }
    >
      <Money
        testID="freelance-ready-amount"
        minor={station.readyMinor}
        currency={currency}
        decimals="auto"
        hidden={hidden}
        size={40}
        currencySize={19}
        color={colors.offWhite}
        spokenLabel={t.freelance.ready}
      />
      <HeroText>
        {full
          ? t.freelance.full
          : cycleEndsAt === null
            ? ''
            : nothing
              ? t.freelance.nothing(until(cycleEndsAt, now))
              : t.freelance.nextIn(until(cycleEndsAt, now))}
      </HeroText>
      <View style={styles.storage}>
        <Progress
          label={t.freelance.storageLabel}
          value={used / storageSeconds}
          color={full ? colors.goldBright : '#8FD3AF'}
          track="rgba(253, 248, 242, 0.18)"
          height={10}
        />
        <View style={styles.storageRow}>
          <HeroText>{t.freelance.storage(duration(used), duration(storageSeconds))}</HeroText>
          {station.fullAt === null || full ? null : (
            <HeroText>{t.freelance.fullIn(until(station.fullAt, now))}</HeroText>
          )}
        </View>
      </View>
      <Button
        testID="collect-freelance"
        kind="light"
        label={t.freelance.collect}
        busy={act.busy === 'freelance:collect'}
        disabled={nothing && running < station.cycleSeconds}
        hint={
          nothing && cycleEndsAt !== null ? t.freelance.nothing(until(cycleEndsAt, now)) : undefined
        }
        onPress={onCollect}
      />
    </Hero>
  );
}

const ICONS: Readonly<Record<FreelanceUpgradeDto['kind'], IconName>> = {
  speed: 'bolt',
  storage: 'box',
  skill: 'star',
  equipment: 'laptop',
};
/** السرعة والسعة مدد، والبقية معاملات. */
const valueOf = (kind: FreelanceUpgradeDto['kind'], value: number) =>
  kind === 'speed' || kind === 'storage' ? duration(value) : factor(value);

function UpgradeItem({
  upgrade,
  currency,
  onPress,
}: {
  readonly upgrade: FreelanceUpgradeDto;
  readonly currency: FreelanceDto['currency'];
  readonly onPress: () => void;
}) {
  const { kind, level, max, priceMinor } = upgrade;
  const done = priceMinor === null;
  return (
    <Item
      boxed
      testID={`upgrade-${kind}`}
      icon={ICONS[kind]}
      tone={done ? 'gold' : 'green'}
      title={t.freelance.names[kind]}
      subtitle={done ? t.freelance.max : t.freelance.what[kind]}
      value={done ? valueOf(kind, upgrade.now) : money(priceMinor, currency)}
      note={
        upgrade.next === null
          ? undefined
          : `${valueOf(kind, upgrade.now)} ← ${valueOf(kind, upgrade.next)}`
      }
      onPress={done ? undefined : onPress}
    >
      <Progress label={t.freelance.level(level, max)} value={level / max} height={6} />
      <Txt v="caption" c="inkSoft">
        {t.freelance.level(level, max)}
      </Txt>
    </Item>
  );
}

function UpgradeSheet({
  open,
  upgrade,
  currency,
  act,
  onClose,
}: {
  readonly open: boolean;
  readonly upgrade: FreelanceUpgradeDto;
  readonly currency: FreelanceDto['currency'];
  readonly act: Act;
  readonly onClose: () => void;
}) {
  const { kind, level, priceMinor, next, hourNextMinor } = upgrade;
  const available = useHome().data?.account.availableMinor ?? '0';
  const name = t.freelance.names[kind];
  if (priceMinor === null || next === null || hourNextMinor === null) return null;
  const buy = async () => {
    const target = level + 1;
    const done = await act.run(
      `freelance:${kind}:${target}:${priceMinor}`,
      (options) => api('upgradeFreelance', { body: { kind, level: target, priceMinor } }, options),
      { touch: TOUCH, done: t.freelance.upgraded(name, target), inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open={open}
      testID="upgrade-sheet"
      title={t.freelance.upgradeTitle(name)}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.freelance.buy(money(priceMinor, currency)),
        disabled: BigInt(available) < BigInt(priceMinor),
        hint: t.transfer.problems.funds(money(available, currency)),
        onPress: () => void buy(),
      }}
    >
      <Card>
        <Detail label={t.freelance.now} value={valueOf(kind, upgrade.now)} />
        <Detail label={t.freelance.after} value={valueOf(kind, next)} strong />
        <Detail
          label={t.freelance.hourGain}
          value={`${money(upgrade.hourNowMinor, currency)} ← ${money(hourNextMinor, currency)}`}
        />
        <Detail label={t.freelance.balance} value={money(available, currency)} last />
      </Card>
      {BigInt(available) < BigInt(priceMinor) ? (
        <Notice tone="warning" text={t.transfer.problems.funds(money(available, currency))} />
      ) : (
        <Notice text={t.freelance.effect} />
      )}
    </ActionSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.xl, paddingTop: space.sm },
  start: { alignSelf: 'stretch', marginTop: space.md },
  list: { gap: 10 },
  storage: { gap: 6 },
  storageRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    columnGap: 10,
  },
});
