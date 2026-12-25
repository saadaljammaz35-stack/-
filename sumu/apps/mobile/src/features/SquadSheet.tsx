import type { SquadMemberDto } from '@sumu/contracts';
import { useState } from 'react';
import { api } from '../lib/api.ts';
import { dateOnly, money } from '../lib/format.ts';
import { t } from '../strings/index.ts';
import { ActionSheet } from '../ui/ActionSheet.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Card, Detail } from '../ui/Rows.tsx';
import { Stats } from '../ui/Stats.tsx';
import { Txt } from '../ui/Txt.tsx';
import { CLUB_TOUCH, DaysPicker, personStats } from './clubs.tsx';
import { MoneyField, useAmount } from './MoneyField.tsx';
import { useAct } from './useAct.ts';

type Step = 'card' | 'renew' | 'end' | 'sell';

/** بطاقة لاعب من تشكيلتك: أرقامه وعقده، ومنها التجديد والفسخ والبيع. */
export function SquadSheet({
  member,
  canManage,
  onClose,
}: {
  readonly member: SquadMemberDto;
  readonly canManage: boolean;
  readonly onClose: () => void;
}) {
  const { person, contract, abroadMinor } = member;
  const act = useAct();
  const [step, setStep] = useState<Step>('card');
  const [length, setLength] = useState<number>(14);
  const asks =
    BigInt(person.wageMinor) > BigInt(contract.wageMinor) ? person.wageMinor : contract.wageMinor;
  const wage = useAmount('SAR', BigInt(asks));
  const params = { id: contract.id };
  const back = () => {
    act.clear();
    setStep('card');
  };
  const finish = (done: unknown) => {
    if (done !== undefined) onClose();
  };

  const renew = async () => {
    if (wage.minor === null) return;
    const wageMinor = wage.minor.toString();
    finish(
      await act.run(
        `renew:${contract.id}`,
        (options) => api('renewContract', { params, body: { wageMinor, days: length } }, options),
        {
          touch: CLUB_TOUCH,
          done: person.player === null ? t.clubs.renewed : t.clubs.renewSent,
          inline: true,
        },
      ),
    );
  };
  const end = async () =>
    finish(
      await act.run(
        `end:${contract.id}`,
        (options) =>
          api('endContract', { params, body: { buyoutMinor: contract.buyoutMinor } }, options),
        { touch: CLUB_TOUCH, done: t.clubs.ended, inline: true },
      ),
    );
  const sell = async () =>
    finish(
      await act.run(
        `sell:${contract.id}`,
        (options) =>
          api('sellPerson', { params, body: { priceMinor: abroadMinor ?? '0' } }, options),
        { touch: CLUB_TOUCH, done: t.clubs.sold, inline: true },
      ),
    );

  const actions = {
    card: undefined,
    renew: {
      label: t.clubs.renew,
      disabled: wage.minor === null,
      onPress: () => void renew(),
    },
    end: { label: t.clubs.end, danger: true, onPress: () => void end() },
    sell: { label: t.clubs.sell, onPress: () => void sell() },
  } as const;

  return (
    <ActionSheet
      open
      testID="squad-sheet"
      title={person.name}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={actions[step]}
      secondary={step === 'card' ? undefined : { label: t.common.back, onPress: back }}
    >
      {step === 'card' ? (
        <>
          <Stats items={personStats(person)} />
          <Card>
            <Detail
              label={person.positionName ?? person.roleName}
              value={
                person.role === 'player'
                  ? t.clubs.stats(person.matches, person.goals)
                  : t.clubs.statsStaff(person.matches)
              }
            />
            <Detail label={t.clubs.wage} value={money(contract.wageMinor, 'SAR')} />
            <Detail label={t.clubs.value} value={money(person.valueMinor, 'SAR')} />
            {contract.owedMinor === '0' ? null : (
              <Detail label={t.clubs.owed} value={money(contract.owedMinor, 'SAR')} strong />
            )}
            <Detail
              label={t.clubs.contractEnds}
              value={contract.endsAt === null ? '–' : dateOnly(contract.endsAt)}
              last
            />
          </Card>
          {canManage ? (
            <>
              <Button testID="renew" label={t.clubs.renew} onPress={() => setStep('renew')} />
              {abroadMinor === null ? null : (
                <Button
                  testID="sell-person"
                  kind="secondary"
                  label={t.clubs.sell}
                  onPress={() => setStep('sell')}
                />
              )}
              <Button
                testID="end-contract"
                kind="danger"
                label={t.clubs.end}
                onPress={() => setStep('end')}
              />
            </>
          ) : null}
        </>
      ) : step === 'renew' ? (
        <>
          <Txt c="inkSoft">{t.clubs.asks(money(person.wageMinor, 'SAR'))}</Txt>
          <MoneyField testID="wage" label={t.clubs.wage} input={wage} />
          <DaysPicker value={length} onChange={setLength} />
        </>
      ) : (
        <Notice
          tone={step === 'end' ? 'warning' : 'info'}
          text={
            step === 'end'
              ? t.clubs.endBody(money(contract.buyoutMinor, 'SAR'))
              : t.clubs.sellBody(money(abroadMinor ?? '0', 'SAR'))
          }
        />
      )}
    </ActionSheet>
  );
}
