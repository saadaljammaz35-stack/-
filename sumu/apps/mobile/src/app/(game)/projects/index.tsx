import { space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { ProjectItem } from '../../../features/projects.tsx';
import { PropertyPicture } from '../../../features/pictures.tsx';
import { useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { Item } from '../../../ui/Item.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Card, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Empty } from '../../../ui/States.tsx';

/** مشاريع البناء القائمة والسابقة، والأراضي الجاهزة. */
export default function Projects() {
  const router = useRouter();
  const query = useRead('projects', {}, { every: 60_000 });
  return (
    <Screen
      testID="projects"
      title={t.build.title}
      fallback="/property"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>
        {(data) => (
          <View style={styles.body}>
            {data.items.length === 0 && data.lands.length === 0 ? (
              <Empty
                icon="crane"
                title={t.build.empty}
                body={t.build.emptyBody}
                action={{
                  label: t.build.browse,
                  onPress: () => router.push('/property?type=land'),
                }}
              />
            ) : null}
            {data.items.length === 0 ? null : (
              <Section title={t.build.mine}>
                {data.items.map((project) => (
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
            {data.lands.length === 0 ? null : (
              <Section title={t.build.lands}>
                <Card>
                  {data.lands.map((land, index) => (
                    <Item
                      key={land.id}
                      testID={`land-${index}`}
                      leading={
                        <PropertyPicture
                          type="land"
                          cityId={land.cityId}
                          width={52}
                          height={52}
                          round={13}
                        />
                      }
                      title={land.title}
                      subtitle={[
                        land.cityName,
                        t.build.area(land.area.toLocaleString('en-US')),
                        ...(land.companyName === null ? [] : [land.companyName]),
                      ].join('، ')}
                      minor={land.valueMinor}
                      currency={land.currency}
                      onPress={() =>
                        router.push({ pathname: '/projects/new', params: { id: land.id } })
                      }
                      last={index === data.lands.length - 1}
                    />
                  ))}
                </Card>
              </Section>
            )}
          </View>
        )}
      </Load>
    </Screen>
  );
}

const styles = StyleSheet.create({ body: { gap: space.xl, paddingTop: space.sm } });
