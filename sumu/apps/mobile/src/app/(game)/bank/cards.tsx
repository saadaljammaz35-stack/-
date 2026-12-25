import type { CardDto, CardOfferDto } from '@sumu/contracts';
import { colors, type IconName, space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { MoneyField, useAmount } from '../../../features/MoneyField.tsx';
import { PlayCard } from '../../../features/PlayCard.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { bps, money, when } from '../../../lib/format.ts';
import { useAccounts, useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { ActionSheet } from '../../../ui/ActionSheet.tsx';
import { Button } from '../../../ui/Button.tsx';
import { Field } from '../../../ui/Field.tsx';
import { Icon } from '../../../ui/Icon.tsx';
import { Item } from '../../../ui/Item.tsx';
import { useLayout } from '../../../ui/layout.ts';
import { Load } from '../../../ui/Load.tsx';
import { Loading } from '../../../ui/States.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Pager } from '../../../ui/Pager.tsx';
import { Press } from '../../../ui/Press.tsx';
import { Progress } from '../../../ui/Progress.tsx';
import { Card, Detail, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Txt } from '../../../ui/Txt.tsx';

type Panel = 'limit' | 'name' | 'charges' | 'cancel' | null;

export default function CardsScreen() {
  const query = useRead('cards', { query: {} });
  return (
    <Screen
      testID="cards"
      title={t.cards.title}
      fallback="/bank"
      background={colors.bankPaper}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>{(data) => <Wallet cards={data.cards} />}</Load>
    </Screen>
  );
}

function Wallet({ cards }: { readonly cards: readonly CardDto[] }) {
  const { width, margin } = useLayout();
  const act = useAct();
  const [index, setIndex] = useState(0);
  const [panel, setPanel] = useState<Panel>(null);
  const shown = cards.filter((card) => card.status !== 'cancelled');
  const card = shown[Math.min(index, shown.length - 1)];
  if (card === undefined) return <Loading />;
  const frozen = card.status === 'frozen';

  const freeze = () =>
    void act.run(
      `freeze:${card.id}`,
      () => api('updateCard', { params: { id: card.id }, body: { frozen: !frozen } }),
      { touch: ['cards'], done: frozen ? t.cards.unfrozen : t.cards.frozen },
    );
  const open = (next: Panel) => {
    act.clear();
    setPanel(next);
  };
  const actions: readonly {
    readonly id: string;
    readonly icon: IconName;
    readonly label: string;
    readonly onPress: () => void;
  }[] = [
    {
      id: 'freeze',
      icon: 'lock',
      label: frozen ? t.cards.unfreeze : t.cards.freeze,
      onPress: freeze,
    },
    { id: 'limit', icon: 'bars', label: t.cards.limits, onPress: () => open('limit') },
    { id: 'name', icon: 'edit', label: t.cards.rename, onPress: () => open('name') },
    { id: 'charges', icon: 'history', label: t.cards.charges, onPress: () => open('charges') },
  ];

  return (
    <View style={styles.body}>
      <Pager
        count={shown.length}
        index={Math.min(index, shown.length - 1)}
        onIndex={setIndex}
        label={(at) => t.cards.page(at + 1, shown.length)}
      >
        <PlayCard card={card} width={Math.min(400, width - margin * 2)} />
      </Pager>
      <View style={styles.actions}>
        {actions.map(({ id, icon, label, onPress }) => (
          <Press
            key={id}
            testID={`card-${id}`}
            onPress={onPress}
            disabled={act.busy !== null}
            accessibilityLabel={label}
            style={styles.action}
          >
            <View style={styles.actionBox}>
              <Icon name={icon} size={25} color={colors.greenDarker} />
            </View>
            <Txt v="label" w="semibold" c="inkStrong" center maxFontSizeMultiplier={1.3}>
              {label}
            </Txt>
          </Press>
        ))}
      </View>
      <Card>
        <View style={styles.spent}>
          <Progress
            label={t.cards.limitTitle}
            value={Number(card.spentTodayMinor) / Math.max(1, Number(card.dailyLimitMinor))}
          />
          <Txt v="label" c="inkSoft">
            {t.cards.spentToday(
              money(card.spentTodayMinor, card.currency),
              money(card.dailyLimitMinor, card.currency),
            )}
          </Txt>
        </View>
        <Detail label={card.bankName} value={t.cards.linked(card.accountLast4)} />
        <Detail
          label={card.productName}
          value={
            card.cashbackBps === 0 ? t.cards.noCashback : t.cards.cashback(bps(card.cashbackBps))
          }
          last
        />
      </Card>
      <Offers />
      {card.free ? null : (
        <Button kind="quiet" label={t.cards.cancel} onPress={() => open('cancel')} />
      )}
      <Notice text={t.cards.onlyGame} />
      {panel === 'limit' ? <LimitSheet card={card} onClose={() => open(null)} /> : null}
      {panel === 'name' ? <NameSheet card={card} onClose={() => open(null)} /> : null}
      {panel === 'charges' ? <ChargesSheet card={card} onClose={() => open(null)} /> : null}
      {panel === 'cancel' ? (
        <CancelSheet
          card={card}
          onClose={() => {
            open(null);
            setIndex(0);
          }}
        />
      ) : null}
    </View>
  );
}

/** بطاقات كل بنك لك فيه حساب، بأسمائها ورسومها وشروطها. */
function Offers() {
  const accounts = useAccounts();
  const [accountId, setAccount] = useState<string | null>(null);
  const query = useRead('cards', { query: accountId === null ? {} : { accountId } });
  const [offer, setOffer] = useState<CardOfferDto | null>(null);
  const open = (accounts.data?.accounts ?? []).filter(({ status }) => status === 'open');
  // حساب واحد من كل بنك يكفي، والأساسي أولى.
  const banks = [...new Map(open.toReversed().map((item) => [item.bank.code, item])).values()];
  return (
    <Section
      title={query.data === undefined ? t.cards.offers : t.cards.offersOf(query.data.bankName)}
    >
      {banks.length < 2 ? null : (
        <Segments
          label={t.cards.chooseBank}
          value={
            banks.find(({ bank }) => bank.name === query.data?.bankName)?.id ?? banks[0]?.id ?? ''
          }
          onChange={setAccount}
          options={banks.map(({ id, bank }) => ({ value: id, label: bank.name }))}
        />
      )}
      <Load query={query}>
        {(data) => {
          const others = data.offers.filter((item) => !item.owned);
          if (others.length === 0) return <Txt c="inkSoft">{t.cards.allOwned}</Txt>;
          return (
            <Card>
              {others.map((item, at) => (
                <Item
                  key={item.product}
                  testID={`offer-${item.product}`}
                  icon={item.eligible ? 'card' : 'lock'}
                  tone={item.product === 'gold' ? 'gold' : item.eligible ? 'green' : 'gray'}
                  title={item.name}
                  subtitle={
                    item.eligible
                      ? t.cards.cashback(bps(item.cashbackBps))
                      : t.cards.notEligible(money(item.minWealthMinor, 'SAR'))
                  }
                  value={item.feeMinor === '0' ? t.cards.freeFee : money(item.feeMinor, 'SAR')}
                  onPress={() => setOffer(item)}
                  last={at === others.length - 1}
                />
              ))}
            </Card>
          );
        }}
      </Load>
      {offer === null || query.data === undefined ? null : (
        <OfferSheet offer={offer} accountId={query.data.accountId} onClose={() => setOffer(null)} />
      )}
    </Section>
  );
}

function LimitSheet({ card, onClose }: { readonly card: CardDto; readonly onClose: () => void }) {
  const act = useAct();
  const input = useAmount(card.currency, BigInt(card.dailyLimitMinor));
  const max = BigInt(card.maxDailyLimitMinor);
  const over = input.minor !== null && input.minor > max;
  const save = async () => {
    if (input.minor === null) return;
    const dailyLimitMinor = input.minor.toString();
    const done = await act.run(
      `limit:${card.id}`,
      () => api('updateCard', { params: { id: card.id }, body: { dailyLimitMinor } }),
      { touch: ['cards'], done: t.cards.limitSaved, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      title={t.cards.limitTitle}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.common.save,
        disabled: input.minor === null || over,
        onPress: () => void save(),
      }}
    >
      <MoneyField
        label={t.cards.limitTitle}
        input={input}
        hint={t.cards.limitMax(money(card.maxDailyLimitMinor, card.currency))}
        problem={over ? t.cards.limitTooHigh : null}
        presets={[max / 4n, max / 2n, max].map((minor) => ({ minor }))}
      />
    </ActionSheet>
  );
}

function NameSheet({ card, onClose }: { readonly card: CardDto; readonly onClose: () => void }) {
  const act = useAct();
  const [label, setLabel] = useState(card.label);
  const save = async () => {
    const done = await act.run(
      `name:${card.id}`,
      () => api('updateCard', { params: { id: card.id }, body: { label: label.trim() } }),
      { touch: ['cards'], done: t.cards.nameSaved, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      title={t.cards.nameTitle}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.common.save,
        disabled: label.trim().length < 2,
        onPress: () => void save(),
      }}
    >
      <Field
        label={t.cards.nameTitle}
        testID="card-label"
        value={label}
        onChangeText={setLabel}
        maxLength={24}
      />
    </ActionSheet>
  );
}

function ChargesSheet({ card, onClose }: { readonly card: CardDto; readonly onClose: () => void }) {
  const router = useRouter();
  const now = useServerNow();
  const query = useRead('cardCharges', { params: { id: card.id } });
  return (
    <ActionSheet open title={t.cards.charges} onClose={onClose}>
      <Load query={query}>
        {({ charges }) =>
          charges.length === 0 ? (
            <Txt c="inkSoft">{t.cards.noCharges}</Txt>
          ) : (
            <View>
              {charges.map((charge, index) => (
                <Item
                  key={charge.id}
                  icon={charge.refunded ? 'refresh' : 'card'}
                  tone={charge.refunded ? 'gray' : 'green'}
                  title={charge.subject}
                  subtitle={charge.refunded ? t.cards.refunded : when(charge.createdAt, now)}
                  minor={charge.amountMinor}
                  currency={charge.currency}
                  note={
                    charge.cashbackMinor === '0'
                      ? undefined
                      : `${t.statement.kinds.cashback(null)} ${money(charge.cashbackMinor, charge.currency)}`
                  }
                  onPress={() => {
                    onClose();
                    router.push({
                      pathname: '/bank/transactions/[id]',
                      params: { id: charge.entryId },
                    });
                  }}
                  last={index === charges.length - 1}
                />
              ))}
            </View>
          )
        }
      </Load>
    </ActionSheet>
  );
}

function CancelSheet({ card, onClose }: { readonly card: CardDto; readonly onClose: () => void }) {
  const act = useAct();
  const cancel = async () => {
    const done = await act.run(
      `cancel:${card.id}`,
      () => api('cancelCard', { params: { id: card.id } }),
      { touch: ['cards'], done: t.cards.cancelled, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      title={t.cards.cancelTitle}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{ label: t.cards.cancel, danger: true, onPress: () => void cancel() }}
      secondary={{ label: t.common.cancel, onPress: onClose }}
    >
      <Txt c="inkSoft">{t.cards.cancelBody}</Txt>
    </ActionSheet>
  );
}

function OfferSheet({
  offer,
  accountId,
  onClose,
}: {
  readonly offer: CardOfferDto;
  /** الرسم ينخصم منه والبطاقة تنربط به. */
  readonly accountId: string;
  readonly onClose: () => void;
}) {
  const act = useAct();
  const [label, setLabel] = useState(offer.name);
  const issue = async () => {
    const done = await act.run(
      `issue:${accountId}:${offer.product}`,
      (options) =>
        api(
          'issueCard',
          { body: { product: offer.product, label: label.trim(), accountId } },
          options,
        ),
      { touch: ['cards', 'balance'], done: t.cards.issued, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="offer-sheet"
      title={offer.name}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={
        offer.eligible
          ? { label: t.cards.issue, disabled: label.trim().length < 2, onPress: () => void issue() }
          : undefined
      }
    >
      <Card>
        <Detail
          label={t.cards.fee}
          value={offer.feeMinor === '0' ? t.cards.freeFee : money(offer.feeMinor, 'SAR')}
          strong
        />
        <Detail label={t.cards.maxLimit} value={money(offer.maxDailyLimitMinor, 'SAR')} />
        <Detail
          label={t.statement.kinds.cashback(null)}
          value={offer.cashbackBps === 0 ? t.cards.noCashback : bps(offer.cashbackBps)}
        />
        <Detail
          label={t.cards.minWealth}
          value={
            offer.minWealthMinor === '0' ? t.cards.freeFee : money(offer.minWealthMinor, 'SAR')
          }
          last
        />
      </Card>
      {offer.eligible ? (
        <Field
          label={t.cards.nameTitle}
          testID="card-label"
          value={label}
          onChangeText={setLabel}
          maxLength={24}
        />
      ) : (
        <Notice
          tone="warning"
          icon="lock"
          text={t.cards.notEligible(money(offer.minWealthMinor, 'SAR'))}
        />
      )}
    </ActionSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.xl, paddingTop: space.sm },
  actions: { flexDirection: 'row', gap: 10 },
  action: { flex: 1, alignItems: 'center', gap: 6 },
  actionBox: {
    width: '100%',
    height: 58,
    borderRadius: 17,
    backgroundColor: colors.mintTile,
    alignItems: 'center',
    justifyContent: 'center',
  },
  spent: { gap: 6, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.lineWarm },
});
