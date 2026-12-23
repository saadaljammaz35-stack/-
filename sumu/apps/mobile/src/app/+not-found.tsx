import { useRouter } from 'expo-router';
import { t } from '../strings/index.ts';
import { Screen } from '../ui/Screen.tsx';
import { Empty } from '../ui/States.tsx';

export default function NotFound() {
  const router = useRouter();
  return (
    <Screen back={false} testID="not-found">
      <Empty
        icon="search"
        title={t.notFound.title}
        body={t.notFound.body}
        action={{ label: t.notFound.action, onPress: () => router.replace('/') }}
      />
    </Screen>
  );
}
