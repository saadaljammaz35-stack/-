import type { PlayerCardDto } from '@sumu/contracts';
import {
  districtsIn,
  forecastBranch,
  isCityId,
  localMinor,
  PROPERTY_TYPES,
  SECTOR_IDS,
  SECTORS,
  type SectorDef,
} from '@sumu/economy';
import { space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { COMPANY_TOUCH, LogoPicker, SECTOR_ICON } from '../../../features/company.tsx';
import { MoneyField, useAmount } from '../../../features/MoneyField.tsx';
import { COMPANY_COLOURS, COMPANY_LOGOS, CompanyLogo } from '../../../features/pictures.tsx';
import { PlayerSearch } from '../../../features/PlayerSearch.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { money, percent } from '../../../lib/format.ts';
import { useHome } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { ActionSheet } from '../../../ui/ActionSheet.tsx';
import { Button } from '../../../ui/Button.tsx';
import { Field } from '../../../ui/Field.tsx';
import { IconButton } from '../../../ui/IconButton.tsx';
import { Item } from '../../../ui/Item.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Options } from '../../../ui/Options.tsx';
import { Progress } from '../../../ui/Progress.tsx';
import { Card, Detail, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Stepper } from '../../../ui/Stepper.tsx';
import { Txt } from '../../../ui/Txt.tsx';

const STEPS = ['sector', 'identity', 'owners', 'review'] as const;
type Form = 'sole' | 'llc' | 'holding';
const FORMS: readonly Form[] = ['sole', 'llc', 'holding'];
const MONTH_DAYS = 30n;
/** أقل رأس مال فوق رسوم الرخصة (إعداد company.policy). الخادم هو الحكم النهائي. */
const MIN_CAPITAL = 500_000n;

interface Partner {
  readonly player: PlayerCardDto;
  readonly percent: number;
  readonly minor: bigint;
}

/** توقع أول فرع في أنسب حي للنشاط، بأسعار اليوم وبإيجار من السوق. */
function outlook(sector: SectorDef, cityId: string, at: Date) {
  const industrial = PROPERTY_TYPES[sector.premises].zone === 'industrial';
  const choices = districtsIn(cityId).filter((place) => (place.industrial === true) === industrial);
  const all = (choices.length === 0 ? districtsIn(cityId) : choices).map((place) =>
    forecastBranch({ sector, districtId: place.id, level: 1, owned: false, at }),
  );
  return all.reduce((best, next) => (next.profitMinor > best.profitMinor ? next : best));
}

export default function FoundCompany() {
  const home = useHome();
  return (
    <Load query={home}>
      {(data) => (
        <Wizard
          cityId={isCityId(data.city.id) ? data.city.id : 'riyadh'}
          at={new Date(data.serverTime)}
          balanceMinor={BigInt(data.account.ledgerMinor) - BigInt(data.account.heldMinor)}
          currency={data.city.currency}
        />
      )}
    </Load>
  );
}

function Wizard({
  cityId,
  at: opened,
  balanceMinor,
  currency,
}: {
  readonly cityId: Parameters<typeof localMinor>[1];
  readonly at: Date;
  readonly balanceMinor: bigint;
  readonly currency: ReturnType<typeof useAmount>['currency'];
}) {
  const router = useRouter();
  const act = useAct();
  const [at] = useState(opened);
  const [step, setStep] = useState(0);
  const { sector: asked } = useLocalSearchParams<{ sector?: string }>();
  const [sector, setSector] = useState<(typeof SECTOR_IDS)[number]>(
    SECTOR_IDS.find((id) => id === asked) ?? 'trade',
  );
  const [name, setName] = useState('');
  const [bio, setBio] = useState('');
  const [logo, setLogo] = useState<string>(COMPANY_LOGOS[0]);
  const [colour, setColour] = useState<string>(COMPANY_COLOURS[0]);
  const [form, setForm] = useState<Form>('sole');
  const [partners, setPartners] = useState<readonly Partner[]>([]);
  const [adding, setAdding] = useState(false);
  const contribution = useAmount(currency);

  const def = SECTORS[sector];
  const show = (minor: bigint) => money(minor.toString(), currency);
  const licence = form === 'holding' ? 0n : localMinor(def.licenceFee, cityId);
  const forecast = useMemo(() => outlook(def, cityId, at), [def, cityId, at]);
  // تجهيز الفرع، وبضاعة يومين، ومصاريف ثلاثة أيام: بداية ما تتعثر أول أسبوع.
  const suggested =
    form === 'holding'
      ? MIN_CAPITAL
      : ((licence +
          forecast.setupMinor +
          forecast.costOfSalesMinor * 2n +
          (forecast.wagesMinor + forecast.rentMinor + forecast.utilitiesMinor) * 3n) /
          100_000n +
          1n) *
        100_000n;
  const others = partners.reduce((sum, partner) => sum + partner.percent, 0);
  const capital = partners.reduce((sum, partner) => sum + partner.minor, contribution.minor ?? 0n);
  const minimum = MIN_CAPITAL + licence;
  const short = contribution.minor !== null && contribution.minor > balanceMinor;
  const ready = [
    true,
    name.trim().length >= 2,
    contribution.minor !== null &&
      !short &&
      capital >= minimum &&
      (form === 'sole' || form === 'holding' || partners.length > 0),
    true,
  ][step];

  const sign = async () => {
    if (contribution.minor === null) return;
    const body = {
      name: name.trim(),
      sector,
      form,
      logo,
      colour,
      bio: bio.trim(),
      contributionMinor: contribution.minor.toString(),
      sharePpm: (100 - others) * 10_000,
      partners: partners.map((partner) => ({
        publicNo: partner.player.publicNo,
        sharePpm: partner.percent * 10_000,
        contributionMinor: partner.minor.toString(),
      })),
    };
    const done = await act.run(
      `found:${JSON.stringify(body)}`,
      (options) => api('foundCompany', { body }, options),
      {
        touch: COMPANY_TOUCH,
        done: partners.length === 0 ? t.company.founded : t.company.invited,
        inline: true,
      },
    );
    if (done !== undefined) {
      router.replace({ pathname: '/company/[id]', params: { id: done.id } });
    }
  };

  return (
    <Screen
      testID="found"
      title={t.company.found}
      back={step === 0 ? true : () => setStep(step - 1)}
      fallback="/company"
      footer={
        <View style={styles.footer}>
          {act.error === null ? null : <Notice tone="danger" text={act.error} />}
          <Button
            testID="found-next"
            label={step === 3 ? t.company.signFound : t.common.next}
            disabled={ready !== true}
            busy={act.busy !== null}
            onPress={() => (step === 3 ? void sign() : setStep(step + 1))}
          />
        </View>
      }
    >
      <View style={styles.body}>
        <View style={styles.steps}>
          <Progress
            value={(step + 1) / STEPS.length}
            label={t.company.step(step + 1, STEPS.length)}
            height={6}
          />
          <Txt v="label" c="inkSoft">
            {`${t.company.step(step + 1, STEPS.length)}: ${t.company.steps[STEPS[step] ?? 'sector']}`}
          </Txt>
        </View>

        {step === 0 ? (
          <>
            <Txt v="heading" w="bold" c="inkStrong">
              {t.company.chooseSector}
            </Txt>
            <Options
              label={t.company.chooseSector}
              testID="sector"
              value={sector}
              onChange={setSector}
              options={SECTOR_IDS.map((id) => ({
                value: id,
                label: SECTORS[id].name,
                hint: `${t.company.models[SECTORS[id].model]}، ${SECTORS[id].customers}`,
                side: money(localMinor(SECTORS[id].equipment, cityId).toString(), currency),
                icon: SECTOR_ICON[id],
              }))}
            />
            <Section title={def.name}>
              <Card>
                <Detail label={def.licence} value={show(localMinor(def.licenceFee, cityId))} />
                <Detail
                  label={t.company.sectorEquipment}
                  value={show(localMinor(def.equipment, cityId))}
                />
                <Detail
                  label={t.company.sectorPremises}
                  value={`${PROPERTY_TYPES[def.premises].name}، ${t.property.area(String(def.area))}`}
                />
                <Detail
                  label={t.company.sectorTeam}
                  value={`${def.baseStaff} (${def.roles.join('، ')})`}
                />
                <Detail
                  label={t.company.reviewProfit}
                  value={show(forecast.profitMinor)}
                  strong
                  last
                />
              </Card>
              <Notice
                tone="warning"
                title={`${t.company.sectorRisk}: ${def.risk.name}`}
                text={def.risk.effect}
              />
            </Section>
          </>
        ) : null}

        {step === 1 ? (
          <>
            <Item
              boxed
              leading={<CompanyLogo logo={logo} colour={colour} size={60} />}
              title={name.trim() === '' ? t.company.name : name.trim()}
              subtitle={def.name}
            />
            <Field
              testID="company-name"
              label={t.company.name}
              hint={t.company.nameHint}
              value={name}
              onChangeText={setName}
              maxLength={30}
            />
            <Field
              testID="company-bio"
              label={t.company.bio}
              hint={t.company.bioHint}
              value={bio}
              onChangeText={setBio}
              maxLength={160}
            />
            <LogoPicker logo={logo} colour={colour} onLogo={setLogo} onColour={setColour} />
          </>
        ) : null}

        {step === 2 ? (
          <>
            <Options
              label={t.company.formLabel}
              testID="form"
              value={form}
              onChange={(next) => {
                setForm(next);
                if (next === 'sole') setPartners([]);
              }}
              options={FORMS.map((value) => ({
                value,
                label: t.company.forms[value],
                hint: t.company.formHints[value],
              }))}
            />
            {form === 'holding' ? null : (
              <Txt v="label" c="inkSoft">
                {t.company.suggestCapital(show(suggested))}
              </Txt>
            )}
            <MoneyField
              testID="contribution"
              label={t.company.contribution}
              input={contribution}
              hint={t.company.balance(show(balanceMinor))}
              problem={
                short
                  ? t.company.overBalance
                  : contribution.minor !== null && capital < minimum
                    ? t.company.low(show(minimum))
                    : null
              }
              presets={[suggested, suggested * 2n].map((minor) => ({ minor }))}
            />
            {form === 'sole' ? null : (
              <Section title={`${t.company.yourPart} ${percent((100 - others) * 10_000)}`}>
                {partners.map((partner) => (
                  <PartnerCard
                    key={partner.player.publicNo}
                    partner={partner}
                    currency={currency}
                    most={99 - (others - partner.percent)}
                    onChange={(next) =>
                      setPartners(partners.map((item) => (item === partner ? next : item)))
                    }
                    onRemove={() => setPartners(partners.filter((item) => item !== partner))}
                  />
                ))}
                {partners.length >= 9 || others >= 99 ? null : (
                  <Button
                    kind="secondary"
                    testID="add-partner"
                    label={t.company.addPartner}
                    onPress={() => setAdding(true)}
                  />
                )}
                <Txt v="label" c="inkSoft">
                  {t.company.partnersHint}
                </Txt>
              </Section>
            )}
          </>
        ) : null}

        {step === 3 ? (
          <>
            <Item
              boxed
              leading={<CompanyLogo logo={logo} colour={colour} size={56} />}
              title={name.trim()}
              subtitle={`${def.name}، ${t.company.forms[form]}`}
            />
            <Card>
              <Detail label={t.company.reviewCapital} value={show(capital)} strong />
              <Detail label={t.company.reviewLicence} value={show(licence)} />
              <Detail
                testID="review-left"
                label={t.company.reviewLeft}
                value={show(capital - licence)}
                strong
                last={form === 'holding'}
              />
              {form === 'holding' ? null : (
                <Detail label={t.company.reviewSetup} value={show(forecast.setupMinor)} last />
              )}
            </Card>
            {partners.length === 0 ? null : (
              <Card>
                <Detail
                  label={t.market.me}
                  value={`${percent((100 - others) * 10_000)}، ${show(contribution.minor ?? 0n)}`}
                />
                {partners.map((partner, index) => (
                  <Detail
                    key={partner.player.publicNo}
                    label={partner.player.displayName}
                    value={`${percent(partner.percent * 10_000)}، ${show(partner.minor)}`}
                    last={index === partners.length - 1}
                  />
                ))}
              </Card>
            )}
            {form === 'holding' ? null : (
              <Section title={t.company.reviewMonth}>
                <Card tone="mint">
                  <Detail
                    label={t.company.pnl.sales}
                    value={show(forecast.revenueMinor * MONTH_DAYS)}
                  />
                  <Detail
                    label={t.company.pnl.net}
                    value={show(forecast.profitMinor * MONTH_DAYS)}
                    strong
                  />
                  <Detail
                    label={t.company.reviewWeak}
                    value={show(forecast.weakMinor * MONTH_DAYS)}
                  />
                  <Detail
                    label={t.company.reviewBreakEven}
                    value={show(forecast.breakEvenMinor)}
                    last
                  />
                </Card>
                <Txt v="label" c="inkSoft">
                  {t.company.forecastNote}
                </Txt>
              </Section>
            )}
          </>
        ) : null}
      </View>
      {adding ? (
        <PartnerSheet
          currency={currency}
          most={99 - others}
          taken={partners.map(({ player }) => player.publicNo)}
          onAdd={(partner) => {
            setPartners([...partners, partner]);
            setAdding(false);
          }}
          onClose={() => setAdding(false)}
        />
      ) : null}
    </Screen>
  );
}

function PartnerCard({
  partner,
  currency,
  most,
  onChange,
  onRemove,
}: {
  readonly partner: Partner;
  readonly currency: ReturnType<typeof useAmount>['currency'];
  readonly most: number;
  readonly onChange: (partner: Partner) => void;
  readonly onRemove: () => void;
}) {
  return (
    <Item
      boxed
      icon="person"
      title={partner.player.displayName}
      subtitle={`${t.company.partnerPays} ${money(partner.minor.toString(), currency)}`}
      trailing={<IconButton icon="close" label={t.common.remove} onPress={onRemove} />}
    >
      <Stepper
        label={t.company.partnerShare}
        value={partner.percent}
        max={most}
        step={partner.percent % 5 === 0 ? 5 : 1}
        format={(value) => percent(value * 10_000)}
        onChange={(next) => onChange({ ...partner, percent: next })}
      />
    </Item>
  );
}

function PartnerSheet({
  currency,
  most,
  taken,
  onAdd,
  onClose,
}: {
  readonly currency: ReturnType<typeof useAmount>['currency'];
  readonly most: number;
  readonly taken: readonly string[];
  readonly onAdd: (partner: Partner) => void;
  readonly onClose: () => void;
}) {
  const [player, setPlayer] = useState<PlayerCardDto | null>(null);
  const [share, setShare] = useState(Math.min(25, most));
  const pays = useAmount(currency);
  return (
    <ActionSheet
      open
      testID="partner-sheet"
      title={t.company.addPartner}
      onClose={onClose}
      {...(player === null
        ? {}
        : {
            action: {
              label: t.company.addPartner,
              disabled: pays.minor === null,
              onPress: () =>
                pays.minor === null
                  ? undefined
                  : onAdd({ player, percent: share, minor: pays.minor }),
            },
          })}
    >
      {player === null ? (
        <PlayerSearch
          autoFocus
          onPick={(found) => (taken.includes(found.publicNo) ? undefined : setPlayer(found))}
        />
      ) : (
        <>
          <Item icon="person" title={player.displayName} subtitle={player.cityName} last />
          <Stepper
            testID="partner-share"
            label={t.company.partnerShare}
            value={share}
            max={most}
            step={share % 5 === 0 ? 5 : 1}
            format={(value) => percent(value * 10_000)}
            onChange={setShare}
          />
          <MoneyField testID="partner-pays" label={t.company.partnerPays} input={pays} />
        </>
      )}
    </ActionSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  footer: { gap: 8 },
  steps: { gap: 6 },
});
