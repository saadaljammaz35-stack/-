import { colors, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Crest, MatchBox } from '../../../../features/clubs.tsx';
import { useServerNow } from '../../../../lib/clock.ts';
import { money, when } from '../../../../lib/format.ts';
import { useRead } from '../../../../lib/queries.ts';
import { t } from '../../../../strings/index.ts';
import { Item } from '../../../../ui/Item.tsx';
import { Load } from '../../../../ui/Load.tsx';
import { Card, Detail } from '../../../../ui/Rows.tsx';
import { Screen } from '../../../../ui/Screen.tsx';
import { Segments } from '../../../../ui/Segments.tsx';
import { Tag } from '../../../../ui/Tag.tsx';
import { Txt } from '../../../../ui/Txt.tsx';

type Tab = 'table' | 'fixtures' | 'rules';

/** البطولة: ترتيبها ومبارياتها وجوائزها ونظامها. */
export default function TournamentScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const now = useServerNow();
  const [tab, setTab] = useState<Tab>('table');
  const query = useRead('tournament', { params: { id } }, { every: 30_000 });
  return (
    <Screen
      testID="tournament"
      title={query.data?.card.name ?? t.clubs.tournament}
      fallback="/clubs"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>
        {({ card, currency, table, matches, rules }) => (
          <View style={styles.body}>
            <Card>
              <Detail
                label={`${card.disciplineName}، ${card.tierName}`}
                value={t.clubs.tournamentStatus[card.status]}
              />
              <Detail
                label={when(card.startsAt, now)}
                value={t.clubs.first(money(card.firstMinor, currency))}
                strong
                last
              />
            </Card>
            <Segments<Tab>
              label={t.clubs.tournament}
              value={tab}
              onChange={setTab}
              options={(['table', 'fixtures', 'rules'] as const).map((value) => ({
                value,
                label: t.clubs[value],
              }))}
            />
            {tab === 'table' ? (
              <Card testID="tournament-table">
                {table.map((row, index) => (
                  <Item
                    key={row.team.id}
                    leading={
                      <View style={styles.place}>
                        <Txt w="bold" c="inkSoft" style={styles.number}>
                          {row.place}
                        </Txt>
                        <Crest crest={row.team.crest} colour={row.team.colour} size={40} />
                      </View>
                    }
                    title={row.team.name}
                    subtitle={`${t.clubs.played(row.played, row.won, row.drawn, row.lost)}. ${t.clubs.goals(row.scored, row.against)}`}
                    value={t.clubs.points(row.points)}
                    note={
                      row.prizeMinor === '0'
                        ? undefined
                        : t.clubs.prize(money(row.prizeMinor, currency))
                    }
                    onPress={
                      row.team.clubId === null
                        ? undefined
                        : () =>
                            router.push({
                              pathname: '/clubs/team/[id]',
                              params: { id: row.team.id },
                            })
                    }
                    last={index === table.length - 1}
                  >
                    {row.mine ? (
                      <View style={styles.mine}>
                        <Tag text={t.clubs.mineTag} />
                      </View>
                    ) : null}
                  </Item>
                ))}
              </Card>
            ) : tab === 'fixtures' ? (
              matches.map((match) => <MatchBox key={match.id} match={match} />)
            ) : (
              <Card>
                <View style={styles.rules}>
                  {rules.map((rule) => (
                    <View key={rule} style={styles.rule}>
                      <View style={styles.bullet} />
                      <Txt style={styles.grow}>{rule}</Txt>
                    </View>
                  ))}
                </View>
              </Card>
            )}
          </View>
        )}
      </Load>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  place: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  number: { minWidth: 20, textAlign: 'center' },
  mine: { alignItems: 'flex-start' },
  rules: { gap: 12, paddingVertical: 14 },
  rule: { flexDirection: 'row', gap: 10 },
  bullet: {
    width: 7,
    height: 7,
    borderRadius: 4,
    marginTop: 9,
    backgroundColor: colors.gold,
  },
  grow: { flex: 1 },
});
