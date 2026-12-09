import * as Updates from 'expo-updates';
import { useEffect } from 'react';
import { Alert, I18nManager, Platform } from 'react-native';

import { isRTLLanguage, translate, useLanguage } from '@/i18n';

/**
 * Native layout direction is fixed when the JS bundle starts. When the chosen language
 * needs the other direction, flip I18nManager and reload once.
 */
export function useLayoutDirection(enabled: boolean) {
  const lang = useLanguage();

  useEffect(() => {
    if (!enabled || Platform.OS === 'web') return;
    const wantRTL = isRTLLanguage(lang);
    if (I18nManager.isRTL === wantRTL) return;
    I18nManager.allowRTL(wantRTL);
    I18nManager.forceRTL(wantRTL);
    Updates.reloadAsync().catch(() => {
      Alert.alert(translate(lang, 'account.restartTitle'), translate(lang, 'account.restartBody'));
    });
  }, [enabled, lang]);
}
