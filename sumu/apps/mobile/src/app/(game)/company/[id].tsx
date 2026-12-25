import type { CompanyDetailsDto, PlayerCardDto } from '@sumu/contracts';
import { isSectorId, leastWageMinor, SECTORS } from '@sumu/economy';
import { colors, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { FlowBars, Ring } from '../../../features/charts.tsx';
import {
  COMPANY_TOUCH,
  CompanyStatus,
  HeroMoney,
  LogoPicker,
  PnlCard,
} from '../../../features/company.tsx';
import { MoneyField, useAmount } from '../../../features/MoneyField.tsx';
import { CompanyLogo } from '../../../features/pictures.tsx';
import { PlayerSearch } from '../../../features/PlayerSearch.tsx';
import { useAct } from '../../../features/useAct.ts';
import { allowanceOf } from '../../../features/work.tsx';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { bps, counted, dayLabel, hourOf, money, percent, when } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { leftUntil } from '../../../lib/time-left.ts';
import { t } from '../../../strings/index.ts';
import { ActionSheet } from '../../../ui/ActionSheet.tsx';
import { Button } from '../../../ui/Button.tsx';
import { Field } from '../../../ui/Field.tsx';
import { Hero, HeroText } from '../../../ui/Hero.tsx';
import { IconButton } from '../../../ui/IconButton.tsx';
import { Item } from '../../../ui/Item.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Options } from '../../../ui/Options.tsx';
import { Progress } from '../../../ui/Progress.tsx';
import { Card, Detail, NavRow, Section, ToggleRow } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Empty } from '../../../ui/States.tsx';
import { Stats } from '../../../ui/Stats.tsx';
import { Stepper } from '../../../ui/Stepper.tsx';
import { Tag, type TagTone } from '../../../ui/Tag.tsx';
import { Txt } from '../../../ui/Txt.tsx';

type Tab = 'overview' | 'branches' | 'team' | 'owners' | 'money';
const TABS: readonly Tab[] = ['overview', 'branches', 'team', 'owners', 'money'];
type Kind = 'dividend' | 'raise' | 'close' | 'merge' | 'ceo';
type Open = 'identity' | 'inject' | 'job' | 'role' | 'decide' | 'shares' | 'licence' | null;

interface PartProps {
  readonly data: CompanyDetailsDto;
  readonly open: (sheet: Open) => void;
}
const may = (data: CompanyDetailsDto, need: CompanyDetailsDto['permissions'][number]) =>
  data.permissions.includes(need);
const minor = (data: CompanyDetailsDto) => (value: string) => money(value, data.company.currency);

/** لوحة الشركة: وضعها اليوم وفروعها وناسها وملاكها ومالها. */
export default function Company() {
  const { id, tab: asked } = useLocalSearchParams<{ id: string; tab?: Tab }>();
  const query = useRead('company', { params: { id } }, { every: 60_000 });
  const [tab, setTab] = useState<Tab>(asked ?? 'overview');
  const [sheet, setSheet] = useState<Open>(null);
  const [holding, setHolding] = useState<Holding | null>(null);
  const data = query.data;
  const close = () => setSheet(null);
  return (
    <Screen
      testID="company"
      title={data?.company.name ?? t.company.title}
      fallback="/company"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
      action={
        data !== undefined && may(data, 'own') && data.company.status !== 'draft' ? (
          <IconButton icon="edit" label={t.company.identity} onPress={() => setSheet('identity')} />
        ) : undefined
      }
    >
      <Load query={query}>
        {(details) => (
          <View style={styles.body}>
            <Head data={details} />
            {details.company.status === 'draft' ? (
              <Draft data={details} />
            ) : (
              <>
                <Trouble data={details} />
                <Segments<Tab>
                  label={details.company.name}
                  value={tab}
                  onChange={setTab}
                  options={TABS.map((value) => ({ value, label: t.company.tabs[value] }))}
                />
                {tab === 'overview' ? <Overview data={details} open={setSheet} /> : null}
                {tab === 'branches' ? <Branches data={details} open={setSheet} /> : null}
                {tab === 'team' ? <Team data={details} open={setSheet} /> : null}
                {tab === 'owners' ? (
                  <Owners data={details} open={setSheet} onHolding={setHolding} />
                ) : null}
                {tab === 'money' ? <Finances data={details} open={setSheet} /> : null}
              </>
            )}
            {sheet === 'identity' ? <IdentitySheet data={details} onClose={close} /> : null}
            {sheet === 'inject' ? <InjectSheet data={details} onClose={close} /> : null}
            {sheet === 'job' ? <JobSheet data={details} onClose={close} /> : null}
            {sheet === 'role' ? <RoleSheet data={details} onClose={close} /> : null}
            {sheet === 'decide' ? <DecideSheet data={details} onClose={close} /> : null}
            {sheet === 'licence' ? <LicenceSheet data={details} onClose={close} /> : null}
            {sheet === 'shares' ? (
              <SharesSheet
                share={{
                  company: details.company,
                  sharePpm: details.sharePpm,
                  valueMinor: (
                    (BigInt(details.equityMinor) * BigInt(details.sharePpm)) /
                    1_000_000n
                  ).toString(),
                  lots: details.lots,
                }}
                onClose={close}
              />
            ) : null}
            {holding === null ? null : (
              <SharesSheet
                share={holding}
                sellerId={details.company.id}
                onClose={() => setHolding(null)}
              />
            )}
          </View>
        )}
      </Load>
    </Screen>
  );
}

function Head({ data }: { readonly data: CompanyDetailsDto }) {
  const { company } = data;
  return (
    <View style={styles.head}>
      <CompanyLogo logo={company.logo} colour={company.colour} size={58} />
      <View style={styles.grow}>
        <Txt w="bold" c="inkStrong">
          {`${company.sectorName}، ${company.cityName}`}
        </Txt>
        <Txt v="label" c="inkSoft">
          {data.sharePpm === 0
            ? t.company.forms[company.form]
            : t.company.yourShare(percent(data.sharePpm, 2))}
        </Txt>
      </View>
      <CompanyStatus status={company.status} />
    </View>
  );
}

