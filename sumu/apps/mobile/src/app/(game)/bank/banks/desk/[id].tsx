import type { BankDeskDto, BankDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { BankCards, BankLogo, BankPrices } from '../../../../../features/banks.tsx';
import { FlowBars } from '../../../../../features/charts.tsx';
import { MoneyField, useAmount } from '../../../../../features/MoneyField.tsx';
import { PlayerSearch } from '../../../../../features/PlayerSearch.tsx';
import { useAct } from '../../../../../features/useAct.ts';
import { api } from '../../../../../lib/api.ts';
import { useServerNow } from '../../../../../lib/clock.ts';
import { bps, dayLabel, money, percent, when } from '../../../../../lib/format.ts';
import { useRead } from '../../../../../lib/queries.ts';
import { t } from '../../../../../strings/index.ts';
import { ActionSheet } from '../../../../../ui/ActionSheet.tsx';
import { Button } from '../../../../../ui/Button.tsx';
import { ConfirmSheet } from '../../../../../ui/ConfirmSheet.tsx';
import { Field } from '../../../../../ui/Field.tsx';
import { Hero, HeroText } from '../../../../../ui/Hero.tsx';
import { Item } from '../../../../../ui/Item.tsx';
import { Load } from '../../../../../ui/Load.tsx';
import { Money } from '../../../../../ui/Money.tsx';
import { Notice } from '../../../../../ui/Notice.tsx';
import { Card, Detail, NavRow, Section, ToggleRow } from '../../../../../ui/Rows.tsx';
import { Screen } from '../../../../../ui/Screen.tsx';
import { Segments } from '../../../../../ui/Segments.tsx';
import { Stats } from '../../../../../ui/Stats.tsx';
import { Stepper } from '../../../../../ui/Stepper.tsx';
import { Txt } from '../../../../../ui/Txt.tsx';

const TOUCH = ['balance', 'banking'] as const;
type CardId = BankDto['cards'][number]['product'];
type Open = 'prices' | 'capital' | 'branch' | 'tellers' | 'manager' | 'close' | null;
interface Props {
  readonly desk: BankDeskDto;
  readonly onClose: () => void;
}
const sar = (minor: string) => money(minor, 'SAR');

export default function Desk() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useRead('bankDesk', { params: { id } });
  return (
    <Screen
      testID="bank-desk"
      title={t.banks.desk}
      fallback="/bank/banks"
      background={colors.bankPaper}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>{(desk) => <Page desk={desk} />}</Load>
    </Screen>
  );
}

