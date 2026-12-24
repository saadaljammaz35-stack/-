import type { BuildStageDto, ProjectDetailsDto } from '@sumu/contracts';
import { space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { NoteSheet } from '../../../features/NoteSheet.tsx';
import { PropertyPicture } from '../../../features/pictures.tsx';
import { BUILD_TOUCH, PROJECT_TONE } from '../../../features/projects.tsx';
import { Reference } from '../../../features/Reference.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { duration, money, percent, when } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { leftUntil } from '../../../lib/time-left.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { ConfirmSheet } from '../../../ui/ConfirmSheet.tsx';
import { Item } from '../../../ui/Item.tsx';
import { useLayout } from '../../../ui/layout.ts';
import { Load } from '../../../ui/Load.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Options } from '../../../ui/Options.tsx';
import { Progress } from '../../../ui/Progress.tsx';
import { Card, Detail, Section, ToggleRow } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Tag, Tags } from '../../../ui/Tag.tsx';
import { Txt } from '../../../ui/Txt.tsx';

/** مشروع بناء من التصريح للتسليم. الشاشة تعرض خطوته الحالية وإجراءها. */
export default function ProjectScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useRead('project', { params: { id } }, { every: 30_000 });
  return (
    <Screen
      testID="project"
      title={query.data?.title ?? t.build.title}
      fallback="/projects"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>{(project) => <Page project={project} />}</Load>
    </Screen>
  );
}

const share = (value: number) => percent(value * 10_000);

function Page({ project }: { readonly project: ProjectDetailsDto }) {
  const router = useRouter();
  const act = useAct();
  const now = useServerNow();
  const { width, margin } = useLayout();
  const [cancelling, setCancelling] = useState(false);
  const show = (minor: string) => money(minor, project.currency);
  const params = { id: project.id };
  const { status, contract } = project;
  const live = project.closedAt === null;
  return (
    <View style={styles.body}>
      <PropertyPicture
        type={project.kind}
        cityId={project.cityId}
        width={width - margin * 2}
        height={Math.min(200, width * 0.46)}
        round={20}
      />
      <Tags>
        <Tag text={t.build.status[status]} tone={PROJECT_TONE[status]} />
        <Tag text={project.kindName} tone="gray" />
        <Tag text={`${project.cityName}، ${project.districtName}`} tone="gray" />
        {project.companyName === null ? null : <Tag text={project.companyName} tone="gold" />}
      </Tags>
      {status === 'permit' && project.dueAt !== null ? (
        <Notice icon="clock" text={t.build.permitWait(leftUntil(project.dueAt, now))} />
      ) : null}
      {status === 'done' ? (
        <Notice tone="success" icon="check" text={t.build.doneNote}>
          <Button
            testID="open-built"
            label={t.build.openProperty}
            onPress={() =>
              router.push({ pathname: '/property/[id]', params: { id: project.propertyId } })
            }
          />
        </Notice>
      ) : null}
      {project.reason === null ? null : <Notice tone="warning" text={project.reason} />}
      {!project.canSpend && live ? <Notice text={t.build.waiting} /> : null}
      {status === 'plan' && project.canSpend ? <Plans project={project} /> : null}
      {status === 'bids' && project.canSpend ? <Offers project={project} /> : null}
      {status === 'contract' && project.canSpend ? <Sign project={project} /> : null}
      {project.stages.length === 0 || contract === null || contract.signedAt === null ? null : (
        <Section title={t.build.stages}>
          <Progress
            value={project.progressPpm / 1_000_000}
            label={`${t.build.stages} ${percent(project.progressPpm)}`}
          />
          {project.stages.map((stage) => (
            <Stage key={stage.stage} project={project} stage={stage} />
          ))}
          {live && project.canSpend ? (
            <Card>
              <ToggleRow
                testID="auto-pay"
                title={t.build.autoPay}
                subtitle={t.build.autoPayHint}
                value={project.autoPay}
                onChange={(autoPay) =>
                  void act.run(
                    `auto-pay:${project.id}:${autoPay}`,
                    (options) => api('setBuildAutoPay', { params, body: { autoPay } }, options),
                    { touch: BUILD_TOUCH },
                  )
                }
                last
              />
            </Card>
          ) : null}
        </Section>
      )}
      <Section title={t.build.contract}>
        <Card>
          <Detail label={t.build.landValue} value={show(project.land.valueMinor)} />
          {project.result === null ? null : (
            <Detail label={t.build.result} value={show(project.result.valueMinor)} strong />
          )}
          {contract === null ? null : (
            <>
              <Detail label={t.build.contractor} value={contract.contractor} />
              <Detail label={t.build.supply} value={contract.supplyName} />
              <Detail label={t.build.price} value={show(contract.priceMinor)} strong />
            </>
          )}
          <Detail label={t.build.paidSoFar} value={show(project.paidMinor)} />
          <Reference value={project.reference} />
        </Card>
      </Section>
      {project.cancelMinor === null || !live || !project.canSpend ? null : (
        <Button
          testID="cancel-project"
          kind="quiet"
          label={t.build.cancel}
          onPress={() => setCancelling(true)}
        />
      )}
      <ConfirmSheet
        open={cancelling}
        danger
        title={t.build.cancelTitle}
        body={
          project.cancelMinor === null || project.cancelMinor === '0'
            ? t.build.cancelFree
            : t.build.cancelFor(show(project.cancelMinor))
        }
        action={t.build.cancel}
        onConfirm={async () => {
          await act.run(
            `cancel-project:${project.id}:${project.cancelMinor ?? ''}`,
            (options) =>
              api(
                'cancelProject',
                { params, query: { amountMinor: project.cancelMinor ?? '0' } },
                options,
              ),
            { touch: BUILD_TOUCH, done: t.build.cancelled },
          );
          setCancelling(false);
        }}
        onClose={() => setCancelling(false)}
      />
    </View>
  );
}

