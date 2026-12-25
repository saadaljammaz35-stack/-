import type { SquadMemberDto, TeamPageDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  CLUB_TOUCH,
  ClubPersonRow,
  Crest,
  MatchBox,
  SkillBadge,
} from '../../../../features/clubs.tsx';
import { SquadSheet } from '../../../../features/SquadSheet.tsx';
import { useAct } from '../../../../features/useAct.ts';
import { api } from '../../../../lib/api.ts';
import { useServerNow } from '../../../../lib/clock.ts';
import { dateOnly, money, when } from '../../../../lib/format.ts';
import { useRead } from '../../../../lib/queries.ts';
import { t } from '../../../../strings/index.ts';
import { ActionSheet } from '../../../../ui/ActionSheet.tsx';
import { Button } from '../../../../ui/Button.tsx';
import { Load } from '../../../../ui/Load.tsx';
import { Options } from '../../../../ui/Options.tsx';
import { Press } from '../../../../ui/Press.tsx';
import { Card, Detail, NavRow, Section, ToggleRow } from '../../../../ui/Rows.tsx';
import { Screen } from '../../../../ui/Screen.tsx';
import { Segments } from '../../../../ui/Segments.tsx';
import { Empty } from '../../../../ui/States.tsx';
import { Stats } from '../../../../ui/Stats.tsx';
import { Txt } from '../../../../ui/Txt.tsx';

type Tab = 'lineup' | 'squad' | 'matches';
type Slot = TeamPageDto['slots'][number];

/** الفريق: تشكيلته ولاعبيه ومبارياته، والدخول للبطولات. */
export default function TeamScreen() {
  const { id, tab: asked } = useLocalSearchParams<{ id: string; tab?: Tab }>();
  const [tab, setTab] = useState<Tab>(asked ?? 'lineup');
  const query = useRead('team', { params: { id } }, { every: 60_000 });
  return (
    <Screen
      testID="team"
      title={query.data?.team.disciplineName ?? t.clubs.team}
      fallback="/clubs"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>
        {(page) => (
          <View style={styles.body}>
            <Head page={page} />
            <Segments<Tab>
              label={t.clubs.team}
              value={tab}
              onChange={setTab}
              options={(['lineup', 'squad', 'matches'] as const).map((value) => ({
                value,
                label: t.clubs[value],
              }))}
            />
            {tab === 'lineup' ? (
              <Lineup page={page} />
            ) : tab === 'squad' ? (
              <Squad page={page} />
            ) : (
              <Matches page={page} />
            )}
          </View>
        )}
      </Load>
    </Screen>
  );
}

function Head({ page: { team, club, power } }: { readonly page: TeamPageDto }) {
  const router = useRouter();
  return (
    <>
      <Card>
        <NavRow
          leading={<Crest crest={club.crest} colour={club.colour} size={50} />}
          title={club.name}
          subtitle={`${team.tierName}، ${t.clubs.rank(team.rank)}، ${t.clubs.rating(team.rating)}`}
          onPress={() => router.push({ pathname: '/clubs/[id]', params: { id: club.id } })}
          last
        />
      </Card>
      <Stats
        columns={3}
        items={[
          { label: t.clubs.attack, value: String(Math.round(power.attack)), testID: 'attack' },
          { label: t.clubs.defence, value: String(Math.round(power.defence)), testID: 'defence' },
          {
            label: t.clubs.record,
            value:
              team.league === null ? '–' : t.clubs.leaguePlace(team.league.place, team.league.of),
          },
        ]}
      />
    </>
  );
}

/* ---------- التشكيلة ---------- */

/** صفوف الملعب من الهجوم للدفاع: كل مركز في صف. */
function linesOf(slots: readonly Slot[]): readonly (readonly Slot[])[] {
  const lines: Slot[][] = [];
  for (const slot of slots) {
    const line = lines.at(-1);
    if (line !== undefined && line[0]?.position === slot.position) line.push(slot);
    else lines.push([slot]);
  }
  return lines.reverse();
}

