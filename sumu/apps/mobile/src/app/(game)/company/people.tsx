import type { CompanyPeopleDto } from '@sumu/contracts';
import { space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { COMPANY_TOUCH } from '../../../features/company.tsx';
import { NoteSheet } from '../../../features/NoteSheet.tsx';
import { useAct } from '../../../features/useAct.ts';
import { ChangeSheet, LeaveItem, ReviewItem } from '../../../features/work.tsx';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { when } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { ActionSheet } from '../../../ui/ActionSheet.tsx';
import { Button } from '../../../ui/Button.tsx';
import { Face } from '../../../ui/Face.tsx';
import { Item } from '../../../ui/Item.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Card, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Empty } from '../../../ui/States.tsx';
import { Txt } from '../../../ui/Txt.tsx';

type Applicant = CompanyPeopleDto['applicants'][number];
type Asked = CompanyPeopleDto['leaves'][number];
type Objection = CompanyPeopleDto['objections'][number];

/** الموارد البشرية: كل ما ينتظر قرار صاحب العمل على الناس في مكان واحد. */
export default function People() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useRead('companyPeople', { params: { id } }, { every: 60_000 });
  return (
    <Screen
      testID="people"
      title={t.staff.title}
      fallback={{ pathname: '/company/[id]', params: { id, tab: 'team' } }}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>{(data) => <Body data={data} />}</Load>
    </Screen>
  );
}

function Body({ data }: { readonly data: CompanyPeopleDto }) {
  const router = useRouter();
  const act = useAct();
  const now = useServerNow();
  const [applicant, setApplicant] = useState<Applicant | null>(null);
  const [refusing, setRefusing] = useState<Applicant | null>(null);
  const [rejecting, setRejecting] = useState<Asked | null>(null);
  const [objection, setObjection] = useState<Objection | null>(null);
  const openFile = (contractId: string) =>
    router.push({ pathname: '/company/employee/[id]', params: { id: contractId } });
  if (data.applicants.length + data.leaves.length + data.objections.length === 0) {
    return <Empty icon="users" title={t.staff.empty} body={t.staff.emptyBody} />;
  }
  return (
    <View style={styles.body}>
      {data.applicants.length === 0 ? null : (
        <Section title={t.staff.applicants}>
          <Card>
            {data.applicants.map((item, index) => (
              <Item
                key={item.id}
                testID="applicant"
                leading={<Face player={item.player} />}
                title={item.player.displayName}
                subtitle={[item.title, item.branch, when(item.createdAt, now)]
                  .filter((part) => part !== null)
                  .join('، ')}
                note={t.staff.applicantStatus[item.status]}
                last={index === data.applicants.length - 1}
                onPress={() => setApplicant(item)}
              />
            ))}
          </Card>
          <Txt v="label" c="inkSoft">
            {t.staff.applicantHint}
          </Txt>
        </Section>
      )}
      {data.leaves.length === 0 ? null : (
        <Section title={t.staff.leaves}>
          {data.leaves.map((item) => (
            <Card key={item.leave.id}>
              <Item
                leading={<Face player={item.player} />}
                title={item.player.displayName}
                subtitle={item.title}
                onPress={() => openFile(item.contractId)}
              />
              <LeaveItem leave={item.leave} last>
                <View style={styles.pair}>
                  <View style={styles.half}>
                    <Button
                      testID="approve-leave"
                      label={t.staff.approve}
                      busy={act.busy === `leave:${item.leave.id}`}
                      disabled={act.busy !== null}
                      onPress={() =>
                        void act.run(
                          `leave:${item.leave.id}`,
                          () =>
                            api('decideLeave', {
                              params: { id: item.leave.id },
                              body: { approve: true, reason: '' },
                            }),
                          { touch: COMPANY_TOUCH, done: t.staff.approved },
                        )
                      }
                    />
                  </View>
                  <View style={styles.half}>
                    <Button
                      testID="reject-leave"
                      kind="secondary"
                      label={t.staff.reject}
                      disabled={act.busy !== null}
                      onPress={() => setRejecting(item)}
                    />
                  </View>
                </View>
              </LeaveItem>
            </Card>
          ))}
        </Section>
      )}
      {data.objections.length === 0 ? null : (
        <Section title={t.staff.objections}>
          <Card>
            {data.objections.map((item, index) => (
              <Item
                key={item.about.item.id}
                testID="objection"
                leading={<Face player={item.player} />}
                title={`${item.player.displayName} ${t.staff.objectionOf[item.about.kind]}`}
                subtitle={item.about.item.objection ?? ''}
                note={when(item.at, now)}
                last={index === data.objections.length - 1}
                onPress={() => setObjection(item)}
              />
            ))}
          </Card>
        </Section>
      )}
      {applicant === null ? null : (
        <ApplicantSheet
          applicant={applicant}
          onClose={() => setApplicant(null)}
          onRefuse={() => {
            setRefusing(applicant);
            setApplicant(null);
          }}
        />
      )}
      {refusing === null ? null : (
        <NoteSheet
          title={t.staff.refuse}
          label={t.work.reason}
          hint={t.staff.refuseHint}
          max={200}
          onClose={() => setRefusing(null)}
          onSend={(sender, reason) =>
            sender.run(
              `refuse:${refusing.id}`,
              () =>
                api('decideApplicant', {
                  params: { id: refusing.id },
                  body: { accept: false, reason },
                }),
              { touch: COMPANY_TOUCH, done: t.staff.refused, inline: true },
            )
          }
        />
      )}
      {rejecting === null ? null : (
        <NoteSheet
          title={t.staff.reject}
          label={t.work.reason}
          hint={t.staff.refuseHint}
          max={200}
          onClose={() => setRejecting(null)}
          onSend={(sender, reason) =>
            sender.run(
              `reject-leave:${rejecting.leave.id}`,
              () =>
                api('decideLeave', {
                  params: { id: rejecting.leave.id },
                  body: { approve: false, reason },
                }),
              { touch: COMPANY_TOUCH, done: t.staff.rejected, inline: true },
            )
          }
        />
      )}
      {objection === null ? null : (
        <ObjectionSheet
          objection={objection}
          onClose={() => setObjection(null)}
          onOpen={() => {
            setObjection(null);
            openFile(objection.contractId);
          }}
        />
      )}
    </View>
  );
}

