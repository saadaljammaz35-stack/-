import { space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useHidden } from '../../../features/phone.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { fullDate, until } from '../../../lib/format.ts';
import { useHome } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Money } from '../../../ui/Money.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Card, Detail } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Empty } from '../../../ui/States.tsx';

export default function Salary() {
  const router = useRouter();
  const home = useHome().data;
  const now = useServerNow();
  const hidden = useHidden();
  if (home === undefined) return null;
  const { job, nextSalary } = home;
  return (
    <Screen title={t.salary.title} fallback="/bank" testID="salary">
      {job === null || nextSalary === null ? (
        <Empty
          icon="briefcase"
          title={t.bank.noJob}
          body={t.bank.noJobBody}
          action={{ label: t.bank.browse, onPress: () => router.replace('/jobs?tab=open') }}
        />
      ) : (
        <View style={styles.body}>
          <Card>
            <Detail label={t.salary.employer} value={job.employer} />
            <Detail label={t.salary.job} value={job.title} />
            <Detail label={t.salary.amount}>
              <Money
                minor={nextSalary.amountMinor}
                currency={nextSalary.currency}
                hidden={hidden}
                size={19}
                spokenLabel={t.salary.amount}
              />
            </Detail>
            <Detail label={t.salary.next} value={fullDate(nextSalary.at)} />
            <Detail label={t.salary.left} value={until(nextSalary.at, now)} strong last />
          </Card>
          <Notice text={t.salary.note} />
          {home.world.kind === 'demo' ? null : (
            <Button
              kind="secondary"
              icon="briefcase"
              label={t.jobs.openContract}
              onPress={() => router.push('/jobs')}
            />
          )}
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({ body: { gap: space.lg, paddingTop: space.sm } });
