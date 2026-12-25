import type { MarketGoodDto, WantedDto } from '@sumu/contracts';
import { space } from '@sumu/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '../lib/api.ts';
import { useServerNow } from '../lib/clock.ts';
import { bps, money } from '../lib/format.ts';
import { useRead } from '../lib/queries.ts';
import { leftUntil } from '../lib/time-left.ts';
import { t } from '../strings/index.ts';
import { ActionSheet } from '../ui/ActionSheet.tsx';
import { Button } from '../ui/Button.tsx';
import { Field } from '../ui/Field.tsx';
import { Item } from '../ui/Item.tsx';
import { Load } from '../ui/Load.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Options } from '../ui/Options.tsx';
import { Card, Detail, Section } from '../ui/Rows.tsx';
import { Segments } from '../ui/Segments.tsx';
import { Empty } from '../ui/States.tsx';
import { Tag, type TagTone } from '../ui/Tag.tsx';
import { Txt } from '../ui/Txt.tsx';
import { GoodSheet } from './GoodSheet.tsx';
import { MoneyField, useAmount } from './MoneyField.tsx';
import { GoodPicture } from './pictures.tsx';
import { Quantity, TRADE_TOUCH } from './trade.tsx';
import { useAct } from './useAct.ts';

const TONE: Readonly<Record<WantedDto['status'], TagTone>> = {
  open: 'mint',
  filled: 'gold',
  cancelled: 'gray',
  expired: 'gray',
};
const plain = (value: number) => value.toLocaleString('en-US');

/** طلبات الشراء المفتوحة: لاعب يحدد السعر ويحجز الثمن، وأي لاعب عنده البضاعة يبيعه. */
export function WantedBoard() {
  const query = useRead('wantedList', { query: {} });
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  return (
    <Load query={query}>
      {({ items, mine, feeBps }) => {
        const others = items.filter((item) => !item.mine);
        const chosen = [...mine, ...others].find(({ id }) => id === open);
        return (
          <>
            <Txt c="inkSoft">{t.wanted.intro}</Txt>
            <Button
              testID="add-wanted"
              icon="plus"
              kind="secondary"
              label={t.wanted.add}
              onPress={() => setAdding(true)}
            />
            {mine.length === 0 ? null : (
              <Section title={t.wanted.mine}>
                <List items={mine} onOpen={setOpen} status />
              </Section>
            )}
            {others.length === 0 ? (
              <Empty icon="megaphone" title={t.wanted.empty} body={t.wanted.emptyBody} />
            ) : (
              <Section title={t.wanted.others}>
                <List items={others} onOpen={setOpen} />
              </Section>
            )}
            {chosen === undefined ? null : chosen.mine ? (
              <MineSheet key={chosen.id} item={chosen} onClose={() => setOpen(null)} />
            ) : (
              <FillSheet
                key={chosen.id}
                item={chosen}
                feeBps={feeBps}
                onClose={() => setOpen(null)}
              />
            )}
            {adding ? <AddSheet onClose={() => setAdding(false)} /> : null}
          </>
        );
      }}
    </Load>
  );
}

function List({
  items,
  onOpen,
  status = false,
}: {
  readonly items: readonly WantedDto[];
  readonly onOpen: (id: string) => void;
  readonly status?: boolean;
}) {
  return (
    <Card>
      {items.map((item, index) => (
        <Item
          key={item.id}
          testID="wanted-row"
          leading={<GoodPicture id={item.goodId} category={item.category} size={46} />}
          title={item.title}
          subtitle={
            status
              ? t.wanted.left(plain(item.left), plain(item.quantity))
              : `${item.buyer}، ${plain(item.left)} ${item.unit}`
          }
          minor={item.unitMinor}
          currency={item.currency}
          note={t.wanted.each}
          trailing={
            status ? <Tag text={t.wanted.status[item.status]} tone={TONE[item.status]} /> : null
          }
          onPress={() => onOpen(item.id)}
          last={index === items.length - 1}
        />
      ))}
    </Card>
  );
}

