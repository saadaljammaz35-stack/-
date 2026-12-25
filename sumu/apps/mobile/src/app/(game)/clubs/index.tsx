import type { ClubsHomeDto, DisciplineId } from '@sumu/contracts';
import { space } from '@sumu/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useDeferredValue, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  CLUB_TOUCH,
  ClubRow,
  Crest,
  MatchBox,
  SkillBadge,
  TournamentRow,
} from '../../../features/clubs.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Field } from '../../../ui/Field.tsx';
import { Item } from '../../../ui/Item.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Card, NavRow, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Empty } from '../../../ui/States.tsx';
import { Tag } from '../../../ui/Tag.tsx';

const TABS = ['mine', 'matches', 'ranking', 'all'] as const;
type Tab = (typeof TABS)[number];

/** الأندية: ناديك ومبارياته أول، وبعدها البطولات والتصنيف وأندية اللاعبين. */
export default function ClubsScreen() {
  const [tab, setTab] = useState<Tab>('mine');
  const query = useRead('clubs', {}, { every: 30_000 });
  return (
    <Screen
      testID="clubs"
      title={t.clubs.title}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>
        {(data) => (
          <View style={styles.body}>
            <Segments
              label={t.clubs.title}
              value={tab}
              onChange={setTab}
              options={TABS.map((value) => ({ value, label: t.clubs.tabs[value] }))}
            />
            {tab === 'mine' ? (
              <Mine data={data} />
            ) : tab === 'matches' ? (
              <Matches data={data} />
            ) : tab === 'ranking' ? (
              <Ranking disciplines={data.disciplines} />
            ) : (
              <AllClubs />
            )}
          </View>
        )}
      </Load>
    </Screen>
  );
}

function Mine({ data }: { readonly data: ClubsHomeDto }) {
  const router = useRouter();
  const act = useAct();
  const { mine, invites, athlete } = data;
  const answer = (id: string, accept: boolean) =>
    act.run(
      `invite:${id}:${accept}`,
      () => api('answerClubInvite', { params: { id }, body: { accept } }),
      { touch: CLUB_TOUCH, done: accept ? t.clubs.accepted : t.clubs.refused },
    );
  const owns = mine.some(({ role }) => role === 'owner');
  const live = data.live.filter((match) => match.mine !== null);
  return (
    <View style={styles.body}>
      {invites.map((club) => (
        <Card key={club.id} testID={`invite-${club.name}`}>
          <Item
            leading={<Crest crest={club.crest} colour={club.colour} />}
            title={club.name}
            subtitle={t.clubs.inviteBody(club.owner.displayName)}
            last
          />
          <View style={styles.pair}>
            <View style={styles.half}>
              <Button
                testID="accept-invite"
                label={t.clubs.accept}
                busy={act.busy === `invite:${club.id}:true`}
                disabled={act.busy !== null}
                onPress={() => void answer(club.id, true)}
              />
            </View>
            <View style={styles.half}>
              <Button
                testID="refuse-invite"
                kind="secondary"
                label={t.clubs.refuse}
                busy={act.busy === `invite:${club.id}:false`}
                disabled={act.busy !== null}
                onPress={() => void answer(club.id, false)}
              />
            </View>
          </View>
        </Card>
      ))}
      {mine.length === 0 ? (
        <Empty icon="shield" title={t.clubs.noClub} body={t.clubs.noClubBody} />
      ) : (
        <Card>
          {mine.map(({ club, role }, index) => (
            <ClubRow
              key={club.id}
              club={club}
              note={t.clubs.role[role]}
              last={index === mine.length - 1}
            />
          ))}
        </Card>
      )}
      {owns ? null : (
        <Button
          testID="found-club"
          icon="plus"
          label={t.clubs.found}
          onPress={() => router.push('/clubs/new')}
        />
      )}
      {live.length === 0 ? null : (
        <Section title={t.clubs.nextMatch}>
          <View style={styles.list}>
            {live.slice(0, 3).map((match) => (
              <MatchBox key={match.id} match={match} />
            ))}
          </View>
        </Section>
      )}
      <Card>
        <NavRow
          testID="open-athlete"
          leading={athlete === null ? undefined : <SkillBadge value={athlete.person.skill} />}
          icon="medal"
          title={t.clubs.athlete}
          subtitle={
            athlete === null
              ? t.clubs.athleteBody
              : athlete.offers.length > 0
                ? t.clubs.athleteOffers(athlete.offers.length)
                : t.clubs.athleteNow(athlete.person.positionName ?? '', athlete.person.skill)
          }
          onPress={() => router.push('/clubs/athlete')}
          last
        />
      </Card>
    </View>
  );
}

