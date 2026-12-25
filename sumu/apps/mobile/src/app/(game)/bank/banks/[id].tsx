import { colors, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { BankCards, BankLogo, BankPrices } from '../../../../features/banks.tsx';
import { useHidden } from '../../../../features/phone.ts';
import { dateOnly, money } from '../../../../lib/format.ts';
import { useHome, useRead } from '../../../../lib/queries.ts';
import { t } from '../../../../strings/index.ts';
import { Button } from '../../../../ui/Button.tsx';
import { Load } from '../../../../ui/Load.tsx';
import { Notice } from '../../../../ui/Notice.tsx';
import { Card, Detail, NavRow, Section } from '../../../../ui/Rows.tsx';
import { Screen } from '../../../../ui/Screen.tsx';
import { Tag, Tags } from '../../../../ui/Tag.tsx';
import { Txt } from '../../../../ui/Txt.tsx';

/** صفحة بنك: أسعاره وفروعه وسمعته، وفلوسك المضمونة فيه، والخدمات اللي تطلبها منه. */
export default function BankPage() {
  const { id: asked } = useLocalSearchParams<{ id: string }>();
  // أيقونة «بنك المدى» على الرئيسية تفتح البنك الخاص الأول، ورقمه يختلف من عالم لعالم.
  const byName = asked === 'mada';
  const banks = useRead('banks', {}, { enabled: byName });
  const id = byName ? banks.data?.items.find(({ kind }) => kind === 'private')?.id : asked;
  if (id !== undefined) return <BankView id={id} />;
  return (
    <Screen
      testID="bank-page"
      title={t.banks.title}
      fallback="/bank/banks"
      background={colors.bankPaper}
    >
      <Load query={banks}>{() => null}</Load>
    </Screen>
  );
}

function BankView({ id }: { readonly id: string }) {
  const router = useRouter();
  const hidden = useHidden();
  const demo = useHome().data?.world.kind === 'demo';
  const query = useRead('bank', { params: { id } });
  return (
    <Screen
      testID="bank-page"
      title={query.data?.name ?? t.banks.title}
      fallback="/bank/banks"
      background={colors.bankPaper}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>
        {(bank) => {
          const closed = bank.status === 'closed';
          const stopped = (activity: (typeof bank.restricted)[number]) =>
            closed || bank.restricted.includes(activity);
          return (
            <View style={styles.body}>
              <View style={styles.head}>
                <BankLogo bank={bank} size={64} />
                <View style={styles.name}>
                  <Txt v="heading" w="bold" c="inkStrong">
                    {bank.name}
                  </Txt>
                  <Tags>
                    <Tag text={t.banks.kinds[bank.kind]} tone="gray" />
                    {bank.status === 'open' ? null : (
                      <Tag text={t.banks.status[bank.status]} tone="red" />
                    )}
                  </Tags>
                </View>
              </View>
              {bank.slogan === '' ? null : <Txt c="inkSoft">{bank.slogan}</Txt>}
              {bank.restricted.length === 0 ? null : (
                <Notice
                  tone="warning"
                  text={t.banks.restricted(
                    bank.restricted.map((activity) => t.banks.activity[activity]).join('، '),
                  )}
                />
              )}
              {bank.managed ? (
                <Button
                  testID="open-desk"
                  label={t.banks.manage}
                  onPress={() =>
                    router.push({ pathname: '/bank/banks/desk/[id]', params: { id: bank.id } })
                  }
                />
              ) : null}
              {bank.myAccounts === 0 ? null : (
                <>
                  <Card tone="mint">
                    <Detail
                      label={t.banks.myMoney}
                      value={hidden ? t.common.hidden : money(bank.myTotalMinor, 'SAR')}
                      strong
                    />
                    <Detail
                      label={t.banks.myInsured}
                      value={hidden ? t.common.hidden : money(bank.myInsuredMinor, 'SAR')}
                      last
                    />
                  </Card>
                  {BigInt(bank.myTotalMinor) > BigInt(bank.myInsuredMinor) ? (
                    <Notice tone="warning" icon="shield" text={t.banks.overInsured} />
                  ) : null}
                </>
              )}
              {demo || (stopped('accounts') && stopped('lending')) ? null : (
                <Card>
                  {stopped('accounts') ? null : (
                    <NavRow
                      testID="open-account-here"
                      icon="wallet"
                      title={t.banks.openHere}
                      onPress={() =>
                        router.push({
                          pathname: '/bank/new-account',
                          params: { bankId: bank.id },
                        })
                      }
                      last={stopped('lending')}
                    />
                  )}
                  {stopped('lending') ? null : (
                    <NavRow
                      testID="finance-here"
                      icon="coins"
                      title={t.banks.financeHere}
                      onPress={() =>
                        router.push({
                          pathname: '/bank/finance/apply',
                          params: { product: 'personal', bankId: bank.id },
                        })
                      }
                      last
                    />
                  )}
                </Card>
              )}
              <Section title={t.banks.prices}>
                <Card>
                  <BankPrices bank={bank} />
                </Card>
              </Section>
              <BankCards bank={bank} />
              <Card>
                {bank.reputation === null ? null : (
                  <Detail label={t.banks.reputation} value={t.banks.of100(bank.reputation)} />
                )}
                {bank.founder === null ? null : (
                  <Detail label={t.banks.founder} value={bank.founder} />
                )}
                <Detail label={t.banks.branches} value={bank.branches.join('، ')} />
                <Detail label={t.banks.since} value={dateOnly(bank.foundedAt)} last />
              </Card>
            </View>
          );
        }}
      </Load>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  name: { flex: 1, gap: 6 },
});
