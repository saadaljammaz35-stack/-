import type { SavingsDto, SavingsGoalDto, TermDepositDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { MoneyField, useAmount } from '../../../features/MoneyField.tsx';
import { useHidden } from '../../../features/phone.ts';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { bps, dateOnly, money, until } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { ActionSheet } from '../../../ui/ActionSheet.tsx';
import { Button } from '../../../ui/Button.tsx';
import { Field } from '../../../ui/Field.tsx';
import { Hero, HeroText } from '../../../ui/Hero.tsx';
import { Item } from '../../../ui/Item.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Money } from '../../../ui/Money.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Options } from '../../../ui/Options.tsx';
import { Progress } from '../../../ui/Progress.tsx';
import { Card, Detail, Section, ToggleRow } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Empty } from '../../../ui/States.tsx';
import { Tag } from '../../../ui/Tag.tsx';
import { Txt } from '../../../ui/Txt.tsx';

const TOUCH = ['savings', 'balance'] as const;
const EVERY = ['daily', 'weekly', 'monthly'] as const;

export default function SavingsScreen() {
  const query = useRead('savings', {});
  return (
    <Screen
      testID="savings"
      title={t.savings.title}
      fallback="/bank"
      background={colors.bankPaper}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>{(data) => <Savings data={data} />}</Load>
    </Screen>
  );
}

function Savings({ data }: { readonly data: SavingsDto }) {
  const hidden = useHidden();
  const now = useServerNow();
  const [open, setOpen] = useState<
    | { readonly kind: 'new-goal' | 'new-deposit' }
    | { readonly kind: 'goal' | 'deposit'; readonly id: string }
    | null
  >(null);
  const { goals, deposits, currency } = data;
  const active = deposits.filter(({ status }) => status === 'active');
  const past = deposits.filter(({ status }) => status !== 'active');
  const total =
    goals.reduce((sum, goal) => sum + BigInt(goal.savedMinor), 0n) +
    active.reduce((sum, deposit) => sum + BigInt(deposit.principalMinor), 0n);
  const close = () => setOpen(null);
  const goal = open?.kind === 'goal' ? goals.find(({ id }) => id === open.id) : undefined;
  const deposit = open?.kind === 'deposit' ? deposits.find(({ id }) => id === open.id) : undefined;

  return (
    <View style={styles.body}>
      <Hero label={t.savings.total}>
        <Money
          testID="savings-total"
          minor={total.toString()}
          currency={currency}
          hidden={hidden}
          decimals="auto"
          size={34}
          currencySize={17}
          color={colors.offWhite}
          spokenLabel={t.savings.total}
        />
        <HeroText>
          {`${t.bank.balance} ${hidden ? t.common.hidden : money(data.availableMinor, currency)}`}
        </HeroText>
      </Hero>
      <Section
        title={t.savings.goals}
        {...(goals.length === 0
          ? {}
          : {
              action: {
                label: t.savings.newGoal,
                icon: 'plus' as const,
                onPress: () => setOpen({ kind: 'new-goal' }),
              },
            })}
      >
        {goals.length === 0 ? (
          <Empty
            icon="target"
            title={t.savings.noGoals}
            body={t.savings.noGoalsBody}
            action={{ label: t.savings.newGoal, onPress: () => setOpen({ kind: 'new-goal' }) }}
          />
        ) : (
          <View style={styles.list}>
            {goals.map((item) => (
              <Item
                key={item.id}
                boxed
                testID="goal"
                icon="target"
                tone={item.reachedAt === null ? 'green' : 'gold'}
                title={item.name}
                subtitle={
                  item.reachedAt !== null
                    ? t.savings.reached
                    : item.autoMinor === null || item.autoEvery === null
                      ? undefined
                      : t.savings.autoLine(
                          money(item.autoMinor, currency),
                          t.savings.every[item.autoEvery],
                        )
                }
                onPress={() => setOpen({ kind: 'goal', id: item.id })}
              >
                <Progress
                  label={item.name}
                  value={Number(item.savedMinor) / Number(item.targetMinor)}
                  color={item.reachedAt === null ? colors.green : colors.gold}
                />
                <Txt v="label" c="inkSoft">
                  {hidden
                    ? t.common.hidden
                    : t.savings.of(
                        money(item.savedMinor, currency),
                        money(item.targetMinor, currency),
                      )}
                </Txt>
              </Item>
            ))}
          </View>
        )}
      </Section>
      <Section
        title={t.savings.deposits}
        action={{
          label: t.savings.newDeposit,
          icon: 'plus',
          onPress: () => setOpen({ kind: 'new-deposit' }),
        }}
      >
        {active.length === 0 ? (
          <Txt c="inkSoft">{t.savings.noDeposits}</Txt>
        ) : (
          <Card>
            {active.map((item, index) => (
              <Item
                key={item.id}
                testID="deposit"
                icon="safe"
                title={item.name}
                subtitle={`${t.savings.maturity} ${until(item.maturesAt, now)}`}
                minor={item.principalMinor}
                currency={item.currency}
                note={`+ ${money(item.profitMinor, item.currency)}`}
                hidden={hidden}
                onPress={() => setOpen({ kind: 'deposit', id: item.id })}
                last={index === active.length - 1}
              />
            ))}
          </Card>
        )}
      </Section>
      {past.length === 0 ? null : (
        <Section title={t.savings.past}>
          <Card>
            {past.map((item, index) => (
              <Item
                key={item.id}
                icon="history"
                tone="gray"
                title={item.name}
                subtitle={dateOnly(item.closedAt ?? item.maturesAt)}
                trailing={
                  <Tag
                    text={t.savings.depositStatus[item.status] ?? ''}
                    tone={item.status === 'matured' ? 'mint' : 'gray'}
                  />
                }
                last={index === past.length - 1}
              />
            ))}
          </Card>
        </Section>
      )}
      {open?.kind === 'new-goal' ? <NewGoal data={data} onClose={close} /> : null}
      {open?.kind === 'new-deposit' ? <NewDeposit data={data} onClose={close} /> : null}
      {goal === undefined ? null : (
        <GoalSheet goal={goal} available={data.availableMinor} onClose={close} />
      )}
      {deposit === undefined ? null : <DepositSheet deposit={deposit} onClose={close} />}
    </View>
  );
}

