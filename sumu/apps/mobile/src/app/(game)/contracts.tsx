import { space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { ApplicationItem, fieldIcon } from '../../features/jobs.tsx';
import { LoanItem } from '../../features/loans.tsx';
import { CompanyLogo } from '../../features/pictures.tsx';
import { ProjectItem } from '../../features/projects.tsx';
import { dateOnly, money, percent } from '../../lib/format.ts';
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
  const loans = useRead('financing', { query: {} }).data?.loans ?? [];
  const leased = (useRead('myProperties', {}).data?.items ?? []).filter(
    ({ use }) => use === 'lease',
  );
  const business = useRead('companies', {}).data;
  const invites = business?.invites ?? [];
  const shares = (business?.companies ?? []).filter(({ sharePpm }) => sharePpm > 0);
  // المشروع يصير عقد بعد ما يوقّع اللاعب عرض المقاول.
  const building = (useRead('projects', { query: {} }).data?.items ?? []).filter(
    ({ status }) => status === 'building' || status === 'payment',
  );
  const athlete = useRead('clubs', {}).data?.athlete ?? null;
  const signed = athlete?.contract ?? null;
  const clubOffers = athlete?.offers ?? [];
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
          const running = loans.filter(({ closedAt }) => closedAt === null);
          if (
            contracts.length === 0 &&
            offers.length === 0 &&
            running.length === 0 &&
            leased.length === 0 &&
            invites.length === 0 &&
            shares.length === 0 &&
            building.length === 0 &&
            signed === null &&
            clubOffers.length === 0
          ) {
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
              {offers.length + invites.length + clubOffers.length === 0 ? null : (
                <Section title={t.contracts.waiting}>
                  {offers.length === 0 ? null : (
                    <Card>
                      {offers.map((offer, index) => (
                        <ApplicationItem
                          key={offer.id}
                          application={offer}
                          last={index === offers.length - 1}
                        />
                      ))}
                    </Card>
                  )}
                  {invites.map(({ company, founder, sharePpm }) => (
                    <Item
                      boxed
                      key={company.id}
                      leading={<CompanyLogo logo={company.logo} colour={company.colour} />}
                      title={company.name}
                      subtitle={t.contracts.partnership(founder)}
                      value={percent(sharePpm)}
                      onPress={() => router.push('/company')}
                    />
                  ))}
                  {clubOffers.map((offer) => (
                    <Item
                      boxed
                      key={offer.id}
                      icon="ball"
                      title={offer.clubName}
                      subtitle={`${t.contracts.club}، ${t.contracts.clubWage(money(offer.wageMinor, 'SAR'))}`}
                      onPress={() => router.push('/clubs/athlete')}
                    />
                  ))}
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
              {signed === null ? null : (
                <Section title={t.contracts.club}>
                  <Item
                    boxed
                    icon="ball"
                    title={signed.clubName}
                    subtitle={t.contracts.clubWage(money(signed.wageMinor, 'SAR'))}
                    onPress={() => router.push('/clubs/athlete')}
                  />
                </Section>
              )}
              {shares.length === 0 ? null : (
                <Section title={t.contracts.companies}>
                  <Card>
                    {shares.map((company, index) => (
                      <Item
                        key={company.id}
                        leading={<CompanyLogo logo={company.logo} colour={company.colour} />}
                        title={company.name}
                        subtitle={t.contracts.share(percent(company.sharePpm, 1))}
                        onPress={() =>
                          router.push({
                            pathname: '/company/[id]',
                            params: { id: company.id, tab: 'owners' },
                          })
                        }
                        last={index === shares.length - 1}
                      />
                    ))}
                  </Card>
                </Section>
              )}
              {building.length === 0 ? null : (
                <Section title={t.contracts.building}>
                  {building.map((project) => (
                    <ProjectItem
                      key={project.id}
                      project={project}
                      onPress={() =>
                        router.push({ pathname: '/projects/[id]', params: { id: project.id } })
                      }
                    />
                  ))}
                </Section>
              )}
              {running.length === 0 ? null : (
                <Section title={t.contracts.loans}>
                  <Card>
                    {running.map((loan, index) => (
                      <LoanItem
                        key={loan.id}
                        loan={loan}
                        onPress={() =>
                          router.push({ pathname: '/bank/loans/[id]', params: { id: loan.id } })
                        }
                        last={index === running.length - 1}
                      />
                    ))}
                  </Card>
                </Section>
              )}
              {leased.length === 0 ? null : (
                <Section title={t.contracts.leases}>
                  <Card>
                    {leased.map((property, index) => (
                      <Item
                        key={property.id}
                        icon="key"
                        title={property.title}
                        subtitle={`${property.districtName}، ${property.cityName}`}
                        onPress={() =>
                          router.push({ pathname: '/property/[id]', params: { id: property.id } })
                        }
                        last={index === leased.length - 1}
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
