import type { ClubPersonDto, DisciplineId } from '@sumu/contracts';
import { space } from '@sumu/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { CLUB_TOUCH, ClubPersonRow, DaysPicker, personStats } from '../../../features/clubs.tsx';
import { MoneyField, useAmount } from '../../../features/MoneyField.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { money } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { leftUntil } from '../../../lib/time-left.ts';
import { t } from '../../../strings/index.ts';
import { ActionSheet } from '../../../ui/ActionSheet.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Card, Detail } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Empty } from '../../../ui/States.tsx';
import { Stats } from '../../../ui/Stats.tsx';

type Role = 'player' | 'coach' | 'physio' | 'scout';
type Source = 'free' | 'real' | 'clubs';
const ROLES: readonly Role[] = ['player', 'coach', 'physio', 'scout'];
const SOURCES: readonly Source[] = ['free', 'real', 'clubs'];

/** سوق اللاعبين والطاقم: أحرار توقّع معهم، وحقيقيين ترسل لهم عرض، ولاعبين أندية تشتريهم. */
export default function ClubMarket() {
  const params = useLocalSearchParams<{
    clubId: string;
    discipline?: DisciplineId;
    role?: Role;
  }>();
  const { clubId } = params;
  const now = useServerNow();
  const home = useRead('clubs', {});
  const club = useRead('club', { params: { id: clubId } });
  const [role, setRole] = useState<Role>(params.role ?? 'player');
  const [source, setSource] = useState<Source>('free');
  const [position, setPosition] = useState('all');
  const [asked, setAsked] = useState<DisciplineId | null>(params.discipline ?? null);
  const [open, setOpen] = useState<Offer | null>(null);
  const teams = club.data?.teams ?? [];
  const discipline = asked ?? teams[0]?.discipline ?? 'football';
  const from = role === 'player' ? source : 'free';
  const filter = {
    role,
    source: from,
    clubId,
    ...(role === 'physio' || role === 'scout' ? {} : { discipline }),
    ...(role !== 'player' || position === 'all' ? {} : { position }),
  };
  const query = useQuery({
    queryKey: ['clubMarket', filter],
    queryFn: ({ signal }) => api('clubMarket', { query: filter }, { signal }),
    placeholderData: keepPreviousData,
  });
  const positions = home.data?.disciplines.find(({ id }) => id === discipline)?.positions ?? [];

  return (
    <Screen
      testID="club-market"
      title={t.clubs.marketTitle}
      fallback="/clubs"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <View style={{ gap: space.md, paddingTop: space.sm }}>
        <Segments<Role>
          label={t.clubs.roleLabel}
          value={role}
          onChange={setRole}
          options={ROLES.map((value) => ({ value, label: t.clubs.roles[value] }))}
        />
        {teams.length > 1 && (role === 'player' || role === 'coach') ? (
          <Segments<DisciplineId>
            label={t.clubs.discipline}
            value={discipline}
            onChange={(value) => {
              setAsked(value);
              setPosition('all');
            }}
            options={teams.map((team) => ({
              value: team.discipline,
              label: team.disciplineName,
            }))}
          />
        ) : null}
        {role === 'player' ? (
          <>
            <Segments<Source>
              label={t.clubs.sourceLabel}
              value={source}
              onChange={setSource}
              options={SOURCES.map((value) => ({ value, label: t.clubs.source[value] }))}
            />
            <Segments
              label={t.clubs.position}
              value={position}
              onChange={setPosition}
              options={[
                { value: 'all', label: t.common.all },
                ...positions.map(({ id, name }) => ({ value: id, label: name })),
              ]}
            />
          </>
        ) : null}
        <Load query={query}>
          {({ items }) =>
            items.length === 0 ? (
              <Empty
                icon="personSearch"
                title={t.clubs.marketEmpty}
                body={t.clubs.marketEmptyBody}
              />
            ) : (
              <Card>
                {items.map((item, index) => (
                  <ClubPersonRow
                    key={item.person.id}
                    person={item.person}
                    side={
                      item.club === null
                        ? money(item.person.wageMinor, 'SAR')
                        : money(item.person.valueMinor, 'SAR')
                    }
                    note={
                      item.club === null
                        ? item.person.leavesAt === null
                          ? t.clubs.daily1
                          : t.clubs.leaves(leftUntil(item.person.leavesAt, now))
                        : item.club.name
                    }
                    onPress={() => setOpen(item)}
                    last={index === items.length - 1}
                  />
                ))}
              </Card>
            )
          }
        </Load>
      </View>
      {open === null ? null : (
        <SignSheet
          key={open.person.id}
          offer={open}
          clubId={clubId}
          funds={club.data?.desk?.money.balanceMinor ?? null}
          onClose={() => setOpen(null)}
        />
      )}
    </Screen>
  );
}