function Lineup({ page }: { readonly page: TeamPageDto }) {
  const act = useAct();
  const [slot, setSlot] = useState<Slot | null>(null);
  const [tactics, setTactics] = useState(false);
  const { canManage, team, squad } = page;
  const params = { id: team.id };
  const set = (name: string, body: Parameters<typeof send>[0], done: string) =>
    act.run(name, () => send(body), { touch: CLUB_TOUCH, done });
  const send = (body: {
    autoEnter?: boolean;
    arrange?: boolean;
    lineup?: { slot: number; personId: string }[];
  }) => api('setTeam', { params, body });
  const nameOf = (personId: string | null) =>
    squad.find(({ person }) => person.id === personId)?.person.name ?? t.clubs.empty;
  const pick = async (personId: string) => {
    if (slot === null) return;
    // اللاعب اللي كان في مركز ثاني يتبادل مع صاحب هذا المركز.
    const from = page.slots.find((item) => item.personId === personId);
    const lineup = page.slots.flatMap((item) => {
      const next =
        item.slot === slot.slot
          ? personId
          : item.slot === from?.slot
            ? slot.personId
            : item.personId;
      return next === null ? [] : [{ slot: item.slot, personId: next }];
    });
    const done = await set('lineup', { lineup }, t.clubs.saved);
    if (done !== undefined) setSlot(null);
  };

  return (
    <View style={styles.body}>
      <View style={styles.pitch} testID="pitch">
        {linesOf(page.slots).map((line) => (
          <View key={line[0]?.slot} style={styles.line}>
            {line.map((item) => (
              <Press
                key={item.slot}
                testID={`slot-${item.slot}`}
                disabled={!canManage}
                accessibilityLabel={`${item.positionName}، ${nameOf(item.personId)}`}
                onPress={() => setSlot(item)}
                style={styles.slot}
              >
                {item.personId === null ? (
                  <View style={styles.vacant}>
                    <Txt v="caption" w="bold" c="offWhite">
                      +
                    </Txt>
                  </View>
                ) : (
                  <SkillBadge value={item.rating} size={40} />
                )}
                <Txt
                  v="caption"
                  w="semibold"
                  c="offWhite"
                  center
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.2}
                >
                  {item.personId === null
                    ? item.positionName
                    : (nameOf(item.personId).split(' ')[0] ?? '')}
                </Txt>
              </Press>
            ))}
          </View>
        ))}
      </View>
      {canManage ? (
        <>
          <Txt v="label" c="inkSoft">
            {t.clubs.lineupHint}
          </Txt>
          <Button
            testID="arrange"
            kind="secondary"
            icon="star"
            label={t.clubs.arrange}
            busy={act.busy === 'arrange'}
            disabled={act.busy !== null || squad.length === 0}
            onPress={() => void set('arrange', { arrange: true }, t.clubs.arranged)}
          />
          <Card>
            <NavRow
              testID="open-tactics"
              icon="sliders"
              title={t.clubs.tactics}
              subtitle={`${page.formations.find(({ id }) => id === page.formation)?.name ?? ''}، ${t.clubs.styles[page.style]}`}
              onPress={() => setTactics(true)}
            />
            <ToggleRow
              testID="auto-enter"
              title={t.clubs.auto}
              subtitle={t.clubs.autoBody(page.leagueNeeds)}
              value={page.autoEnter}
              onChange={(autoEnter) => void set('auto', { autoEnter }, t.clubs.saved)}
              last
            />
          </Card>
        </>
      ) : null}
      <Section title={t.clubs.coach}>
        {page.coach === null ? (
          <Txt c="inkSoft">{t.clubs.noCoach}</Txt>
        ) : (
          <Card>
            <ClubPersonRow person={page.coach.person} last />
          </Card>
        )}
      </Section>
      {slot === null ? null : (
        <SlotSheet
          slot={slot}
          squad={squad}
          busy={act.busy !== null}
          onPick={(personId) => void pick(personId)}
          onClose={() => setSlot(null)}
        />
      )}
      {tactics ? <TacticsSheet page={page} onClose={() => setTactics(false)} /> : null}
    </View>
  );
}

function SlotSheet({
  slot,
  squad,
  busy,
  onPick,
  onClose,
}: {
  readonly slot: Slot;
  readonly squad: readonly SquadMemberDto[];
  readonly busy: boolean;
  readonly onPick: (personId: string) => void;
  readonly onClose: () => void;
}) {
  // أصحاب المركز أول، وبعدهم الباقين بقدرتهم.
  const choices = [...squad].sort((a, b) => {
    const own = (item: SquadMemberDto) => (item.person.position === slot.position ? 1 : 0);
    return own(b) - own(a) || b.person.skill - a.person.skill;
  });
  return (
    <ActionSheet
      open
      testID="slot-sheet"
      title={t.clubs.choose(slot.positionName)}
      onClose={onClose}
      busy={busy}
    >
      {choices.length === 0 ? (
        <Txt c="inkSoft">{t.clubs.nobody}</Txt>
      ) : (
        <Options<string>
          testID="slot-player"
          label={t.clubs.choose(slot.positionName)}
          value={slot.personId}
          onChange={onPick}
          options={choices.map(({ person, slot: current }) => ({
            value: person.id,
            label: person.name,
            side: String(person.skill),
            hint: [
              person.positionName ?? '',
              ...(person.position === slot.position ? [] : [t.clubs.outOfPlace]),
              ...(current === null || current === slot.slot ? [] : [t.clubs.starter]),
            ].join('، '),
            disabled: person.outUntil !== null,
          }))}
        />
      )}
    </ActionSheet>
  );
}

