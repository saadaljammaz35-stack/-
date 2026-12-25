import { colors, space } from '@sumu/ui';
import Constants from 'expo-constants';
import { StyleSheet, View } from 'react-native';
import { LegalLinks } from '../../features/LegalLinks.tsx';
import { t } from '../../strings/index.ts';
import { Icon } from '../../ui/Icon.tsx';
import { Logo } from '../../ui/Logo.tsx';
import { Card } from '../../ui/Rows.tsx';
import { Screen } from '../../ui/Screen.tsx';
import { Txt } from '../../ui/Txt.tsx';

export default function About() {
  return (
    <Screen title={t.about.title} fallback="/" testID="about">
      <View style={styles.hero}>
        <Logo width={168} />
        <Txt w="semibold" c="greenLink">
          {t.common.slogan}
        </Txt>
      </View>
      <View style={styles.body}>
        <Txt>{t.about.body}</Txt>
        <Card tone="mint">
          {t.about.points.map((point) => (
            <View key={point} style={styles.point}>
              <Icon name="check" size={19} color={colors.green} weight={2.3} />
              <Txt style={styles.text}>{point}</Txt>
            </View>
          ))}
        </Card>
        <LegalLinks support />
        <Txt v="label" c="inkFaint" center>
          {t.about.version(Constants.expoConfig?.version ?? '')}
        </Txt>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', gap: space.sm, paddingVertical: space.xl },
  body: { gap: space.lg },
  point: { flexDirection: 'row', gap: 10, paddingVertical: 10 },
  text: { flex: 1 },
});
