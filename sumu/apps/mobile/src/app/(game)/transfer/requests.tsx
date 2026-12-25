import type { PaymentRequestDto } from '@sumu/contracts';
import { type CurrencyCode, formatMinor, toLatinDigits } from '@sumu/economy';
import { colors, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSelectedAccount } from '../../../features/account.ts';
import { MoneyField, useAmount } from '../../../features/MoneyField.tsx';
import { REQUEST_TONE } from '../../../features/payments.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { when } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { ActionSheet } from '../../../ui/ActionSheet.tsx';
import { Button } from '../../../ui/Button.tsx';
import { Field } from '../../../ui/Field.tsx';
import { Item } from '../../../ui/Item.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Card, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Empty } from '../../../ui/States.tsx';
import { Stepper } from '../../../ui/Stepper.tsx';
import { Tag } from '../../../ui/Tag.tsx';

const PERIODS = { day: 24, three: 72, week: 168, month: 720 } as const;
type Period = keyof typeof PERIODS;

/** نفس تسامح الخادم مع الحروف المتشابهة: O صفر، وI وL واحد. */
export const tidyCode = (text: string): string =>
  toLatinDigits(text)
    .toUpperCase()
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
    .replace(/[^0-9A-HJKMNP-TV-Z]/g, '')
    .slice(0, 8);

/** طلبات الدفع: فتح رمز وصلك، وطلباتك أنت أو طلبات شركة تدير فلوسها. */
export default function Requests() {
  const router = useRouter();
  const { company, currency } = useLocalSearchParams<{ company?: string; currency?: string }>();
  const query = useRead('paymentRequests', {
    query: company === undefined ? {} : { companyId: company },
  });
  const { account } = useSelectedAccount();
  const [code, setCode] = useState('');
  const [creating, setCreating] = useState(false);
  const now = useServerNow();
  const show = (value: string) =>
    router.push({ pathname: '/transfer/request/[code]', params: { code: value } });
  return (
    <Screen
      testID="requests"
      title={company === undefined ? t.requests.title : t.requests.companyTitle}
      fallback={
        company === undefined
          ? '/transfer'
          : { pathname: '/company/treasury', params: { id: company } }
      }
      background={colors.bankPaper}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
      footer={
        <Button
          testID="new-request"
          icon="plus"
          label={t.requests.create}
          onPress={() => setCreating(true)}
        />
      }
    >
      <View style={styles.body}>
        {company === undefined ? (
          <Section title={t.requests.haveCode}>
            <Field
              testID="request-code"
              label={t.requests.code}
              hint={t.requests.codeHint}
              value={code}
              onChangeText={(text) => setCode(tidyCode(text))}
              autoCapitalize="characters"
              autoCorrect={false}
              latin
              maxLength={12}
            />
            <Button
              testID="open-request"
              kind="secondary"
              label={t.requests.openCode}
              disabled={code.length !== 8}
              onPress={() => show(code)}
            />
          </Section>
        ) : null}
        <Load query={query}>
          {({ requests }) =>
            requests.length === 0 ? (
              <Empty icon="receipt" title={t.requests.empty} body={t.requests.emptyBody} />
            ) : (
              <Section title={t.requests.mine}>
                <Card>
                  {requests.map((request, index) => (
                    <Item
                      key={request.code}
                      testID="request-row"
                      icon="receipt"
                      tone={request.status === 'open' ? 'green' : 'gray'}
                      title={request.note ?? request.code}
                      subtitle={[
                        request.status === 'open'
                          ? t.requests.until(when(request.expiresAt, now))
                          : t.requests.status[request.status],
                        t.requests.paidCount(request.uses, request.maxUses),
                      ].join('، ')}
                      minor={request.amountMinor}
                      currency={request.currency}
                      onPress={() => show(request.code)}
                      last={index === requests.length - 1}
                    />
                  ))}
                </Card>
              </Section>
            )
          }
        </Load>
      </View>
      {creating ? (
        <NewRequest
          companyId={company ?? null}
          currency={(currency as CurrencyCode | undefined) ?? account?.currency ?? 'SAR'}
          onClose={() => setCreating(false)}
          onCreated={(request) => {
            setCreating(false);
            show(request.code);
          }}
        />
      ) : null}
    </Screen>
  );
}

function NewRequest({
  companyId,
  currency,
  onClose,
  onCreated,
}: {
  readonly companyId: string | null;
  readonly currency: CurrencyCode;
  readonly onClose: () => void;
  readonly onCreated: (request: PaymentRequestDto) => void;
}) {
  const act = useAct();
  const amount = useAmount(currency);
  const [note, setNote] = useState('');
  const [uses, setUses] = useState(1);
  const [period, setPeriod] = useState<Period>('three');
  const save = async () => {
    if (amount.minor === null) return;
    const body = {
      companyId,
      amountMinor: amount.minor.toString(),
      currency,
      note: note.trim() || null,
      maxUses: uses,
      hours: PERIODS[period],
    };
    const made = await act.run(
      `request:${JSON.stringify(body)}`,
      (options) => api('createPaymentRequest', { body }, options),
      { touch: ['balance'], done: t.requests.created, inline: true },
    );
    if (made !== undefined) onCreated(made);
  };
  return (
    <ActionSheet
      open
      testID="request-new"
      title={t.requests.create}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.requests.save,
        disabled: amount.minor === null,
        onPress: () => void save(),
      }}
    >
      <MoneyField
        testID="request-amount"
        label={t.pay.amount}
        input={amount}
        presets={[50_00n, 200_00n, 1_000_00n].map((minor) => ({
          minor,
          label: formatMinor(minor, currency, { decimals: 'auto' }),
        }))}
      />
      <Field
        testID="request-note"
        label={t.pay.note}
        hint={t.pay.noteHint}
        value={note}
        onChangeText={setNote}
        maxLength={80}
      />
      <Stepper
        testID="request-uses"
        label={t.requests.uses}
        value={uses}
        max={100}
        onChange={setUses}
      />
      <Segments
        label={t.requests.period}
        value={period}
        onChange={setPeriod}
        options={(Object.keys(PERIODS) as Period[]).map((value) => ({
          value,
          label: t.requests.periods[value],
        }))}
      />
      <Tag text={t.requests.opening} tone={REQUEST_TONE.open} />
    </ActionSheet>
  );
}

const styles = StyleSheet.create({ body: { gap: space.lg } });