interface Offer {
  readonly person: ClubPersonDto;
  readonly club: { readonly id: string; readonly name: string } | null;
}

function SignSheet({
  offer: { person, club },
  clubId,
  funds,
  onClose,
}: {
  readonly offer: Offer;
  readonly clubId: string;
  readonly funds: string | null;
  readonly onClose: () => void;
}) {
  const act = useAct();
  const [length, setLength] = useState(14);
  const real = person.player !== null;
  const buying = club !== null;
  const wage = useAmount('SAR', BigInt(person.wageMinor));
  // اللاعب الحقيقي ما له مقدم ثابت، والمقدم له من قرار النادي.
  const bonus = useAmount('SAR', null);
  const fee = useAmount('SAR', BigInt(person.valueMinor));
  const value = BigInt(person.valueMinor);
  const signing = real ? (bonus.minor ?? 0n) : BigInt(person.signingMinor);
  const upfront = buying ? (fee.minor ?? 0n) : signing;
  const short = funds !== null && upfront > BigInt(funds);

  const send = async () => {
    if (wage.minor === null || (buying && fee.minor === null)) return;
    const wageMinor = wage.minor.toString();
    const params = { id: clubId };
    const done = await act.run(
      `sign:${person.id}`,
      (options): Promise<unknown> =>
        buying
          ? api(
              'offerTransfer',
              {
                params,
                body: {
                  personId: person.id,
                  feeMinor: (fee.minor ?? 0n).toString(),
                  wageMinor,
                  days: length,
                },
              },
              options,
            )
          : api(
              'signPerson',
              {
                params,
                body: {
                  personId: person.id,
                  wageMinor,
                  signingMinor: signing.toString(),
                  days: length,
                },
              },
              options,
            ),
      {
        touch: CLUB_TOUCH,
        done: buying ? t.clubs.transferSent : real ? t.clubs.offerSentPlayer : t.clubs.signed,
        inline: true,
      },
    );
    if (done !== undefined) onClose();
  };

  return (
    <ActionSheet
      open
      testID="sign-sheet"
      title={person.name}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: buying ? t.clubs.sendTransfer : real ? t.clubs.sendOffer : t.clubs.sign,
        disabled: wage.minor === null || (buying && fee.minor === null) || short,
        onPress: () => void send(),
      }}
    >
      <Stats items={personStats(person)} />
      {real ? <Notice text={t.clubs.realHint} /> : null}
      {buying ? (
        <MoneyField
          testID="fee"
          label={t.clubs.fee}
          input={fee}
          hint={t.clubs.feeHint(
            money((value / 5n).toString(), 'SAR'),
            money((value * 3n).toString(), 'SAR'),
          )}
        />
      ) : null}
      <MoneyField
        testID="wage"
        label={t.clubs.wage}
        input={wage}
        hint={t.clubs.asks(money(person.wageMinor, 'SAR'))}
      />
      {real && !buying ? (
        <MoneyField testID="signing" label={t.clubs.signing} input={bonus} />
      ) : null}
      <DaysPicker value={length} onChange={setLength} />
      <Card>
        <Detail
          label={buying ? t.clubs.fee : t.clubs.signing}
          value={money(upfront.toString(), 'SAR')}
          strong
        />
        <Detail label={t.clubs.treasury} value={funds === null ? '–' : money(funds, 'SAR')} last />
      </Card>
      {short ? <Notice tone="warning" text={t.clubs.fundsShort} /> : null}
    </ActionSheet>
  );
}
