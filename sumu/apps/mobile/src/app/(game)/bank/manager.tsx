import type { FinanceSummaryDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { FlowBars, Ring } from '../../../features/charts.tsx';
import { useHidden } from '../../../features/phone.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { money, when } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Hero, HeroText } from '../../../ui/Hero.tsx';
import { Item } from '../../../ui/Item.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Money } from '../../../ui/Money.tsx';
import { Card, Detail, NavRow, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Stats } from '../../../ui/Stats.tsx';
import { Txt } from '../../../ui/Txt.tsx';

type Range = 'day' | 'week' | 'month';

export default function ManagerScreen() {
  const [range, setRange] = useState<Range>('week');
  const query = useRead('finance', { query: { range } });
  return (
    <Screen
      testID="manager"
      title={t.manager.title}
      fallback="/bank"
      background={colors.bankPaper}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <View style={styles.body}>
        <Segments<Range>
          label={t.manager.title}
          value={range}
          onChange={setRange}
          options={[
            { value: 'day', label: t.manager.ranges.day },
            { value: 'week', label: t.manager.ranges.week },
            { value: 'month', label: t.manager.ranges.month },
          ]}
        />
        <Load query={query}>{(summary) => <Report summary={summary} />}</Load>
      </View>
    </Screen>
  );
}

function Report({ summary }: { readonly summary: FinanceSummaryDto }) {
  const router = useRouter();
  const hidden = useHidden();
  const now = useServerNow();
  const { currency, wealth, previous } = summary;
  const show = (minor: string) => (hidden ? t.common.hidden : money(minor, currency));
  const slices = (items: FinanceSummaryDto['income']) =>
    items.map(({ category, amountMinor }) => ({
      id: category,
      label: t.statement.categories[category],
      minor: amountMinor,
    }));
  return (
    <>
      <Hero label={t.manager.wealth}>
        <Money
          testID="net-worth"
          minor={wealth.netMinor}
          currency={currency}
          hidden={hidden}
          decimals="auto"
          size={36}
          currencySize={17}
          color={colors.offWhite}
          spokenLabel={t.manager.wealth}
        />
        <HeroText>{t.manager.wealthAt(when(wealth.at, now))}</HeroText>
      </Hero>
      <Stats
        items={[
          {
            label: t.manager.in,
            minor: summary.inMinor,
            currency,
            hidden,
            icon: 'down',
            testID: 'flow-in',
          },
          {
            label: t.manager.out,
            minor: summary.outMinor,
            currency,
            hidden,
            icon: 'up',
            testID: 'flow-out',
          },
          { label: t.manager.net, minor: summary.netMinor, currency, hidden, icon: 'scales' },
          { label: t.manager.count, value: String(summary.count), icon: 'receipt' },
        ]}
      />
      <Txt v="label" c="inkSoft">
        {previous === null ? t.manager.noPrevious : t.manager.versus(show(previous.netMinor))}
      </Txt>
      {summary.count === 0 ? (
        <Card>
          <Txt c="inkSoft" center style={styles.nothing}>
            {t.manager.nothing}
          </Txt>
        </Card>
      ) : (
        <>
          <Section title={t.manager.chart}>
            <Card>
              <View style={styles.chart}>
                <FlowBars buckets={summary.buckets} currency={currency} hidden={hidden} />
              </View>
            </Card>
          </Section>
          {summary.income.length === 0 ? null : (
            <Section title={t.manager.income}>
              <Card>
                <View style={styles.chart}>
                  <Ring
                    label={t.manager.income}
                    slices={slices(summary.income)}
                    currency={currency}
                    hidden={hidden}
                  />
                </View>
              </Card>
            </Section>
          )}
          {summary.spending.length === 0 ? null : (
            <Section title={t.manager.spending}>
              <Card>
                <View style={styles.chart}>
                  <Ring
                    label={t.manager.spending}
                    slices={slices(summary.spending)}
                    currency={currency}
                    hidden={hidden}
                  />
                </View>
              </Card>
            </Section>
          )}
          <Button
            kind="secondary"
            icon="history"
            label={t.statement.title}
            onPress={() => router.push('/bank/transactions')}
          />
        </>
      )}
      <Comparison summary={summary} hidden={hidden} />
      <Section title={t.manager.wealth}>
        <Card>
          <Detail label={t.manager.cash} value={show(wealth.cashMinor)} />
          <Detail label={t.manager.savings} value={show(wealth.savingsMinor)} />
          <Detail label={t.manager.deposits} value={show(wealth.depositsMinor)} />
          {wealth.assets.map(({ kind, amountMinor }) => (
            <Detail key={kind} label={t.manager.assets[kind] ?? kind} value={show(amountMinor)} />
          ))}
          <Detail label={t.manager.liabilities} value={show(wealth.liabilitiesMinor)} />
          <Detail label={t.manager.wealth} value={show(wealth.netMinor)} strong last />
        </Card>
        <Txt v="label" c="inkSoft">
          {t.manager.explain}
        </Txt>
      </Section>
    </>
  );
}

/** تقرير المقارنة مع الذهبية والماسية: كل فئة الحين وقبل، بدون ما يغير أي رقم. */
function Comparison({
  summary: { comparison, comparisonTier, currency },
  hidden,
}: {
  readonly summary: FinanceSummaryDto;
  readonly hidden: boolean;
}) {
  const router = useRouter();
  const show = (minor: bigint) => (hidden ? t.common.hidden : money(minor.toString(), currency));
  if (comparison === null) {
    return (
      <Section title={t.manager.comparison}>
        <Card>
          <NavRow
            testID="comparison-locked"
            icon="lock"
            title={t.manager.comparisonLocked(t.membership.tiers[comparisonTier])}
            subtitle={t.manager.comparisonBody}
            onPress={() => router.push('/membership')}
            last
          />
        </Card>
      </Section>
    );
  }
  if (comparison.length === 0) return null;
  return (
    <Section title={t.manager.comparison}>
      <Card testID="comparison">
        {comparison.map((row, index) => {
          const net = BigInt(row.inMinor) - BigInt(row.outMinor);
          const before = BigInt(row.previousInMinor) - BigInt(row.previousOutMinor);
          return (
            <Item
              key={row.category}
              icon={net > before ? 'up' : net < before ? 'down' : 'minus'}
              tone={net > before ? 'green' : net < before ? 'red' : 'gray'}
              title={t.statement.categories[row.category]}
              subtitle={t.manager.versus(show(before))}
              value={show(net)}
              last={index === comparison.length - 1}
            />
          );
        })}
      </Card>
    </Section>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  chart: { paddingVertical: 14 },
  nothing: { paddingVertical: 18 },
});
