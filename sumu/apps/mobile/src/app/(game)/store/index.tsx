import type { CosmeticKindDto, StoreDto, StoreItemDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { CosmeticPreview, Gems, STORE_TOUCH } from '../../../features/store.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { useRead } from '../../../lib/queries.ts';
import { isPast, leftUntil } from '../../../lib/time-left.ts';
import { t } from '../../../strings/index.ts';
import { ActionSheet } from '../../../ui/ActionSheet.tsx';
import { Button } from '../../../ui/Button.tsx';
import { Hero, HeroText } from '../../../ui/Hero.tsx';
import { useLayout } from '../../../ui/layout.ts';
import { Load } from '../../../ui/Load.tsx';
import { Press } from '../../../ui/Press.tsx';
import { Card, Detail, NavRow } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Tag } from '../../../ui/Tag.tsx';
import { Txt } from '../../../ui/Txt.tsx';

const KINDS: readonly CosmeticKindDto[] = ['frame', 'card', 'theme', 'icons'];

/** المتجر: أشكال بس، بجواهر تنكسب باللعب أو مع الباقة. */
export default function StoreScreen() {
  const { kind: asked } = useLocalSearchParams<{ kind?: CosmeticKindDto }>();
  const [kind, setKind] = useState<CosmeticKindDto>(asked ?? 'frame');
  const [open, setOpen] = useState<string | null>(null);
  const query = useRead('store', {});
  return (
    <Screen
      testID="store"
      title={t.store.title}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>
        {(store) => {
          const chosen = store.items.find(({ id }) => id === open);
          return (
            <View style={styles.body}>
              <Balance gems={store.gems} />
              <Segments<CosmeticKindDto>
                label={t.store.title}
                value={kind}
                onChange={setKind}
                options={KINDS.map((value) => ({ value, label: t.store.kinds[value] }))}
              />
              <Shelf
                items={store.items.filter((item) => item.kind === kind)}
                onOpen={(item) => setOpen(item.id)}
              />
              <Txt v="label" c="inkSoft">
                {t.store.promise}
              </Txt>
              {chosen === undefined ? null : (
                <ItemSheet
                  key={chosen.id}
                  item={chosen}
                  store={store}
                  onClose={() => setOpen(null)}
                />
              )}
            </View>
          );
        }}
      </Load>
    </Screen>
  );
}

function Balance({ gems }: { readonly gems: number }) {
  const router = useRouter();
  return (
    <>
      <Hero label={t.store.gems}>
        <View testID="gem-balance">
          <Gems value={gems} size={34} light />
        </View>
        <HeroText>{t.store.promise.split('.')[0]}</HeroText>
      </Hero>
      <Card>
        <NavRow
          testID="open-goals"
          icon="target"
          title={t.store.earn}
          onPress={() => router.push('/store/goals')}
        />
        <NavRow
          testID="open-referral"
          icon="gift"
          title={t.store.referral}
          onPress={() => router.push('/store/referral')}
        />
        <NavRow
          testID="open-gems"
          icon="history"
          title={t.store.history}
          onPress={() => router.push('/store/gems')}
          last
        />
      </Card>
    </>
  );
}

function Shelf({
  items,
  onOpen,
}: {
  readonly items: readonly StoreItemDto[];
  readonly onOpen: (item: StoreItemDto) => void;
}) {
  const { width, margin, cramped } = useLayout();
  const columns = cramped ? 1 : 2;
  const cell = (width - margin * 2 - (columns - 1) * 10) / columns;
  return (
    <View style={styles.shelf}>
      {items.map((item) => (
        <Press
          key={item.id}
          testID={`item-${item.id}`}
          accessibilityLabel={`${item.name}، ${stateOf(item)}`}
          onPress={() => onOpen(item)}
          style={[styles.item, { width: cell }, item.equipped && styles.worn]}
        >
          <CosmeticPreview item={item} width={cell - 22} />
          <Txt w="semibold" c="inkStrong" center>
            {item.name}
          </Txt>
          {item.equipped ? (
            <Tag text={t.store.equipped} icon="check" />
          ) : item.owned || item.usable ? (
            <Tag text={item.owned ? t.store.owned : t.store.usable} tone="gray" />
          ) : item.gems === null ? (
            <Tag text={stateOf(item)} tone="gold" icon="crown" />
          ) : (
            <Gems value={item.gems} />
          )}
        </Press>
      ))}
    </View>
  );
}

