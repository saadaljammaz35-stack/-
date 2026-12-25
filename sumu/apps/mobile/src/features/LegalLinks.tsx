import { Linking, StyleSheet, View } from 'react-native';
import { server } from '../lib/server.ts';
import { t } from '../strings/index.ts';
import { Press } from '../ui/Press.tsx';
import { Txt } from '../ui/Txt.tsx';

/** صفحات الخصوصية والشروط من الخادم نفسه، تنفتح في المتصفح. */
export function LegalLinks({
  note,
  support = false,
}: {
  readonly note?: string;
  readonly support?: boolean;
}) {
  const pages = ['terms', 'privacy', ...(support ? (['support'] as const) : [])] as const;
  return (
    <View style={styles.box}>
      {note === undefined ? null : (
        <Txt v="label" c="inkSoft" center>
          {note}
        </Txt>
      )}
      <View style={styles.links}>
        {pages.map((page) => (
          <Press
            key={page}
            testID={`open-${page}`}
            accessibilityRole="link"
            accessibilityLabel={t.legal[page]}
            onPress={() => void Linking.openURL(`${server.get()}/${page}`)}
            style={styles.link}
          >
            <Txt v="label" w="semibold" c="greenLink">
              {t.legal[page]}
            </Txt>
          </Press>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: 2 },
  links: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 },
  link: { paddingHorizontal: 10, justifyContent: 'center' },
});