function Matches({ data }: { readonly data: ClubsHomeDto }) {
  const query = useRead('tournaments', { query: {} });
  return (
    <View style={styles.body}>
      <Section title={t.clubs.live}>
        {data.live.length === 0 ? (
          <Empty icon="ball" title={t.clubs.noMatches} body={t.clubs.noMatchesBody} />
        ) : (
          <View style={styles.list}>
            {data.live.map((match) => (
              <MatchBox key={match.id} match={match} />
            ))}
          </View>
        )}
      </Section>
      <Section title={t.clubs.tournaments}>
        <Load query={query}>
          {({ items }) =>
            items.length === 0 ? (
              <Empty icon="trophy" title={t.clubs.noTournaments} />
            ) : (
              <Card>
                {items.map((card, index) => (
                  <TournamentRow key={card.id} card={card} last={index === items.length - 1} />
                ))}
              </Card>
            )
          }
        </Load>
      </Section>
    </View>
  );
}

function Ranking({ disciplines }: { readonly disciplines: ClubsHomeDto['disciplines'] }) {
  const router = useRouter();
  const [discipline, setDiscipline] = useState<DisciplineId>(disciplines[0]?.id ?? 'football');
  const query = useRead('clubRanking', { query: { discipline } });
  return (
    <View style={styles.body}>
      <Segments<DisciplineId>
        label={t.clubs.discipline}
        value={discipline}
        onChange={setDiscipline}
        options={disciplines.map(({ id, name }) => ({ value: id, label: name }))}
      />
      <Load query={query}>
        {({ items }) => (
          <Card testID="club-ranking">
            {items.map((team, index) => (
              <Item
                key={team.id}
                leading={<Crest crest={team.crest} colour={team.colour} size={42} />}
                title={`${team.rank}. ${team.name}`}
                subtitle={team.tierName}
                value={String(team.rating)}
                trailing={team.mine ? <Tag text={t.clubs.mineTag} /> : undefined}
                onPress={
                  team.clubId === null
                    ? undefined
                    : () => router.push({ pathname: '/clubs/team/[id]', params: { id: team.id } })
                }
                last={index === items.length - 1}
              />
            ))}
          </Card>
        )}
      </Load>
    </View>
  );
}

function AllClubs() {
  const [text, setText] = useState('');
  const q = useDeferredValue(text.trim());
  const query = useQuery({
    queryKey: ['clubList', q],
    queryFn: ({ signal }) => api('clubList', { query: q === '' ? {} : { q } }, { signal }),
    placeholderData: keepPreviousData,
  });
  return (
    <View style={styles.body}>
      <Field
        testID="club-search"
        label={t.clubs.search}
        labelHidden
        placeholder={t.clubs.search}
        icon="search"
        value={text}
        onChangeText={setText}
        maxLength={24}
      />
      <Load query={query}>
        {({ items }) =>
          items.length === 0 ? (
            <Empty icon="shield" title={t.clubs.noClubs} />
          ) : (
            <Card>
              {items.map((club, index) => (
                <ClubRow key={club.id} club={club} last={index === items.length - 1} />
              ))}
            </Card>
          )
        }
      </Load>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  list: { gap: 10 },
  pair: { flexDirection: 'row', gap: 10, paddingBottom: 14 },
  half: { flex: 1 },
});