function Trouble({ data }: { readonly data: CompanyDetailsDto }) {
  const now = useServerNow();
  const { trouble } = data;
  if (trouble === null) return null;
  const words = t.company.trouble;
  return (
    <Notice
      testID="company-trouble"
      tone="danger"
      title={words.title}
      text={[
        trouble.stage === 'grace' && trouble.graceUntil !== null
          ? words.grace(when(trouble.graceUntil, now))
          : trouble.stage === 'covered'
            ? words.covered
            : words.restructuring,
        words.bankruptcy(when(trouble.bankruptcyAt, now)),
      ].join(' ')}
    />
  );
}

/* ---------- التأسيس ---------- */

function Draft({ data }: { readonly data: CompanyDetailsDto }) {
  const router = useRouter();
  const act = useAct();
  const show = minor(data);
  return (
    <Section title={t.company.waitingSign}>
      <Card>
        {data.partners.map((partner, index) => (
          <Item
            key={partner.name}
            icon="person"
            title={partner.name}
            subtitle={t.company.inviteTerms(
              percent(partner.sharePpm, 2),
              show(partner.contributionMinor),
            )}
            trailing={
              <Tag
                text={t.company.partnerStatus[partner.status]}
                tone={partner.status === 'signed' ? 'mint' : 'gold'}
              />
            }
            last={index === data.partners.length - 1}
          />
        ))}
      </Card>
      {may(data, 'own') ? (
        <Button
          kind="secondary"
          label={t.company.cancelDraft}
          busy={act.busy !== null}
          onPress={() =>
            void act
              .run(
                `draft:${data.company.id}`,
                () => api('cancelDraft', { params: { id: data.company.id } }),
                { touch: COMPANY_TOUCH, done: t.company.draftCancelled },
              )
              .then((done) => (done === undefined ? undefined : router.replace('/company')))
          }
        />
      ) : null}
    </Section>
  );
}

/* ---------- النظرة ---------- */

function Overview({ data, open }: PartProps) {
  const router = useRouter();
  const act = useAct();
  const now = useServerNow();
  const show = minor(data);
  const { currency } = data.company;
  const short = BigInt(data.nextDuesMinor) > BigInt(data.cashMinor);
  return (
    <>
      <Hero label={t.company.cash}>
        <HeroMoney
          testID="company-cash"
          minor={data.cashMinor}
          currency={currency}
          label={t.company.cash}
        />
        {data.heldMinor === '0' ? null : (
          <HeroText>{t.company.held(show(data.heldMinor))}</HeroText>
        )}
      </Hero>
      <Stats
        items={[
          { label: t.company.todaySales, minor: data.today.salesMinor, currency },
          { label: t.company.today, minor: data.today.netMinor, currency },
          {
            label: t.company.dues,
            minor: data.nextDuesMinor,
            currency,
            ...(short ? { hint: t.company.duesShort } : {}),
          },
          { label: t.company.equity, minor: data.equityMinor, currency },
        ]}
      />
      {data.claims.length === 0 ? null : (
        <Section title={t.company.claims}>
          <Card>
            {data.claims.map((claim, index) => (
              <Detail
                key={claim.id}
                label={`${t.company.claimKinds[claim.kind]}، ${claim.subject}`}
                value={show(claim.leftMinor)}
                last={index === data.claims.length - 1}
              />
            ))}
          </Card>
          {may(data, 'money') ? (
            <Button
              testID="pay-claims"
              label={t.company.pay}
              busy={act.busy !== null}
              disabled={data.cashMinor === '0'}
              onPress={() =>
                void act.run(
                  `claims:${data.company.id}:${data.cashMinor}`,
                  (options) => api('payClaims', { params: { id: data.company.id } }, options),
                  {
                    touch: COMPANY_TOUCH,
                    done: ({ paidMinor }) => t.company.paid(show(paidMinor)),
                  },
                )
              }
            />
          ) : null}
        </Section>
      )}
      {data.branches.length === 0 && data.company.form !== 'holding' ? (
        <Empty
          icon="store"
          title={t.company.noBranches}
          body={t.company.noBranchesBody}
          {...(may(data, 'manage')
            ? {
                action: {
                  label: t.company.openBranch,
                  onPress: () =>
                    router.push({
                      pathname: '/company/branch/new',
                      params: { company: data.company.id },
                    }),
                },
              }
            : {})}
        />
      ) : null}
      <Section title={t.company.week}>
        <Card>
          <View style={styles.chart}>
            <FlowBars
              buckets={data.days.map((day) => ({
                startsAt: day.day,
                label: dayLabel(day.day, now),
                inMinor: day.salesMinor,
                outMinor: day.costMinor,
              }))}
              currency={currency}
              hidden={false}
              names={{ in: t.company.sales, out: t.company.costs }}
            />
          </View>
        </Card>
        {data.explain === null ? null : (
          <Notice tone="info" title={t.company.explainTitle} text={data.explain} />
        )}
      </Section>
      {may(data, 'view') && data.company.status !== 'draft' ? (
        <Card>
          <NavRow
            testID="open-treasury"
            icon="wallet"
            title={t.treasury.row}
            subtitle={t.treasury.rowHint}
            onPress={() =>
              router.push({ pathname: '/company/treasury', params: { id: data.company.id } })
            }
            last
          />
        </Card>
      ) : null}
      {may(data, 'own') && data.sharePpm === 1_000_000 ? (
        <Card>
          <NavRow
            testID="inject"
            icon="arrowIn"
            title={t.company.inject}
            subtitle={t.company.injectHint}
            onPress={() => open('inject')}
            last
          />
        </Card>
      ) : null}
    </>
  );
}

