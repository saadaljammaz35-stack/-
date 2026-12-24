import type { CaseCardDto, CaseGroundDto, ReportDto } from '@sumu/contracts';
import { type IconName, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { CASE_TONE, COURT_TOUCH, nextStep } from '../../../features/courts.tsx';
import { NoteSheet } from '../../../features/NoteSheet.tsx';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { when } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Item } from '../../../ui/Item.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Card, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Empty } from '../../../ui/States.tsx';
import { Tag, Tags, type TagTone } from '../../../ui/Tag.tsx';
import { Txt } from '../../../ui/Txt.tsx';

const TABS = ['cases', 'file', 'reports'] as const;
type Tab = (typeof TABS)[number];

const COURT_ICON: Readonly<Record<CaseCardDto['court'], IconName>> = {
  commercial: 'briefcase',
  labour: 'users',
  property: 'building',
  finance: 'bank',
  criminal: 'siren',
};
const REPORT_TONE: Readonly<Record<ReportDto['status'], TagTone>> = {
  investigating: 'gold',
  review: 'gold',
  dismissed: 'gray',
  acted: 'mint',
};

/** المحاكم والبلاغات: قضاياي، وما أقدر أطالب به من سجلاتي، وبلاغاتي وقراراتها. */
export default function Courts() {
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: Tab }>();
  const [tab, setTab] = useState<Tab>(params.tab ?? 'cases');
  const query = useRead('justice', {}, { every: 60_000 });
  const now = useServerNow();
  return (
    <Screen
      testID="courts"
      title={t.courts.title}
      fallback="/government"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <View style={styles.body}>
        <Segments<Tab>
          label={t.courts.title}
          value={tab}
          onChange={setTab}
          options={TABS.map((value) => ({ value, label: t.courts.tabs[value] }))}
        />
        <Load query={query}>
          {(data) => (
            <>
              {data.restrictions.map((item) => (
                <Notice
                  key={item.id}
                  tone="warning"
                  icon="siren"
                  title={t.courts.restriction[item.kind]}
                  text={`${item.reason}. ${t.courts.until(when(item.endsAt, now))}`}
                />
              ))}
              {tab === 'cases' ? (
                <Cases items={data.cases} onFile={() => setTab('file')} />
              ) : tab === 'file' ? (
                <Grounds items={data.grounds} />
              ) : (
                <>
                  <Button
                    testID="new-report"
                    kind="secondary"
                    icon="shield"
                    label={t.courts.report}
                    onPress={() => router.push('/courts/report')}
                  />
                  <Reports items={data.reports} />
                </>
              )}
            </>
          )}
        </Load>
      </View>
    </Screen>
  );
}

function Cases({
  items,
  onFile,
}: {
  readonly items: readonly CaseCardDto[];
  readonly onFile: () => void;
}) {
  const router = useRouter();
  const now = useServerNow();
  if (items.length === 0) {
    return (
      <Empty
        icon="scales"
        title={t.courts.noCases}
        body={t.courts.noCasesBody}
        action={{ label: t.courts.tabs.file, onPress: onFile }}
      />
    );
  }
  return (
    <>
      {items.map((item) => (
        <Item
          key={item.id}
          boxed
          testID={`case-${item.claim}-${item.side}`}
          icon={COURT_ICON[item.court]}
          tone={item.closedAt === null ? 'green' : 'gray'}
          title={item.title}
          subtitle={[
            t.courts.asSide[item.side],
            t.courts.against(item.side === 'plaintiff' ? item.defendant : item.plaintiff),
          ].join('، ')}
          minor={item.awardMinor ?? item.askedMinor}
          currency={item.currency}
          note={item.awardMinor === null ? t.courts.asked : t.courts.award}
          onPress={() => router.push({ pathname: '/courts/[id]', params: { id: item.id } })}
        >
          <Tags>
            <Tag text={t.courts.status[item.status]} tone={CASE_TONE[item.status]} />
            {item.myTurn ? <Tag text={t.courts.myTurn} tone="red" icon="alert" /> : null}
          </Tags>
          {nextStep(item, now) === null ? null : (
            <Txt v="label" c="inkSoft">
              {nextStep(item, now)}
            </Txt>
          )}
        </Item>
      ))}
    </>
  );
}

function Grounds({ items }: { readonly items: readonly CaseGroundDto[] }) {
  const router = useRouter();
  const now = useServerNow();
  if (items.length === 0) {
    return <Empty icon="scales" title={t.courts.noGrounds} body={t.courts.noGroundsBody} />;
  }
  return (
    <Section title={t.courts.grounds}>
      <Card>
        {items.map((item, index) => (
          <Item
            key={`${item.claim}:${item.subjectId}`}
            testID={`ground-${item.claim}`}
            icon={COURT_ICON[item.court]}
            title={item.title}
            subtitle={[item.claimName, t.courts.against(item.against), when(item.at, now)].join(
              '، ',
            )}
            minor={item.askedMinor}
            currency={item.currency}
            onPress={() =>
              router.push({
                pathname: '/courts/file',
                params: {
                  claim: item.claim,
                  id: item.subjectId,
                  ...(item.companyId === null ? {} : { companyId: item.companyId }),
                },
              })
            }
            last={index === items.length - 1}
          />
        ))}
      </Card>
    </Section>
  );
}

function Reports({ items }: { readonly items: readonly ReportDto[] }) {
  const now = useServerNow();
  const [appeal, setAppeal] = useState<ReportDto | null>(null);
  if (items.length === 0) {
    return <Empty icon="shield" title={t.courts.noReports} body={t.courts.noReportsBody} />;
  }
  return (
    <>
      {items.map((item) => (
        <Item
          key={item.id}
          boxed
          testID={`report-${item.category}`}
          icon="shield"
          tone="gray"
          title={item.categoryName}
          subtitle={[t.courts.against(item.target), when(item.createdAt, now)].join('، ')}
        >
          <Tags>
            <Tag text={t.courts.reportStatus[item.status]} tone={REPORT_TONE[item.status]} />
            <Tag text={item.track === 'world' ? t.courts.world : t.courts.platform} tone="gray" />
          </Tags>
          <Txt v="label" c="inkSoft">
            {item.decision ?? item.note}
          </Txt>
          {item.canAppeal ? (
            <Button
              testID="appeal-report"
              kind="quiet"
              label={t.courts.appealReport}
              onPress={() => setAppeal(item)}
            />
          ) : null}
        </Item>
      ))}
      {appeal === null ? null : (
        <NoteSheet
          title={t.courts.appealReport}
          label={t.courts.details}
          min={10}
          onClose={() => setAppeal(null)}
          onSend={(act, note) =>
            act.run(
              `appeal-report:${appeal.id}`,
              () => api('appealReport', { params: { id: appeal.id }, body: { note } }),
              { touch: COURT_TOUCH, done: t.courts.reportAppealed, inline: true },
            )
          }
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({ body: { gap: space.lg, paddingTop: space.sm } });
