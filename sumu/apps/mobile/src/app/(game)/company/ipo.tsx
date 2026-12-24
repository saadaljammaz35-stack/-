import type { CompanyDetailsDto } from '@sumu/contracts';
import { space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { COMPANY_TOUCH } from '../../../features/company.tsx';
import { MoneyField, useAmount } from '../../../features/MoneyField.tsx';
import { count } from '../../../features/stocks.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api, messageOf } from '../../../lib/api.ts';
import { duration, money, percent } from '../../../lib/format.ts';
import { usePreview, useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Card, Detail, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Skeleton } from '../../../ui/States.tsx';
import { Stepper } from '../../../ui/Stepper.tsx';
import { Tag } from '../../../ui/Tag.tsx';
import { Txt } from '../../../ui/Txt.tsx';

/** طرح شركة: النسبة والسعر، وأثرهما على حصة كل مالك وقرار الإدارة قبل التصويت. */
export default function Ipo() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useRead('company', { params: { id } });
  return (
    <Screen
      testID="ipo"
      title={t.ipo.title}
      fallback={{ pathname: '/company/[id]', params: { id } }}
    >
      <Load query={query}>{(data) => <Offer data={data} />}</Load>
    </Screen>
  );
}

function Offer({ data }: { readonly data: CompanyDetailsDto }) {
  const router = useRouter();
  const act = useAct();
  const { id, currency } = data.company;
  const [share, setShare] = useState(25);
  const price = useAmount(currency);
  const show = (minor: string) => money(minor, currency);
  const preview = usePreview('previewOffer', {
    params: { id },
    body: {
      offerBps: share * 100,
      ...(price.minor === null ? {} : { priceMinor: price.minor.toString() }),
    },
  });
  const plan = preview.data;
  const propose = async () => {
    if (plan === undefined) return;
    const body = { kind: 'ipo' as const, offerBps: share * 100, priceMinor: plan.priceMinor };
    const done = await act.run(
      `ipo:${id}:${JSON.stringify(body)}`,
      (options) => api('propose', { params: { id }, body }, options),
      { touch: [...COMPANY_TOUCH, 'stocks'], done: t.ipo.proposed },
    );
    if (done !== undefined) {
      router.replace({ pathname: '/company/[id]', params: { id, tab: 'owners' } });
    }
  };
  return (
    <View style={styles.body}>
      <Stepper
        testID="ipo-share"
        label={t.ipo.share}
        value={share}
        min={10}
        max={49}
        onChange={setShare}
        format={(value) => percent(value * 10_000)}
      />
      <MoneyField
        testID="ipo-price"
        label={t.ipo.price}
        input={price}
        hint={
          plan === undefined
            ? undefined
            : t.ipo.priceRange(show(plan.priceRange.lowMinor), show(plan.priceRange.highMinor))
        }
      />
      {preview.error !== null && plan === undefined ? (
        <Notice tone="warning" text={messageOf(preview.error)} />
      ) : plan === undefined ? (
        <Skeleton height={260} />
      ) : (
        <>
          <Section title={t.ipo.checks}>
            <Card>
              {plan.checks.map((check, index) => (
                <Detail key={check.id} label={check.label} last={index === plan.checks.length - 1}>
                  <Tag
                    text={check.met ? t.common.done : t.ipo.notEligible}
                    tone={check.met ? 'mint' : 'red'}
                    icon={check.met ? 'check' : 'close'}
                  />
                </Detail>
              ))}
            </Card>
          </Section>
          <Card>
            <Detail label={t.ipo.price} value={show(plan.priceMinor)} strong />
            <Detail label={t.stocks.total} value={count(plan.shares)} />
            <Detail label={t.ipo.raise} value={show(plan.raiseMinor)} strong />
            <Detail label={t.ipo.fair} value={show(plan.fairMinor)} />
            <Detail label={t.ipo.after} value={show(plan.valueAfterMinor)} />
            <Detail label={t.ipo.debt} value={show(plan.debtMinor)} />
            <Detail label={t.ipo.fee} value={show(plan.feeMinor)} />
            <Detail label={t.ipo.period} value={duration(plan.hours * 3_600)} last />
          </Card>
          <Section title={t.ipo.holders}>
            <Card>
              {plan.holders.map((holder, index) => (
                <Detail
                  key={`${holder.name}-${index}`}
                  label={`${holder.name}، ${t.ipo.control[holder.control]}`}
                  value={t.ipo.beforeAfter(
                    percent(holder.beforePpm, 2),
                    percent(holder.afterPpm, 2),
                  )}
                  last={index === plan.holders.length - 1}
                />
              ))}
            </Card>
          </Section>
          <Section title={t.ipo.clauses}>
            {plan.clauses.map((clause, index) => (
              <Txt key={clause} v="label" c="inkSoft">
                {`${index + 1}. ${clause}`}
              </Txt>
            ))}
          </Section>
          <Button
            testID="propose-ipo"
            label={t.ipo.propose}
            disabled={!plan.eligible}
            hint={plan.eligible ? undefined : t.ipo.notEligible}
            busy={act.busy !== null}
            onPress={() => void propose()}
          />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({ body: { gap: space.xl, paddingTop: space.sm } });