function InjectSheet({ data, onClose }: SheetProps) {
  const act = useAct();
  const amount = useAmount(data.company.currency);
  const send = async () => {
    if (amount.minor === null) return;
    const body = { amountMinor: amount.minor.toString() };
    const done = await act.run(
      `inject:${data.company.id}:${body.amountMinor}`,
      (options) => api('injectCapital', { params: { id: data.company.id }, body }, options),
      { touch: COMPANY_TOUCH, done: t.company.injected, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      title={t.company.inject}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.company.inject,
        disabled: amount.minor === null,
        onPress: () => void send(),
      }}
    >
      <MoneyField
        testID="inject-amount"
        label={t.company.amount}
        input={amount}
        hint={t.company.injectHint}
      />
    </ActionSheet>
  );
}

interface SheetProps {
  readonly data: CompanyDetailsDto;
  readonly onClose: () => void;
}

/* ---------- الفروع ---------- */

const BRANCH_TONE: Readonly<Record<CompanyDetailsDto['branches'][number]['status'], TagTone>> = {
  preparing: 'gold',
  open: 'mint',
  paused: 'gray',
  closed: 'gray',
};

function Branches({ data }: PartProps) {
  const router = useRouter();
  const now = useServerNow();
  const { management } = data;
  return (
    <>
      {data.branches.length === 0 ? (
        <Empty icon="store" title={t.company.noBranches} body={t.company.noBranchesBody} />
      ) : (
        <Card>
          {data.branches.map((branch, index) => (
            <Item
              key={branch.id}
              testID="branch-row"
              icon="store"
              title={branch.name}
              subtitle={
                branch.status === 'preparing'
                  ? t.branch.preparing(leftUntil(branch.opensAt, now))
                  : (branch.alert ?? `${branch.districtName}، ${t.branch.level(branch.level)}`)
              }
              minor={branch.todaySalesMinor}
              currency={data.company.currency}
              note={t.branch.todaySales}
              {...(branch.status === 'open'
                ? {}
                : {
                    trailing: (
                      <Tag
                        text={t.branch.status[branch.status]}
                        tone={BRANCH_TONE[branch.status]}
                      />
                    ),
                  })}
              onPress={() =>
                router.push({ pathname: '/company/branch/[id]', params: { id: branch.id } })
              }
              last={index === data.branches.length - 1}
            />
          ))}
        </Card>
      )}
      {data.branches.length === 0 ? null : (
        <View style={styles.tight}>
          <Txt v="label" c="inkSoft">
            {t.company.management(
              counted(management.branches, t.company.branchCount),
              counted(management.capacity, t.company.branchCount),
            )}
          </Txt>
          <Progress
            value={Math.min(1, management.branches / Math.max(1, management.capacity))}
            label={t.company.branches}
            color={management.factorPpm < 1_000_000 ? colors.warning : undefined}
          />
          {management.factorPpm >= 1_000_000 ? null : (
            <Txt v="label" style={{ color: colors.warning }}>
              {t.company.managementLow(percent(management.factorPpm))}
            </Txt>
          )}
        </View>
      )}
      {may(data, 'manage') &&
      data.company.status === 'active' &&
      data.company.form !== 'holding' ? (
        <Button
          testID="open-branch"
          label={t.company.openBranch}
          onPress={() =>
            router.push({ pathname: '/company/branch/new', params: { company: data.company.id } })
          }
        />
      ) : null}
    </>
  );
}

/* ---------- الفريق ---------- */

function Team({ data, open }: PartProps) {
  const router = useRouter();
  const act = useAct();
  const show = minor(data);
  const [mandate, setMandate] = useState<CompanyDetailsDto['roles'][number] | null>(null);
  const people = may(data, 'people');
  const manages = may(data, 'manage');
  return (
    <>
      {manages && data.company.status === 'active' ? <Waiting id={data.company.id} /> : null}
      <Section title={t.company.team}>
        {data.employees.length === 0 ? (
          <Empty icon="users" title={t.company.noTeam} body={t.company.noTeamBody} />
        ) : (
          <Card>
            {data.employees.map((person, index) => (
              <Item
                key={person.contractId}
                testID="employee"
                icon="person"
                title={person.player.displayName}
                subtitle={[
                  person.title,
                  person.branch,
                  person.today === 'present' ? null : t.work.dayStatus[person.today],
                ]
                  .filter((part) => part !== null)
                  .join('، ')}
                minor={person.dailyWageMinor}
                currency={data.company.currency}
                note={t.company.productivity(percent(person.productivityPpm))}
                {...(manages
                  ? {
                      onPress: () =>
                        router.push({
                          pathname: '/company/employee/[id]',
                          params: { id: person.contractId },
                        }),
                    }
                  : {})}
                last={index === data.employees.length - 1}
              />
            ))}
          </Card>
        )}
      </Section>
      {data.jobs.length === 0 ? null : (
        <Section title={t.company.openings}>
          <Card>
            {data.jobs.map((job, index) => (
              <Item
                key={job.id}
                icon="briefcase"
                tone="gold"
                title={job.title}
                subtitle={`${t.company.seats(job.filled, job.seats)}، ${hourOf(job.shift[0])} - ${hourOf(job.shift[1])}`}
                minor={job.dailyWageMinor}
                currency={data.company.currency}
                {...(people
                  ? {
                      trailing: (
                        <IconButton
                          icon="close"
                          label={t.company.closeJob}
                          onPress={() =>
                            void act.run(
                              `job-close:${job.id}`,
                              () => api('closeJob', { params: { id: job.id } }),
                              { touch: COMPANY_TOUCH, done: t.company.jobClosed },
                            )
                          }
                        />
                      ),
                    }
                  : {})}
                last={index === data.jobs.length - 1}
              />
            ))}
          </Card>
        </Section>
      )}
      {people && data.branches.length > 0 && data.company.status === 'active' ? (
        <Button testID="post-job" label={t.company.postJob} onPress={() => open('job')} />
      ) : null}
      {may(data, 'own') || data.roles.length > 0 ? (
        <Section title={t.company.delegation}>
          {data.roles.length === 0 ? (
            <Txt c="inkSoft">{t.company.noRoles}</Txt>
          ) : (
            <Card>
              {data.roles.map((item, index) => (
                <Item
                  key={item.player.publicNo}
                  icon="key"
                  title={item.player.displayName}
                  subtitle={[
                    t.company.roles[item.role],
                    item.branch,
                    item.mandateMinor === null
                      ? null
                      : t.treasury.mandateValue(show(item.mandateMinor)),
                  ]
                    .filter((part) => part !== null)
                    .join('، ')}
                  {...(may(data, 'own') && item.mandateMinor !== null
                    ? { onPress: () => setMandate(item) }
                    : {})}
                  {...(may(data, 'own')
                    ? {
                        trailing: (
                          <IconButton
                            icon="close"
                            label={t.company.takeRole}
                            onPress={() =>
                              void act.run(
                                `role:${item.player.publicNo}`,
                                () =>
                                  api('setRole', {
                                    params: { id: data.company.id },
                                    body: { publicNo: item.player.publicNo, role: null },
                                  }),
                                { touch: COMPANY_TOUCH, done: t.company.roleTaken },
                              )
                            }
                          />
                        ),
                      }
                    : {})}
                  last={index === data.roles.length - 1}
                />
              ))}
            </Card>
          )}
          {mandate === null ? null : (
            <MandateSheet data={data} item={mandate} onClose={() => setMandate(null)} />
          )}
          {may(data, 'own') ? (
            <Button
              kind="secondary"
              testID="give-role"
              label={t.company.giveRole}
              onPress={() => open('role')}
            />
          ) : null}
        </Section>
      ) : null}
    </>
  );
}