function Plans({ project }: { readonly project: ProjectDetailsDto }) {
  const act = useAct();
  const [plan, setPlan] = useState(project.plans[1]?.id ?? project.plans[0]?.id ?? 'standard');
  const chosen = project.plans.find(({ id }) => id === plan);
  const show = (minor: string) => money(minor, project.currency);
  if (chosen === undefined) return null;
  const choose = () => {
    const body = { plan, feeMinor: chosen.feeMinor };
    return act.run(
      `plan:${project.id}:${JSON.stringify(body)}`,
      (options) => api('chooseBuildPlan', { params: { id: project.id }, body }, options),
      { touch: BUILD_TOUCH, done: t.build.planned },
    );
  };
  return (
    <Section title={t.build.plans}>
      <Options
        label={t.build.plans}
        testID="plan"
        value={plan}
        onChange={setPlan}
        options={project.plans.map((item) => ({
          value: item.id,
          label: item.name,
          hint: `${item.text}، ${t.build.area(item.area.toLocaleString('en-US'))}`,
          side: show(item.costMinor),
        }))}
      />
      <Card>
        <Detail label={t.build.cost} value={show(chosen.costMinor)} />
        <Detail label={t.build.value} value={show(chosen.valueMinor)} strong />
        <Detail label={t.build.planFee} value={show(chosen.feeMinor)} last />
      </Card>
      <Button
        testID="choose-plan"
        label={t.build.pickPlan(show(chosen.feeMinor))}
        busy={act.busy !== null}
        onPress={() => void choose()}
      />
    </Section>
  );
}

function Offers({
  project,
  onChosen,
}: {
  readonly project: ProjectDetailsDto;
  readonly onChosen?: () => void;
}) {
  const act = useAct();
  const [contractorId, setContractor] = useState(project.offers[0]?.contractorId ?? '');
  const [supply, setSupply] = useState(project.supplies[0]?.id ?? 'local');
  const choose = async () => {
    const body = { contractorId, supply };
    const done = await act.run(
      `offer:${project.id}:${JSON.stringify(body)}`,
      (options) => api('chooseContractor', { params: { id: project.id }, body }, options),
      { touch: BUILD_TOUCH, done: t.build.offered },
    );
    if (done !== undefined) onChosen?.();
  };
  return (
    <Section title={t.build.offers}>
      <Options
        label={t.build.offers}
        testID="contractor"
        value={contractorId}
        onChange={setContractor}
        options={project.offers.map((offer) => ({
          value: offer.contractorId,
          label: offer.name,
          hint: [
            t.build.reliability(share(offer.reliabilityPercent)),
            t.build.quality(share(offer.qualityPercent)),
            duration(offer.hours * 3_600),
          ].join('، '),
          side: money(offer.priceMinor, project.currency),
        }))}
      />
      <Txt v="label" c="inkSoft">
        {project.offers.find((offer) => offer.contractorId === contractorId)?.text ?? ''}
      </Txt>
      <Txt v="label" w="semibold">
        {t.build.supply}
      </Txt>
      <Segments
        label={t.build.supply}
        value={supply}
        onChange={setSupply}
        options={project.supplies.map(({ id, name }) => ({ value: id, label: name }))}
      />
      <Txt v="label" c="inkSoft">
        {project.supplies.find(({ id }) => id === supply)?.text ?? ''}
      </Txt>
      <Button
        testID="choose-offer"
        label={t.build.pickOffer}
        disabled={contractorId === ''}
        busy={act.busy !== null}
        onPress={() => void choose()}
      />
    </Section>
  );
}

