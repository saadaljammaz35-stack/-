import { Stack } from 'expo-router';

import { useI18n } from '@/i18n';
import { useTheme } from '@/theme/ThemeProvider';
import { fonts } from '@/theme/tokens';

export default function AppLayout() {
  const { t } = useI18n();
  const { colors } = useTheme();
  return (
    <Stack
      screenOptions={{
        headerShadowVisible: false,
        headerBackButtonDisplayMode: 'minimal',
        headerTintColor: colors.text,
        headerTitleAlign: 'center',
        headerTitleStyle: { fontFamily: fonts.semibold, fontSize: 17 },
        headerStyle: { backgroundColor: colors.background },
        contentStyle: { backgroundColor: colors.background },
      }}
    >
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="transactions/index" options={{ title: t('tx.title') }} />
      <Stack.Screen name="transactions/[id]" options={{ title: t('tx.details') }} />
      <Stack.Screen name="transfer/amount" options={{ title: '' }} />
      <Stack.Screen name="transfer/review" options={{ title: t('transfer.reviewTitle') }} />
      <Stack.Screen name="transfer/success" options={{ headerShown: false, gestureEnabled: false, animation: 'fade' }} />
      <Stack.Screen name="beneficiaries/new" options={{ title: t('beneficiary.title'), presentation: 'modal' }} />
      <Stack.Screen name="change-pin" options={{ title: t('account.changePin'), presentation: 'modal' }} />
    </Stack>
  );
}
