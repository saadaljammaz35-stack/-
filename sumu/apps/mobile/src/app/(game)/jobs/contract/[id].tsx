import type { PayslipDto } from '@sumu/contracts';
import { space } from '@sumu/ui';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { shiftText } from '../../../../features/jobs.tsx';
import { useHidden } from '../../../../features/phone.ts';
import { useAct } from '../../../../features/useAct.ts';
import { api } from '../../../../lib/api.ts';
import { dateOnly, money, percent } from '../../../../lib/format.ts';
import { useRead } from '../../../../lib/queries.ts';
import { t } from '../../../../strings/index.ts';
import { ActionSheet } from '../../../../ui/ActionSheet.tsx';
import { Button } from '../../../../ui/Button.tsx';
import { Item } from '../../../../ui/Item.tsx';
import { Load } from '../../../../ui/Load.tsx';
import { Card, Detail, Section } from '../../../../ui/Rows.tsx';
import { Screen } from '../../../../ui/Screen.tsx';
import { Tag } from '../../../../ui/Tag.tsx';
import { Txt } from '../../../../ui/Txt.tsx';

export default function ContractScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const hidden = useHidden();
  const query = useRead('contract', { params: { id } });
  const act = useAct();
  const [leaving, setLeaving] = useState(false);
  const [slip, setSlip] = useState<PayslipDto | null>(null);
  const contract = query.data;

  const resign = async () => {
    const done = await act.run(
      `resign:${id}`,
      (options) => api('resign', { params: { id } }, options),
      { touch: ['career', 'balance', 'profile'], done: t.jobs.resigned, inline: true },
    );
    if (done !== undefined) setLeaving(false);
  };

  return (
    <Screen
      testID="contract"
      title={t.jobs.contractTitle}
      fallback="/jobs"
      footer={
        contract?.status === 'active' ? (
          <Button
            testID="resign"
            kind="quiet"
            label={t.jobs.resign}
            onPress={() => {
              act.clear();
              setLeaving(true);
            }}
          />
        ) : null
      }
    >
      <Load query={query}>
        {(data) => (
          <View style={styles.body}>
            <View style={styles.head}>
              <View style={styles.names}>
                <Txt v="title" w="bold" c="inkStrong" accessibilityRole="header">
                  {data.title}
                </Txt>
                <Txt c="inkSoft">{data.employer}</Txt>
              </View>
              <Tag
                text={data.status === 'active' ? t.jobs.contractActive : t.jobs.contractEnded}
                tone={data.status === 'active' ? 'mint' : 'gray'}
              />
            </View>
            <Card>
              <Detail
                label={t.jobs.wage}
                value={money(data.dailyWageMinor, data.currency)}
                strong
              />
              {data.allowanceMinor === '0' ? null : (
                <Detail
                  label={t.jobs.allowance}
                  value={money(data.allowanceMinor, data.currency)}
                />
              )}
              <Detail label={t.jobs.contractKind} value={t.jobs.kinds[data.kind]} />
              <Detail label={t.jobs.shiftLabel} value={shiftText(data.shift)} />
              <Detail label={t.jobs.field} value={data.field.name} />
              <Detail label={t.jobs.since} value={dateOnly(data.startsAt)} />
              {data.endsAt === null ? null : (
                <Detail label={t.jobs.until} value={dateOnly(data.endsAt)} />
              )}
              <Detail label={t.jobs.days} value={String(data.paidDays)} />
              <Detail
                label={t.jobs.endOfService}
                value={money(data.endOfServiceMinor, data.currency)}
                last
              />
            </Card>
            <Section title={t.jobs.payslips}>
              {data.payslips.length === 0 ? (
                <Txt c="inkSoft">{t.jobs.noPayslips}</Txt>
              ) : (
                <Card>
                  {data.payslips.map((item, index) => (
                    <Item
                      key={item.id}
                      testID="payslip"
                      icon="briefcase"
                      title={t.jobs.payslipOf(dateOnly(item.endsAt))}
                      subtitle={`${t.jobs.productivity} ${percent(item.productivityPpm)}`}
                      minor={item.paidMinor}
                      currency={item.currency}
                      hidden={hidden}
                      last={index === data.payslips.length - 1}
                      onPress={() => setSlip(item)}
                    />
                  ))}
                </Card>
              )}
            </Section>
          </View>
        )}
      </Load>
      <ActionSheet
        open={slip !== null}
        title={slip === null ? '' : t.jobs.payslipOf(dateOnly(slip.endsAt))}
        onClose={() => setSlip(null)}
      >
        {slip === null ? null : <Slip slip={slip} />}
      </ActionSheet>
      <ActionSheet
        open={leaving}
        title={t.jobs.resignTitle}
        onClose={() => setLeaving(false)}
        busy={act.busy !== null}
        error={act.error}
        action={{ label: t.jobs.resign, danger: true, onPress: () => void resign() }}
        secondary={{ label: t.common.cancel, onPress: () => setLeaving(false) }}
      >
        <Txt c="inkSoft">{t.jobs.resignBody}</Txt>
      </ActionSheet>
    </Screen>
  );
}

function Slip({ slip }: { readonly slip: PayslipDto }) {
  const { currency } = slip;
  return (
    <Card>
      <Detail label={t.jobs.employer} value={slip.employer} />
      <Detail label={t.jobs.base} value={money(slip.baseMinor, currency)} />
      {slip.allowanceMinor === '0' ? null : (
        <Detail label={t.jobs.allowance} value={money(slip.allowanceMinor, currency)} />
      )}
      <Detail label={t.jobs.bonusLabel} value={money(slip.bonusMinor, currency)} />
      <Detail label={t.jobs.due} value={money(slip.dueMinor, currency)} strong />
      <Detail label={t.jobs.paid} value={money(slip.paidMinor, currency)} strong />
      {slip.coveredMinor === '0' ? null : (
        <Detail label={t.jobs.covered} value={money(slip.coveredMinor, currency)} />
      )}
      <Detail
        label={t.jobs.workTasks(slip.tasksDone, 6)}
        value={t.jobs.paidStatus[slip.status] ?? ''}
        last
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.xl, paddingTop: space.sm },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  names: { flex: 1 },
});