/** باب الموارد البشرية، ومعه عدد اللي ينتظر قراراً. */
function Waiting({ id }: { readonly id: string }) {
  const router = useRouter();
  const query = useRead('companyPeople', { params: { id } });
  const count = (query.data?.applicants.length ?? 0) + (query.data?.leaves.length ?? 0);
  return (
    <Card tone={count === 0 ? 'plain' : 'mint'}>
      <NavRow
        testID="open-people"
        icon="users"
        title={t.staff.row}
        subtitle={count === 0 ? t.staff.rowHint : t.staff.waiting(count)}
        onPress={() => router.push({ pathname: '/company/people', params: { id } })}
        last
      />
    </Card>
  );
}

const JOB_KINDS = ['full', 'part', 'flexible', 'remote'] as const;

function JobSheet({ data, onClose }: SheetProps) {
  const act = useAct();
  const [title, setTitle] = useState('');
  const [branch, setBranch] = useState(data.branches[0]?.id ?? '');
  const [seats, setSeats] = useState(1);
  const [from, setFrom] = useState(9);
  const [to, setTo] = useState(17);
  const [kind, setKind] = useState<(typeof JOB_KINDS)[number]>('full');
  const [extras, setExtras] = useState(false);
  const [commission, setCommission] = useState(0);
  const { currency, sector } = data.company;
  const wage = useAmount(currency);
  const housing = useAmount(currency);
  const transport = useAmount(currency);
  const home = allowanceOf(housing);
  const ride = allowanceOf(transport);
  const city = data.branches.find(({ id }) => id === branch)?.cityId;
  const least =
    city === undefined || !isSectorId(sector) ? 0n : leastWageMinor(SECTORS[sector].field, city);
  const leastText = t.staff.leastWage(money(least.toString(), currency));
  const low = wage.minor !== null && wage.minor < least;
  const wide =
    extras && wage.minor !== null && home !== null && ride !== null && home + ride > wage.minor;
  const publish = async () => {
    if (wage.minor === null) return;
    const body = {
      title: title.trim(),
      branchId: branch,
      dailyWageMinor: wage.minor.toString(),
      seats,
      shift: [from, to] as [number, number],
      kind,
      ...(extras
        ? {
            housingMinor: String(home ?? 0n),
            transportMinor: String(ride ?? 0n),
            commissionBps: commission,
          }
        : {}),
    };
    const done = await act.run(
      `job:${JSON.stringify(body)}`,
      () => api('postJob', { params: { id: data.company.id }, body }),
      { touch: COMPANY_TOUCH, done: t.company.jobPosted, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="job-sheet"
      title={t.company.postJob}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.company.postJob,
        disabled:
          title.trim().length < 2 ||
          wage.minor === null ||
          low ||
          wide ||
          (extras && (home === null || ride === null)) ||
          to - from < 4 ||
          to - from > 12,
        onPress: () => void publish(),
      }}
    >
      <Field
        testID="job-title"
        label={t.company.jobTitle}
        value={title}
        onChangeText={setTitle}
        maxLength={30}
      />
      {data.branches.length < 2 ? null : (
        <Segments
          label={t.company.jobBranch}
          value={branch}
          onChange={setBranch}
          options={data.branches.map(({ id, name }) => ({ value: id, label: name }))}
        />
      )}
      <MoneyField
        testID="job-wage"
        label={t.company.jobWage}
        input={wage}
        hint={leastText}
        problem={low ? leastText : null}
      />
      <Stepper label={t.company.jobSeats} value={seats} max={50} onChange={setSeats} />
      <Stepper
        label={`${t.company.jobShift} ${t.company.jobFrom}`}
        value={from}
        min={0}
        max={20}
        format={hourOf}
        onChange={setFrom}
      />
      <Stepper
        label={`${t.company.jobShift} ${t.company.jobTo}`}
        value={to}
        min={4}
        max={24}
        format={hourOf}
        onChange={setTo}
      />
      <Segments
        label={t.staff.kind}
        value={kind}
        onChange={setKind}
        options={JOB_KINDS.map((value) => ({ value, label: t.jobs.kinds[value] }))}
      />
      <Txt v="label" c="inkSoft">
        {t.staff.kindHint[kind]}
      </Txt>
      <ToggleRow
        testID="job-extras"
        title={t.staff.extrasToggle}
        subtitle={t.staff.extrasHint}
        value={extras}
        onChange={setExtras}
        last
      />
      {extras ? (
        <>
          <MoneyField testID="job-housing" label={t.work.housing} input={housing} />
          <MoneyField
            testID="job-transport"
            label={t.work.transport}
            input={transport}
            problem={wide ? t.staff.allowanceTop : null}
          />
          <Stepper
            testID="job-commission"
            label={t.staff.commission}
            value={commission}
            min={0}
            max={500}
            step={50}
            format={bps}
            onChange={setCommission}
          />
        </>
      ) : null}
      <Txt v="label" c="inkSoft">
        {t.company.jobHint}
      </Txt>
    </ActionSheet>
  );
}