function Page({ desk }: { readonly desk: BankDeskDto }) {
  const now = useServerNow();
  const [open, setOpen] = useState<Open>(null);
  const [review, setReview] = useState<string | null>(null);
  const [card, setCard] = useState<CardId | null>(null);
  const close = () => setOpen(null);
  const act = useAct();
  const { bank } = desk;
  const last = desk.days.at(-1);
  return (
    <View style={styles.body}>
      <Hero label={t.banks.own} side={<BankLogo bank={bank} size={40} />}>
        <Money
          testID="bank-own"
          minor={desk.ownMinor}
          currency="SAR"
          decimals="auto"
          size={32}
          currencySize={16}
          color={colors.offWhite}
          spokenLabel={t.banks.own}
        />
        <HeroText>{t.banks.ownHint}</HeroText>
      </Hero>
      {desk.closesAt === null ? null : (
        <Notice tone="danger" text={t.banks.trouble(when(desk.closesAt, now))} />
      )}
      {desk.restrictions.map((item) => (
        <Notice
          key={item.id}
          tone="warning"
          icon="shield"
          title={t.banks.restriction(t.banks.activity[item.activity])}
          text={item.reply ?? item.reason}
        >
          {item.reviewing ? (
            <Txt v="label" c="inkSoft">
              {t.banks.reviewing}
            </Txt>
          ) : (
            <Button kind="secondary" label={t.banks.review} onPress={() => setReview(item.id)} />
          )}
        </Notice>
      ))}
      {desk.nextTerms === null ? null : (
        <Notice icon="clock" text={t.banks.nextPrices(when(desk.nextTerms.effectiveFrom, now))} />
      )}
      <Stats
        items={[
          { label: t.banks.week, minor: desk.weekNetMinor, currency: 'SAR' },
          { label: t.banks.customers, value: (last?.customers ?? 0).toLocaleString('en-US') },
          { label: t.banks.lent, minor: desk.lentMinor, currency: 'SAR' },
          { label: t.banks.lendingLeft, minor: desk.lendingLeftMinor, currency: 'SAR' },
          { label: t.banks.playerMoney, minor: desk.playerDepositsMinor, currency: 'SAR' },
          { label: t.banks.playerAccounts, value: String(desk.playerAccounts) },
        ]}
      />
      {desk.days.length === 0 ? null : (
        <Section title={t.banks.days}>
          <Card>
            <View style={styles.chart}>
              <FlowBars
                currency="SAR"
                hidden={false}
                buckets={desk.days.slice(-7).map((day) => {
                  const income =
                    BigInt(day.loanIncomeMinor) +
                    BigInt(day.feeIncomeMinor) +
                    BigInt(day.playersMinor);
                  const cost =
                    BigInt(day.depositCostMinor) +
                    BigInt(day.lossesMinor) +
                    BigInt(day.runningMinor);
                  return {
                    startsAt: day.day,
                    label: dayLabel(day.day, now),
                    inMinor: (income > 0n ? income : 0n).toString(),
                    outMinor: cost.toString(),
                  };
                })}
              />
            </View>
          </Card>
          <Txt v="label" c="inkSoft">
            {t.banks.simulated}
          </Txt>
        </Section>
      )}
      <Section title={t.banks.manage}>
        <Card>
          <NavRow
            testID="desk-prices"
            icon="tag"
            title={t.banks.changePrices}
            subtitle={t.banks.priceNotice}
            onPress={() => setOpen('prices')}
          />
          <NavRow
            testID="desk-tellers"
            icon="personSearch"
            title={t.banks.tellers}
            subtitle={t.banks.tellersNeed(String(desk.tellersNeeded))}
            value={String(desk.tellers)}
            onPress={() => setOpen('tellers')}
          />
          {desk.owner ? (
            <>
              <NavRow
                testID="desk-capital"
                icon="coins"
                title={t.banks.putIn}
                subtitle={t.banks.canTake(sar(desk.withdrawableMinor))}
                onPress={() => setOpen('capital')}
              />
              {desk.branchOffers.length === 0 ? null : (
                <NavRow
                  testID="desk-branch"
                  icon="building"
                  title={t.banks.newBranch}
                  subtitle={desk.branches.map(({ name }) => name).join('، ')}
                  onPress={() => setOpen('branch')}
                />
              )}
              <NavRow
                testID="desk-manager"
                icon="person"
                title={t.banks.addManager}
                onPress={() => setOpen('manager')}
              />
              <NavRow
                testID="desk-close"
                icon="lock"
                title={t.banks.close}
                danger
                onPress={() => setOpen('close')}
                last
              />
            </>
          ) : null}
        </Card>
      </Section>
      {desk.managers.length === 0 ? null : (
        <Section title={t.banks.managers}>
          <Card>
            {desk.managers.map((manager, index) => (
              <Item
                key={manager.publicNo}
                icon="person"
                title={manager.displayName}
                subtitle={manager.publicNo}
                trailing={
                  desk.owner ? (
                    <Button
                      kind="quiet"
                      label={t.banks.removeManager}
                      busy={act.busy === `fire:${manager.publicNo}`}
                      onPress={() =>
                        void act.run(
                          `fire:${manager.publicNo}`,
                          () =>
                            api('removeBankManager', {
                              params: { id: bank.id },
                              body: { publicNo: manager.publicNo },
                            }),
                          { touch: TOUCH, done: t.banks.managerRemoved },
                        )
                      }
                    />
                  ) : undefined
                }
                last={index === desk.managers.length - 1}
              />
            ))}
          </Card>
        </Section>
      )}
      <Section title={t.banks.prices}>
        <Card>
          <BankPrices bank={bank} />
        </Card>
      </Section>
      <BankCards bank={bank} onOpen={setCard} />
      <Card>
        <Detail label={t.banks.required} value={sar(desk.requiredMinor)} />
        <Detail label={t.banks.reserve} value={sar(desk.reserveMinor)} />
        <Detail label={t.banks.bad} value={sar(desk.badLoansMinor)} />
        <Detail label={t.banks.dailyCost} value={sar(desk.dailyCostMinor)} last />
      </Card>
      {open === 'prices' ? <Prices desk={desk} onClose={close} /> : null}
      {open === 'tellers' ? <Tellers desk={desk} onClose={close} /> : null}
      {open === 'capital' ? <Capital desk={desk} onClose={close} /> : null}
      {open === 'branch' ? <Branch desk={desk} onClose={close} /> : null}
      {open === 'manager' ? <Manager desk={desk} onClose={close} /> : null}
      {card === null ? null : (
        <CardTerms desk={desk} product={card} onClose={() => setCard(null)} />
      )}
      {review === null ? null : (
        <Review desk={desk} restrictionId={review} onClose={() => setReview(null)} />
      )}
      <CloseBank desk={desk} open={open === 'close'} onClose={close} />
    </View>
  );
}