function NewGoal({ data, onClose }: { readonly data: SavingsDto; readonly onClose: () => void }) {
  const act = useAct();
  const [name, setName] = useState('');
  const target = useAmount(data.currency);
  const auto = useAmount(data.currency);
  const [repeat, setRepeat] = useState(false);
  const [every, setEvery] = useState<(typeof EVERY)[number]>('daily');
  const ready =
    name.trim().length >= 2 && target.minor !== null && (!repeat || auto.minor !== null);
  const create = async () => {
    if (target.minor === null) return;
    const body = {
      name: name.trim(),
      targetMinor: target.minor.toString(),
      autoMinor: repeat && auto.minor !== null ? auto.minor.toString() : null,
      autoEvery: repeat && auto.minor !== null ? every : null,
    };
    const done = await act.run(
      `goal:${JSON.stringify(body)}`,
      (options) => api('createGoal', { body }, options),
      { touch: TOUCH, done: t.savings.created, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="new-goal"
      title={t.savings.newGoal}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{ label: t.savings.create, disabled: !ready, onPress: () => void create() }}
    >
      <Field
        testID="goal-name"
        label={t.savings.goalName}
        placeholder={t.savings.goalHint}
        value={name}
        onChangeText={setName}
        maxLength={30}
      />
      <MoneyField testID="goal-target" label={t.savings.target} input={target} />
      <ToggleRow
        title={t.savings.auto}
        subtitle={t.savings.autoHint}
        value={repeat}
        onChange={setRepeat}
        last
      />
      {repeat ? (
        <>
          <Segments
            label={t.savings.auto}
            value={every}
            onChange={setEvery}
            options={EVERY.map((value) => ({ value, label: t.savings.every[value] }))}
          />
          <MoneyField testID="goal-auto" label={t.savings.amount} input={auto} />
        </>
      ) : null}
    </ActionSheet>
  );
}

function GoalSheet({
  goal,
  available,
  onClose,
}: {
  readonly goal: SavingsGoalDto;
  readonly available: string;
  readonly onClose: () => void;
}) {
  const act = useAct();
  const [direction, setDirection] = useState<'in' | 'out'>('in');
  const [closing, setClosing] = useState(false);
  const input = useAmount(goal.currency);
  const limit = BigInt(direction === 'in' ? available : goal.savedMinor);
  const over = input.minor !== null && input.minor > limit;
  const move = async () => {
    if (input.minor === null) return;
    const amountMinor = input.minor.toString();
    const done = await act.run(
      `goal:${goal.id}:${direction}:${amountMinor}`,
      (options) =>
        api('moveGoal', { params: { id: goal.id }, body: { direction, amountMinor } }, options),
      {
        touch: TOUCH,
        done: direction === 'in' ? t.savings.movedIn : t.savings.movedOut,
        inline: true,
      },
    );
    if (done !== undefined) onClose();
  };
  const shut = async () => {
    const done = await act.run(
      `goal-close:${goal.id}`,
      () => api('closeGoal', { params: { id: goal.id } }),
      { touch: TOUCH, done: t.savings.closed, inline: true },
    );
    if (done !== undefined) onClose();
  };
  if (closing) {
    return (
      <ActionSheet
        open
        title={t.savings.closeTitle}
        onClose={onClose}
        busy={act.busy !== null}
        error={act.error}
        action={{ label: t.savings.close, danger: true, onPress: () => void shut() }}
        secondary={{ label: t.common.cancel, onPress: () => setClosing(false) }}
      >
        <Txt c="inkSoft">{t.savings.closeBody}</Txt>
      </ActionSheet>
    );
  }
  return (
    <ActionSheet
      open
      testID="goal-sheet"
      title={goal.name}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: direction === 'in' ? t.savings.in : t.savings.out,
        disabled: input.minor === null || over,
        onPress: () => void move(),
      }}
      secondary={{ label: t.savings.close, onPress: () => setClosing(true) }}
    >
      <Progress label={goal.name} value={Number(goal.savedMinor) / Number(goal.targetMinor)} />
      <Txt v="label" c="inkSoft">
        {t.savings.of(
          money(goal.savedMinor, goal.currency),
          money(goal.targetMinor, goal.currency),
        )}
      </Txt>
      <Segments
        label={goal.name}
        value={direction}
        onChange={setDirection}
        options={[
          { value: 'in', label: t.savings.in },
          { value: 'out', label: t.savings.out },
        ]}
      />
      <MoneyField
        testID="goal-amount"
        label={t.savings.amount}
        input={input}
        hint={`${direction === 'in' ? t.bank.balance : goal.name} ${money(limit.toString(), goal.currency)}`}
        problem={over ? t.transfer.problems.funds(money(limit.toString(), goal.currency)) : null}
      />
    </ActionSheet>
  );
}

