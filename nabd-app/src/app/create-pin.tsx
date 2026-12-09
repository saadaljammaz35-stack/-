import { View } from 'react-native';

import { Screen } from '@/components/ui';
import { PinSetup } from '@/features/security/PinSetup';

export default function CreatePinScreen() {
  return (
    <Screen>
      <View style={{ flex: 1, justifyContent: 'center' }}>
        <PinSetup />
      </View>
    </Screen>
  );
}