function Prices({ desk, onClose }: Props) {
  const act = useAct();
  const now = desk.nextTerms ?? desk.bank.terms;
  const [flat, setFlat] = useState(Number(now.transferFlatMinor) / 100);
  const [share, setShare] = useState(now.transferBps);
  const [card, setCard] = useState(now.cardFeeBps / 100);
  const [extra, setExtra] = useState(now.depositExtraBps);
  const [margin, setMargin] = useState(now.loanMarginPpm / 100);
  const { ranges } = desk;
  const save = async () => {
    const body = {
      transferFlatMinor: String(Math.round(flat * 100)),
      transferBps: share,
      cardFeeBps: Math.round(card * 100),
      depositExtraBps: extra,
      loanMarginPpm: Math.round(margin * 100),
    };
    const done = await act.run(
      `terms:${desk.bank.id}:${JSON.stringify(body)}`,
      (options) => api('priceBank', { params: { id: desk.bank.id }, body }, options),
      { touch: TOUCH, done: t.banks.pricesSaved, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="prices-sheet"
      title={t.banks.changePrices}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{ label: t.banks.changePrices, onPress: () => void save() }}
    >
      <Txt c="inkSoft">{t.banks.priceNotice}</Txt>
      <Stepper
        testID="price-flat"
        label={t.banks.flat}
        value={flat}
        min={ranges.transferFlatMinor.min / 100}
        max={ranges.transferFlatMinor.max / 100}
        onChange={setFlat}
        format={(value) => sar(String(Math.round(value * 100)))}
      />
      <Stepper
        testID="price-share"
        label={t.banks.percentOf}
        value={share}
        min={ranges.transferBps.min}
        max={ranges.transferBps.max}
        step={5}
        onChange={setShare}
        format={bps}
      />
      <Stepper
        testID="price-card"
        label={t.banks.cardPercent}
        value={card}
        min={ranges.cardFeeBps.min / 100}
        max={ranges.cardFeeBps.max / 100}
        step={10}
        onChange={setCard}
        format={(value) => bps(value * 100)}
      />
      <Stepper
        testID="price-extra"
        label={t.banks.extra}
        value={extra}
        min={ranges.depositExtraBps.min}
        max={ranges.depositExtraBps.max}
        step={10}
        onChange={setExtra}
        format={bps}
      />
      <Stepper
        testID="price-margin"
        label={t.banks.marginDay}
        value={margin}
        min={ranges.loanMarginPpm.min / 100}
        max={ranges.loanMarginPpm.max / 100}
        onChange={setMargin}
        format={(value) => percent(value * 100, 2)}
      />
    </ActionSheet>
  );
}

/** شروط فئة من بطاقات البنك. الرسم من «الأسعار» لأنه معلن بمهلة. */
function CardTerms({ desk, product, onClose }: Props & { readonly product: CardId }) {
  const act = useAct();
  const card = desk.bank.cards.find((item) => item.product === product)!;
  const bounds = desk.cardBounds[product];
  const [name, setName] = useState(card.name);
  const [cashbackBps, setCashback] = useState(card.cashbackBps);
  const [limit, setLimit] = useState(Number(card.maxDailyLimitMinor) / 100);
  const [wealth, setWealth] = useState(Number(card.minWealthMinor) / 100);
  const [offered, setOffered] = useState(card.offered);
  // خطوة وحدة تساوي عُشر أعلى حد، فيوصل اللاعب لأي طرف بعشر ضغطات.
  const span = (range: { readonly min: string; readonly max: string }) => ({
    min: Number(range.min) / 100,
    max: Number(range.max) / 100,
    step: Number(range.max) / 1_000,
  });
  const riyals = (value: number) => sar(String(Math.round(value * 100)));
  const save = async () => {
    const done = await act.run(
      `card:${desk.bank.id}:${product}`,
      () =>
        api('editBankCard', {
          params: { id: desk.bank.id, product },
          body: {
            name: name.trim(),
            cashbackBps,
            maxDailyMinor: String(Math.round(limit * 100)),
            minWealthMinor: String(Math.round(wealth * 100)),
            offered,
          },
        }),
      { touch: TOUCH, done: t.banks.cardSaved, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="card-terms-sheet"
      title={card.name}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.common.save,
        disabled: name.trim().length < 2,
        onPress: () => void save(),
      }}
    >
      <Field
        label={t.banks.cardName}
        testID="card-terms-name"
        value={name}
        onChangeText={setName}
        maxLength={24}
      />
      <Stepper
        testID="card-terms-cashback"
        label={t.banks.cardCashback}
        value={cashbackBps}
        min={bounds.cashbackBps.min}
        max={bounds.cashbackBps.max}
        step={10}
        onChange={setCashback}
        format={bps}
      />
      <Stepper
        testID="card-terms-limit"
        label={t.banks.cardLimitTitle}
        value={limit}
        {...span(bounds.maxDailyMinor)}
        onChange={setLimit}
        format={riyals}
      />
      <Stepper
        testID="card-terms-wealth"
        label={t.banks.cardWealthTitle}
        value={wealth}
        {...span(bounds.minWealthMinor)}
        onChange={setWealth}
        format={riyals}
      />
      <ToggleRow
        testID="card-terms-offered"
        title={t.banks.cardOffered}
        subtitle={t.banks.cardOfferedHint}
        value={offered}
        onChange={setOffered}
        last
      />
      <Txt v="label" c="inkSoft">
        {t.banks.cardNote}
      </Txt>
    </ActionSheet>
  );
}

function Tellers({ desk, onClose }: Props) {
  const act = useAct();
  const [tellers, setTellers] = useState(desk.tellers);
  const save = async () => {
    const done = await act.run(
      `tellers:${tellers}`,
      () => api('editBank', { params: { id: desk.bank.id }, body: { tellers } }),
      { touch: TOUCH, done: t.banks.tellersSaved, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="tellers-sheet"
      title={t.banks.tellers}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{ label: t.banks.saveTellers, onPress: () => void save() }}
    >
      <Stepper
        testID="tellers"
        label={t.banks.tellers}
        value={tellers}
        min={1}
        max={Math.max(100, desk.tellersNeeded * 2)}
        onChange={setTellers}
      />
      <Txt v="label" c="inkSoft">
        {t.banks.tellersNeed(String(desk.tellersNeeded))}
      </Txt>
    </ActionSheet>
  );
}

function Capital({ desk, onClose }: Props) {
  const act = useAct();
  const [direction, setDirection] = useState<'in' | 'out'>('in');
  const input = useAmount('SAR');
  const over =
    direction === 'out' && input.minor !== null && input.minor > BigInt(desk.withdrawableMinor);
  const move = async () => {
    if (input.minor === null) return;
    const body = { direction, amountMinor: input.minor.toString() };
    const done = await act.run(
      `capital:${desk.ownMinor}:${JSON.stringify(body)}`,
      (options) => api('moveBankCapital', { params: { id: desk.bank.id }, body }, options),
      { touch: TOUCH, done: t.banks.moved, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="capital-sheet"
      title={t.banks.own}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: direction === 'in' ? t.banks.putIn : t.banks.takeOut,
        disabled: input.minor === null || over,
        onPress: () => void move(),
      }}
    >
      <Segments<'in' | 'out'>
        label={t.banks.own}
        value={direction}
        onChange={setDirection}
        options={[
          { value: 'in', label: t.banks.putIn },
          { value: 'out', label: t.banks.takeOut },
        ]}
      />
      <MoneyField
        testID="capital-amount"
        label={t.financing.amount}
        input={input}
        hint={direction === 'out' ? t.banks.canTake(sar(desk.withdrawableMinor)) : undefined}
        problem={over ? t.banks.canTake(sar(desk.withdrawableMinor)) : null}
      />
    </ActionSheet>
  );
}

function Branch({ desk, onClose }: Props) {
  const act = useAct();
  const open = async (offer: BankDeskDto['branchOffers'][number]) => {
    const body = { city: offer.city, priceMinor: offer.priceMinor };
    const done = await act.run(
      `bank-branch:${JSON.stringify(body)}`,
      (options) => api('openBankBranch', { params: { id: desk.bank.id }, body }, options),
      { touch: TOUCH, done: t.banks.branchOpened, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="branch-sheet"
      title={t.banks.newBranch}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
    >
      <Card>
        {desk.branchOffers.map((offer, index) => (
          <NavRow
            key={offer.city}
            testID={`branch-${offer.city}`}
            icon="building"
            title={offer.name}
            value={sar(offer.priceMinor)}
            onPress={() => void open(offer)}
            last={index === desk.branchOffers.length - 1}
          />
        ))}
      </Card>
    </ActionSheet>
  );
}

function Manager({ desk, onClose }: Props) {
  const act = useAct();
  return (
    <ActionSheet
      open
      testID="manager-sheet"
      title={t.banks.addManager}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
    >
      <PlayerSearch
        onPick={({ publicNo }) =>
          void act
            .run(
              `bank-manager:${publicNo}`,
              () => api('addBankManager', { params: { id: desk.bank.id }, body: { publicNo } }),
              { touch: TOUCH, done: t.banks.managerAdded, inline: true },
            )
            .then((done) => {
              if (done !== undefined) onClose();
            })
        }
      />
    </ActionSheet>
  );
}

function Review({ desk, restrictionId, onClose }: Props & { readonly restrictionId: string }) {
  const act = useAct();
  const [note, setNote] = useState('');
  const send = async () => {
    const done = await act.run(
      `bank-review:${restrictionId}`,
      () =>
        api('reviewBankRestriction', {
          params: { id: desk.bank.id, restrictionId },
          body: { note: note.trim() },
        }),
      { touch: TOUCH, done: t.banks.reviewSent, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="review-sheet"
      title={t.banks.review}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.banks.review,
        disabled: note.trim().length < 3,
        onPress: () => void send(),
      }}
    >
      <Field
        testID="note"
        label={t.government.note}
        hint={t.banks.reviewHint}
        value={note}
        onChangeText={setNote}
        maxLength={200}
        multiline
      />
    </ActionSheet>
  );
}

function CloseBank({ desk, open, onClose }: Props & { readonly open: boolean }) {
  const router = useRouter();
  const act = useAct();
  return (
    <ConfirmSheet
      open={open}
      danger
      title={t.banks.closeTitle}
      body={t.banks.closeBody}
      action={t.banks.close}
      onConfirm={async () => {
        const done = await act.run(
          `close-bank:${desk.bank.id}`,
          (options) => api('closeBank', { params: { id: desk.bank.id } }, options),
          { touch: TOUCH, done: t.banks.closed },
        );
        onClose();
        if (done !== undefined) router.replace('/bank/banks');
      }}
      onClose={onClose}
    />
  );
}

const styles = StyleSheet.create({
  body: { gap: space.xl, paddingTop: space.sm },
  chart: { paddingVertical: 12 },
});
