import type { TransferQuoteDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { Redirect, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { maskedNo } from '../../../features/BalanceCards.tsx';
import { useHidden } from '../../../features/phone.ts';
import { api, messageOf } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { connection } from '../../../lib/connection.ts';
import { useFreshAfterResume } from '../../../lib/fresh.ts';
import { money } from '../../../lib/format.ts';
import { session } from '../../../lib/session.ts';
import { useStore } from '../../../lib/store.ts';
import { showToast } from '../../../lib/toast.ts';
import { confirmTransfer, draft, reviewed, transferRun } from '../../../lib/transfer.ts';
import { t } from '../../../strings/index.ts';
import { AvatarImage } from '../../../ui/Avatar.tsx';
import { Button } from '../../../ui/Button.tsx';
import { Money } from '../../../ui/Money.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Card, Detail } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Txt } from '../../../ui/Txt.tsx';

export default function Review() {
  const quote = useStore(reviewed);
  // رابط مباشر بلا عرض موافق عليه: نبدأ من النموذج.
  if (quote === null) return <Redirect href="/transfer" />;
  return <ReviewQuote quote={quote} />;
}

function ReviewQuote({ quote }: { readonly quote: TransferQuoteDto }) {
  const router = useRouter();
  const now = useServerNow(1_000);
  const online = useStore(connection, (state) => state.online);
  const fresh = useFreshAfterResume(online);
  const busy = useStore(transferRun, ({ phase }) => phase === 'sending' || phase === 'checking');
  const userId = useStore(session, (state) =>
    state.status === 'in' ? state.me?.user.id : undefined,
  );
  const hidden = useHidden();
  const [renewing, setRenewing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const left = Math.max(0, Math.ceil((new Date(quote.expiresAt).getTime() - now.getTime()) / 1000));
  const expired = left === 0;
  const { currency, from, to } = quote;
  const free = BigInt(quote.feeMinor) === 0n;

  const renew = async () => {
    const { fromAccountId, beneficiaryId, requestCode } = draft.get();
    if (fromAccountId === null || (beneficiaryId === null && requestCode === null)) {
      router.replace('/transfer');
      return;
    }
    setRenewing(true);
    setError(null);
    try {
      reviewed.set(
        requestCode !== null
          ? await api('quotePaymentRequest', {
              params: { code: requestCode },
              body: { fromAccountId },
            })
          : await api('quoteTransfer', {
              body: {
                fromAccountId,
                beneficiaryId: beneficiaryId ?? '',
                amountMinor: quote.amountMinor,
                currency,
              },
            }),
      );
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setRenewing(false);
    }
  };

  const confirm = () => {
    if (userId === undefined) return;
    confirmTransfer(userId, quote).catch((cause: unknown) =>
      showToast({ tone: 'warning', title: messageOf(cause) }),
    );
    router.replace('/transfer/status');
  };

  return (
    <Screen
      testID="review"
      title={t.review.title}
      fallback="/transfer"
      background={colors.bankPaper}
      footer={
        <>
          {error === null ? null : <Notice tone="danger" text={error} />}
          {expired ? (
            <>
              <Notice tone="warning" icon="clock" text={t.review.expired} testID="quote-expired" />
              <Button
                testID="renew-quote"
                label={t.review.renew}
                busy={renewing}
                disabled={!online}
                onPress={() => void renew()}
              />
            </>
          ) : (
            <Button
              testID="confirm-transfer"
              label={t.review.confirm}
              busy={busy || (online && !fresh)}
              disabled={!online || !fresh}
              hint={online ? undefined : t.transfer.problems.offline}
              onPress={confirm}
            />
          )}
          <Button
            testID="edit-transfer"
            kind="secondary"
            label={t.review.edit}
            onPress={() => {
              if (router.canGoBack()) router.back();
              else router.replace('/transfer');
            }}
          />
        </>
      }
    >
      <View style={styles.hero}>
        <AvatarImage avatar={to.avatar} size={70} />
        <Txt testID="review-name" v="title" w="bold" c="inkStrong" center>
          {to.displayName}
        </Txt>
        <Txt c="inkSoft">{t.transfer.playerNo(to.publicNo)}</Txt>
        <Money
          testID="review-amount"
          minor={quote.amountMinor}
          currency={currency}
          size={33}
          spokenLabel={t.review.amount}
        />
      </View>
      <Card>
        <Detail
          label={t.review.toAccount}
          value={`${to.bankName} ${maskedNo(to.accountLast4)}`}
          spoken={`${to.bankName}، ${t.bank.accountEnding(to.accountLast4)}`}
        />
        <Detail
          label={t.review.fromAccount}
          value={`${from.bankName} ${maskedNo(from.accountLast4)}`}
          spoken={`${from.bankName}، ${t.bank.accountEnding(from.accountLast4)}`}
        />
        <Detail
          label={t.review.fee}
          value={free ? t.transfer.free : money(quote.feeMinor, currency, { decimals: 'always' })}
        />
        <Detail
          testID="review-receive"
          label={t.review.receive}
          value={money(quote.receiveMinor, currency, { decimals: 'always' })}
        />
        <Detail
          testID="review-debit"
          label={t.review.debit}
          value={money(quote.totalDebitMinor, currency, { decimals: 'always' })}
          strong
        />
        <Detail label={t.review.after}>
          <Money
            testID="review-after"
            minor={quote.balanceAfterMinor}
            currency={currency}
            hidden={hidden}
            spokenLabel={t.review.after}
          />
        </Detail>
        <Detail label={t.review.timing} value={t.review.instant} last />
      </Card>
      <View style={styles.notes}>
        <Txt testID="nothing-debited" w="semibold" c="greenLink" center>
          {t.review.nothingYet}
        </Txt>
        {expired ? null : (
          <Txt v="label" c="inkSoft" center>
            {t.review.expiresIn(left)}
          </Txt>
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', gap: 4, paddingTop: space.sm, paddingBottom: space.lg },
  notes: { paddingTop: space.lg, gap: 2 },
});
