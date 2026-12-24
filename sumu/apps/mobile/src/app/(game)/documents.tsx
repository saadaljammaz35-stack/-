import { space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { fieldIcon } from '../../features/jobs.tsx';
import { dateOnly } from '../../lib/format.ts';
import { useHome, useRead } from '../../lib/queries.ts';
import { t } from '../../strings/index.ts';
import { Item } from '../../ui/Item.tsx';
import { Load } from '../../ui/Load.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { Card, NavRow, Section } from '../../ui/Rows.tsx';
import { Screen } from '../../ui/Screen.tsx';
import { Empty } from '../../ui/States.tsx';

export default function DocumentsScreen() {
  const router = useRouter();
  const home = useHome().data;
  const query = useRead('study', {});
  const official = useRead('government', {}).data?.documents ?? [];
  if (home === undefined) return null;
  return (
    <Screen
      testID="documents"
      title={t.documents.title}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>
        {({ courses }) => {
          const done = courses.filter(({ status }) => status === 'done');
          return (
            <View style={styles.body}>
              <Card>
                <NavRow
                  icon="person"
                  title={t.documents.id}
                  subtitle={home.character.displayName}
                  onPress={() => router.push('/profile')}
                />
                {official.map((document) => (
                  <NavRow
                    key={document.id}
                    testID={`official-${document.kind}`}
                    icon="passport"
                    title={document.name}
                    subtitle={
                      document.valid
                        ? t.government.has(dateOnly(document.expiresAt))
                        : t.government.expired
                    }
                    onPress={() => router.push('/government?tab=documents')}
                  />
                ))}
                <NavRow
                  testID="open-government"
                  icon="flag"
                  title={t.government.title}
                  onPress={() => router.push('/government')}
                  last
                />
              </Card>
              <Section title={t.documents.certificates}>
                {done.length === 0 ? (
                  <Empty
                    icon="book"
                    title={t.documents.noCertificates}
                    body={t.documents.noCertificatesBody}
                    action={{ label: t.study.title, onPress: () => router.push('/study') }}
                  />
                ) : (
                  <Card>
                    {done.map((course, index) => (
                      <Item
                        key={course.id}
                        testID="certificate"
                        icon={fieldIcon(course.field.id)}
                        tone="gold"
                        title={course.name}
                        subtitle={
                          course.completedAt === null
                            ? undefined
                            : t.documents.issued(dateOnly(course.completedAt))
                        }
                        last={index === done.length - 1}
                      />
                    ))}
                  </Card>
                )}
              </Section>
              <Notice text={t.documents.virtual} />
            </View>
          );
        }}
      </Load>
    </Screen>
  );
}

const styles = StyleSheet.create({ body: { gap: space.xl, paddingTop: space.sm } });
