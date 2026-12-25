import type { PerkDto } from '@sumu/contracts';
import { space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useAct } from '../../features/useAct.ts';
import { api } from '../../lib/api.ts';
import { useServerNow } from '../../lib/clock.ts';
import { duration, money, percent } from '../../lib/format.ts';
import { useRead } from '../../lib/queries.ts';
import { leftUntil } from '../../lib/time-left.ts';
import { t } from '../../strings/index.ts';
import { ActionSheet } from '../../ui/ActionSheet.tsx';
import { Hero, HeroText } from '../../ui/Hero.tsx';
import { Item } from '../../ui/Item.tsx';
import { Load } from '../../ui/Load.tsx';
import { Progress } from '../../ui/Progress.tsx';
import { Card, Detail, NavRow } from '../../ui/Rows.tsx';
import { Screen } from '../../ui/Screen.tsx';
import { Tag, Tags } from '../../ui/Tag.tsx';
import { Txt } from '../../ui/Txt.tsx';

const ICON = { health: 'crossMedical', hospitality: 'bed', telecom: 'antenna' } as const;
const SECTOR = { health: 'health', hospitality: 'tourism', telecom: 'telecom' } as const;
type Kind = PerkDto['kind'];

/** الصحة أو الضيافة أو الاتصالات: خدمة ترفع راحتك، ووظائف القطاع، وتأسيس منشأة فيه. */
export default function Perks() {
  const router = useRouter();
  const { kind: asked } = useLocalSearchParams<{ kind?: Kind }>();
  const kind = asked ?? 'health';
  const query = useRead('perks', {});
  const now = useServerNow();
  const [pick, setPick] = useState<PerkDto | null>(null);
  return (
    <Screen
      testID={`perks-${kind}`}
      title={t.perks.titles[kind]}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>
        {(data) => {
          const items = data.items.filter((item) => item.kind === kind);
          return (
            <View style={styles.body}>
              <Hero label={t.perks.comfort}>
                <Txt v="title" w="bold" c="surface" testID="comfort">
                  {percent(data.comfortPpm)}
                </Txt>
                <Progress
                  value={data.comfortPpm / data.maxComfortPpm}
                  label={t.perks.comfort}
                  color="#D9A441"
                  track="rgba(253, 248, 242, 0.2)"
                />
                <HeroText>{t.perks.comfortHint(percent(data.maxComfortPpm))}</HeroText>
              </Hero>
              <Txt c="inkSoft">{t.perks.intro[kind]}</Txt>
              <Card>
                {items.map((item, index) => (
                  <Item
                    key={item.id}
                    testID={`perk-${item.id}`}
                    icon={ICON[item.kind]}
                    tone={item.activeUntil === null ? 'gray' : 'green'}
                    title={item.name}
                    subtitle={`${item.about}، ${t.perks.lasts(duration(item.hours * 3_600))}`}
                    minor={item.priceMinor}
                    currency={item.currency}
                    onPress={() => setPick(item)}
                    last={index === items.length - 1}
                  >
                    <Tags>
                      <Tag text={t.perks.adds(String(item.comfortPpm / 10_000))} tone="gold" />
                      {item.covered ? <Tag text={t.perks.covered} icon="shield" /> : null}
                      {item.activeUntil === null ? null : (
                        <Tag text={t.perks.active(leftUntil(item.activeUntil, now))} icon="check" />
                      )}
                    </Tags>
                  </Item>
                ))}
              </Card>
              <Card>
                <NavRow
                  icon="briefcase"
                  title={t.perks.jobs}
                  subtitle={t.perks.jobsBody}
                  onPress={() => router.push('/jobs?tab=open')}
                />
                <NavRow
                  icon="building"
                  title={t.perks.company}
                  subtitle={t.perks.companyBody}
                  onPress={() =>
                    router.push({ pathname: '/company/new', params: { sector: SECTOR[kind] } })
                  }
                  last
                />
              </Card>
              {pick === null ? null : <Buy perk={pick} onClose={() => setPick(null)} />}
            </View>
          );
        }}
      </Load>
    </Screen>
  );
}

function Buy({ perk, onClose }: { readonly perk: PerkDto; readonly onClose: () => void }) {
  const act = useAct();
  const price = money(perk.priceMinor, perk.currency);
  const buy = async () => {
    const body = { perk: perk.id, priceMinor: perk.priceMinor };
    const done = await act.run(`perk:${perk.id}`, (options) => api('buyPerk', { body }, options), {
      touch: ['balance', 'career', 'government'],
      done: t.perks.bought,
      inline: true,
    });
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="perk-sheet"
      title={perk.name}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: perk.activeUntil === null ? t.perks.buy(price) : t.perks.renew(price),
        onPress: () => void buy(),
      }}
    >
      <Txt c="inkSoft">{perk.about}</Txt>
      <Card>
        <Detail label={t.travel.price} value={price} strong />
        <Detail label={t.travel.duration} value={duration(perk.hours * 3_600)} />
        <Detail
          label={t.perks.comfort}
          value={t.perks.adds(String(perk.comfortPpm / 10_000))}
          last
        />
      </Card>
      <Txt v="label" c="inkSoft">
        {perk.activeUntil === null ? t.travel.fromCard : t.perks.renewHint}
      </Txt>
    </ActionSheet>
  );
}

const styles = StyleSheet.create({ body: { gap: space.lg, paddingTop: space.sm } });
