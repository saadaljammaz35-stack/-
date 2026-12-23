import { space } from '@sumu/ui';
import { StyleSheet, View } from 'react-native';
import { RecoveryCodeCard } from '../features/RecoveryCodeCard.tsx';
import { recoveryCodeSaved, session } from '../lib/session.ts';
import { useStore } from '../lib/store.ts';
import { t } from '../strings/index.ts';
import { Button } from '../ui/Button.tsx';
import { Screen } from '../ui/Screen.tsx';
import { Txt } from '../ui/Txt.tsx';

export default function RecoveryCode() {
  const code = useStore(session, (state) => (state.status === 'in' ? state.recoveryCode : null));
  return (
    <Screen
      title={t.auth.codeTitle}
      back={false}
      testID="recovery-code-screen"
      footer={<Button testID="code-saved" label={t.auth.codeSaved} onPress={recoveryCodeSaved} />}
    >
      <View style={styles.content}>
        <Txt c="inkSoft">{t.auth.codeBody}</Txt>
        {code === null ? null : <RecoveryCodeCard code={code} />}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({ content: { gap: space.xl, paddingTop: space.sm } });
