import { LocaleProvider } from 'expo-router';
import { useEffect, type PropsWithChildren } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { isRTLLanguage, useI18n } from '@/i18n';

/** Sets the document/root direction on web and the navigator direction everywhere. */
export function DirectionRoot({ children }: PropsWithChildren) {
  const { lang, isRTL } = useI18n();
  const direction = isRTL ? 'rtl' : 'ltr';

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    document.documentElement.lang = lang;
    document.documentElement.dir = isRTLLanguage(lang) ? 'rtl' : 'ltr';
  }, [lang]);

  return (
    <LocaleProvider direction={direction}>
      {Platform.OS === 'web' ? (
        // `dir` is a react-native-web prop: it flips flex rows and text alignment.
        <View style={styles.flex} {...({ dir: direction } as object)}>
          {children}
        </View>
      ) : (
        children
      )}
    </LocaleProvider>
  );
}

const styles = StyleSheet.create({ flex: { flex: 1 } });
