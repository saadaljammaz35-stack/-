import * as LocalAuthentication from 'expo-local-authentication';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

import type { IconName } from '@/components/ui';
import { biometricsAvailable } from '@/lib/biometrics';

export function useBiometrics(): { available: boolean; icon: IconName } {
  const [state, setState] = useState<{ available: boolean; icon: IconName }>({
    available: false,
    icon: 'finger-print',
  });

  useEffect(() => {
    if (Platform.OS === 'web') return;
    let cancelled = false;
    (async () => {
      const available = await biometricsAvailable();
      let icon: IconName = 'finger-print';
      try {
        const types = await LocalAuthentication.supportedAuthenticationTypesAsync();
        if (types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION)) icon = 'scan-outline';
      } catch {
        // keep the fingerprint icon
      }
      if (!cancelled) setState({ available, icon });
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return state;
}
