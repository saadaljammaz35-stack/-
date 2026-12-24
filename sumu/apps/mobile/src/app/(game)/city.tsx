import { civilAt, CURRENCIES } from '@sumu/economy';
import { colors, space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useServerNow } from '../../lib/clock.ts';
import { clock, money, symbol } from '../../lib/format.ts';
import { useHome } from '../../lib/queries.ts';
import { t } from '../../strings/index.ts';
import { Button } from '../../ui/Button.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { Card, Detail } from '../../ui/Rows.tsx';
import { Screen } from '../../ui/Screen.tsx';
import { Txt } from '../../ui/Txt.tsx';

export default function City() {
  const city = useHome().data?.city;
  const now = useServerNow(10_000);
  const router = useRouter();
  if (city === undefined) return null;
  return (
    <Screen title={t.city.title} fallback="/" testID="city">
      <View style={styles.hero}>
        <Icon name="pin" size={34} color={colors.green} />
        <Txt v="title" w="bold" c="inkStrong" center>
          {`${city.name}، ${city.countryName}`}
        </Txt>
      </View>
      <View style={styles.body}>
        <Card>
          <Detail label={t.city.localTime} value={clock(civilAt(now, city.timeZone))} strong />
          <Detail label={t.city.salaryTime} value={t.city.salaryTimeValue} />
          <Detail
            label={t.city.currency}
            value={`${CURRENCIES[city.currency].nameAr} (${symbol(city.currency)})`}
          />
          <Detail label={t.city.living} value={money(city.livingCostDailyMinor, city.currency)} />
          <Detail label={t.city.opportunities} value={city.opportunities} last />
        </Card>
        <Button
          testID="open-travel"
          icon="plane"
          label={t.travel.title}
          onPress={() => router.push('/travel')}
        />
        <Notice text={t.city.note} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', gap: space.sm, paddingVertical: space.lg },
  body: { gap: space.lg },
});
