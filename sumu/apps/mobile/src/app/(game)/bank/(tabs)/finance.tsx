import type { LoanProductDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { CreditGauge, LoanItem, PRODUCT_ICON } from '../../../../features/loans.tsx';
import { useHidden } from '../../../../features/phone.ts';
import { bps, money } from '../../../../lib/format.ts';
import { useHome, useRead } from '../../../../lib/queries.ts';
import { t } from '../../../../strings/index.ts';
import { Hero, HeroText } from '../../../../ui/Hero.tsx';
import { Item } from '../../../../ui/Item.tsx';
import { Load } from '../../../../ui/Load.tsx';
import { Press } from '../../../../ui/Press.tsx';
import { Card, NavRow, Section } from '../../../../ui/Rows.tsx';
import { Screen } from '../../../../ui/Screen.tsx';
import { Segments } from '../../../../ui/Segments.tsx';
import { Stats } from '../../../../ui/Stats.tsx';
import { Txt } from '../../../../ui/Txt.tsx';

/** تبويب التمويل: قدرتك من دخلك وسجلك، والمنتجات بحدها لك، وتمويلاتك القايمة. */
export default function Finance() {
  const router = useRouter();
  const hidden = useHidden();
  const demo = useHome().data?.world.kind === 'demo';
  const { companyId: asked } = useLocalSearchParams<{ companyId?: string }>();
  const [companyId, setCompany] = useState(asked ?? 'me');
  const query = useRead('financing', {
    query: companyId === 'me' ? {} : { companyId },
  });
  const credit = useRead('credit', { query: companyId === 'me' ? {} : { companyId } });
  const apply = (product: LoanProductDto) =>
    router.push({
      pathname: '/bank/finance/apply',
      params: { product: product.id, ...(companyId === 'me' ? {} : { companyId }) },
    });
  return (
    <Screen
      testID="finance"
      title={t.financing.title}
      back={false}
      background={colors.bankPaper}
      nav={<View />}
      onRefresh={() => {
        void query.refetch();
        void credit.refetch();
      }}
      refreshing={query.isRefetching}
    >
      <Load query={query}>
        {(data) => (
          <View style={styles.body}>
            {data.companies.length === 0 ? null : (
              <Segments
                label={t.financing.forCompany}
                value={companyId}
                onChange={setCompany}
                options={[
                  { value: 'me', label: t.financing.me },
                  ...data.companies.map(({ id, name }) => ({ value: id, label: name })),
                ]}
              />
            )}
            <Press
              testID="open-credit"
              accessibilityLabel={`${t.financing.grade}، ${t.credit.grades[data.grade]}`}
              onPress={() =>
                router.push({
                  pathname: '/bank/credit',
                  params: companyId === 'me' ? {} : { companyId },
                })
              }
            >
              <Hero label={t.financing.grade}>
                <CreditGauge
                  onDark
                  grade={data.grade}
                  score={data.score}
                  min={credit.data?.min ?? 300}
                  max={credit.data?.max ?? 850}
                />
                <HeroText>{t.financing.openCredit}</HeroText>
              </Hero>
            </Press>
            <Stats
              columns={3}
              items={[
                {
                  label: t.financing.income,
                  minor: data.dailyIncomeMinor,
                  currency: data.currency,
                  hidden,
                },
                {
                  label: t.financing.dues,
                  minor: data.dailyDuesMinor,
                  currency: data.currency,
                  hidden,
                },
                {
                  label: t.financing.room,
                  minor: data.roomMinor,
                  currency: data.currency,
                  hidden,
                },
              ]}
            />
            <Section title={t.financing.products}>
              <Card>
                {data.products.map((product, index) => (
                  <Item
                    key={product.id}
                    testID={`product-${product.id}`}
                    icon={PRODUCT_ICON[product.id]}
                    tone={product.blocked === null ? 'green' : 'gray'}
                    title={product.name}
                    subtitle={product.blocked ?? product.about}
                    value={
                      product.blocked !== null
                        ? undefined
                        : product.maxMinor === null
                          ? t.financing.ofPrice(bps(product.assetBps))
                          : t.financing.upTo(money(product.maxMinor, product.currency))
                    }
                    onPress={product.blocked === null && !demo ? () => apply(product) : undefined}
                    last={index === data.products.length - 1}
                  />
                ))}
              </Card>
            </Section>
            <Section title={t.financing.mine}>
              {data.loans.length === 0 ? (
                <Txt c="inkSoft">{t.financing.none}</Txt>
              ) : (
                <Card>
                  {data.loans.map((loan, index) => (
                    <LoanItem
                      key={loan.id}
                      loan={loan}
                      onPress={() =>
                        router.push({ pathname: '/bank/loans/[id]', params: { id: loan.id } })
                      }
                      last={index === data.loans.length - 1}
                    />
                  ))}
                </Card>
              )}
            </Section>
            {data.closed.length === 0 ? null : (
              <Section title={t.financing.closed}>
                <Card>
                  {data.closed.map((loan, index) => (
                    <LoanItem
                      key={loan.id}
                      loan={loan}
                      onPress={() =>
                        router.push({ pathname: '/bank/loans/[id]', params: { id: loan.id } })
                      }
                      last={index === data.closed.length - 1}
                    />
                  ))}
                </Card>
              </Section>
            )}
            <Card>
              <NavRow
                testID="open-banks"
                icon="bank"
                title={t.financing.banksLink}
                subtitle={t.financing.banksHint}
                onPress={() => router.push('/bank/banks')}
              />
              <NavRow
                testID="open-fx"
                icon="globe"
                title={t.financing.fxLink}
                subtitle={t.financing.fxHint}
                onPress={() => router.push('/bank/fx')}
                last
              />
            </Card>
          </View>
        )}
      </Load>
    </Screen>
  );
}

const styles = StyleSheet.create({ body: { gap: space.xl, paddingTop: space.sm } });
