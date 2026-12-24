import type { LoanProductDto, LoanQuoteDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { LOAN_TOUCH } from '../../../../features/loans.tsx';
import { MoneyField, useAmount } from '../../../../features/MoneyField.tsx';
import { useAct } from '../../../../features/useAct.ts';
import { api } from '../../../../lib/api.ts';
import { useServerNow } from '../../../../lib/clock.ts';
import { bps, countdown, dateOnly, days, money, percent } from '../../../../lib/format.ts';
import { useRead } from '../../../../lib/queries.ts';
import { isPast } from '../../../../lib/time-left.ts';
import { t } from '../../../../strings/index.ts';
import { ActionSheet } from '../../../../ui/ActionSheet.tsx';
import { Button } from '../../../../ui/Button.tsx';
import { Load } from '../../../../ui/Load.tsx';
import { Notice } from '../../../../ui/Notice.tsx';
import { Options } from '../../../../ui/Options.tsx';
import { Card, Detail, Section } from '../../../../ui/Rows.tsx';
import { Screen } from '../../../../ui/Screen.tsx';
import { Segments } from '../../../../ui/Segments.tsx';
import { Empty } from '../../../../ui/States.tsx';
import { Tag, Tags } from '../../../../ui/Tag.tsx';
import { Txt } from '../../../../ui/Txt.tsx';

type Params = {
  product?: LoanProductDto['id'];
  companyId?: string;
  bankId?: string;
  /** رقم العقار، أو موديل المركبة. */
  ref?: string;
  colour?: string;
  title?: string;
};

/** حاسبة التمويل: البنك والمبلغ والمدة، ثم نسخة عقد تُقرأ وتُوقّع نفسها. */
export default function Apply() {
  const params = useLocalSearchParams<Params>();
  const query = useRead('financing', {
    query: params.companyId === undefined ? {} : { companyId: params.companyId },
  });
  return (
    <Screen
      testID="apply"
      title={t.financing.apply}
      fallback="/bank/finance"
      background={colors.bankPaper}
    >
      <Load query={query}>
        {(data) => {
          const product = data.products.find(({ id }) => id === (params.product ?? 'personal'));
          return product === undefined ? null : <Calculator product={product} params={params} />;
        }}
      </Load>
    </Screen>
  );
}

function Calculator({
  product,
  params,
}: {
  readonly product: LoanProductDto;
  readonly params: Params;
}) {
  const router = useRouter();
  const act = useAct();
  const asset = product.id === 'property' || product.id === 'vehicle';
  const [bankId, setBank] = useState(
    product.lenders.find((lender) => lender.bankId === params.bankId)?.bankId ??
      product.lenders[0]?.bankId ??
      null,
  );
  const [length, setLength] = useState(product.days[Math.min(2, product.days.length - 1)] ?? 7);
  const input = useAmount(product.currency);
  const [quote, setQuote] = useState<LoanQuoteDto | null>(null);
  if (asset && params.ref === undefined) {
    const property = product.id === 'property';
    return (
      <Empty
        icon={property ? 'building' : 'car'}
        title={property ? t.financing.pickProperty : t.financing.pickVehicle}
        body={property ? t.financing.pickPropertyBody : t.financing.pickVehicleBody}
        action={{
          label: property ? t.property.browse : t.garage.browse,
          onPress: () => router.replace(property ? '/property' : '/garage?tab=market'),
        }}
      />
    );
  }
  if (product.id === 'project' && params.companyId === undefined) {
    return (
      <Empty
        icon="briefcase"
        title={t.financing.needCompany}
        body={t.financing.needCompanyBody}
        action={{ label: t.company.title, onPress: () => router.replace('/company') }}
      />
    );
  }
  if (product.blocked !== null) return <Notice tone="warning" text={product.blocked} />;
  const ask = async () => {
    if (bankId === null || (input.minor === null && !asset)) return;
    const body = {
      product: product.id,
      bankId,
      days: length,
      amountMinor: (input.minor ?? 0n).toString(),
      ...(params.companyId === undefined ? {} : { companyId: params.companyId }),
      ...(params.ref === undefined
        ? {}
        : {
            asset:
              product.id === 'vehicle'
                ? { kind: 'vehicle' as const, model: params.ref, colour: params.colour ?? '' }
                : { kind: 'property' as const, id: params.ref },
          }),
    };
    const result = await act.run(`quote:${JSON.stringify(body)}`, () => api('quoteLoan', { body }));
    if (result !== undefined) setQuote(result);
  };
  const max = product.maxMinor;
  return (
    <View style={styles.body}>
      <View>
        <Txt v="heading" w="bold" c="inkStrong">
          {params.title ?? product.name}
        </Txt>
        <Txt v="label" c="inkSoft">
          {product.about}
        </Txt>
      </View>
      <Section title={t.financing.bank}>
        <Options
          label={t.financing.bank}
          testID="lender"
          value={bankId}
          onChange={setBank}
          options={product.lenders.map((lender) => ({
            value: lender.bankId,
            label: lender.bank,
            ...(lender.capacityMinor === null
              ? {}
              : { hint: t.financing.canLend(money(lender.capacityMinor, product.currency)) }),
            side: t.financing.daily(percent(lender.dailyPpm, 2)),
          }))}
        />
      </Section>
      <Section title={t.financing.period}>
        <Segments
          label={t.financing.period}
          value={String(length)}
          onChange={(next) => setLength(Number(next))}
          options={product.days.map((value) => ({ value: String(value), label: days(value) }))}
        />
      </Section>
      <MoneyField
        testID="loan-amount"
        label={asset ? t.financing.down : t.financing.amount}
        input={input}
        hint={
          asset
            ? t.financing.downHint(bps(product.assetBps))
            : max === null
              ? t.financing.least(money(product.minMinor, product.currency))
              : t.financing.most(money(max, product.currency))
        }
        presets={
          max === null || max === '0'
            ? []
            : [
                { minor: (BigInt(max) / 200n) * 100n },
                { label: t.financing.upTo(money(max, product.currency)), minor: BigInt(max) },
              ]
        }
      />
      <Button
        testID="quote-loan"
        label={t.financing.review}
        busy={act.busy !== null}
        disabled={bankId === null || (!asset && input.minor === null)}
        onPress={() => void ask()}
      />
      {quote === null ? null : (
        <Contract
          quote={quote}
          onClose={() => setQuote(null)}
          onSigned={(id) => {
            setQuote(null);
            router.replace({ pathname: '/bank/loans/[id]', params: { id } });
          }}
        />
      )}
    </View>
  );
}

function Contract({
  quote,
  onClose,
  onSigned,
}: {
  readonly quote: LoanQuoteDto;
  readonly onClose: () => void;
  readonly onSigned: (id: string) => void;
}) {
  const act = useAct();
  const now = useServerNow(1_000);
  const expired = isPast(quote.expiresAt, now);
  const show = (minor: string) => money(minor, quote.currency);
  const sign = async () => {
    const done = await act.run(
      `sign-loan:${quote.id}`,
      (options) =>
        api('signLoan', { params: { id: quote.id }, body: { version: quote.version } }, options),
      { touch: LOAN_TOUCH, done: t.financing.signed, inline: true },
    );
    if (done !== undefined) onSigned(done.id);
  };
  return (
    <ActionSheet
      open
      testID="contract-sheet"
      title={t.financing.contract}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.financing.sign,
        disabled: expired || !quote.eligible,
        onPress: () => void sign(),
      }}
    >
      <Txt w="bold" c="inkStrong">
        {`${quote.title}، ${quote.bank}`}
      </Txt>
      <Card>
        {quote.priceMinor === null ? null : (
          <>
            <Detail label={t.financing.price} value={show(quote.priceMinor)} />
            <Detail label={t.financing.down} value={show(quote.downMinor)} />
          </>
        )}
        <Detail label={t.financing.principal} value={show(quote.principalMinor)} />
        <Detail label={t.financing.profit} value={show(quote.profitMinor)} />
        <Detail label={t.financing.total} value={show(quote.totalMinor)} strong />
        <Detail label={t.financing.instalment} value={show(quote.instalmentMinor)} strong />
        <Detail label={t.financing.period} value={days(quote.days)} />
        <Detail label={t.financing.first} value={dateOnly(quote.firstDueAt)} />
        <Detail label={t.financing.last} value={dateOnly(quote.lastDueAt)} last />
      </Card>
      <Txt v="label" w="semibold">
        {t.financing.checks}
      </Txt>
      <Tags>
        {quote.checks.map(({ id, label, met }) => (
          <Tag key={id} text={label} tone={met ? 'mint' : 'red'} icon={met ? 'check' : 'close'} />
        ))}
      </Tags>
      {quote.eligible ? null : <Notice tone="warning" text={t.financing.notEligible} />}
      <Txt v="label" w="semibold">
        {t.financing.clauses}
      </Txt>
      {quote.clauses.map((clause, index) => (
        <Txt key={clause} v="label" c="inkSoft">
          {`${index + 1}. ${clause}`}
        </Txt>
      ))}
      <Txt v="caption" c="inkSoft">
        {`${t.financing.version}: ${quote.version.slice(0, 12)}`}
      </Txt>
      <Notice
        icon="clock"
        tone={expired ? 'warning' : 'info'}
        text={expired ? t.financing.expired : t.financing.expires(countdown(quote.expiresAt, now))}
      />
    </ActionSheet>
  );
}

const styles = StyleSheet.create({ body: { gap: space.lg, paddingTop: space.sm } });
