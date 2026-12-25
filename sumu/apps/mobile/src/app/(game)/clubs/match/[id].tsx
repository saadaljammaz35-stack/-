import type { MatchPageDto, TeamRefDto } from '@sumu/contracts';
import { colors, type IconName, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { Crest, MatchClock, Score } from '../../../../features/clubs.tsx';
import { ltr, money } from '../../../../lib/format.ts';
import { useRead } from '../../../../lib/queries.ts';
import { t } from '../../../../strings/index.ts';
import { Hero, HeroText } from '../../../../ui/Hero.tsx';
import { Icon } from '../../../../ui/Icon.tsx';
import { Load } from '../../../../ui/Load.tsx';
import { Press } from '../../../../ui/Press.tsx';
import { Card, Detail, NavRow, Section } from '../../../../ui/Rows.tsx';
import { Screen } from '../../../../ui/Screen.tsx';
import { Tag } from '../../../../ui/Tag.tsx';
import { Txt } from '../../../../ui/Txt.tsx';

const EVENT_ICON: Readonly<Record<MatchPageDto['events'][number]['kind'], IconName>> = {
  start: 'play',
  goal: 'ball',
  chance: 'target',
  save: 'shield',
  card: 'flag',
  map: 'flag',
  play: 'bolt',
  end: 'check',
};

/** المباراة لحظة بلحظة: النتيجة تتغير مع الأحداث، والتشكيلتين تحتها. */
export default function MatchScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const query = useRead('match', { params: { id } }, { every: 6_000 });
  return (
    <Screen
      testID="match"
      title={t.clubs.match}
      fallback="/clubs"
      onRefresh={() => void query.refetch()}
      refreshing={false}
    >
      <Load query={query}>
        {(page) => {
          const { match, events, sides } = page;
          return (
            <View style={styles.body}>
              <Hero
                label={match.tournament}
                side={
                  <Tag
                    text={t.clubs.status[match.status]}
                    tone={match.status === 'live' ? 'gold' : 'dark'}
                  />
                }
              >
                <View style={styles.versus}>
                  <TeamSide team={match.home} />
                  <View style={styles.middle} testID="match-score">
                    {match.homeScore === null ? (
                      <Txt w="bold" c="offWhite" center style={styles.clock}>
                        <MatchClock match={match} />
                      </Txt>
                    ) : (
                      <Score match={match} size={34} color="offWhite" />
                    )}
                  </View>
                  <TeamSide team={match.away} />
                </View>
                <HeroText>{`${t.clubs.round(match.round, match.rounds)}، ${page.detail}`}</HeroText>
              </Hero>
              <Section title={t.clubs.events}>
                {events.length === 0 ? (
                  <Txt c="inkSoft">{t.clubs.noEvents}</Txt>
                ) : (
                  <Card testID="match-events">
                    {events
                      .map((event, index) => ({ event, index }))
                      .reverse()
                      .map(({ event, index }, order) => (
                        <View
                          key={index}
                          style={[styles.event, order < events.length - 1 && styles.line]}
                        >
                          <View style={[styles.dot, event.kind === 'goal' && styles.goal]}>
                            <Icon
                              name={EVENT_ICON[event.kind]}
                              size={18}
                              color={event.kind === 'goal' ? '#7A4E08' : colors.greenDarker}
                            />
                          </View>
                          <View style={styles.grow}>
                            <Txt w={event.kind === 'goal' ? 'bold' : 'regular'}>{event.text}</Txt>
                          </View>
                          <Txt v="caption" c="inkSoft">
                            {event.mark}
                          </Txt>
                        </View>
                      ))}
                  </Card>
                )}
              </Section>
              {page.crowd === null && page.ratingChange === null ? null : (
                <Card>
                  {page.crowd === null ? null : (
                    <Detail
                      label={t.clubs.crowd}
                      value={page.crowd.toLocaleString('en-US')}
                      last={page.gateMinor === null && page.ratingChange === null}
                    />
                  )}
                  {page.gateMinor === null ? null : (
                    <Detail
                      label={t.clubs.gate}
                      value={money(page.gateMinor, 'SAR')}
                      last={page.ratingChange === null}
                    />
                  )}
                  {page.ratingChange === null ? null : (
                    <Detail
                      label={t.clubs.ratingChange}
                      value={ltr(
                        page.ratingChange > 0
                          ? `+${page.ratingChange}`
                          : String(page.ratingChange).replace('-', '−'),
                      )}
                      last
                    />
                  )}
                </Card>
              )}
              {sides.length === 0 ? null : (
                <Section title={t.clubs.lineups}>
                  {sides.map((side, index) => (
                    <Card key={index}>
                      <Detail
                        label={(index === 0 ? match.home : match.away).name}
                        value={t.clubs.formationOf(side.formation)}
                        strong
                      />
                      <Detail
                        label={`${t.clubs.attack} ${Math.round(side.attack)}`}
                        value={`${t.clubs.defence} ${Math.round(side.defence)}`}
                        last={side.members.length === 0}
                      />
                      {side.members.map((member, order) => (
                        <Detail
                          key={order}
                          label={`${member.name}، ${member.positionName}`}
                          value={String(Math.round(member.rating))}
                          last={order === side.members.length - 1}
                        />
                      ))}
                    </Card>
                  ))}
                </Section>
              )}
              <Card>
                <NavRow
                  icon="trophy"
                  title={match.tournament}
                  onPress={() =>
                    router.push({
                      pathname: '/clubs/tournament/[id]',
                      params: { id: match.tournamentId },
                    })
                  }
                  last
                />
              </Card>
            </View>
          );
        }}
      </Load>
    </Screen>
  );
}

function TeamSide({ team }: { readonly team: TeamRefDto }) {
  const router = useRouter();
  const { clubId } = team;
  return (
    <Press
      disabled={clubId === null}
      accessibilityLabel={`${team.name}، ${t.clubs.rating(team.rating)}`}
      onPress={() => {
        if (clubId !== null) {
          router.push({ pathname: '/clubs/[id]', params: { id: clubId } });
        }
      }}
      style={styles.side}
    >
      <Crest crest={team.crest} colour={team.colour} size={62} />
      <Txt w="bold" c="offWhite" center numberOfLines={2}>
        {team.name}
      </Txt>
    </Press>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  versus: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8 },
  side: { flex: 1, alignItems: 'center', gap: 6 },
  middle: { minWidth: 86, alignItems: 'center' },
  clock: { fontSize: 20, lineHeight: 28 },
  event: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11 },
  line: { borderBottomWidth: 1, borderBottomColor: colors.line },
  dot: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.mintRow,
    alignItems: 'center',
    justifyContent: 'center',
  },
  goal: { backgroundColor: '#FAEFD9' },
  grow: { flex: 1 },
});
