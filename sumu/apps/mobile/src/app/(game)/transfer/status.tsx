import { colors, type IconName, space } from '@sumu/ui';
import { Redirect, usePreventRemove, useRouter } from 'expo-router';
import { type ReactNode, useEffect } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { money } from '../../../lib/format.ts';
import { useStore } from '../../../lib/store.ts';
import {
  dismissTransfer,
  draft,
  type PendingTransfer,
  resend,
  transferRun,
} from '../../../lib/transfer.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Icon } from '../../../ui/Icon.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Card, Detail } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Txt } from '../../../ui/Txt.tsx';

/** حالة الحوالة من لحظة التأكيد حتى نتيجة مؤكدة. الغموض ما يُعرض كفشل أبداً (القسم 9). */
export default function TransferStatus() {
  const run = useStore(transferRun);
  const router = useRouter();
  const posted = run.phase === 'posted' ? run.transfer.id : null;

  usePreventRemove(run.phase === 'sending', () => undefined);
  useEffect(() => {
    if (posted === null) return;
    router.replace({ pathname: '/transfers/[id]', params: { id: posted, fresh: '1' } });
    dismissTransfer();
  }, [posted, router]);

  const leave = () => {
    dismissTransfer();
    router.dismissTo('/bank');
  };
  const edit = () => {
    const code = draft.get().requestCode;
    dismissTransfer();
    router.dismissTo(
      code === null ? '/transfer' : { pathname: '/transfer/request/[code]', params: { code } },
    );
  };

  switch (run.phase) {
    case 'idle':
      return posted === null ? <Redirect href="/bank" /> : null;
    case 'sending':
    case 'posted':
      return (
        <Layout
          testID="transfer-sending"
          title={t.status.sending}
          body={t.status.sendingBody}
          pending={run.pending}
          busy
        />
      );
    case 'checking':
      return (
        <Layout
          testID="transfer-checking"
          title={t.status.checking}
          body={t.status.checkingBody}
          pending={run.pending}
          busy
          footer={
            <>
              {run.notReceived ? (
                <>
                  <Notice tone="warning" icon="info" text={t.status.notReceived} />
                  <Button
                    testID="resend-transfer"
                    label={t.status.resend}
                    onPress={() => void resend()}
                  />
                </>
              ) : null}
              <Button kind="secondary" label={t.status.leave} onPress={leave} />
            </>
          }
        />
      );
    case 'rejected':
      return (
        <Layout
          testID="transfer-rejected"
          icon="alert"
          title={t.status.rejected}
          body={`${run.message}. ${t.status.rejectedBody}`}
          pending={run.pending}
          footer={
            <>
              {run.freshQuote === null ? null : (
                <Button
                  testID="review-fresh"
                  label={t.status.reviewNew}
                  onPress={() => {
                    dismissTransfer();
                    router.replace('/transfer/review');
                  }}
                />
              )}
              <Button
                testID="edit-again"
                kind={run.freshQuote === null ? 'primary' : 'secondary'}
                label={t.status.editAgain}
                onPress={edit}
              />
            </>
          }
        />
      );
    case 'not_executed':
      return (
        <Layout
          testID="transfer-not-executed"
          icon="info"
          title={t.status.notExecuted}
          body={t.status.notExecutedBody}
          pending={run.pending}
          footer={<Button testID="edit-again" label={t.status.editAgain} onPress={edit} />}
        />
      );
  }
}

function Layout({
  title,
  body,
  icon,
  busy = false,
  pending,
  footer,
  testID,
}: {
  readonly title: string;
  readonly body: string;
  readonly icon?: IconName;
  readonly busy?: boolean;
  readonly pending: PendingTransfer;
  readonly footer?: ReactNode;
  readonly testID: string;
}) {
  const { quote, key } = pending;
  return (
    <Screen
      testID={testID}
      title={t.status.title}
      back={false}
      background={colors.bankPaper}
      footer={footer}
    >
      <View style={styles.hero} accessibilityLiveRegion="polite">
        <View style={styles.disc}>
          {busy ? (
            <ActivityIndicator size="large" color={colors.green} />
          ) : icon === undefined ? null : (
            <Icon name={icon} size={34} color={colors.warning} />
          )}
        </View>
        <Txt v="title" w="bold" c="inkStrong" center accessibilityRole="header">
          {title}
        </Txt>
        <Txt c="inkSoft" center style={styles.body}>
          {body}
        </Txt>
      </View>
      <Card>
        <Detail label={t.review.to} value={quote.to.displayName} />
        <Detail
          label={t.review.amount}
          value={money(quote.amountMinor, quote.currency, { decimals: 'always' })}
          strong
        />
        <Detail label={t.status.requestRef} value={key.slice(0, 8).toUpperCase()} latin last />
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', gap: space.sm, paddingVertical: 34 },
  disc: {
    width: 78,
    height: 78,
    borderRadius: 39,
    backgroundColor: colors.mint,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: space.sm,
  },
  body: { maxWidth: 340 },
});