function NewDeposit({
  data,
  onClose,
}: {
  readonly data: SavingsDto;
  readonly onClose: () => void;
}) {
  const act = useAct();
  const { products, currency, minDepositMinor, availableMinor } = data;
  const [product, setProduct] = useState(products[0]?.id ?? '');
  const input = useAmount(currency);
  const chosen = products.find(({ id }) => id === product);
  const { minor } = input;
  const low = minor !== null && minor < BigInt(minDepositMinor);
  const over = minor !== null && minor > BigInt(availableMinor);
  // القرار من الخادم وقت الربط. الرقم هنا معاينة بنفس قاعدته: نسبة من الأصل وتقريب لأسفل.
  const profit =
    minor === null || chosen === undefined ? null : (minor * BigInt(chosen.profitBps)) / 10_000n;
  const create = async () => {
    if (minor === null) return;
    const amountMinor = minor.toString();
    const done = await act.run(
      `deposit:${product}:${amountMinor}`,
      (options) => api('openDeposit', { body: { product, amountMinor } }, options),
      { touch: TOUCH, done: t.savings.opened, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="new-deposit"
      title={t.savings.newDeposit}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.savings.newDeposit,
        disabled: minor === null || low || over || chosen === undefined,
        onPress: () => void create(),
      }}
    >
      <Options
        testID="term"
        label={t.savings.term}
        value={product}
        onChange={setProduct}
        options={products.map(({ id, name, days, profitBps }) => ({
          value: id,
          label: name,
          hint: t.savings.days(days),
          side: bps(profitBps),
        }))}
      />
      <MoneyField
        testID="deposit-amount"
        label={t.savings.amount}
        input={input}
        hint={t.savings.minimum(money(minDepositMinor, currency))}
        problem={
          over
            ? t.transfer.problems.funds(money(availableMinor, currency))
            : low
              ? t.savings.minimum(money(minDepositMinor, currency))
              : null
        }
      />
      {profit === null ? null : (
        <Card tone="mint">
          <Detail label={t.savings.profit} value={money(profit.toString(), currency)} strong last />
        </Card>
      )}
      <Txt v="label" c="inkSoft">
        {t.savings.early}
      </Txt>
    </ActionSheet>
  );
}

function DepositSheet({
  deposit,
  onClose,
}: {
  readonly deposit: TermDepositDto;
  readonly onClose: () => void;
}) {
  const act = useAct();
  const [breaking, setBreaking] = useState(false);
  const { currency } = deposit;
  const stop = async () => {
    const done = await act.run(
      `deposit-break:${deposit.id}`,
      (options) => api('breakDeposit', { params: { id: deposit.id } }, options),
      { touch: TOUCH, done: t.savings.broken, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      title={breaking ? t.savings.breakTitle : deposit.name}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={
        breaking ? { label: t.savings.break, danger: true, onPress: () => void stop() } : undefined
      }
      secondary={
        breaking ? { label: t.common.cancel, onPress: () => setBreaking(false) } : undefined
      }
    >
      {breaking ? (
        <Txt c="inkSoft">
          {t.savings.breakBody(
            money(deposit.principalMinor, currency),
            money(deposit.profitMinor, currency),
          )}
        </Txt>
      ) : (
        <>
          <Card>
            <Detail label={t.savings.amount} value={money(deposit.principalMinor, currency)} />
            <Detail label={t.savings.profit} value={money(deposit.profitMinor, currency)} strong />
            <Detail label={t.savings.maturity} value={dateOnly(deposit.maturesAt)} last />
          </Card>
          <Notice text={t.savings.early} />
          <Button kind="secondary" label={t.savings.break} onPress={() => setBreaking(true)} />
        </>
      )}
    </ActionSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.xl, paddingTop: space.sm },
  list: { gap: 10 },
});
