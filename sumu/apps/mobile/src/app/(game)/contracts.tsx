import { space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { ApplicationItem, fieldIcon } from '../../features/jobs.tsx';
import { dateOnly } from '../../lib/format.ts';
import { useRead } from '../../lib/queries.ts';
import { t } from '../../strings/index.ts';
import { Item } from '../../ui/Item.tsx';
import { Load } from '../../ui/Load.tsx';
import { Card, Section } from '../../ui/Rows.tsx';
import { Screen } from '../../ui/Screen.tsx';
import { Empty } from '../../ui/States.tsx';

/** كل ما وقّعه اللاعب وما ينتظر توقيعه في مكان واحد (القسم 24). */
export default function ContractsScreen() {
  const router = useRouter();
  const query = useRead('careers', {});
  return (
    <Screen
      testID="contracts"
      title={t.contracts.title}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>
        {({ contracts, applications }) => {
          const offers = applications.filter(({ status }) => status === 'offer');
          if (contracts.length === 0 && offers.length === 0) {
            return (
              <Empty
                icon="signature"
                title={t.contracts.empty}
                body={t.contracts.emptyBody}
                action={{ label: t.jobs.browse, onPress: () => router.push('/jobs?tab=open') }}
              />
            );
          }
          return (
            <View style={styles.body}>
              {offers.length === 0 ? null : (
                <Section title={t.contracts.waiting}>
                  <Card>
                    {offers.map((offer, index) => (
                      <ApplicationItem
                        key={offer.id}
                        application={offer}
                        last={index === offers.length - 1}
                      />
                    ))}
                  </Card>
                </Section>
              )}
              {contracts.length === 0 ? null : (
                <Section title={t.contracts.active}>
                  <Card>
                    {contracts.map((contract, index) => (
                      <Item
                        key={contract.id}
                        icon={fieldIcon(contract.field.id)}
                        title={contract.title}
                        subtitle={`${t.contracts.employment}، ${contract.employer}`}
                        value={dateOnly(contract.startsAt)}
                        onPress={() =>
                          router.push({
                            pathname: '/jobs/contract/[id]',
                            params: { id: contract.id },
                          })
                        }
                        last={index === contracts.length - 1}
                      />
                    ))}
                  </Card>
                </Section>
              )}
            </View>
          );
        }}
      </Load>
    </Screen>
  );
}

const styles = StyleSheet.create({ body: { gap: space.xl, paddingTop: space.sm } });