const ROLES = ['ceo', 'accountant', 'branch_manager', 'auditor'] as const;

/** حد المسؤول اليومي في تحويلات الخزينة، ومنفصل عن حساباته هو. */
function MandateSheet({
  data,
  item,
  onClose,
}: SheetProps & { readonly item: CompanyDetailsDto['roles'][number] }) {
  const act = useAct();
  const { currency } = data.company;
  const current = item.mandateMinor === null ? null : BigInt(item.mandateMinor);
  const amount = useAmount(currency, current);
  // الصفر له معنى هنا: يمنعه من التحويل. الحقل العادي يعتبره ناقصاً.
  const zero = /^[0٠.,٫٬]+$/.test(amount.text.trim());
  const value = zero ? 0n : amount.minor;
  const save = async () => {
    if (value === null) return;
    const done = await act.run(
      `mandate:${data.company.id}:${item.player.publicNo}:${value}`,
      () =>
        api('setMandate', {
          params: { id: data.company.id },
          body: { publicNo: item.player.publicNo, dailyLimitMinor: value.toString() },
        }),
      { touch: COMPANY_TOUCH, done: t.treasury.mandateSaved, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="mandate-sheet"
      title={t.treasury.mandateTitle(item.player.displayName)}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.treasury.mandateSave,
        disabled: value === null || value === current,
        onPress: () => void save(),
      }}
    >
      <MoneyField
        testID="mandate"
        label={t.treasury.mandate}
        hint={t.treasury.mandateHint}
        input={amount}
      />
    </ActionSheet>
  );
}