const stateOf = (item: StoreItemDto): string =>
  item.equipped
    ? t.store.equipped
    : item.owned
      ? t.store.owned
      : item.usable
        ? t.store.usable
        : item.tier !== null
          ? t.store.withTier(t.membership.tiers[item.tier])
          : t.store.gemsOf(item.gems ?? 0);

/** تفاصيل المقتنى: معاينته، سعره، ثم أخذه أو لبسه أو إرجاعه. */
function ItemSheet({
  item,
  store,
  onClose,
}: {
  readonly item: StoreItemDto;
  readonly store: StoreDto;
  readonly onClose: () => void;
}) {
  const act = useAct();
  const router = useRouter();
  const now = useServerNow();
  const { width, margin } = useLayout();
  const price = item.gems;
  const missing = price === null ? 0 : price - store.gems;
  const refundable = item.refundUntil !== null && !isPast(item.refundUntil, now);

  const buy = async () => {
    if (price === null) return;
    const done = await act.run(
      `buyItem:${item.id}`,
      (options) => api('buyItem', { params: { id: item.id }, body: { gems: price } }, options),
      { touch: STORE_TOUCH, done: t.store.bought, inline: true },
    );
    if (done !== undefined) onClose();
  };
  const wear = async (itemId: string | null) => {
    const done = await act.run(
      `equip:${item.id}`,
      () => api('equipItem', { body: { kind: item.kind, itemId } }),
      {
        touch: STORE_TOUCH,
        done: itemId === null ? t.store.unworn : t.store.worn,
        inline: true,
      },
    );
    if (done !== undefined) onClose();
  };
  const refund = () =>
    act.run(
      `refundItem:${item.id}`,
      (options) => api('refundItem', { params: { id: item.id } }, options),
      { touch: STORE_TOUCH, done: t.store.refunded, inline: true },
    );

  const action = item.equipped
    ? { label: t.store.unequip, onPress: () => void wear(null) }
    : item.usable
      ? { label: t.store.equip, onPress: () => void wear(item.id) }
      : price === null
        ? {
            label: t.store.seeTiers,
            onPress: () => {
              onClose();
              router.push('/membership');
            },
          }
        : {
            label: missing > 0 ? t.store.missing(missing) : t.store.buy(t.store.gemsOf(price)),
            disabled: missing > 0,
            onPress: () => void buy(),
          };

  return (
    <ActionSheet
      open
      testID="item-sheet"
      title={item.name}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={action}
    >
      <View style={styles.preview}>
        <CosmeticPreview item={item} width={Math.min(300, width - margin * 2 - 20)} />
        <Txt c="inkSoft" center>
          {item.about}
        </Txt>
      </View>
      {item.usable || price === null ? null : (
        <Card>
          <Detail label={t.store.price} value={t.store.gemsOf(price)} strong />
          <Detail
            label={t.store.after}
            value={missing > 0 ? t.store.missing(missing) : t.store.gemsOf(store.gems - price)}
            last
          />
        </Card>
      )}
      {!item.usable && price !== null && missing > 0 ? (
        <Button
          kind="secondary"
          icon="target"
          label={t.store.earn}
          onPress={() => {
            onClose();
            router.push('/store/goals');
          }}
        />
      ) : null}
      {refundable && item.refundUntil !== null ? (
        <>
          <Button
            testID="refund-item"
            kind="quiet"
            label={t.store.refund}
            busy={act.busy === `refundItem:${item.id}`}
            onPress={() => void refund()}
          />
          <Txt v="label" c="inkSoft" center>
            {t.store.refundHint(leftUntil(item.refundUntil, now))}
          </Txt>
        </>
      ) : null}
    </ActionSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  shelf: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  item: {
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    justifyContent: 'flex-start',
  },
  worn: { borderColor: colors.green, borderWidth: 2, padding: 9 },
  preview: { alignItems: 'center', gap: 10 },
});