function Sign({ project }: { readonly project: ProjectDetailsDto }) {
  const act = useAct();
  const [autoPay, setAutoPay] = useState(true);
  const [changing, setChanging] = useState(false);
  const { contract } = project;
  if (contract === null) return null;
  if (changing) return <Offers project={project} onChosen={() => setChanging(false)} />;
  const sign = () =>
    act.run(
      `sign-build:${project.id}:${contract.version}`,
      (options) =>
        api(
          'signBuild',
          { params: { id: project.id }, body: { version: contract.version, autoPay } },
          options,
        ),
      { touch: BUILD_TOUCH, done: t.build.signed },
    );
  return (
    <Section title={`${t.build.contract}، ${t.build.version(contract.version)}`}>
      <Card>
        <Detail label={t.build.contractor} value={contract.contractor} />
        <Detail label={t.build.supply} value={contract.supplyName} />
        <Detail label={t.build.price} value={money(contract.priceMinor, project.currency)} strong />
        <Detail label={t.build.time} value={duration(contract.hours * 3_600)} last />
      </Card>
      <Txt v="label" w="semibold">
        {t.build.terms}
      </Txt>
      {contract.terms.map((term, index) => (
        <Txt key={term} v="label" c="inkSoft">
          {`${index + 1}. ${term}`}
        </Txt>
      ))}
      <Card>
        <ToggleRow
          testID="sign-auto-pay"
          title={t.build.autoPay}
          subtitle={t.build.autoPayHint}
          value={autoPay}
          onChange={setAutoPay}
          last
        />
      </Card>
      <Button
        testID="sign-build"
        label={t.build.sign}
        busy={act.busy !== null}
        onPress={() => void sign()}
      />
      <Button kind="quiet" label={t.build.changeOffer} onPress={() => setChanging(true)} />
    </Section>
  );
}

const STAGE_TONE = { waiting: 'gray', running: 'gold', delivered: 'red', paid: 'mint' } as const;

function Stage({
  project,
  stage,
}: {
  readonly project: ProjectDetailsDto;
  readonly stage: BuildStageDto;
}) {
  const act = useAct();
  const now = useServerNow();
  const [objecting, setObjecting] = useState(false);
  const show = (minor: string) => money(minor, project.currency);
  const due = (BigInt(stage.amountMinor) - BigInt(stage.deductionMinor)).toString();
  const { delay } = stage;
  const pay = () => {
    const body = { stage: stage.stage, amountMinor: due };
    return act.run(
      `stage:${project.id}:${JSON.stringify(body)}`,
      (options) => api('payBuildStage', { params: { id: project.id }, body }, options),
      { touch: BUILD_TOUCH, done: t.build.paid },
    );
  };
  return (
    <Item
      boxed
      testID={`stage-${stage.stage}`}
      icon={stage.status === 'paid' ? 'check' : 'crane'}
      tone={stage.status === 'waiting' ? 'gray' : 'green'}
      title={stage.name}
      subtitle={
        stage.status === 'running' && stage.endsAt !== null
          ? t.build.left(leftUntil(stage.endsAt, now))
          : stage.paidAt !== null
            ? when(stage.paidAt, now)
            : duration(stage.minutes * 60)
      }
      minor={stage.status === 'paid' ? stage.paidMinor : due}
      currency={project.currency}
    >
      <Tags>
        <Tag text={t.build.stageStatus[stage.status]} tone={STAGE_TONE[stage.status]} />
        {delay === null ? null : (
          <Tag text={t.build.delay(duration(delay.minutes * 60))} tone="red" icon="clock" />
        )}
        {stage.deductionMinor === '0' ? null : (
          <Tag text={`${t.build.deduction} ${show(stage.deductionMinor)}`} tone="mint" />
        )}
      </Tags>
      {delay === null ? null : (
        <Txt v="label" c="inkSoft">
          {delay.reason}
        </Txt>
      )}
      {delay === null || delay.answer === null ? null : (
        <Notice
          tone={delay.answer.accepted ? 'success' : 'info'}
          title={delay.answer.accepted ? t.build.accepted : t.build.refused}
          text={delay.answer.text}
        />
      )}
      {stage.report === null ? null : (
        <Txt v="label" c="inkSoft">
          {stage.report}
        </Txt>
      )}
      {delay?.canObject === true && project.canSpend ? (
        <Button
          testID="object-delay"
          kind="secondary"
          label={t.build.object}
          onPress={() => setObjecting(true)}
        />
      ) : null}
      {stage.status === 'delivered' && project.canSpend ? (
        <Button
          testID="pay-stage"
          label={t.build.pay(show(due))}
          busy={act.busy !== null}
          onPress={() => void pay()}
        />
      ) : null}
      {objecting ? (
        <NoteSheet
          title={t.build.object}
          hint={t.build.objectHint}
          max={300}
          onClose={() => setObjecting(false)}
          onSend={(work, note) => {
            const body = { stage: stage.stage, note };
            return work.run(
              `objection:${project.id}:${stage.stage}`,
              (options) => api('objectDelay', { params: { id: project.id }, body }, options),
              { touch: BUILD_TOUCH, done: t.build.objected, inline: true },
            );
          }}
        />
      ) : null}
    </Item>
  );
}

const styles = StyleSheet.create({ body: { gap: space.lg, paddingTop: space.sm } });
