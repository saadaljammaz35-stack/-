import type { AthleteDto, ClubsHomeDto, DisciplineId } from '@sumu/contracts';
import { space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { CLUB_TOUCH, personStats, SkillBadge } from '../../../features/clubs.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { dateOnly, days, money, when } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { ConfirmSheet } from '../../../ui/ConfirmSheet.tsx';
import { Item } from '../../../ui/Item.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Options } from '../../../ui/Options.tsx';
import { Card, Detail, NavRow, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Stats } from '../../../ui/Stats.tsx';
import { Txt } from '../../../ui/Txt.tsx';

/** مسيرتك كلاعب: لعبتك ومركزك، تمرين اليوم، وعروض الأندية. */
export default function AthleteScreen() {
  const query = useRead('clubs', {});
  return (
    <Screen
      testID="athlete"
      title={t.clubs.careerTitle}
      fallback="/clubs"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>
        {(data) =>
          data.athlete === null ? (
            <Begin disciplines={data.disciplines} />
          ) : (
            <Career athlete={data.athlete} />
          )
        }
      </Load>
    </Screen>
  );
}

function Begin({ disciplines }: { readonly disciplines: ClubsHomeDto['disciplines'] }) {
  const act = useAct();
  const [discipline, setDiscipline] = useState<DisciplineId>(disciplines[0]?.id ?? 'football');
  const [picked, setPicked] = useState<string | null>(null);
  const chosen = disciplines.find(({ id }) => id === discipline);
  const position = picked ?? chosen?.positions[0]?.id ?? '';
  return (
    <View style={styles.body}>
      <Txt>{t.clubs.careerIntro}</Txt>
      <Segments<DisciplineId>
        label={t.clubs.discipline}
        value={discipline}
        onChange={(value) => {
          setDiscipline(value);
          setPicked(null);
        }}
        options={disciplines.map(({ id, name }) => ({ value: id, label: name }))}
      />
      <Txt c="inkSoft">{chosen?.about}</Txt>
      <Options<string>
        testID="position"
        label={t.clubs.position}
        value={position}
        onChange={setPicked}
        options={(chosen?.positions ?? []).map(({ id, name }) => ({ value: id, label: name }))}
      />
      <Button
        testID="start-athlete"
        label={t.clubs.start}
        busy={act.busy !== null}
        onPress={() =>
          void act.run(
            'startAthlete',
            (options) => api('startAthlete', { body: { discipline, position } }, options),
            { touch: CLUB_TOUCH, done: t.clubs.started },
          )
        }
      />
    </View>
  );
}

function Career({ athlete }: { readonly athlete: AthleteDto }) {
  const act = useAct();
  const router = useRouter();
  const now = useServerNow();
  const [asking, setAsking] = useState<'leave' | 'retire' | null>(null);
  const { person, contract, offers, trainAt } = athlete;
  const answer = (id: string, accept: boolean) =>
    act.run(
      `offer:${id}:${accept}`,
      (options) => api('answerContract', { params: { id }, body: { accept } }, options),
      { touch: CLUB_TOUCH, done: accept ? t.clubs.tookOffer : t.clubs.refusedOffer },
    );
  return (
    <View style={styles.body}>
      <Card>
        <Item
          leading={<SkillBadge value={person.skill} size={58} />}
          title={person.positionName ?? person.roleName}
          subtitle={t.clubs.stats(person.matches, person.goals)}
          last
        />
      </Card>
      <Stats items={personStats(person)} />
      <Button
        testID="train"
        icon="bolt"
        label={trainAt === null ? t.clubs.train : t.clubs.trainAgain(when(trainAt, now))}
        busy={act.busy === 'train'}
        disabled={trainAt !== null || act.busy !== null}
        onPress={() =>
          void act.run('train', (options) => api('trainAthlete', {}, options), {
            touch: CLUB_TOUCH,
            done: t.clubs.trained,
          })
        }
      />
      <Section title={t.clubs.offers}>
        {offers.length === 0 ? (
          <Txt c="inkSoft">{t.clubs.noAthleteOffers}</Txt>
        ) : (
          offers.map((offer) => (
            <Card key={offer.id} testID={`offer-${offer.clubName}`}>
              <NavRow
                icon="shield"
                title={offer.clubName}
                subtitle={days(offer.days)}
                onPress={() =>
                  router.push({ pathname: '/clubs/[id]', params: { id: offer.clubId } })
                }
              />
              <Detail label={t.clubs.wage} value={money(offer.wageMinor, 'SAR')} strong />
              <Detail label={t.clubs.signing} value={money(offer.signingMinor, 'SAR')} last />
              <View style={styles.pair}>
                <View style={styles.half}>
                  <Button
                    testID="accept-offer"
                    label={t.clubs.takeOffer}
                    busy={act.busy === `offer:${offer.id}:true`}
                    disabled={act.busy !== null}
                    onPress={() => void answer(offer.id, true)}
                  />
                </View>
                <View style={styles.half}>
                  <Button
                    testID="refuse-offer"
                    kind="secondary"
                    label={t.clubs.refuse}
                    busy={act.busy === `offer:${offer.id}:false`}
                    disabled={act.busy !== null}
                    onPress={() => void answer(offer.id, false)}
                  />
                </View>
              </View>
            </Card>
          ))
        )}
      </Section>
      {contract === null ? null : (
        <Section title={t.clubs.myClub}>
          <Card>
            <NavRow
              testID="my-club"
              icon="shield"
              title={contract.clubName}
              onPress={() =>
                contract.teamId === null
                  ? router.push({ pathname: '/clubs/[id]', params: { id: contract.clubId } })
                  : router.push({ pathname: '/clubs/team/[id]', params: { id: contract.teamId } })
              }
            />
            <Detail label={t.clubs.wage} value={money(contract.wageMinor, 'SAR')} strong />
            {contract.owedMinor === '0' ? null : (
              <Detail label={t.clubs.owed} value={money(contract.owedMinor, 'SAR')} />
            )}
            <Detail
              label={t.clubs.contractEnds}
              value={contract.endsAt === null ? '–' : dateOnly(contract.endsAt)}
              last
            />
          </Card>
          <Button
            testID="leave-club"
            kind="danger"
            label={t.clubs.leave}
            onPress={() => setAsking('leave')}
          />
        </Section>
      )}
      {contract === null ? (
        <Button
          testID="retire"
          kind="quiet"
          label={t.clubs.retire}
          onPress={() => setAsking('retire')}
        />
      ) : null}
      {act.error === null ? null : <Notice tone="warning" text={act.error} />}
      <ConfirmSheet
        open={asking !== null}
        title={asking === 'retire' ? t.clubs.retire : t.clubs.leave}
        body={asking === 'retire' ? t.clubs.retireBody : t.clubs.leaveBody}
        action={asking === 'retire' ? t.clubs.retire : t.clubs.leave}
        danger
        onClose={() => setAsking(null)}
        onConfirm={async () => {
          if (asking === 'retire') {
            await act.run('retire', () => api('retireAthlete', {}), {
              touch: CLUB_TOUCH,
              done: t.clubs.retired,
            });
          } else if (contract !== null) {
            await act.run(
              'leave',
              (options) => api('leaveClub', { params: { id: contract.id } }, options),
              { touch: CLUB_TOUCH, done: t.clubs.left },
            );
          }
          setAsking(null);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  pair: { flexDirection: 'row', gap: 10, paddingVertical: 12 },
  half: { flex: 1 },
});