function RoleSheet({ data, onClose }: SheetProps) {
  const act = useAct();
  const [player, setPlayer] = useState<PlayerCardDto | null>(null);
  const [role, setRole] = useState<(typeof ROLES)[number]>('accountant');
  const [branch, setBranch] = useState(data.branches[0]?.id);
  const give = async () => {
    if (player === null) return;
    const body = {
      publicNo: player.publicNo,
      role,
      ...(role === 'branch_manager' && branch !== undefined ? { branchId: branch } : {}),
    };
    const done = await act.run(
      `role:${JSON.stringify(body)}`,
      () => api('setRole', { params: { id: data.company.id }, body }),
      { touch: COMPANY_TOUCH, done: t.company.roleGiven, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="role-sheet"
      title={t.company.giveRole}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      {...(player === null
        ? {}
        : { action: { label: t.company.giveRole, onPress: () => void give() } })}
    >
      {player === null ? (
        <PlayerSearch autoFocus onPick={setPlayer} />
      ) : (
        <>
          <Item icon="person" title={player.displayName} subtitle={player.cityName} last />
          <Options
            label={t.company.giveRole}
            testID="role"
            value={role}
            onChange={setRole}
            options={ROLES.map((value) => ({
              value,
              label: t.company.roles[value],
              hint: t.company.roleHints[value],
              disabled: value === 'branch_manager' && data.branches.length === 0,
            }))}
          />
          {role === 'branch_manager' && data.branches.length > 1 ? (
            <Segments
              label={t.company.jobBranch}
              value={branch ?? ''}
              onChange={setBranch}
              options={data.branches.map(({ id, name }) => ({ value: id, label: name }))}
            />
          ) : null}
        </>
      )}
    </ActionSheet>
  );
}

/* ---------- الملاك ---------- */

const VOTE_TONE: Readonly<Record<CompanyDetailsDto['proposals'][number]['status'], TagTone>> = {
  open: 'gold',
  done: 'mint',
  rejected: 'red',
  failed: 'red',
  cancelled: 'gray',
};

type Holding = CompanyDetailsDto['holdings'][number];

function Owners({
  data,
  open,
  onHolding,
}: PartProps & { readonly onHolding: (holding: Holding) => void }) {
  const router = useRouter();
  const act = useAct();
  const now = useServerNow();
  const { currency } = data.company;
  const owner = may(data, 'own');
  const { stock } = data;
  return (
    <>
      {stock === null ? (
        owner && data.company.status === 'active' ? (
          <Card>
            <NavRow
              testID="open-ipo"
              icon="chart"
              title={t.ipo.row}
              subtitle={t.ipo.rowHint}
              onPress={() =>
                router.push({ pathname: '/company/ipo', params: { id: data.company.id } })
              }
              last
            />
          </Card>
        ) : null
      ) : (
        <Card tone="mint">
          <NavRow
            testID="open-stock"
            icon="chart"
            title={`${t.ipo.listed} (${stock.code})`}
            subtitle={stock.status === 'offering' ? t.stocks.status.offering : t.ipo.listedHint}
            onPress={() => router.push({ pathname: '/stocks/[id]', params: { id: stock.id } })}
            last
          />
        </Card>
      )}
      <Section title={t.company.holders}>
        <Card>
          <View style={styles.chart}>
            <Ring
              label={t.company.holders}
              currency={currency}
              hidden={false}
              slices={data.holders.map((holder) => ({
                id: holder.publicNo,
                label: holder.name,
                minor: String(holder.sharePpm),
              }))}
              values={false}
            />
          </View>
          {data.holders.map((holder, index) => (
            <Detail
              key={holder.publicNo}
              label={`${holder.name}، ${percent(holder.sharePpm, 2)}`}
              value={money(holder.valueMinor, currency)}
              last={index === data.holders.length - 1}
            />
          ))}
        </Card>
      </Section>
      {data.proposals.length === 0 ? null : (
        <Section title={t.company.decisions}>
          {data.proposals.map((proposal) => (
            <Card key={proposal.id} testID="proposal">
              <Item
                icon="scales"
                title={proposal.title}
                subtitle={
                  proposal.status === 'open'
                    ? t.market.endsIn(leftUntil(proposal.closesAt, now))
                    : (proposal.result ?? undefined)
                }
                trailing={
                  <Tag
                    text={t.company.proposalStatus[proposal.status]}
                    tone={VOTE_TONE[proposal.status]}
                  />
                }
              />
              {proposal.effects.map((effect) => (
                <Detail key={effect.name + effect.text} label={effect.name} value={effect.text} />
              ))}
              <Detail
                label={t.company.decisions}
                value={t.company.votes(percent(proposal.approvePpm), percent(proposal.rejectPpm))}
                last
              />
              {proposal.status === 'open' && proposal.myVote === null && data.sharePpm > 0 ? (
                <View style={styles.votes}>
                  {([true, false] as const).map((approve) => (
                    <View key={String(approve)} style={styles.grow}>
                      <Button
                        testID={approve ? 'vote-yes' : 'vote-no'}
                        kind={approve ? 'primary' : 'secondary'}
                        label={approve ? t.company.approve : t.company.oppose}
                        busy={act.busy === `vote:${proposal.id}:${approve}`}
                        disabled={act.busy !== null}
                        onPress={() =>
                          void act.run(
                            `vote:${proposal.id}:${approve}`,
                            () => api('vote', { params: { id: proposal.id }, body: { approve } }),
                            { touch: COMPANY_TOUCH, done: t.company.voted },
                          )
                        }
                      />
                    </View>
                  ))}
                </View>
              ) : null}
            </Card>
          ))}
        </Section>
      )}
      {data.holdings.length === 0 ? null : (
        <Section title={t.company.holdings}>
          <Card>
            {data.holdings.map((holding, index) => (
              <Item
                key={holding.company.id}
                testID="holding"
                leading={
                  <CompanyLogo
                    logo={holding.company.logo}
                    colour={holding.company.colour}
                    size={42}
                  />
                }
                title={holding.company.name}
                subtitle={t.company.holdingShare(percent(holding.sharePpm, 2))}
                minor={holding.valueMinor}
                currency={holding.company.currency}
                onPress={() => onHolding(holding)}
                last={index === data.holdings.length - 1}
              />
            ))}
          </Card>
        </Section>
      )}
      {data.sharePpm === 0 && !owner ? null : (
        <Card>
          {owner ? (
            <NavRow
              testID="decide"
              icon="scales"
              title={t.company.decide}
              subtitle={(['dividend', 'raise', 'ceo', 'merge', 'close'] as const)
                .map((kind) => t.company.proposals[kind])
                .slice(0, 3)
                .join('، ')}
              onPress={() => open('decide')}
              last={data.sharePpm === 0}
            />
          ) : null}
          {data.sharePpm === 0 ? null : (
            <NavRow
              testID="sell-shares"
              icon="tag"
              title={t.company.sellShare}
              subtitle={t.company.sellShareHint}
              onPress={() => open('shares')}
              last
            />
          )}
        </Card>
      )}
      <Card>
        <Detail label={t.company.register} value={data.company.publicNo} latin />
        <Detail
          label={t.company.formLabel}
          value={t.company.forms[data.company.form]}
          last={data.bio === ''}
        />
        {data.bio === '' ? null : <Detail label={t.company.bio} value={data.bio} last />}
      </Card>
    </>
  );
}

function SharesSheet({
  share: { company, sharePpm, valueMinor, lots: owned },
  sellerId,
  onClose,
}: {
  readonly share: Holding;
  /** الشركة البائعة إذا كانت الحصة مملوكة لشركة مو للاعب نفسه. */
  readonly sellerId?: string;
  readonly onClose: () => void;
}) {
  const router = useRouter();
  const most = Math.max(1, Math.floor(sharePpm / 10_000));
  const [share, setShare] = useState(Math.min(10, most));
  const [ready, setReady] = useState(false);
  // وحدة البيع جزء من عشرة آلاف من الشركة، والسعر المكتوب للحصة كاملة.
  const lots = Math.min(owned.free, Math.max(1, Math.round((owned.total * share) / 100)));
  const held = Math.max(1, Math.round((owned.total * sharePpm) / 1_000_000));
  const value = (BigInt(valueMinor) * BigInt(lots)) / BigInt(held);
  const price = useAmount(company.currency);
  const act = useAct();
  const publish = async () => {
    if (price.minor === null) return;
    const unit = price.minor / BigInt(lots);
    const body = {
      kind: 'shares' as const,
      assetId: company.id,
      quantity: lots,
      unitMinor: (unit < 1n ? 1n : unit).toString(),
      negotiable: true,
      detail: '',
      ...(sellerId === undefined ? {} : { companyId: sellerId }),
    };
    const done = await act.run(
      `shares:${JSON.stringify(body)}`,
      (options) => api('createListing', { body }, options),
      { touch: COMPANY_TOUCH, done: t.market.published, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="shares-sheet"
      title={t.company.sellShare}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={
        ready
          ? {
              label: t.market.publish,
              disabled: price.minor === null,
              onPress: () => void publish(),
            }
          : {
              label: t.common.next,
              disabled: owned.free === 0,
              onPress: () => {
                price.put(value < 100n ? 100n : value);
                setReady(true);
              },
            }
      }
      {...(sellerId === undefined
        ? {}
        : {
            secondary: {
              label: t.company.holdingOpen,
              onPress: () => {
                onClose();
                router.push({ pathname: '/company/[id]', params: { id: company.id } });
              },
            },
          })}
    >
      <Stepper
        testID="share-part"
        label={t.company.sharePart}
        value={share}
        max={most}
        step={share % 5 === 0 ? 5 : 1}
        format={(next) => percent(next * 10_000)}
        onChange={(next) => {
          setShare(next);
          setReady(false);
        }}
      />
      <Txt v="label" c="inkSoft">
        {t.company.shareValue(money(value.toString(), company.currency))}
      </Txt>
      {ready ? (
        <MoneyField testID="share-price" label={t.company.sharePrice} input={price} />
      ) : null}
    </ActionSheet>
  );
}

const KINDS: readonly Kind[] = ['dividend', 'raise', 'ceo', 'merge', 'close'];

function DecideSheet({ data, onClose }: SheetProps) {
  const act = useAct();
  const [kind, setKind] = useState<Kind>('dividend');
  const amount = useAmount(data.company.currency);
  const [player, setPlayer] = useState<PlayerCardDto | null>(null);
  // الاندماج متاح للشركة المملوكة كاملة لشركة وحدة.
  const [holder] = data.holders;
  const parentId = data.holders.length === 1 ? (holder?.companyId ?? null) : null;
  const body =
    kind === 'dividend' || kind === 'raise'
      ? amount.minor === null
        ? null
        : { kind, amountMinor: amount.minor.toString() }
      : kind === 'merge'
        ? parentId === null
          ? null
          : { kind, intoId: parentId }
        : kind === 'ceo'
          ? { kind, publicNo: player?.publicNo ?? null }
          : { kind };
  const send = async () => {
    if (body === null) return;
    const done = await act.run(
      `propose:${data.company.id}:${JSON.stringify(body)}`,
      (options) => api('propose', { params: { id: data.company.id }, body }, options),
      {
        touch: COMPANY_TOUCH,
        done: ({ status }) => (status === 'open' ? t.company.proposed : t.company.executed),
        inline: true,
      },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="decide-sheet"
      title={t.company.decide}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.company.propose,
        disabled: body === null || (kind === 'ceo' && player === null),
        danger: kind === 'close',
        onPress: () => void send(),
      }}
    >
      <Options
        label={t.company.decide}
        testID="decision"
        value={kind}
        onChange={(next) => {
          setKind(next);
          act.clear();
        }}
        options={KINDS.filter((value) => value !== 'merge' || parentId !== null).map((value) => ({
          value,
          label: t.company.proposals[value],
          hint: t.company.proposalHints[value],
        }))}
      />
      {kind === 'dividend' || kind === 'raise' ? (
        <MoneyField
          testID="decision-amount"
          label={t.company.amount}
          input={amount}
          hint={`${t.company.cash} ${money(data.cashMinor, data.company.currency)}`}
        />
      ) : null}
      {kind === 'ceo' ? (
        player === null ? (
          <PlayerSearch onPick={setPlayer} />
        ) : (
          <Item
            boxed
            icon="person"
            title={player.displayName}
            subtitle={player.cityName}
            trailing={
              <IconButton icon="close" label={t.common.remove} onPress={() => setPlayer(null)} />
            }
          />
        )
      ) : null}
      {kind === 'merge' && holder !== undefined ? (
        <Item boxed icon="building" title={holder.name} subtitle={holder.publicNo} />
      ) : null}
    </ActionSheet>
  );
}

/* ---------- المال ---------- */

function Finances({ data, open }: PartProps) {
  const router = useRouter();
  const act = useAct();
  const [period, setPeriod] = useState<'today' | 'week'>('today');
  const { currency } = data.company;
  const show = minor(data);
  const own = may(data, 'manage');
  return (
    <>
      <Segments
        label={t.company.period}
        value={period}
        onChange={setPeriod}
        options={[
          { value: 'today', label: t.company.todayTab },
          { value: 'week', label: t.company.weekTab },
        ]}
      />
      <PnlCard pnl={data[period]} currency={currency} />
      <Section title={t.company.assets}>
        <Card>
          <Detail label={t.company.assetNames.cash} value={show(data.cashMinor)} />
          <Detail label={t.company.assetNames.stock} value={show(data.assets.stockMinor)} />
          <Detail label={t.company.assetNames.property} value={show(data.assets.propertyMinor)} />
          <Detail label={t.company.assetNames.equipment} value={show(data.assets.equipmentMinor)} />
          {data.assets.vehiclesMinor === '0' ? null : (
            <Detail label={t.company.assetNames.vehicles} value={show(data.assets.vehiclesMinor)} />
          )}
          <Detail label={t.company.assetNames.shares} value={show(data.assets.sharesMinor)} />
          <Detail label={t.company.assetNames.debt} value={show(data.debtMinor)} />
          <Detail label={t.company.netWorth} value={show(data.equityMinor)} strong last />
        </Card>
        <Txt v="label" c="inkSoft">
          {t.company.accounting}
        </Txt>
      </Section>
      <Card>
        <NavRow
          testID="company-finance"
          icon="coins"
          title={t.financing.title}
          subtitle={t.company.financeHint}
          onPress={() =>
            router.push({ pathname: '/bank/finance', params: { companyId: data.company.id } })
          }
        />
        <NavRow
          testID="company-portfolio"
          icon="chart"
          title={t.company.portfolio}
          subtitle={t.company.portfolioHint}
          onPress={() =>
            router.push({ pathname: '/stocks/portfolio', params: { companyId: data.company.id } })
          }
          last
        />
      </Card>
      {data.research.length === 0 ? null : (
        <Section title={t.company.research}>
          <Card>
            {data.research.map((item, index) => (
              <Item
                key={item.recipe}
                icon="layers"
                title={item.name}
                subtitle={`${t.company.researchLevel(item.level, item.max)}، ${t.company.researchHint(
                  percent(item.wastePct * 10_000, 1),
                  String(item.quality),
                )}`}
                last={index === data.research.length - 1}
              >
                {item.priceMinor === null || !own ? null : (
                  <Button
                    kind="quiet"
                    testID={`research-${item.recipe}`}
                    label={`${t.company.researchDo} ${show(item.priceMinor)}`}
                    busy={act.busy === `research:${item.recipe}:${item.level}`}
                    disabled={act.busy !== null}
                    onPress={() =>
                      void act.run(
                        `research:${item.recipe}:${item.level}`,
                        (options) =>
                          api(
                            'research',
                            {
                              params: { id: data.company.id },
                              body: { recipe: item.recipe, priceMinor: item.priceMinor ?? '0' },
                            },
                            options,
                          ),
                        { touch: COMPANY_TOUCH, done: t.company.researchDone },
                      )
                    }
                  />
                )}
              </Item>
            ))}
          </Card>
          <Txt v="label" c="inkSoft">
            {t.company.researchBody}
          </Txt>
          {own ? (
            <Button
              kind="secondary"
              testID="offer-licence"
              label={t.company.licenceOffer}
              onPress={() => open('licence')}
            />
          ) : null}
        </Section>
      )}
      {data.licences.length === 0 ? null : (
        <Section title={t.company.licences}>
          {data.licences.map((licence) => (
            <Item
              key={licence.id}
              boxed
              testID="licence"
              icon="signature"
              title={licence.recipeName}
              subtitle={`${licence.mineIsOwner ? t.company.licenceTo(licence.licensee) : t.company.licenceFrom(licence.owner)}، ${bps(licence.royaltyBps)}، ${t.company.licencePaid(show(licence.paidMinor))}`}
              trailing={
                <Tag
                  text={t.company.licenceStatus[licence.status]}
                  tone={licence.status === 'active' ? 'mint' : 'gray'}
                />
              }
            >
              {own && licence.status !== 'ended' ? (
                <Button
                  kind="quiet"
                  label={
                    licence.status === 'offered' && !licence.mineIsOwner
                      ? t.company.licenceAccept
                      : t.company.licenceEnd
                  }
                  busy={act.busy === `licence:${licence.id}`}
                  disabled={act.busy !== null}
                  onPress={() =>
                    void act.run(
                      `licence:${licence.id}`,
                      () =>
                        api('answerLicence', {
                          params: { id: licence.id },
                          body: { accept: licence.status === 'offered' && !licence.mineIsOwner },
                        }),
                      { touch: COMPANY_TOUCH, done: t.company.licenceAnswered },
                    )
                  }
                />
              ) : null}
            </Item>
          ))}
        </Section>
      )}
    </>
  );
}

function LicenceSheet({ data, onClose }: SheetProps) {
  const act = useAct();
  const [companyNo, setCompanyNo] = useState('');
  const [recipe, setRecipe] = useState(data.research[0]?.recipe ?? '');
  const [royalty, setRoyalty] = useState(5);
  const send = async () => {
    const body = { companyNo: companyNo.trim(), recipe, royaltyBps: royalty * 100 };
    const done = await act.run(
      `licence:${JSON.stringify(body)}`,
      () => api('offerLicence', { params: { id: data.company.id }, body }),
      { touch: COMPANY_TOUCH, done: t.company.licenceSent, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      title={t.company.licenceOffer}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.company.licenceSend,
        disabled: companyNo.trim() === '',
        onPress: () => void send(),
      }}
    >
      <Txt c="inkSoft">{t.company.licenceHint}</Txt>
      <Field
        label={t.company.intoCompany}
        latin
        value={companyNo}
        onChangeText={setCompanyNo}
        maxLength={12}
      />
      <Segments
        label={t.company.licenceRecipe}
        value={recipe}
        onChange={setRecipe}
        options={data.research.map((item) => ({ value: item.recipe, label: item.name }))}
      />
      <Stepper
        label={t.company.licenceRoyalty}
        value={royalty}
        min={0}
        max={30}
        format={(value) => percent(value * 10_000)}
        onChange={setRoyalty}
      />
    </ActionSheet>
  );
}

/* ---------- الهوية ---------- */

function IdentitySheet({ data, onClose }: SheetProps) {
  const act = useAct();
  const [bio, setBio] = useState(data.bio);
  const [logo, setLogo] = useState(data.company.logo);
  const [colour, setColour] = useState(data.company.colour);
  const save = async () => {
    const body = { bio: bio.trim(), logo, colour };
    const done = await act.run(
      `identity:${data.company.id}`,
      () => api('updateCompany', { params: { id: data.company.id }, body }),
      { touch: COMPANY_TOUCH, done: t.company.saved, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      title={t.company.identity}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{ label: t.common.save, onPress: () => void save() }}
    >
      <Field label={t.company.bio} value={bio} onChangeText={setBio} maxLength={160} />
      <LogoPicker logo={logo} colour={colour} onLogo={setLogo} onColour={setColour} />
    </ActionSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  grow: { flex: 1 },
  chart: { paddingVertical: 14 },
  tight: { gap: 8 },
  votes: { flexDirection: 'row', gap: 10, paddingBottom: 12 },
});
