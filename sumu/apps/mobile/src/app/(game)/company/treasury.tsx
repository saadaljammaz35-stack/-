import type { CompanyDetailsDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { HeroMoney } from '../../../features/company.tsx';
import { SendMoneySheet } from '../../../features/payments.tsx';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { money, when } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Hero, HeroText } from '../../../ui/Hero.tsx';
import { Item } from '../../../ui/Item.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Card, NavRow, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Empty } from '../../../ui/States.tsx';
import { Txt } from '../../../ui/Txt.tsx';

/** تحويلات خزينة الشركة: من نفذ كل عملية، والدفع لغيرها، وطلب الدفع باسمها. */
export default function Treasury() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const company = useRead('company', { params: { id } });
  return (
    <Screen
      testID="treasury"
      title={t.treasury.title}
      fallback={{ pathname: '/company/[id]', params: { id } }}
      onRefresh={() => void company.refetch()}
      refreshing={company.isRefetching}
      background={colors.bankPaper}
    >
      <Load query={company}>{(data) => <Body data={data} />}</Load>
    </Screen>
  );
}

function Body({ data }: { readonly data: CompanyDetailsDto }) {
  const router = useRouter();
  const now = useServerNow();
  const { id, currency, status } = data.company;
  const [sending, setSending] = useState(false);
  const history = useInfiniteQuery({
    queryKey: ['companyPayments', { params: { id } }],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      api(
        'companyPayments',
        { params: { id }, query: { cursor: pageParam, limit: 20 } },
        { signal },
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const rows = history.data?.pages.flatMap(({ items }) => items) ?? [];
  const live = data.permissions.includes('money') && status === 'active';
  return (
    <View style={styles.body}>
      <Hero label={t.company.cash}>
        <HeroMoney
          testID="treasury-cash"
          minor={data.cashMinor}
          currency={currency}
          label={t.company.cash}
        />
        <HeroText>{`${t.company.dues}: ${money(data.nextDuesMinor, currency)}`}</HeroText>
      </Hero>
      {live ? (
        <>
          <Button
            testID="treasury-send"
            icon="transfer"
            label={t.treasury.send}
            onPress={() => setSending(true)}
          />
          <Card>
            <NavRow
              testID="treasury-requests"
              icon="receipt"
              title={t.treasury.requestsRow}
              subtitle={t.pay.requestsHint}
              onPress={() =>
                router.push({
                  pathname: '/transfer/requests',
                  params: { company: id, currency },
                })
              }
              last
            />
          </Card>
        </>
      ) : null}
      <Section title={t.treasury.history}>
        <Load query={history}>
          {() =>
            rows.length === 0 ? (
              <Empty icon="history" title={t.treasury.empty} body={t.treasury.emptyBody} />
            ) : (
              <>
                <Card>
                  {rows.map((row, index) => (
                    <Item
                      key={row.id}
                      testID="treasury-row"
                      icon={row.direction === 'in' ? 'arrowIn' : 'arrowOut'}
                      tone={row.direction === 'in' ? 'green' : 'gray'}
                      title={row.other.name}
                      subtitle={[
                        when(row.createdAt, now),
                        t.treasury.by(row.by),
                        ...(row.note === null ? [] : [row.note]),
                      ].join('، ')}
                      minor={row.direction === 'in' ? row.amountMinor : `-${row.amountMinor}`}
                      currency={row.currency}
                      last={index === rows.length - 1}
                    />
                  ))}
                </Card>
                {history.hasNextPage ? (
                  <Button
                    kind="quiet"
                    label={t.common.loadMore}
                    busy={history.isFetchingNextPage}
                    onPress={() => void history.fetchNextPage()}
                  />
                ) : null}
              </>
            )
          }
        </Load>
      </Section>
      <Txt v="label" c="inkSoft">
        {t.treasury.rules}
      </Txt>
      {sending ? (
        <SendMoneySheet treasury={{ id, currency }} onClose={() => setSending(false)} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({ body: { gap: space.lg } });
