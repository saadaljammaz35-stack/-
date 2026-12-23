import type { CareersDto } from '@sumu/contracts';
import { space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { ApplicationItem, fieldIcon, JobHero, OpeningItem } from '../../../features/jobs.tsx';
import { useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { Field } from '../../../ui/Field.tsx';
import { Item } from '../../../ui/Item.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Card, NavRow, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Empty } from '../../../ui/States.tsx';
import { Txt } from '../../../ui/Txt.tsx';

type Tab = 'mine' | 'open' | 'sent';
const OPEN_STATES = new Set(['review', 'interview', 'offer']);

export default function Jobs() {
  const { tab: asked } = useLocalSearchParams<{ tab?: Tab }>();
  const [chosen, setTab] = useState<Tab | null>(asked ?? null);
  // طلب جارٍ يتغير بالوقت: نسأل عنه كل بضع ثوانٍ والشاشة مفتوحة، وغيره يكفيه التحديث بالإشارة.
  const query = useRead('careers', {}, { every: 15_000 });
  const data = query.data;
  const tab: Tab = chosen ?? (data === undefined || data.contracts.length > 0 ? 'mine' : 'open');
  const waiting = data?.applications.filter((item) => OPEN_STATES.has(item.status)).length ?? 0;
  return (
    <Screen
      testID="jobs"
      title={t.jobs.title}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>
        {(careers) => (
          <View style={styles.body}>
            <Segments<Tab>
              label={t.jobs.title}
              value={tab}
              onChange={setTab}
              options={[
                { value: 'mine', label: t.jobs.tabs.mine },
                { value: 'open', label: t.jobs.tabs.open },
                {
                  value: 'sent',
                  label: waiting === 0 ? t.jobs.tabs.sent : `${t.jobs.tabs.sent} (${waiting})`,
                },
              ]}
            />
            {tab === 'mine' ? (
              <Mine careers={careers} onBrowse={() => setTab('open')} />
            ) : tab === 'open' ? (
              <Openings careers={careers} />
            ) : (
              <Sent careers={careers} onBrowse={() => setTab('open')} />
            )}
          </View>
        )}
      </Load>
    </Screen>
  );
}

function Mine({
  careers,
  onBrowse,
}: {
  readonly careers: CareersDto;
  readonly onBrowse: () => void;
}) {
  const router = useRouter();
  const known = careers.experience.filter((field) => field.points > 0);
  return (
    <>
      {careers.contracts.length === 0 ? (
        <Empty
          icon="briefcase"
          title={t.jobs.none}
          body={t.jobs.noneBody}
          action={{ label: t.jobs.browse, onPress: onBrowse }}
        />
      ) : (
        careers.contracts.map((contract) => (
          <View key={contract.id} style={styles.job}>
            <JobHero contract={contract} />
            <Card>
              <NavRow
                testID="open-contract"
                icon="signature"
                title={t.jobs.openContract}
                onPress={() =>
                  router.push({ pathname: '/jobs/contract/[id]', params: { id: contract.id } })
                }
                last
              />
            </Card>
          </View>
        ))
      )}
      {known.length === 0 ? null : (
        <Section title={t.jobs.experience}>
          <Card>
            {known.map((field, index) => (
              <Item
                key={field.id}
                icon={fieldIcon(field.id)}
                title={field.name}
                value={t.jobs.experiencePoints(field.points)}
                last={index === known.length - 1}
              />
            ))}
          </Card>
          <Txt v="label" c="inkSoft">
            {t.jobs.experienceBody}
          </Txt>
        </Section>
      )}
    </>
  );
}

function Openings({ careers }: { readonly careers: CareersDto }) {
  const [text, setText] = useState('');
  const [field, setField] = useState('all');
  const [sort, setSort] = useState<'wage' | 'experience'>('wage');
  const { openings } = careers;
  const fields = useMemo(
    () => [...new Map(openings.map((item) => [item.field.id, item.field])).values()],
    [openings],
  );
  const shown = useMemo(() => {
    const wanted = text.trim();
    const need = (item: (typeof openings)[number]) =>
      item.missing.find((missing) => missing.type === 'experience')?.need ?? 0;
    return openings
      .filter(
        (item) =>
          (field === 'all' || item.field.id === field) &&
          (wanted === '' || item.title.includes(wanted) || item.employer.includes(wanted)),
      )
      .toSorted((a, b) =>
        sort === 'wage'
          ? Number(BigInt(b.dailyWageMinor) - BigInt(a.dailyWageMinor))
          : need(a) - need(b) || Number(BigInt(b.dailyWageMinor) - BigInt(a.dailyWageMinor)),
      );
  }, [openings, text, field, sort]);
  const groups = [
    { title: t.jobs.available, items: shown.filter((item) => item.eligible) },
    { title: t.jobs.locked, items: shown.filter((item) => !item.eligible) },
  ];
  return (
    <>
      <Field
        label={t.jobs.search}
        labelHidden
        placeholder={t.jobs.search}
        icon="search"
        value={text}
        onChangeText={setText}
        testID="job-search"
      />
      <Segments
        label={t.jobs.field}
        value={field}
        onChange={setField}
        options={[
          { value: 'all', label: t.jobs.allFields },
          ...fields.map((item) => ({ value: item.id, label: item.name })),
        ]}
      />
      <Segments
        label={t.jobs.sortWage}
        value={sort}
        onChange={setSort}
        options={[
          { value: 'wage', label: t.jobs.sortWage },
          { value: 'experience', label: t.jobs.sortExperience },
        ]}
      />
      {shown.length === 0 ? <Empty icon="search" title={t.jobs.noMatch} /> : null}
      {groups.map(({ title, items }, group) =>
        items.length === 0 ? null : (
          <Section key={title} title={title}>
            {group === 1 ? <Notice icon="lock" text={t.jobs.lockedHint} /> : null}
            <Card>
              {items.map((opening, index) => (
                <OpeningItem key={opening.id} opening={opening} last={index === items.length - 1} />
              ))}
            </Card>
          </Section>
        ),
      )}
    </>
  );
}

function Sent({
  careers,
  onBrowse,
}: {
  readonly careers: CareersDto;
  readonly onBrowse: () => void;
}) {
  const { applications } = careers;
  if (applications.length === 0) {
    return (
      <Empty
        icon="send"
        title={t.jobs.noApplications}
        body={t.jobs.noApplicationsBody}
        action={{ label: t.jobs.browse, onPress: onBrowse }}
      />
    );
  }
  return (
    <Card>
      {applications.map((application, index) => (
        <ApplicationItem
          key={application.id}
          application={application}
          last={index === applications.length - 1}
        />
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  job: { gap: 10 },
});