function TacticsSheet({
  page,
  onClose,
}: {
  readonly page: TeamPageDto;
  readonly onClose: () => void;
}) {
  const act = useAct();
  const [formation, setFormation] = useState(page.formation);
  const [style, setStyle] = useState(page.style);
  const [training, setTraining] = useState(page.training);
  const save = async () => {
    const done = await act.run(
      'tactics',
      () => api('setTeam', { params: { id: page.team.id }, body: { formation, style, training } }),
      { touch: CLUB_TOUCH, done: t.clubs.saved, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="tactics-sheet"
      title={t.clubs.tactics}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{ label: t.common.save, onPress: () => void save() }}
    >
      <Txt v="label" w="semibold">
        {t.clubs.style}
      </Txt>
      <Segments
        label={t.clubs.style}
        value={style}
        onChange={setStyle}
        options={(['attack', 'balanced', 'defend'] as const).map((value) => ({
          value,
          label: t.clubs.styles[value],
        }))}
      />
      <Txt v="label" w="semibold">
        {t.clubs.formation}
      </Txt>
      <Options
        testID="formation"
        label={t.clubs.formation}
        value={formation}
        onChange={setFormation}
        options={page.formations.map((item) => ({
          value: item.id,
          label: item.name,
          hint: item.about,
        }))}
      />
      <Txt v="label" w="semibold">
        {t.clubs.training}
      </Txt>
      <Options
        testID="training"
        label={t.clubs.training}
        value={training}
        onChange={setTraining}
        options={page.plans.map((item) => ({ value: item.id, label: item.name, hint: item.about }))}
      />
    </ActionSheet>
  );
}

/* ---------- اللاعبين ---------- */

function Squad({ page }: { readonly page: TeamPageDto }) {
  const router = useRouter();
  const [open, setOpen] = useState<SquadMemberDto | null>(null);
  const { squad, team, club, canManage } = page;
  return (
    <View style={styles.body}>
      <Txt v="label" c="inkSoft">
        {t.clubs.squadCount(squad.length, team.starters)}
      </Txt>
      {canManage ? (
        <Button
          testID="open-market"
          icon="personSearch"
          label={t.clubs.market}
          onPress={() =>
            router.push({
              pathname: '/clubs/market',
              params: { clubId: club.id, discipline: team.discipline },
            })
          }
        />
      ) : null}
      {squad.length === 0 ? (
        <Empty icon="users" title={t.clubs.noSquad} />
      ) : (
        <Card>
          {squad.map((member, index) => (
            <ClubPersonRow
              key={member.person.id}
              person={member.person}
              starter={member.slot !== null}
              side={money(member.contract.wageMinor, 'SAR')}
              note={member.contract.endsAt === null ? undefined : dateOnly(member.contract.endsAt)}
              onPress={() => setOpen(member)}
              last={index === squad.length - 1}
            />
          ))}
        </Card>
      )}
      {open === null ? null : (
        <SquadSheet member={open} canManage={canManage} onClose={() => setOpen(null)} />
      )}
    </View>
  );
}

/* ---------- المباريات ---------- */

function Matches({ page }: { readonly page: TeamPageDto }) {
  const act = useAct();
  const router = useRouter();
  const now = useServerNow();
  const { team, canManage, trialAt, leagueAt, matches } = page;
  const ready = trialAt === null;
  const enter = async () => {
    const card = await act.run(
      'trial',
      (options) => api('enterTrial', { params: { id: team.id } }, options),
      { touch: CLUB_TOUCH, done: t.clubs.entered },
    );
    if (card !== undefined) {
      router.push({ pathname: '/clubs/tournament/[id]', params: { id: card.id } });
    }
  };
  return (
    <View style={styles.body}>
      {canManage ? (
        <Card>
          <Detail label={t.clubs.trial} value={ready ? t.clubs.trialBody : ''} />
          <View style={styles.trial}>
            <Button
              testID="enter-trial"
              icon="trophy"
              label={ready ? t.clubs.enterTrial : t.clubs.trialAgain(when(trialAt, now))}
              busy={act.busy === 'trial'}
              disabled={!ready || act.busy !== null}
              onPress={() => void enter()}
            />
          </View>
          <Detail label={t.clubs.leagueAt(when(leagueAt, now))} value="" last />
        </Card>
      ) : null}
      {matches.length === 0 ? (
        <Empty icon="ball" title={t.clubs.noTeamMatches} body={t.clubs.noMatchesBody} />
      ) : (
        matches.map((match) => <MatchBox key={match.id} match={match} />)
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  pitch: {
    borderRadius: 24,
    backgroundColor: colors.greenDarker,
    paddingVertical: 18,
    paddingHorizontal: 8,
    gap: 16,
    borderWidth: 3,
    borderColor: colors.greenDeep,
  },
  line: { flexDirection: 'row', justifyContent: 'space-evenly' },
  slot: { flex: 1, maxWidth: 88, alignItems: 'center', gap: 4 },
  vacant: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: 'rgba(253,248,242,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  trial: { paddingVertical: 10 },
});
