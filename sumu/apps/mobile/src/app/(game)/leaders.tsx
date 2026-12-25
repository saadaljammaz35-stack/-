import type { LeaderRowDto, LeadersDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { HeroMoney } from '../../features/company.tsx';
import { NoteSheet } from '../../features/NoteSheet.tsx';
import { api } from '../../lib/api.ts';
import { useServerNow } from '../../lib/clock.ts';
import { money, when } from '../../lib/format.ts';
import { useRead } from '../../lib/queries.ts';
import { t } from '../../strings/index.ts';
import { Button } from '../../ui/Button.tsx';
import { Face } from '../../ui/Face.tsx';
import { Hero, HeroText } from '../../ui/Hero.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { Item } from '../../ui/Item.tsx';
import { Load } from '../../ui/Load.tsx';
import { Options } from '../../ui/Options.tsx';
import { Card, Detail, NavRow, Section } from '../../ui/Rows.tsx';
import { Screen } from '../../ui/Screen.tsx';
import { Segments } from '../../ui/Segments.tsx';
import { Empty } from '../../ui/States.tsx';
import { Tag } from '../../ui/Tag.tsx';
import { Txt } from '../../ui/Txt.tsx';

type Category = LeadersDto['category'];
type Scope = LeadersDto['scope'];
const CATEGORIES = ['wealth', 'trade', 'companies', 'property', 'clubs', 'events'] as const;

/** الصدارة من لقطة وحدة كل خمس دقايق: مركزك والفرق عن اللي قبلك، والثلاثة الأوائل بمزاياهم. */
export default function LeadersScreen() {
  const [category, setCategory] = useState<Category>('wealth');
  const [scope, setScope] = useState<Scope>('global');
  const [appealing, setAppealing] = useState(false);
  const standing = useRead('leaderStanding', {});
  const query = useInfiniteQuery({
    queryKey: ['leaders', category, scope],
    initialPageParam: 0,
    refetchInterval: 60_000,
    placeholderData: keepPreviousData,
    queryFn: ({ pageParam, signal }) =>
      api('leaders', { query: { category, scope, after: pageParam } }, { signal }),
    getNextPageParam: (page) => page.nextAfter ?? undefined,
  });

  return (
    <Screen
      testID="leaders"
      title={t.leaders.title}
      onRefresh={() => void Promise.all([query.refetch(), standing.refetch()])}
      refreshing={query.isRefetching && !query.isFetchingNextPage}
    >
      <Load query={query}>
        {({ pages }) => {
          const first = pages[0];
          if (first === undefined) return null;
          const rows = pages.flatMap((page) => page.items);
          return (
            <View style={styles.body}>
              <Segments<Category>
                label={t.leaders.categoryLabel}
                value={category}
                onChange={setCategory}
                options={CATEGORIES.map((id) => ({
                  value: id,
                  label:
                    standing.data?.places.find((place) => place.category === id)?.name ??
                    (id === first.category ? first.name : t.leaders.names[id]),
                }))}
              />
              <Mine data={first} />
              <Segments<Scope>
                label={t.leaders.scopeLabel}
                value={scope}
                onChange={setScope}
                options={(['global', 'city'] as const).map((id) => ({
                  value: id,
                  label:
                    id === 'city'
                      ? `${t.leaders.scope.city}، ${first.cityName}`
                      : t.leaders.scope.global,
                }))}
              />
              <Text about={first.about} />
              {rows.length === 0 ? (
                <Empty icon="trophy" title={t.leaders.empty} />
              ) : (
                <Card testID="leader-list">
                  {rows.map((row, index) => (
                    <Row
                      key={row.place}
                      row={row}
                      unit={first.unit}
                      last={index === rows.length - 1}
                    />
                  ))}
                </Card>
              )}
              {query.hasNextPage ? (
                <Button
                  kind="secondary"
                  label={t.leaders.more}
                  busy={query.isFetchingNextPage}
                  onPress={() => void query.fetchNextPage()}
                />
              ) : null}
              <Honours data={first} />
              <Load query={standing}>
                {(mine) => (
                  <Section title={t.leaders.myPlaces}>
                    <Card>
                      <Detail label={t.leaders.titleNow} value={mine.title} strong />
                      <Detail
                        label={t.leaders.worth}
                        value={money(mine.netMinor, 'SAR')}
                        testID="net-worth"
                      />
                      {mine.places.map((place, index) => (
                        <Detail
                          key={place.category}
                          label={place.name}
                          value={
                            place.global === null
                              ? '-'
                              : `${t.leaders.global} ${place.global}${
                                  place.city === null ? '' : `، ${t.leaders.city} ${place.city}`
                                }`
                          }
                          last={index === mine.places.length - 1}
                        />
                      ))}
                    </Card>
                    <Txt v="label" c="inkSoft">
                      {mine.next === null
                        ? t.leaders.lastTitle
                        : t.leaders.nextTitle(mine.next.name, money(mine.next.leftMinor, 'SAR'))}
                    </Txt>
                    <Card>
                      {mine.appeals.map((appeal) => (
                        <Item
                          key={appeal.reference}
                          icon="scales"
                          tone="gray"
                          title={appeal.note}
                          subtitle={appeal.decision ?? appeal.reference}
                          trailing={
                            <Tag
                              text={t.leaders.status[appeal.status]}
                              tone={
                                appeal.status === 'open'
                                  ? 'gold'
                                  : appeal.status === 'accepted'
                                    ? 'mint'
                                    : 'red'
                              }
                            />
                          }
                        />
                      ))}
                      <NavRow
                        testID="appeal-value"
                        icon="edit"
                        title={t.leaders.appeal}
                        subtitle={t.leaders.appealBody}
                        onPress={() => setAppealing(true)}
                        last
                      />
                    </Card>
                  </Section>
                )}
              </Load>
              {appealing ? <AppealSheet onClose={() => setAppealing(false)} /> : null}
            </View>
          );
        }}
      </Load>
    </Screen>
  );
}

const valueText = (value: string, unit: LeadersDto['unit']) =>
  unit === 'money' ? money(value, 'SAR') : t.leaders.points(value);

function Text({ about }: { readonly about: string }) {
  return (
    <Txt v="label" c="inkSoft">
      {about}
    </Txt>
  );
}

function Mine({ data }: { readonly data: LeadersDto }) {
  const now = useServerNow();
  const { me, ahead } = data;
  return (
    <Hero
      testID="my-standing"
      label={t.leaders.myPlace}
      side={
        me?.title === null || me === null ? null : <Tag text={me.title} tone="dark" icon="medal" />
      }
    >
      {me === null ? (
        <HeroText strong>{t.leaders.outside}</HeroText>
      ) : (
        <>
          <Txt v="title" w="bold" style={styles.place}>
            {me.place}
          </Txt>
          {data.unit === 'money' ? (
            <HeroMoney minor={me.value} currency="SAR" label={data.name} />
          ) : (
            <HeroText strong>{t.leaders.points(me.value)}</HeroText>
          )}
          <HeroText>
            {ahead === null
              ? t.leaders.top
              : `${t.leaders.ahead(ahead.player.displayName)}: ${valueText(ahead.gap, data.unit)}`}
          </HeroText>
        </>
      )}
      <HeroText>
        {data.updatedAt === null
          ? t.leaders.never
          : `${t.leaders.updated(when(data.updatedAt, now))}، ${t.leaders.every(data.everyMinutes)}`}
      </HeroText>
    </Hero>
  );
}

function Row({
  row,
  unit,
  last,
}: {
  readonly row: LeaderRowDto;
  readonly unit: LeadersDto['unit'];
  readonly last: boolean;
}) {
  const router = useRouter();
  const { player, change } = row;
  return (
    <Item
      testID={`leader-${row.place}`}
      leading={
        <View style={styles.standing}>
          <View style={styles.rank}>
            <Txt w="bold" c={row.place <= 3 ? 'warning' : 'inkStrong'} center>
              {row.place}
            </Txt>
            {change === 0 ? null : (
              <View
                accessible
                accessibilityLabel={change > 0 ? t.leaders.up(change) : t.leaders.down(-change)}
              >
                <Icon
                  name={change > 0 ? 'up' : 'down'}
                  size={14}
                  color={change > 0 ? colors.positive : colors.danger}
                  weight={3}
                />
              </View>
            )}
          </View>
          <Face player={player} size={42} />
        </View>
      }
      title={row.me ? `${player.displayName} (${t.contests.me})` : player.displayName}
      subtitle={[row.title, player.cityName].filter((part) => part !== null).join('، ')}
      value={valueText(row.value, unit)}
      onPress={() =>
        router.push({ pathname: '/community/player/[no]', params: { no: player.publicNo } })
      }
      last={last}
    />
  );
}

function Honours({ data }: { readonly data: LeadersDto }) {
  return (
    <Section title={t.leaders.honours}>
      <Card>
        {data.honours.map((honour, index) => (
          <Item
            key={honour.place}
            {...(honour.player === null
              ? { icon: 'crown' as const, tone: 'gray' as const }
              : { leading: <Face player={honour.player} size={44} /> })}
            title={honour.name}
            subtitle={honour.perks}
            note={honour.player?.displayName ?? t.leaders.vacant}
            last={index === data.honours.length - 1}
          />
        ))}
      </Card>
      <Txt v="label" c="inkSoft">
        {t.leaders.honoursBody}
      </Txt>
    </Section>
  );
}

function AppealSheet({ onClose }: { readonly onClose: () => void }) {
  const [category, setCategory] = useState<Category>('property');
  return (
    <NoteSheet
      title={t.leaders.appeal}
      hint={t.leaders.appealHint}
      min={10}
      onClose={onClose}
      onSend={(act, note) =>
        act.run(
          'leaders:appeal',
          (options) => api('appealValuation', { body: { category, note } }, options),
          {
            touch: ['contest'],
            done: ({ reference }) => t.leaders.appealSent(reference),
            inline: true,
          },
        )
      }
    >
      <Options<Category>
        label={t.leaders.appealAbout}
        testID="appeal-about"
        value={category}
        onChange={setCategory}
        options={(['property', 'companies', 'wealth', 'trade'] as const).map((id) => ({
          value: id,
          label: t.leaders.names[id],
        }))}
      />
    </NoteSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  place: { color: colors.offWhite, fontSize: 38, lineHeight: 52 },
  standing: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  rank: { minWidth: 26, alignItems: 'center' },
});
