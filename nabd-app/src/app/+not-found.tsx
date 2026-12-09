import { router } from 'expo-router';
import { View } from 'react-native';

import { Button, EmptyState, Screen } from '@/components/ui';
import { useI18n } from '@/i18n';

export default function NotFound() {
  const { t } = useI18n();
  return (
    <Screen>
      <View style={{ flex: 1, justifyContent: 'center', gap: 16 }}>
        <EmptyState icon="help-circle-outline" title={t('notFound.title')} />
        <Button label={t('notFound.home')} onPress={() => router.replace('/')} />
      </View>
    </Screen>
  );
}
