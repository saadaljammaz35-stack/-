import type { BankFoundingDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { BankLogo, transferPrice } from '../../../../features/banks.tsx';
import { useHidden } from '../../../../features/phone.ts';
import { dateOnly, money } from '../../../../lib/format.ts';
import { useHome, useRead } from '../../../../lib/queries.ts';
import { t } from '../../../../strings/index.ts';
import { Button } from '../../../../ui/Button.tsx';
import { Item } from '../../../../ui/Item.tsx';
import { Load } from '../../../../ui/Load.tsx';
import { Notice } from '../../../../ui/Notice.tsx';
import { Progress } from '../../../../ui/Progress.tsx';
import { Card, Detail, Section } from '../../../../ui/Rows.tsx';
import { Screen } from '../../../../ui/Screen.tsx';
import { Tag, Tags } from '../../../../ui/Tag.tsx';
import { Txt } from '../../../../ui/Txt.tsx';

/** البنوك كلها بأسعارها وضمان ودائعك فيها، وطريقك لتأسيس بنكك. */
export default function Banks() {
  const router = useRouter();
  const hidden = useHidden();
  const demo = useHome().data?.world.kind === 'demo';
  const query = useRead('banks', {});
  const claims = useRead('depositClaims', {});
  return (
    <Screen
      testID="banks"
      title={t.banks.title}
      fallback="/bank"
      background={colors.bankPaper}
      onRefresh={() => {
        void query.refetch();
        void claims.refetch();
      }}
      refreshing={query.isRefetching}
    >
      <Load query={query}>
        {(data) => (
          <View style={styles.body}>
            <Notice
              icon="shield"
              tone="success"
              text={t.banks.insured(money(data.coverageMinor, 'SAR'))}
            />
            <Card>
              {data.items.map((bank, index) => (
                <Item
                  key={bank.id}
                  testID={`bank-${bank.kind}-${index}`}
                  leading={<BankLogo bank={bank} />}
                  title={bank.name}
                  subtitle={bank.slogan === '' ? t.banks.kinds[bank.kind] : bank.slogan}
                  {...(bank.myAccounts === 0
                    ? {}
                    : { minor: bank.myTotalMinor, currency: 'SAR' as const, hidden })}
                  onPress={() =>
                    router.push({ pathname: '/bank/banks/[id]', params: { id: bank.id } })
                  }
                  last={index === data.items.length - 1}
                >
                  <Tags>
                    <Tag text={t.banks.kinds[bank.kind]} tone="gray" />
                    <Tag text={`${t.banks.transfer}: ${transferPrice(bank.terms)}`} tone="mint" />
                    {bank.reputation === null ? null : (
                      <Tag
                        text={`${t.banks.reputation} ${t.banks.of100(bank.reputation)}`}
                        tone="gold"
                      />
                    )}
                    {bank.status === 'open' ? null : (
                      <Tag text={t.banks.status[bank.status]} tone="red" />
                    )}
                  </Tags>
                </Item>
              ))}
            </Card>
            {claims.data === undefined || claims.data.items.length === 0 ? null : (
              <Section title={t.banks.claims}>
                {claims.data.items.map((claim) => (
                  <Card key={claim.id}>
                    <Detail label={claim.bank} value={dateOnly(claim.decidedAt)} strong />
                    <Detail
                      label={t.banks.claimPaid}
                      value={money(
                        (BigInt(claim.insuredMinor) + BigInt(claim.paidMinor)).toString(),
                        'SAR',
                      )}
                    />
                    <Detail
                      label={t.banks.claimLeft}
                      value={money(
                        (BigInt(claim.claimMinor) - BigInt(claim.paidMinor)).toString(),
                        'SAR',
                      )}
                      last
                    />
                  </Card>
                ))}
              </Section>
            )}
            {demo ? null : <Founding founding={data.founding} />}
          </View>
        )}
      </Load>
    </Screen>
  );
}

function Founding({ founding }: { readonly founding: BankFoundingDto }) {
  const router = useRouter();
  const mine = founding.bankId;
  if (mine !== null) {
    return (
      <Button
        testID="open-desk"
        label={t.banks.manage}
        onPress={() => router.push({ pathname: '/bank/banks/desk/[id]', params: { id: mine } })}
      />
    );
  }
  const share = Number(founding.haveMinor) / Number(founding.capitalMinor);
  return (
    <Section title={t.banks.found}>
      <Txt c="inkSoft">{t.banks.foundBody}</Txt>
      <Card>
        <Detail label={t.banks.capital}>
          <Tag
            text={money(founding.capitalMinor, 'SAR')}
            tone={founding.capitalMet ? 'mint' : 'gold'}
            {...(founding.capitalMet ? { icon: 'check' as const } : {})}
          />
        </Detail>
        <Detail label={t.banks.have} value={money(founding.haveMinor, 'SAR')} />
        <View style={styles.progress}>
          <Progress value={Math.min(1, share)} label={t.banks.capital} />
        </View>
        <Detail label={t.banks.credit} last>
          <Tag
            text={
              founding.creditMet ? founding.grade : `${founding.grade}، ${t.banks.needExcellent}`
            }
            tone={founding.creditMet ? 'mint' : 'gold'}
            {...(founding.creditMet ? { icon: 'check' as const } : {})}
          />
        </Detail>
      </Card>
      <Button
        testID="found-bank"
        label={t.banks.found}
        disabled={!founding.canFound}
        hint={founding.canFound ? undefined : t.banks.notReady}
        onPress={() => router.push('/bank/banks/new')}
      />
    </Section>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.xl, paddingTop: space.sm },
  progress: { paddingBottom: 12 },
});
