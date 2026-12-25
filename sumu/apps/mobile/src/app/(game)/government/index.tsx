import type { CivicServiceDto, FineDto, ServiceRequestDto } from '@sumu/contracts';
import { space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { NoteSheet } from '../../../features/NoteSheet.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { dateOnly, days, duration, money, when } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { leftUntil } from '../../../lib/time-left.ts';
import { t } from '../../../strings/index.ts';
import { ActionSheet } from '../../../ui/ActionSheet.tsx';
import { Button } from '../../../ui/Button.tsx';
import { Item } from '../../../ui/Item.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Card, Detail, NavRow, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Empty } from '../../../ui/States.tsx';
import { Tag, Tags, type TagTone } from '../../../ui/Tag.tsx';
import { Txt } from '../../../ui/Txt.tsx';

const TOUCH = ['balance', 'government', 'travel', 'banking'] as const;
const TABS = ['services', 'requests', 'documents', 'fines'] as const;
type Tab = (typeof TABS)[number];

export const SERVICE_ICON = {
  passport: 'passport',
  driving: 'car',
  visa_gb: 'globe',
  residency_ae: 'key',
  residency_gb: 'key',
  support: 'heart',
} as const;
const REQUEST_TONE: Readonly<Record<ServiceRequestDto['status'], TagTone>> = {
  draft: 'gray',
  review: 'gold',
  accepted: 'mint',
  rejected: 'red',
  cancelled: 'gray',
};
const FINE_TONE: Readonly<Record<FineDto['status'], TagTone>> = {
  open: 'red',
  paid: 'mint',
  disputed: 'gold',
  cancelled: 'gray',
};

/** الخدمات الحكومية داخل اللعبة: طلب بشروطه، ومتابعة، ووثائق، ومخالفات واعتراض. */
export default function Government() {
  const router = useRouter();
  const { tab: asked } = useLocalSearchParams<{ tab?: Tab }>();
  const [tab, setTab] = useState<Tab>(asked ?? 'services');
  const query = useRead('government', {}, { every: 60_000 });
  const now = useServerNow();
  return (
    <Screen
      testID="government"
      title={t.government.title}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <View style={styles.body}>
        <Segments<Tab>
          label={t.government.title}
          value={tab}
          onChange={setTab}
          options={TABS.map((value) => ({ value, label: t.government.tabs[value] }))}
        />
        <Load query={query}>
          {(data) => (
            <>
              {data.restrictions.map((item) => (
                <Notice
                  key={item.id}
                  tone="warning"
                  icon="siren"
                  title={t.government.restriction[item.kind]}
                  text={`${item.reason}. ${t.government.until(when(item.endsAt, now))}`}
                >
                  {item.caseId === null ? null : (
                    <Button
                      kind="secondary"
                      label={t.government.openCase}
                      onPress={() =>
                        router.push({ pathname: '/courts/[id]', params: { id: item.caseId ?? '' } })
                      }
                    />
                  )}
                </Notice>
              ))}
              {tab === 'services' ? (
                <Services items={data.services} />
              ) : tab === 'requests' ? (
                <Requests items={data.requests} />
              ) : tab === 'documents' ? (
                data.documents.length === 0 ? (
                  <Empty
                    icon="passport"
                    title={t.government.noDocuments}
                    body={t.government.noDocumentsBody}
                  />
                ) : (
                  data.documents.map((document) => (
                    <Card key={document.id} testID={`document-${document.kind}`}>
                      <Detail label={document.name} strong>
                        <Tag
                          text={document.valid ? t.government.active : t.government.expired}
                          tone={document.valid ? 'mint' : 'red'}
                        />
                      </Detail>
                      <Detail label={t.government.number} value={document.number} latin />
                      <Detail label={t.government.issued} value={dateOnly(document.issuedAt)} />
                      <Detail
                        label={t.government.expires}
                        value={dateOnly(document.expiresAt)}
                        last
                      />
                    </Card>
                  ))
                )
              ) : (
                <Fines items={data.fines} />
              )}
              {tab === 'services' ? (
                <Card>
                  <NavRow
                    testID="open-courts"
                    icon="scales"
                    title={t.government.courts}
                    subtitle={t.government.courtsBody}
                    onPress={() => router.push('/courts')}
                  />
                  <NavRow
                    testID="open-property-market"
                    icon="building"
                    title={t.propertyMarket.title}
                    subtitle={t.propertyMarket.body}
                    onPress={() => router.push('/property/market')}
                    last
                  />
                </Card>
              ) : null}
              <Txt v="label" c="inkSoft">
                {t.government.virtual}
              </Txt>
            </>
          )}
        </Load>
      </View>
    </Screen>
  );
}

function Services({ items }: { readonly items: readonly CivicServiceDto[] }) {
  const now = useServerNow();
  const [pick, setPick] = useState<CivicServiceDto | null>(null);
  return (
    <>
      <Card>
        {items.map((item, index) => (
          <Item
            key={item.id}
            testID={`service-${item.id}`}
            icon={SERVICE_ICON[item.id]}
            tone={item.eligible ? 'green' : 'gray'}
            title={item.name}
            subtitle={
              item.open?.status === 'review' && item.open.dueAt !== null
                ? t.government.underReview(leftUntil(item.open.dueAt, now))
                : item.document?.valid === true
                  ? t.government.has(dateOnly(item.document.expiresAt))
                  : item.about
            }
            {...(item.feeMinor === '0' ? { value: t.government.free } : { minor: item.feeMinor })}
            onPress={() => setPick(item)}
            last={index === items.length - 1}
          />
        ))}
      </Card>
      {pick === null ? null : <ServiceSheet service={pick} onClose={() => setPick(null)} />}
    </>
  );
}

const Checks = ({
  items,
}: {
  readonly items: readonly { readonly id: string; readonly label: string; readonly met: boolean }[];
}) => (
  <Tags>
    {items.map(({ id, label, met }) => (
      <Tag key={id} text={label} tone={met ? 'mint' : 'gold'} icon={met ? 'check' : 'alert'} />
    ))}
  </Tags>
);

function ServiceSheet({
  service,
  onClose,
}: {
  readonly service: CivicServiceDto;
  readonly onClose: () => void;
}) {
  const act = useAct();
  const now = useServerNow();
  const open = service.open;
  const send = async (submit: boolean) => {
    const body = { service: service.id, submit };
    const done = await act.run(
      `service:${service.id}:${submit}`,
      (options) => api('requestService', { body }, options),
      {
        touch: TOUCH,
        done: submit ? t.government.submitted : t.government.drafted,
        inline: true,
      },
    );
    if (done !== undefined) onClose();
  };
  const busy = open !== null && (open.status === 'review' || open.status === 'draft');
  return (
    <ActionSheet
      open
      testID="service-sheet"
      title={service.name}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      {...(busy
        ? {}
        : {
            action: {
              label:
                service.feeMinor === '0'
                  ? t.government.submit
                  : t.government.submitFor(money(service.feeMinor, 'SAR')),
              disabled: !service.eligible,
              onPress: () => void send(true),
            },
            secondary: { label: t.government.draft, onPress: () => void send(false) },
          })}
    >
      <Txt c="inkSoft">{service.about}</Txt>
      <Card>
        {service.amountMinor === null ? null : (
          <Detail label={t.government.amount} value={money(service.amountMinor, 'SAR')} strong />
        )}
        <Detail
          label={t.government.fee}
          value={service.feeMinor === '0' ? t.government.free : money(service.feeMinor, 'SAR')}
        />
        <Detail
          label={t.government.time}
          value={duration(service.minutes * 60)}
          last={service.validDays === null}
        />
        {service.validDays === null ? null : (
          <Detail label={t.government.valid} value={days(service.validDays)} last />
        )}
      </Card>
      <Txt v="label" w="semibold">
        {service.eligible ? t.government.allMet : t.government.notMet}
      </Txt>
      <Checks items={service.checks} />
      {open?.status === 'review' && open.dueAt !== null ? (
        <Notice icon="clock" text={t.government.underReview(leftUntil(open.dueAt, now))} />
      ) : null}
    </ActionSheet>
  );
}

function Requests({ items }: { readonly items: readonly ServiceRequestDto[] }) {
  const now = useServerNow();
  const act = useAct();
  const [appeal, setAppeal] = useState<ServiceRequestDto | null>(null);
  if (items.length === 0) {
    return (
      <Empty icon="tasks" title={t.government.noRequests} body={t.government.noRequestsBody} />
    );
  }
  const cancel = (item: ServiceRequestDto) =>
    act.run(`cancel-request:${item.id}`, () => api('cancelRequest', { params: { id: item.id } }), {
      touch: TOUCH,
      done: t.government.withdrawn,
    });
  const submit = (item: ServiceRequestDto) =>
    act.run(
      `submit-request:${item.id}`,
      (options) => api('submitRequest', { params: { id: item.id } }, options),
      { touch: TOUCH, done: t.government.submitted },
    );
  return (
    <>
      {items.map((item) => (
        <Item
          key={item.id}
          boxed
          testID={`request-${item.service}`}
          icon={SERVICE_ICON[item.service]}
          title={item.name}
          subtitle={
            item.status === 'review' && item.dueAt !== null
              ? t.government.underReview(leftUntil(item.dueAt, now))
              : when(item.decidedAt ?? item.submittedAt ?? item.createdAt, now)
          }
        >
          <Tags>
            <Tag text={t.government.status[item.status]} tone={REQUEST_TONE[item.status]} />
            {item.appealed ? <Tag text={t.government.dispute} tone="gray" /> : null}
          </Tags>
          {item.reason === null ? null : (
            <Txt v="label" c="inkSoft">
              {`${t.government.reason}: ${item.reason}`}
            </Txt>
          )}
          {item.status === 'draft' ? (
            <View style={styles.actions}>
              <Button
                testID="submit-request"
                kind="secondary"
                label={
                  item.feeMinor === '0'
                    ? t.government.submit
                    : t.government.submitFor(money(item.feeMinor, 'SAR'))
                }
                busy={act.busy === `submit-request:${item.id}`}
                onPress={() => void submit(item)}
              />
              <Button
                kind="quiet"
                label={t.government.remove}
                busy={act.busy === `cancel-request:${item.id}`}
                onPress={() => void cancel(item)}
              />
            </View>
          ) : item.status === 'review' ? (
            <Button
              kind="quiet"
              label={t.government.withdraw}
              busy={act.busy === `cancel-request:${item.id}`}
              onPress={() => void cancel(item)}
            />
          ) : item.canAppeal ? (
            <Button
              testID="appeal-request"
              kind="secondary"
              label={t.government.appeal}
              onPress={() => setAppeal(item)}
            />
          ) : null}
        </Item>
      ))}
      {appeal === null ? null : (
        <NoteSheet
          title={t.government.appeal}
          hint={t.government.appealHint}
          onClose={() => setAppeal(null)}
          onSend={(act_, note) =>
            act_.run(
              `appeal-request:${appeal.id}`,
              () => api('appealRequest', { params: { id: appeal.id }, body: { note } }),
              { touch: TOUCH, done: t.government.appealed, inline: true },
            )
          }
        />
      )}
    </>
  );
}

function Fines({ items }: { readonly items: readonly FineDto[] }) {
  const now = useServerNow();
  const act = useAct();
  const [dispute, setDispute] = useState<FineDto | null>(null);
  if (items.length === 0) {
    return <Empty icon="check" title={t.government.noFines} body={t.government.noFinesBody} />;
  }
  return (
    <Section>
      {items.map((item) => (
        <Item
          key={item.id}
          boxed
          testID={`fine-${item.reference}`}
          icon="siren"
          tone={item.status === 'open' ? 'red' : 'gray'}
          title={item.subject}
          subtitle={
            item.status === 'open'
              ? t.government.due(when(item.dueAt, now))
              : when(item.closedAt ?? item.createdAt, now)
          }
          minor={item.amountMinor}
        >
          <Tags>
            <Tag text={t.government.fineStatus[item.status]} tone={FINE_TONE[item.status]} />
          </Tags>
          {item.decision === null ? null : (
            <Txt v="label" c="inkSoft">
              {item.decision}
            </Txt>
          )}
          {item.status !== 'open' ? null : (
            <View style={styles.actions}>
              <Button
                testID="pay-fine"
                kind="secondary"
                label={t.government.pay(money(item.amountMinor, 'SAR'))}
                busy={act.busy === `fine:${item.id}`}
                onPress={() =>
                  void act.run(
                    `fine:${item.id}`,
                    (options) => api('payFine', { params: { id: item.id } }, options),
                    { touch: TOUCH, done: t.government.paid },
                  )
                }
              />
              {item.canDispute ? (
                <Button
                  testID="dispute-fine"
                  kind="quiet"
                  label={t.government.dispute}
                  onPress={() => setDispute(item)}
                />
              ) : null}
            </View>
          )}
        </Item>
      ))}
      {dispute === null ? null : (
        <NoteSheet
          title={t.government.dispute}
          hint={t.government.disputeHint}
          onClose={() => setDispute(null)}
          onSend={(act_, note) =>
            act_.run(
              `dispute:${dispute.id}`,
              () => api('disputeFine', { params: { id: dispute.id }, body: { note } }),
              { touch: TOUCH, done: t.government.disputed, inline: true },
            )
          }
        />
      )}
    </Section>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  actions: { gap: 6 },
});
