import type { ClubDto, ClubSponsorDto, ClubTransferDto, SquadMemberDto } from '@sumu/contracts';
import { basisPoints } from '@sumu/economy';
import { space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { FlowBars } from '../../../features/charts.tsx';
import {
  CLUB_TOUCH,
  ClubPersonRow,
  Crest,
  MatchBox,
  SkillBadge,
} from '../../../features/clubs.tsx';
import { HeroMoney } from '../../../features/company.tsx';
import { MoneyField, useAmount } from '../../../features/MoneyField.tsx';
import { PlayerSearch } from '../../../features/PlayerSearch.tsx';
import { SquadSheet } from '../../../features/SquadSheet.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { dateOnly, dayLabel, money } from '../../../lib/format.ts';
import { useHome, useRead } from '../../../lib/queries.ts';
import { leftUntil } from '../../../lib/time-left.ts';
import { t } from '../../../strings/index.ts';
import { ActionSheet } from '../../../ui/ActionSheet.tsx';
import { Button } from '../../../ui/Button.tsx';
import { Face } from '../../../ui/Face.tsx';
import { Field } from '../../../ui/Field.tsx';
import { Item } from '../../../ui/Item.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Options } from '../../../ui/Options.tsx';
import { Card, Detail, NavRow, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { ConfirmSheet } from '../../../ui/ConfirmSheet.tsx';
import { Empty } from '../../../ui/States.tsx';
import { Stats } from '../../../ui/Stats.tsx';
import { Txt } from '../../../ui/Txt.tsx';

type Tab = 'overview' | 'teams' | 'money' | 'people' | 'sponsors';
type Panel =
  | 'bio'
  | 'ticket'
  | 'venue'
  | 'ground'
  | 'openTeam'
  | 'in'
  | 'out'
  | 'manager'
  | 'close'
  | 'sponsor';

/** صفحة النادي للكل، ومكتبه لصاحبه: الفرق والخزينة والطاقم والرعاة. */
export default function ClubPage() {
  const { id, tab: asked } = useLocalSearchParams<{ id: string; tab?: Tab }>();
  const [tab, setTab] = useState<Tab>(asked ?? 'overview');
  const [panel, setPanel] = useState<Panel | null>(null);
  const query = useRead('club', { params: { id } }, { every: 60_000 });
  const close = () => setPanel(null);
  return (
    <Screen
      testID="club"
      title={query.data?.card.name ?? t.clubs.page}
      fallback="/clubs"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>
        {(club) => {
          const tabs: readonly Tab[] =
            club.desk === null
              ? ['overview', 'teams']
              : ['overview', 'teams', 'money', 'people', 'sponsors'];
          return (
            <View style={styles.body}>
              <Head club={club} />
              <Segments<Tab>
                label={t.clubs.page}
                value={tabs.includes(tab) ? tab : 'overview'}
                onChange={setTab}
                options={tabs.map((value) => ({ value, label: t.clubs.section[value] }))}
              />
              {tab === 'teams' ? (
                <Teams club={club} onOpen={() => setPanel('openTeam')} />
              ) : tab === 'money' && club.desk !== null ? (
                <Treasury club={club} onMove={setPanel} />
              ) : tab === 'people' && club.desk !== null ? (
                <People club={club} onPanel={setPanel} />
              ) : tab === 'sponsors' && club.desk !== null ? (
                <Sponsors club={club} />
              ) : (
                <Overview club={club} onPanel={setPanel} />
              )}
              {panel === 'bio' ? <BioSheet club={club} onClose={close} /> : null}
              {panel === 'ticket' ? <TicketSheet club={club} onClose={close} /> : null}
              {panel === 'venue' || panel === 'ground' ? (
                <UpgradeSheet club={club} facility={panel} onClose={close} />
              ) : null}
              {panel === 'openTeam' ? <TeamSheet club={club} onClose={close} /> : null}
              {panel === 'in' || panel === 'out' ? (
                <FundsSheet club={club} direction={panel} onClose={close} />
              ) : null}
              {panel === 'manager' ? <ManagerSheet club={club} onClose={close} /> : null}
              {panel === 'close' ? <CloseClub club={club} onClose={close} /> : null}
              {panel === 'sponsor' ? <SponsorSheet club={club} onClose={close} /> : null}
            </View>
          );
        }}
      </Load>
    </Screen>
  );
}

function Head({ club }: { readonly club: ClubDto }) {
  const router = useRouter();
  const { card } = club;
  return (
    <Card>
      <View style={styles.head}>
        <Crest crest={card.crest} colour={card.colour} size={72} />
        <View style={styles.grow}>
          <Txt v="title">{card.name}</Txt>
          <Txt v="label" c="inkSoft">
            {`${card.cityName}، ${t.clubs.fans(card.fans)}`}
          </Txt>
        </View>
      </View>
      {club.bio === '' ? null : <Txt style={styles.bio}>{club.bio}</Txt>}
      <NavRow
        leading={<Face player={card.owner} size={40} />}
        title={card.owner.displayName}
        subtitle={t.clubs.owner}
        onPress={() =>
          router.push({
            pathname: '/community/player/[no]',
            params: { no: card.owner.publicNo },
          })
        }
        last
      />
    </Card>
  );
}

/* ---------- نظرة عامة ---------- */

function Overview({
  club,
  onPanel,
}: {
  readonly club: ClubDto;
  readonly onPanel: (panel: Panel) => void;
}) {
  const now = useServerNow();
  const manages = club.role !== null;
  const facility = (kind: 'venue' | 'ground', last: boolean) => {
    const item = club[kind];
    return (
      <Item
        testID={kind}
        icon={kind === 'venue' ? 'flag' : 'target'}
        title={t.clubs[kind]}
        subtitle={`${t.clubs.level(item.level)}، ${
          item.readyAt === null
            ? t.clubs.upkeep(money(item.upkeepMinor, 'SAR'))
            : t.clubs.building(leftUntil(item.readyAt, now))
        }`}
        value={
          club.role !== 'owner' || item.readyAt !== null
            ? undefined
            : item.next === null
              ? t.clubs.topLevel
              : t.clubs.develop
        }
        onPress={
          club.role === 'owner' && item.readyAt === null && item.next !== null
            ? () => onPanel(kind)
            : undefined
        }
        last={last}
      />
    );
  };
  return (
    <View style={styles.body}>
      {club.desk !== null && club.desk.money.owedMinor !== '0' ? (
        <Notice
          tone="danger"
          title={`${t.clubs.owed}: ${money(club.desk.money.owedMinor, 'SAR')}`}
          text={t.clubs.owedBody}
        />
      ) : null}
      <Stats
        items={[
          {
            label: t.clubs.capacity,
            value: t.clubs.seats(club.capacity.toLocaleString('en-US')),
          },
          { label: t.clubs.ticket, minor: club.ticketMinor, currency: 'SAR' },
        ]}
      />
      <Section title={t.clubs.facilities}>
        <Card>
          {facility('venue', false)}
          {facility('ground', true)}
        </Card>
      </Section>
      <Section title={t.clubs.honours}>
        {club.honours.length === 0 ? (
          <Empty icon="trophy" title={t.clubs.noHonours} />
        ) : (
          <Card>
            {club.honours.map((honour, index) => (
              <Item
                key={`${honour.name}-${honour.at}`}
                icon="trophy"
                tone={honour.place === 1 ? 'gold' : 'gray'}
                title={honour.name}
                subtitle={dateOnly(honour.at)}
                value={t.clubs.placeWon(honour.place)}
                last={index === club.honours.length - 1}
              />
            ))}
          </Card>
        )}
      </Section>
      {club.sponsors.length === 0 ? null : (
        <Section title={t.clubs.sponsorsNow}>
          <Card>
            {club.sponsors.map((sponsor, index) => (
              <Item
                key={sponsor.key}
                icon="megaphone"
                tone="gold"
                title={sponsor.name}
                last={index === club.sponsors.length - 1}
              />
            ))}
          </Card>
        </Section>
      )}
      {manages ? (
        <Card>
          <NavRow
            testID="edit-bio"
            icon="edit"
            title={t.clubs.editBio}
            onPress={() => onPanel('bio')}
          />
          <NavRow
            testID="edit-ticket"
            icon="ticket"
            title={t.clubs.changeTicket}
            value={money(club.ticketMinor, 'SAR')}
            onPress={() => onPanel('ticket')}
            last={club.role !== 'owner'}
          />
          {club.role === 'owner' ? (
            <NavRow
              testID="close-club"
              icon="door"
              title={t.clubs.close}
              danger
              onPress={() => onPanel('close')}
              last
            />
          ) : null}
        </Card>
      ) : (
        <Button
          testID="offer-sponsor"
          kind="secondary"
          icon="megaphone"
          label={t.clubs.offerSponsor}
          onPress={() => onPanel('sponsor')}
        />
      )}
    </View>
  );
}

/* ---------- الفرق ---------- */

function Teams({ club, onOpen }: { readonly club: ClubDto; readonly onOpen: () => void }) {
  const router = useRouter();
  return (
    <View style={styles.body}>
      {club.teams.length === 0 ? <Empty icon="users" title={t.clubs.noTeams} /> : null}
      {club.teams.map((team) => (
        <View key={team.id} style={styles.team}>
          <Card>
            <NavRow
              testID={`team-${team.discipline}`}
              leading={<SkillBadge value={team.squad} />}
              title={team.disciplineName}
              subtitle={`${team.tierName}، ${t.clubs.rank(team.rank)}، ${t.clubs.rating(team.rating)}`}
              onPress={() => router.push({ pathname: '/clubs/team/[id]', params: { id: team.id } })}
            />
            <Detail label={t.clubs.squad} value={t.clubs.squadCount(team.squad, team.starters)} />
            <Detail
              label={t.clubs.record}
              value={
                team.league === null
                  ? t.clubs.noLeague
                  : t.clubs.leaguePlace(team.league.place, team.league.of)
              }
              last
            />
          </Card>
          {team.next === null ? null : <MatchBox match={team.next} />}
        </View>
      ))}
      {club.role === 'owner' && club.openable.length > 0 ? (
        <Button
          testID="open-team"
          kind="secondary"
          icon="plus"
          label={t.clubs.openTeam}
          onPress={onOpen}
        />
      ) : null}
    </View>
  );
}

function TeamSheet({ club, onClose }: { readonly club: ClubDto; readonly onClose: () => void }) {
  const act = useAct();
  const [discipline, setDiscipline] = useState(club.openable[0]?.id ?? 'football');
  const open = async () => {
    const done = await act.run(
      'openTeam',
      (options) => api('openTeam', { params: { id: club.card.id }, body: { discipline } }, options),
      { touch: CLUB_TOUCH, done: t.clubs.opened, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="open-team-sheet"
      title={t.clubs.openTeam}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{ label: t.clubs.openTeam, onPress: () => void open() }}
    >
      <Txt c="inkSoft">{t.clubs.openTeamBody}</Txt>
      <Options
        testID="discipline"
        label={t.clubs.discipline}
        value={discipline}
        onChange={setDiscipline}
        options={club.openable.map((item) => ({
          value: item.id,
          label: item.name,
          hint: item.about,
        }))}
      />
    </ActionSheet>
  );
}

/* ---------- الخزينة ---------- */

function Treasury({
  club,
  onMove,
}: {
  readonly club: ClubDto;
  readonly onMove: (panel: Panel) => void;
}) {
  const now = useServerNow();
  if (club.desk === null) return null;
  const { money: books } = club.desk;
  return (
    <View style={styles.body}>
      <HeroMoney
        testID="club-balance"
        label={t.clubs.treasury}
        minor={books.balanceMinor}
        currency={books.currency}
      />
      <Stats
        items={[
          { label: t.clubs.daily, minor: books.dailyCostMinor, currency: books.currency },
          { label: t.clubs.owed, minor: books.owedMinor, currency: books.currency },
        ]}
      />
      {club.role === 'owner' ? (
        <View style={styles.pair}>
          <View style={styles.grow}>
            <Button
              testID="club-deposit"
              icon="arrowIn"
              label={t.clubs.deposit}
              onPress={() => onMove('in')}
            />
          </View>
          <View style={styles.grow}>
            <Button
              testID="club-withdraw"
              kind="secondary"
              label={t.clubs.withdraw}
              onPress={() => onMove('out')}
            />
          </View>
        </View>
      ) : null}
      <Section title={t.clubs.week}>
        <Card>
          <View style={styles.chart}>
            <FlowBars
              buckets={books.days.map((day) => ({ ...day, label: dayLabel(day.label, now) }))}
              currency={books.currency}
              hidden={false}
              names={{ in: t.clubs.in, out: t.clubs.out }}
            />
          </View>
        </Card>
      </Section>
      <Section title={t.clubs.lines}>
        {books.lines.length === 0 ? (
          <Empty icon="receipt" title={t.clubs.noLines} />
        ) : (
          <Card>
            {books.lines.map((line, index) => (
              <Detail
                key={line.line}
                label={line.name}
                value={money(line.amountMinor, books.currency)}
                last={index === books.lines.length - 1}
              />
            ))}
          </Card>
        )}
      </Section>
    </View>
  );
}

function FundsSheet({
  club,
  direction,
  onClose,
}: {
  readonly club: ClubDto;
  readonly direction: 'in' | 'out';
  readonly onClose: () => void;
}) {
  const act = useAct();
  const home = useHome();
  const amount = useAmount('SAR');
  const limit =
    direction === 'in' ? home.data?.account.availableMinor : club.desk?.money.balanceMinor;
  const over = amount.minor !== null && limit !== undefined && amount.minor > BigInt(limit);
  const move = async () => {
    if (amount.minor === null) return;
    const amountMinor = amount.minor.toString();
    const done = await act.run(
      `fundClub:${direction}`,
      (options) =>
        api(
          'fundClub',
          { params: { id: club.card.id }, body: { direction, amountMinor } },
          options,
        ),
      { touch: CLUB_TOUCH, done: t.clubs.moved, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="club-funds"
      title={direction === 'in' ? t.clubs.depositTitle : t.clubs.withdrawTitle}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: direction === 'in' ? t.clubs.deposit : t.clubs.withdraw,
        disabled: amount.minor === null || over,
        onPress: () => void move(),
      }}
    >
      <MoneyField
        testID="club-amount"
        label={t.clubs.amount}
        input={amount}
        hint={
          direction === 'out'
            ? t.clubs.withdrawHint
            : limit === undefined
              ? undefined
              : t.clubs.available(money(limit, 'SAR'))
        }
        problem={over ? t.clubs.notEnough : null}
      />
    </ActionSheet>
  );
}

/* ---------- الطاقم والإداريين ---------- */

function People({
  club,
  onPanel,
}: {
  readonly club: ClubDto;
  readonly onPanel: (panel: Panel) => void;
}) {
  const router = useRouter();
  const act = useAct();
  const [open, setOpen] = useState<SquadMemberDto | null>(null);
  if (club.desk === null) return null;
  const { staff, managers, transfers } = club.desk;
  const remove = (publicNo: string) =>
    act.run(
      `manager:${publicNo}`,
      () => api('clubManager', { params: { id: club.card.id }, body: { publicNo, on: false } }),
      { touch: CLUB_TOUCH, done: t.clubs.managerRemoved },
    );
  return (
    <View style={styles.body}>
      {transfers.length === 0 ? null : (
        <Section title={t.clubs.transfers}>
          {transfers.map((transfer) => (
            <TransferCard key={transfer.id} transfer={transfer} club={club} />
          ))}
        </Section>
      )}
      <Section
        title={t.clubs.staff}
        action={{
          label: t.clubs.hireStaff,
          onPress: () =>
            router.push({
              pathname: '/clubs/market',
              params: { clubId: club.card.id, role: 'coach' },
            }),
        }}
      >
        {staff.length === 0 ? (
          <Notice text={t.clubs.noStaff} />
        ) : (
          <Card>
            {staff.map((member, index) => (
              <ClubPersonRow
                key={member.person.id}
                person={member.person}
                side={money(member.contract.wageMinor, 'SAR')}
                note={t.clubs.daily1}
                onPress={() => setOpen(member)}
                last={index === staff.length - 1}
              />
            ))}
          </Card>
        )}
      </Section>
      <Section title={t.clubs.managers}>
        <Txt v="label" c="inkSoft">
          {t.clubs.managersBody}
        </Txt>
        {managers.length === 0 ? null : (
          <Card>
            {managers.map(({ player, waiting }, index) => (
              <Item
                key={player.publicNo}
                leading={<Face player={player} size={44} />}
                title={player.displayName}
                subtitle={waiting ? t.clubs.waiting : player.cityName}
                trailing={
                  club.role === 'owner' ? (
                    <Button
                      kind="quiet"
                      label={t.clubs.removeManager}
                      busy={act.busy === `manager:${player.publicNo}`}
                      onPress={() => void remove(player.publicNo)}
                    />
                  ) : undefined
                }
                last={index === managers.length - 1}
              />
            ))}
          </Card>
        )}
        {club.role === 'owner' ? (
          <Button
            testID="add-manager"
            kind="secondary"
            icon="plus"
            label={t.clubs.addManager}
            onPress={() => onPanel('manager')}
          />
        ) : null}
      </Section>
      {open === null ? null : (
        <SquadSheet member={open} canManage={club.role !== null} onClose={() => setOpen(null)} />
      )}
    </View>
  );
}

function TransferCard({
  transfer,
  club,
}: {
  readonly transfer: ClubTransferDto;
  readonly club: ClubDto;
}) {
  const act = useAct();
  const now = useServerNow();
  const answer = (accept: boolean) =>
    act.run(
      `transfer:${transfer.id}:${accept}`,
      (options) =>
        api('answerTransfer', { params: { id: transfer.id }, body: { accept } }, options),
      { touch: CLUB_TOUCH, done: t.clubs.transferDone },
    );
  const selling = transfer.from.id === club.card.id;
  return (
    <Card testID={`transfer-${transfer.person.id}`}>
      <ClubPersonRow
        person={transfer.person}
        side={money(transfer.feeMinor, 'SAR')}
        note={t.clubs.expires(leftUntil(transfer.expiresAt, now))}
        last
      />
      <Txt v="label" c="inkSoft">
        {selling
          ? t.clubs.transferOut(transfer.to?.name ?? '')
          : t.clubs.transferIn(transfer.from.name)}
      </Txt>
      <View style={[styles.pair, styles.answers]}>
        {selling ? (
          <View style={styles.grow}>
            <Button
              testID="accept-transfer"
              label={t.clubs.acceptFee(money(transfer.feeMinor, 'SAR'))}
              busy={act.busy === `transfer:${transfer.id}:true`}
              disabled={act.busy !== null}
              onPress={() => void answer(true)}
            />
          </View>
        ) : null}
        <View style={styles.grow}>
          <Button
            testID="refuse-transfer"
            kind="secondary"
            label={selling ? t.clubs.refuse : t.clubs.cancelOffer}
            busy={act.busy === `transfer:${transfer.id}:false`}
            disabled={act.busy !== null}
            onPress={() => void answer(false)}
          />
        </View>
      </View>
    </Card>
  );
}

function ManagerSheet({ club, onClose }: { readonly club: ClubDto; readonly onClose: () => void }) {
  const act = useAct();
  const invite = async (publicNo: string) => {
    const done = await act.run(
      `manager:${publicNo}`,
      () => api('clubManager', { params: { id: club.card.id }, body: { publicNo, on: true } }),
      { touch: CLUB_TOUCH, done: t.clubs.managerAdded, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="manager-sheet"
      title={t.clubs.addManager}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
    >
      <Txt c="inkSoft">{t.clubs.managersBody}</Txt>
      <PlayerSearch onPick={(player) => void invite(player.publicNo)} />
    </ActionSheet>
  );
}

/* ---------- الرعاة ---------- */

function Sponsors({ club }: { readonly club: ClubDto }) {
  const act = useAct();
  if (club.desk === null) return null;
  const id = club.card.id;
  const take = (sponsor: ClubSponsorDto) =>
    act.run(
      `sponsor:${sponsor.key}`,
      (options): Promise<unknown> =>
        sponsor.id === null
          ? api('takeSponsor', { params: { id }, body: { key: sponsor.key } }, options)
          : api(
              'answerSponsorship',
              { params: { id: sponsor.id }, body: { accept: true } },
              options,
            ),
      { touch: CLUB_TOUCH, done: t.clubs.taken },
    );
  const refuse = (sponsor: ClubSponsorDto) =>
    sponsor.id === null
      ? undefined
      : act.run(
          `sponsor:${sponsor.key}:no`,
          (options) =>
            api(
              'answerSponsorship',
              { params: { id: sponsor.id ?? '' }, body: { accept: false } },
              options,
            ),
          { touch: CLUB_TOUCH, done: t.clubs.sponsorEnded },
        );
  const row = (sponsor: ClubSponsorDto) => (
    <Card key={sponsor.key} testID={`sponsor-${sponsor.name}`}>
      <Item
        icon={sponsor.companyId === null ? 'megaphone' : 'building'}
        tone="gold"
        title={sponsor.name}
        subtitle={[
          t.clubs.perDay(money(sponsor.dailyMinor, 'SAR')),
          ...(sponsor.winMinor === '0' ? [] : [t.clubs.perWin(money(sponsor.winMinor, 'SAR'))]),
          sponsor.status === 'active'
            ? t.clubs.paidDays(sponsor.paidDays, sponsor.days)
            : t.clubs.forDays(sponsor.days),
        ].join('، ')}
        last
      />
      <View style={[styles.pair, styles.answers]}>
        {sponsor.status === 'offered' ? (
          <View style={styles.grow}>
            <Button
              testID="take-sponsor"
              label={t.clubs.take}
              busy={act.busy === `sponsor:${sponsor.key}`}
              disabled={act.busy !== null}
              onPress={() => void take(sponsor)}
            />
          </View>
        ) : null}
        {sponsor.id === null ? null : (
          <View style={styles.grow}>
            <Button
              testID="end-sponsor"
              kind="secondary"
              label={sponsor.status === 'offered' ? t.clubs.declineSponsor : t.clubs.endSponsor}
              busy={act.busy === `sponsor:${sponsor.key}:no`}
              disabled={act.busy !== null}
              onPress={() => void refuse(sponsor)}
            />
          </View>
        )}
      </View>
    </Card>
  );
  return (
    <View style={styles.body}>
      <Section title={t.clubs.sponsorsNow}>
        {club.sponsors.length === 0 ? (
          <Empty icon="megaphone" title={t.clubs.noSponsors} />
        ) : (
          club.sponsors.map(row)
        )}
      </Section>
      <Section title={t.clubs.sponsorOffers}>
        {club.desk.offers.length === 0 ? (
          <Txt c="inkSoft">{t.clubs.noOffers}</Txt>
        ) : (
          club.desk.offers.map(row)
        )}
      </Section>
    </View>
  );
}

const SPONSOR_DAYS = [7, 14, 30, 60] as const;

/** شركة اللاعب ترعى نادي غيره. المبلغ كله ينحجز لين يرد النادي. */
function SponsorSheet({ club, onClose }: { readonly club: ClubDto; readonly onClose: () => void }) {
  const act = useAct();
  const mine = useRead('companies', {});
  const firms = (mine.data?.companies ?? []).filter(
    ({ status, role, currency }) =>
      status === 'active' && currency === 'SAR' && (role === 'owner' || role === 'ceo'),
  );
  const [picked, setPicked] = useState<string | null>(null);
  const [length, setLength] = useState<number>(SPONSOR_DAYS[0]);
  const daily = useAmount('SAR');
  const companyId = picked ?? firms[0]?.id ?? null;
  const send = async () => {
    if (daily.minor === null || companyId === null) return;
    const dailyMinor = daily.minor.toString();
    const done = await act.run(
      'offerSponsorship',
      (options) =>
        api(
          'offerSponsorship',
          { params: { id: club.card.id }, body: { companyId, dailyMinor, days: length } },
          options,
        ),
      { touch: [...CLUB_TOUCH, 'company'], done: t.clubs.offerSent, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="sponsor-sheet"
      title={t.clubs.offerSponsor}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.clubs.sendOffer,
        disabled: daily.minor === null || companyId === null,
        onPress: () => void send(),
      }}
    >
      <Txt c="inkSoft">{t.clubs.offerSponsorBody}</Txt>
      {firms.length === 0 && mine.data !== undefined ? (
        <Notice tone="warning" text={t.clubs.needFirm} />
      ) : (
        <Options
          testID="sponsor-company"
          label={t.clubs.fromCompany}
          value={companyId}
          onChange={setPicked}
          options={firms.map(({ id, name }) => ({ value: id, label: name }))}
        />
      )}
      <MoneyField
        testID="sponsor-daily"
        label={t.clubs.dailyPay}
        input={daily}
        hint={
          daily.minor === null
            ? undefined
            : t.clubs.sponsorTotal(money((daily.minor * BigInt(length)).toString(), 'SAR'))
        }
      />
      <Segments
        label={t.clubs.length}
        value={String(length)}
        onChange={(value) => setLength(Number(value))}
        options={SPONSOR_DAYS.map((value) => ({
          value: String(value),
          label: t.clubs.day(value),
        }))}
      />
    </ActionSheet>
  );
}

/* ---------- نوافذ المالك ---------- */

function BioSheet({ club, onClose }: { readonly club: ClubDto; readonly onClose: () => void }) {
  const act = useAct();
  const [bio, setBio] = useState(club.bio);
  const save = async () => {
    const done = await act.run(
      'bio',
      () => api('updateClub', { params: { id: club.card.id }, body: { bio: bio.trim() } }),
      { touch: CLUB_TOUCH, done: t.clubs.saved, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="bio-sheet"
      title={t.clubs.bio}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{ label: t.common.save, onPress: () => void save() }}
    >
      <Field
        testID="club-bio"
        label={t.clubs.bio}
        value={bio}
        onChangeText={setBio}
        maxLength={160}
        multiline
      />
    </ActionSheet>
  );
}

function TicketSheet({ club, onClose }: { readonly club: ClubDto; readonly onClose: () => void }) {
  const act = useAct();
  const fair = BigInt(club.fairTicketMinor);
  const ticket = useAmount('SAR', BigInt(club.ticketMinor));
  const save = async () => {
    if (ticket.minor === null) return;
    const ticketMinor = ticket.minor.toString();
    const done = await act.run(
      'ticket',
      () => api('updateClub', { params: { id: club.card.id }, body: { ticketMinor } }),
      { touch: CLUB_TOUCH, done: t.clubs.saved, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="ticket-sheet"
      title={t.clubs.changeTicket}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.common.save,
        disabled: ticket.minor === null,
        onPress: () => void save(),
      }}
    >
      <MoneyField
        testID="club-ticket"
        label={t.clubs.ticket}
        input={ticket}
        hint={t.clubs.ticketHint(money(club.fairTicketMinor, 'SAR'))}
        presets={[7_500n, 10_000n, 15_000n].map((share) => ({
          minor: basisPoints(fair, share),
        }))}
      />
    </ActionSheet>
  );
}

function UpgradeSheet({
  club,
  facility,
  onClose,
}: {
  readonly club: ClubDto;
  readonly facility: 'venue' | 'ground';
  readonly onClose: () => void;
}) {
  const act = useAct();
  const { next } = club[facility];
  if (next === null) return null;
  const build = async () => {
    const done = await act.run(
      `upgradeClub:${facility}`,
      (options) =>
        api(
          'upgradeClub',
          {
            params: { id: club.card.id },
            body: { facility, level: next.level, costMinor: next.costMinor },
          },
          options,
        ),
      { touch: CLUB_TOUCH, done: t.clubs.upgraded, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="upgrade-sheet"
      title={`${t.clubs.upgradeTitle} ${t.clubs[facility]}`}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.clubs.upgrade(money(next.costMinor, 'SAR')),
        onPress: () => void build(),
      }}
    >
      <Txt>{next.about}</Txt>
      <Card>
        <Detail label={t.clubs.level(next.level)} value={t.clubs.upgradeTime(next.hours)} />
        <Detail
          label={t.clubs.treasury}
          value={money(club.desk?.money.balanceMinor ?? '0', 'SAR')}
          last
        />
      </Card>
    </ActionSheet>
  );
}

function CloseClub({ club, onClose }: { readonly club: ClubDto; readonly onClose: () => void }) {
  const router = useRouter();
  const act = useAct();
  return (
    <ConfirmSheet
      open
      title={t.clubs.close}
      body={t.clubs.closeBody}
      action={t.clubs.close}
      danger
      onClose={onClose}
      onConfirm={async () => {
        const done = await act.run(
          'closeClub',
          (options) => api('closeClub', { params: { id: club.card.id } }, options),
          { touch: CLUB_TOUCH, done: t.clubs.closed },
        );
        onClose();
        if (done !== undefined) router.replace('/clubs');
      }}
    />
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  head: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14 },
  bio: { paddingBottom: 12 },
  grow: { flex: 1 },
  team: { gap: 10 },
  pair: { flexDirection: 'row', gap: 10 },
  answers: { paddingVertical: 12 },
  chart: { paddingVertical: 14 },
});
