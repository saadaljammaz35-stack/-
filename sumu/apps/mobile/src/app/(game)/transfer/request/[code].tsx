import type { PaymentRequestDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { shareText } from '../../../../features/copy.ts';
import {
  PartyPicture,
  PAY_TOUCH,
  PaySheet,
  REQUEST_TONE,
  usePaySources,
} from '../../../../features/payments.tsx';
import { useAct } from '../../../../features/useAct.ts';
import { api } from '../../../../lib/api.ts';
import { useServerNow } from '../../../../lib/clock.ts';
import { money, when } from '../../../../lib/format.ts';
import { perform } from '../../../../lib/perform.ts';
import { useRead } from '../../../../lib/queries.ts';
import { showToast } from '../../../../lib/toast.ts';
import { editDraft, reviewed } from '../../../../lib/transfer.ts';
import { t } from '../../../../strings/index.ts';
import { Button } from '../../../../ui/Button.tsx';
import { ConfirmSheet } from '../../../../ui/ConfirmSheet.tsx';
import { Load } from '../../../../ui/Load.tsx';
import { Money } from '../../../../ui/Money.tsx';
import { Notice } from '../../../../ui/Notice.tsx';
import { Options } from '../../../../ui/Options.tsx';
import { Card, Detail, Section } from '../../../../ui/Rows.tsx';
import { Screen } from '../../../../ui/Screen.tsx';
import { Tag } from '../../../../ui/Tag.tsx';
import { Txt } from '../../../../ui/Txt.tsx';

/** طلب دفع مفتوح برمزه. فتحه ما يخصم شي: يراجع الدافع ثم يأكد بنفسه. */
export default function RequestScreen() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const query = useRead('paymentRequest', { params: { code: code.toUpperCase() } });
  return (
    <Screen
      testID="request"
      title={t.requests.title}
      fallback="/transfer/requests"
      background={colors.bankPaper}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>
        {(request) => (
          <View style={styles.body}>
            <Summary request={request} />
            {request.mine ? <Mine request={request} /> : <Payer request={request} />}
          </View>
        )}
      </Load>
    </Screen>
  );
}

function Summary({ request }: { readonly request: PaymentRequestDto }) {
  const now = useServerNow();
  return (
    <>
      <View style={styles.hero}>
        <PartyPicture party={request.to} size={70} />
        <Txt v="label" c="inkSoft">
          {t.requests.from}
        </Txt>
        <Txt testID="request-to" v="title" w="bold" c="inkStrong" center>
          {request.to.name}
        </Txt>
        <Money
          testID="request-total"
          minor={request.amountMinor}
          currency={request.currency}
          size={33}
          spokenLabel={t.pay.amount}
        />
        <Tag text={t.requests.status[request.status]} tone={REQUEST_TONE[request.status]} />
      </View>
      <Card>
        {request.note === null ? null : <Detail label={t.pay.note} value={request.note} />}
        <Detail label={t.requests.code} value={request.code} latin testID="request-code-value" />
        <Detail
          label={t.requests.uses}
          value={t.requests.paidCount(request.uses, request.maxUses)}
        />
        <Detail
          label={t.requests.period}
          value={
            request.status === 'expired'
              ? t.requests.ended(when(request.expiresAt, now))
              : t.requests.until(when(request.expiresAt, now))
          }
          last
        />
      </Card>
    </>
  );
}

function Mine({ request }: { readonly request: PaymentRequestDto }) {
  const [asking, setAsking] = useState(false);
  if (request.status !== 'open') return null;
  const cancel = async () => {
    await perform(
      `request-cancel:${request.code}`,
      () => api('cancelPaymentRequest', { params: { code: request.code } }),
      PAY_TOUCH,
    );
    showToast({ tone: 'success', title: t.requests.cancelled });
  };
  return (
    <View style={styles.actions}>
      <Button
        testID="share-request"
        icon="share"
        label={t.requests.share}
        onPress={() =>
          void shareText(
            t.requests.shareText(
              request.to.name,
              money(request.amountMinor, request.currency),
              request.code,
              `sumu://transfer/request/${request.code}`,
            ),
          )
        }
      />
      <Button
        testID="cancel-request"
        kind="secondary"
        label={t.requests.cancel}
        onPress={() => setAsking(true)}
      />
      <ConfirmSheet
        open={asking}
        title={t.requests.cancelTitle}
        body={t.requests.cancelBody}
        action={t.requests.cancel}
        danger
        onConfirm={cancel}
        onClose={() => setAsking(false)}
      />
    </View>
  );
}

function Payer({ request }: { readonly request: PaymentRequestDto }) {
  const router = useRouter();
  const act = useAct();
  const sources = usePaySources(true);
  const [chosen, setChosen] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);
  const source = chosen ?? sources.first;
  if (request.paidByMe) return <Notice tone="success" text={t.requests.paidByMe} />;
  if (request.status !== 'open') return null;
  const from = source === null ? null : sources.fromOf(source);
  const review = async () => {
    if (from === null) return;
    // من حسابي للاعب: نفس مسار الحوالة بمراجعته وإيصاله واسترجاعه لو انقطع الاتصال.
    if (from.kind === 'me' && request.to.kind === 'player') {
      const quote = await act.run(`request-quote:${request.code}`, () =>
        api('quotePaymentRequest', {
          params: { code: request.code },
          body: { fromAccountId: from.accountId },
        }),
      );
      if (quote === undefined) return;
      editDraft({ fromAccountId: from.accountId, requestCode: request.code });
      reviewed.set(quote);
      router.push('/transfer/review');
      return;
    }
    setPaying(true);
  };
  return (
    <>
      <Section title={t.pay.from}>
        <Options
          testID="pay-source"
          label={t.pay.from}
          value={source}
          onChange={setChosen}
          options={sources.options}
        />
      </Section>
      <Button
        testID="pay-request"
        label={t.requests.pay}
        busy={act.busy !== null}
        disabled={from === null}
        onPress={() => void review()}
      />
      <Txt v="label" c="inkSoft" center>
        {t.requests.opening}
      </Txt>
      {paying && from !== null ? (
        <PaySheet
          from={from}
          to={{ kind: 'request', code: request.code }}
          onClose={() => setPaying(false)}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg },
  hero: { alignItems: 'center', gap: 4, paddingTop: space.sm },
  actions: { gap: space.sm },
});