function Facts({ item }: { readonly item: WantedDto }) {
  const now = useServerNow();
  return (
    <>
      {item.note === '' ? null : <Txt c="inkSoft">{item.note}</Txt>}
      <Card>
        {item.mine ? null : <Detail label={t.wanted.buyer} value={item.buyer} />}
        <Detail label={t.market.city} value={item.cityName} />
        <Detail label={t.wanted.offer} value={money(item.unitMinor, item.currency)} strong />
        <Detail label={t.wanted.market} value={money(item.marketMinor, item.currency)} />
        <Detail
          label={t.market.quantity}
          value={t.wanted.left(plain(item.left), plain(item.quantity))}
        />
        <Detail label={t.market.reference} value={item.reference} latin last />
      </Card>
      {item.status === 'open' ? (
        <Txt v="label" c="inkSoft">
          {t.wanted.ends(leftUntil(item.expiresAt, now))}
        </Txt>
      ) : null}
    </>
  );
}

function MineSheet({ item, onClose }: { readonly item: WantedDto; readonly onClose: () => void }) {
  const act = useAct();
  const cancel = async () => {
    const done = await act.run(
      `wanted-cancel:${item.id}`,
      () => api('cancelWanted', { params: { id: item.id } }),
      { touch: TRADE_TOUCH, done: t.wanted.cancelled, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="wanted-mine"
      title={item.title}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={
        item.status === 'open'
          ? { label: t.wanted.cancel, danger: true, onPress: () => void cancel() }
          : undefined
      }
    >
      <Facts item={item} />
    </ActionSheet>
  );
}

function FillSheet({
  item,
  feeBps,
  onClose,
}: {
  readonly item: WantedDto;
  readonly feeBps: number;
  readonly onClose: () => void;
}) {
  const act = useAct();
  const query = useRead('wanted', { params: { id: item.id } });
  const sources = query.data?.sources ?? [];
  const [picked, setPicked] = useState<string | null>(null);
  const source = sources.find(({ assetId }) => assetId === picked) ?? sources[0];
  const max = source === undefined ? 0 : Math.min(item.left, source.free);
  const [quantity, setQuantity] = useState(1);
  const count = Math.min(quantity, Math.max(1, max));
  const total = BigInt(item.unitMinor) * BigInt(count);
  const net = total - (total * BigInt(feeBps)) / 10_000n;
  const sell = async () => {
    if (source === undefined) return;
    const body = {
      kind: source.kind,
      assetId: source.assetId,
      quantity: count,
      unitMinor: item.unitMinor,
      ...(source.companyId === null ? {} : { companyId: source.companyId }),
    };
    const done = await act.run(
      `wanted-fill:${item.id}:${JSON.stringify(body)}`,
      (options) => api('fillWanted', { params: { id: item.id }, body }, options),
      {
        touch: TRADE_TOUCH,
        done: ({ receivedMinor, currency }) => t.wanted.sold(money(receivedMinor, currency)),
        inline: true,
      },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="wanted-sheet"
      title={item.title}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={
        source === undefined
          ? undefined
          : {
              label: t.wanted.sell(money(total.toString(), item.currency)),
              onPress: () => void sell(),
            }
      }
    >
      <Facts item={item} />
      <Load query={query}>
        {() =>
          source === undefined ? (
            <Notice testID="wanted-none" text={t.wanted.noStock} />
          ) : (
            <>
              {sources.length === 1 ? null : (
                <View style={styles.group}>
                  <Txt v="label" w="semibold">
                    {t.wanted.from}
                  </Txt>
                  <Options
                    label={t.wanted.from}
                    testID="wanted-source"
                    value={source.assetId}
                    onChange={setPicked}
                    options={sources.map(({ assetId, label, free }) => ({
                      value: assetId,
                      label,
                      side: t.wanted.free(plain(free)),
                    }))}
                  />
                </View>
              )}
              {max > 1 ? (
                <Quantity
                  key={source.assetId}
                  testID="wanted-quantity"
                  value={count}
                  max={max}
                  onChange={setQuantity}
                />
              ) : null}
              <Card tone="mint">
                <Detail
                  label={t.wanted.get}
                  value={money(net.toString(), item.currency)}
                  strong
                  last
                />
              </Card>
              <Txt v="label" c="inkSoft">
                {t.wanted.fee(bps(feeBps))}
              </Txt>
            </>
          )
        }
      </Load>
    </ActionSheet>
  );
}

const LIFE = [1, 3, 7] as const;

function AddSheet({ onClose }: { readonly onClose: () => void }) {
  const market = useRead('cityMarket', {});
  const [picked, setPicked] = useState<string | null>(null);
  const goods = market.data?.goods ?? [];
  const good = goods.find(({ id }) => id === picked);
  if (good === undefined) {
    return (
      <GoodSheet
        open
        title={t.wanted.pickGood}
        goods={goods}
        onPick={setPicked}
        onClose={onClose}
      />
    );
  }
  return <AskSheet good={good} onBack={() => setPicked(null)} onClose={onClose} />;
}

function AskSheet({
  good,
  onBack,
  onClose,
}: {
  readonly good: MarketGoodDto;
  readonly onBack: () => void;
  readonly onClose: () => void;
}) {
  const act = useAct();
  const [quantity, setQuantity] = useState(1);
  const [days, setDays] = useState<string>('3');
  const [note, setNote] = useState('');
  const price = useAmount(good.currency, BigInt(good.priceMinor));
  // الطلب باسم اللاعب يوصل مقتنياته، وباسم شركته يوصل مخزون فرع.
  const mine = useRead('companies', {});
  const firms = (mine.data?.companies ?? []).filter(
    ({ status, role }) => status === 'active' && (role === 'owner' || role === 'ceo'),
  );
  const [buyer, setBuyer] = useState('me');
  const firm = useRead('company', { params: { id: buyer } }, { enabled: buyer !== 'me' });
  const branches = firm.data?.branches ?? [];
  const [branch, setBranch] = useState<string | null>(null);
  const branchId = branch ?? branches[0]?.id;
  const total = price.minor === null ? null : price.minor * BigInt(quantity);
  const send = async () => {
    if (price.minor === null) return;
    const body = {
      goodId: good.id,
      quantity,
      unitMinor: price.minor.toString(),
      days: Number(days),
      note: note.trim(),
      ...(buyer === 'me' || branchId === undefined ? {} : { companyId: buyer, branchId }),
    };
    const done = await act.run(
      `wanted:${JSON.stringify(body)}`,
      (options) => api('addWanted', { body }, options),
      { touch: TRADE_TOUCH, done: t.wanted.sent, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="ask-sheet"
      title={t.wanted.add}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.wanted.send,
        disabled: price.minor === null || (buyer !== 'me' && branchId === undefined),
        onPress: () => void send(),
      }}
      secondary={{ label: t.wanted.pickGood, onPress: onBack }}
    >
      <Item
        boxed
        leading={<GoodPicture id={good.id} category={good.category} size={46} />}
        title={good.name}
        subtitle={good.unit}
      />
      {firms.length === 0 ? null : (
        <View style={styles.group}>
          <Txt v="label" w="semibold">
            {t.wanted.for}
          </Txt>
          <Segments
            label={t.wanted.for}
            value={buyer}
            onChange={(next) => {
              setBuyer(next);
              setBranch(null);
            }}
            options={[
              { value: 'me', label: t.market.me },
              ...firms.map(({ id, name }) => ({ value: id, label: name })),
            ]}
          />
        </View>
      )}
      {buyer === 'me' || firm.data === undefined ? null : branches.length === 0 ? (
        <Notice tone="warning" text={t.market.needBranch} />
      ) : (
        <View style={styles.group}>
          <Txt v="label" w="semibold">
            {t.wanted.toBranch}
          </Txt>
          <Segments
            label={t.wanted.toBranch}
            value={branchId ?? ''}
            onChange={setBranch}
            options={branches.map(({ id, name }) => ({ value: id, label: name }))}
          />
        </View>
      )}
      <Quantity testID="ask-quantity" value={quantity} max={100_000} open onChange={setQuantity} />
      <MoneyField
        testID="ask-price"
        label={t.wanted.price}
        input={price}
        hint={t.wanted.priceHint(money(good.priceMinor, good.currency))}
      />
      <View style={styles.group}>
        <Txt v="label" w="semibold">
          {t.wanted.days}
        </Txt>
        <Segments
          label={t.wanted.days}
          value={days}
          onChange={setDays}
          options={LIFE.map((value) => ({
            value: String(value),
            label: t.wanted.dayCount(value),
          }))}
        />
      </View>
      <Field label={t.wanted.note} value={note} onChangeText={setNote} maxLength={120} />
      {total === null ? null : (
        <Card tone="mint">
          <Detail
            label={t.wanted.hold}
            value={money(total.toString(), good.currency)}
            strong
            last
          />
        </Card>
      )}
      <Txt v="label" c="inkSoft">
        {t.wanted.holdHint}
      </Txt>
    </ActionSheet>
  );
}

const styles = StyleSheet.create({ group: { gap: space.sm } });