function ApplicantSheet({
  applicant,
  onClose,
  onRefuse,
}: {
  readonly applicant: Applicant;
  readonly onClose: () => void;
  readonly onRefuse: () => void;
}) {
  const act = useAct();
  const offer = async () => {
    const done = await act.run(
      `hire:${applicant.id}`,
      () =>
        api('decideApplicant', {
          params: { id: applicant.id },
          body: { accept: true, reason: '' },
        }),
      { touch: COMPANY_TOUCH, done: t.staff.offerSent, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="applicant-sheet"
      title={applicant.player.displayName}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={
        applicant.status === 'offer'
          ? undefined
          : { label: t.staff.offerNow, onPress: () => void offer() }
      }
      secondary={{ label: t.staff.refuse, onPress: onRefuse }}
    >
      <Item
        leading={<Face player={applicant.player} />}
        title={applicant.title}
        subtitle={[applicant.branch, applicant.player.cityName]
          .filter((part) => part !== null)
          .join('، ')}
        note={t.staff.applicantStatus[applicant.status]}
        last
      />
      <Txt v="label" c="inkSoft">
        {t.staff.applicantHint}
      </Txt>
    </ActionSheet>
  );
}

function ObjectionSheet({
  objection: { about, player },
  onClose,
  onOpen,
}: {
  readonly objection: Objection;
  readonly onClose: () => void;
  readonly onOpen: () => void;
}) {
  const action = { label: t.staff.file, onPress: onOpen };
  if (about.kind === 'deduction') {
    return (
      <ChangeSheet
        item={about.item}
        currency={about.currency}
        mine={false}
        action={action}
        onClose={onClose}
      />
    );
  }
  return (
    <ActionSheet
      open
      testID="objection-sheet"
      title={player.displayName}
      onClose={onClose}
      action={action}
    >
      <ReviewItem review={about.item} mine={false} last />
    </ActionSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.xl, paddingTop: space.sm },
  pair: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  half: { flexGrow: 1, flexBasis: 120 },
});
