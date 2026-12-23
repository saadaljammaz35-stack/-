import type { TransferDto } from '@sumu/contracts';
import { ERRORS, isErrorCode } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Platform, Share, StyleSheet, View } from 'react-native';
import { maskedNo } from '../../../features/BalanceCards.tsx';
import { copyText } from '../../../features/copy.ts';
import { useHidden } from '../../../features/phone.ts';
import { Reference } from '../../../features/Reference.tsx';
import { fullDate, money } from '../../../lib/format.ts';
import { useTransfer } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Icon } from '../../../ui/Icon.tsx';
import { IconButton } from '../../../ui/IconButton.tsx';
import { Money } from '../../../ui/Money.tsx';
import { Card, Detail } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { LoadError, Loading } from '../../../ui/States.tsx';
import { Txt } from '../../../ui/Txt.tsx';

const feeText = ({ feeMinor, currency }: TransferDto): string | null =>
  feeMinor === null
    ? null
    : BigInt(feeMinor) === 0n
      ? t.transfer.free
      : money(feeMinor, currency, { decimals: 'always' });

/** نص المشاركة يحمل دائماً عبارة أنها عملية افتراضية (القسم 9). */
function shareText(transfer: TransferDto): string {
  const sent = transfer.direction === 'sent';
  const fee = feeText(transfer);
  return [
    sent ? t.receipt.sent : t.receipt.received,
    `${sent ? t.receipt.to : t.receipt.from}: ${sent ? transfer.to.displayName : transfer.from.displayName}`,
    `${t.receipt.amount}: ${money(transfer.amountMinor, transfer.currency, { decimals: 'always' })}`,
    ...(fee === null ? [] : [`${t.receipt.fee}: ${fee}`]),
    `${t.receipt.time}: ${fullDate(transfer.postedAt ?? transfer.createdAt)}`,
    `${t.receipt.reference}: ${transfer.reference}`,
    t.common.virtual,
  ].join('\n');
}

async function share(transfer: TransferDto): Promise<void> {
  const message = shareText(transfer);
  if (Platform.OS === 'web') await copyText(message);
  else await Share.share({ message });
}

export default function Receipt() {
  const { id, fresh } = useLocalSearchParams<{ id: string; fresh?: string }>();
  const router = useRouter();
  const query = useTransfer(id);
  const hidden = useHidden();
  const transfer = query.data;

  if (transfer === undefined) {
    return (
      <Screen title={t.receipt.title} fallback="/transfer/history">
        {query.isError ? (
          <LoadError error={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <Loading />
        )}
      </Screen>
    );
  }

  const { currency, from, to, entryId } = transfer;
  const sent = transfer.direction === 'sent';
  const rejected = transfer.status === 'rejected';
  const other = sent ? to : from;
  const mine = sent ? from : to;
  const fee = feeText(transfer);
  // نتيجة أكدها اللاعب قبل لحظات تظهر له كاملة. الفتح لاحقاً من السجل يحترم الإخفاء.
  const masked = hidden && fresh !== '1';

  return (
    <Screen
      testID="receipt"
      title={t.receipt.title}
      back={fresh === '1' ? false : true}
      fallback="/transfer/history"
      background={colors.bankPaper}
      action={
        rejected ? null : (
          <IconButton
            icon="share"
            label={t.receipt.share}
            onPress={() => void share(transfer).catch(() => undefined)}
            testID="share-receipt"
          />
        )
      }
      footer={
        <>
          {fresh === '1' ? (
            <Button
              testID="receipt-done"
              label={t.receipt.done}
              onPress={() => router.dismissTo('/bank')}
            />
          ) : null}
          {entryId === null ? null : (
            <Button
              testID="receipt-entry"
              kind="secondary"
              label={t.receipt.openEntry}
              onPress={() =>
                router.push({ pathname: '/bank/transactions/[id]', params: { id: entryId } })
              }
            />
          )}
        </>
      }
    >
      <View style={styles.hero}>
        <View style={[styles.disc, rejected && styles.discRejected]}>
          <Icon
            name={rejected ? 'close' : sent ? 'check' : 'arrowIn'}
            size={34}
            color={rejected ? colors.danger : colors.surface}
            weight={2.4}
          />
        </View>
        <Txt
          testID="receipt-title"
          v="title"
          w="bold"
          c="inkStrong"
          center
          accessibilityRole="header"
        >
          {rejected ? t.receipt.rejected : sent ? t.receipt.sent : t.receipt.received}
        </Txt>
        <Money
          testID="receipt-amount"
          minor={transfer.amountMinor}
          currency={currency}
          hidden={masked}
          size={33}
          spokenLabel={t.receipt.amount}
        />
      </View>
      <Card>
        <Detail
          testID="receipt-party"
          label={sent ? t.receipt.to : t.receipt.from}
          value={`${other.displayName}، ${other.publicNo}`}
          strong
        />
        <Detail
          label={t.receipt.account}
          value={`${mine.bankName} ${maskedNo(mine.accountLast4)}`}
          spoken={`${mine.bankName}، ${t.bank.accountEnding(mine.accountLast4)}`}
        />
        {rejected && isErrorCode(transfer.rejectionCode) ? (
          <Detail label={t.receipt.reason} value={ERRORS[transfer.rejectionCode].ar} />
        ) : null}
        {fee === null || rejected ? null : <Detail label={t.receipt.fee} value={fee} />}
        {transfer.totalDebitMinor === null || rejected ? null : (
          <Detail label={t.receipt.total}>
            <Money
              minor={transfer.totalDebitMinor}
              currency={currency}
              hidden={masked}
              spokenLabel={t.receipt.total}
            />
          </Detail>
        )}
        <Detail label={t.receipt.time} value={fullDate(transfer.postedAt ?? transfer.createdAt)} />
        <Reference value={transfer.reference} />
      </Card>
      <Txt v="label" c="inkSoft" center style={styles.virtual}>
        {t.common.virtual}
      </Txt>
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', gap: 6, paddingTop: space.md, paddingBottom: space.lg },
  disc: {
    width: 74,
    height: 74,
    borderRadius: 37,
    backgroundColor: colors.green,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: space.sm,
  },
  discRejected: { backgroundColor: colors.dangerSoft },
  virtual: { paddingTop: space.lg },
});
