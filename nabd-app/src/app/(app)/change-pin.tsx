import { router } from 'expo-router';
import { Alert, Platform, View } from 'react-native';

import { Screen } from '@/components/ui';
import { PinSetup } from '@/features/security/PinSetup';
import { useI18n } from '@/i18n';

export default function ChangePinScreen() {
  const { t } = useI18n();
  return (
    <Screen edges={['bottom']}>
      <View style={{ flex: 1, justifyContent: 'center' }}>
        <PinSetup
          requireCurrent
          onDone={() => {
            router.back();
            if (Platform.OS === 'web') window.alert(t('pin.changed'));
            else Alert.alert(t('pin.changed'));
          }}
        />
      </View>
    </Screen>
  );
}
