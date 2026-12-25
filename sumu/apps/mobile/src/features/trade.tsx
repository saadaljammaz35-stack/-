import type { AssetKindDto, ListingDto } from '@sumu/contracts';
import type { CurrencyCode } from '@sumu/economy';
import { space } from '@sumu/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '../lib/api.ts';
import { bps, counted, money, percent } from '../lib/format.ts';
import { useRead } from '../lib/queries.ts';
import { t } from '../strings/index.ts';
import { ActionSheet } from '../ui/ActionSheet.tsx';
import { Field } from '../ui/Field.tsx';
import type { ItemProps, Tone } from '../ui/Item.tsx';
import { Item } from '../ui/Item.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Options } from '../ui/Options.tsx';
import { Card, Detail, ToggleRow } from '../ui/Rows.tsx';
import { Segments } from '../ui/Segments.tsx';
import { Stepper } from '../ui/Stepper.tsx';
import { Tag, Tags } from '../ui/Tag.tsx';
import { Txt } from '../ui/Txt.tsx';
import { MoneyField, useAmount } from './MoneyField.tsx';
import { GoodPicture } from './pictures.tsx';
import { useAct } from './useAct.ts';

export const TRADE_TOUCH = ['balance', 'market', 'property', 'company', 'auction'] as const;
/** عمولة سوق اللاعبين من إعداد الخادم نفسه. */
export const useMarketFee = () => useRead('listings', { query: {} }).data?.feeBps ?? null;

/** كمية مكتوبة: عدد صحيح موجب، أو null. */
export const wholeNumber = (text: string): number | null => {
  const value = Number(text.replace(/[^\d]/g, ''));
  return Number.isSafeInteger(value) && value > 0 ? value : null;
};

/** عدد كبير يُكتب، وصغير يُزاد وينقص. */
export function Quantity({
  label = t.market.quantity,
  value,
  max,
  onChange,
  open = false,
  testID = 'quantity',
}: {
  readonly label?: string;
  readonly value: number;
  readonly max: number;
  readonly onChange: (value: number) => void;
  /** الحد سقف للإدخال وليس كمية متاحة، فما نكتب «المتاح». */
  readonly open?: boolean;
  readonly testID?: string;
}) {
  const [text, setText] = useState(String(value));
  if (max <= 24) {
    return <Stepper label={label} value={value} max={max} onChange={onChange} testID={testID} />;
  }
  return (
    <Field
      testID={testID}
      label={label}
      latin
      inputMode="numeric"
      value={text}
      onChangeText={(next) => {
        const digits = next.replace(/[^\d]/g, '').slice(0, 7);
        setText(digits);
        const parsed = wholeNumber(digits);
        if (parsed !== null) onChange(Math.min(max, parsed));
      }}
      onBlur={() => setText(String(value))}
      hint={open ? undefined : t.market.left(max.toLocaleString('en-US'))}
    />
  );
}

export interface Asset {
  readonly kind: AssetKindDto;
  readonly assetId: string;
  readonly title: string;
  readonly currency: CurrencyCode;
  readonly max: number;
  /** سعر السوق للوحدة، اقتراح مبدئي. */
  readonly suggestedMinor?: string;
  readonly companyId?: string;
}

/** عرض أصل للاعبين: سعر وكمية ومساومة، والصافي بعد العمولة قبل النشر. */
export function ListSheet({
  asset,
  onClose,
}: {
  readonly asset: Asset;
  readonly onClose: () => void;
}) {
  const act = useAct();
  const feeBps = useMarketFee();
  const [quantity, setQuantity] = useState(asset.max);
  const [negotiable, setNegotiable] = useState(true);
  const [detail, setDetail] = useState('');
  const price = useAmount(
    asset.currency,
    asset.suggestedMinor === undefined ? null : BigInt(asset.suggestedMinor),
  );
  const total = price.minor === null ? null : price.minor * BigInt(quantity);
  const publish = async () => {
    if (price.minor === null) return;
    const body = {
      kind: asset.kind,
      assetId: asset.assetId,
      quantity,
      unitMinor: price.minor.toString(),
      negotiable,
      detail: detail.trim(),
      ...(asset.companyId === undefined ? {} : { companyId: asset.companyId }),
    };
    const done = await act.run(
      `list:${JSON.stringify(body)}`,
      (options) => api('createListing', { body }, options),
      { touch: TRADE_TOUCH, done: t.market.published, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="list-sheet"
      title={t.market.newListing}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.market.publish,
        disabled: price.minor === null,
        onPress: () => void publish(),
      }}
    >
      <Txt w="bold" c="inkStrong">
        {asset.title}
      </Txt>
      {asset.max === 1 ? null : (
        <Quantity value={quantity} max={asset.max} onChange={setQuantity} />
      )}
      <MoneyField
        testID="list-price"
        label={asset.max === 1 ? t.market.priceAll : t.market.price}
        input={price}
        hint={
          asset.suggestedMinor === undefined
            ? undefined
            : `${t.market.suggested} ${money(asset.suggestedMinor, asset.currency)}`
        }
      />
      <ToggleRow
        title={t.market.acceptOffers}
        subtitle={t.market.acceptOffersHint}
        value={negotiable}
        onChange={setNegotiable}
        last
      />
      <Field label={t.market.note} value={detail} onChangeText={setDetail} maxLength={120} />
      {total === null || feeBps === null ? null : (
        <Card tone="mint">
          <Detail
            label={t.market.youGet}
            value={money((total - (total * BigInt(feeBps)) / 10_000n).toString(), asset.currency)}
            strong
            last
          />
        </Card>
      )}
      {feeBps === null ? null : (
        <Txt v="label" c="inkSoft">
          {t.market.fee(bps(feeBps))}
        </Txt>
      )}
    </ActionSheet>
  );
}

const HOURS = [6, 24, 72, 0] as const;

/** طرح أصل مفرد في مزاد عادي أو مع مزاد الجمعة. */
export function AuctionSheet({
  asset,
  onClose,
}: {
  readonly asset: Asset & { readonly kind: 'property' | 'belonging' | 'vehicle' };
  readonly onClose: () => void;
}) {
  const act = useAct();
  const suggested = asset.suggestedMinor === undefined ? null : BigInt(asset.suggestedMinor);
  const start = useAmount(asset.currency, suggested === null ? null : suggested / 2n);
  const reserve = useAmount(asset.currency, suggested);
  const [hours, setHours] = useState<number>(24);
  const publish = async () => {
    if (start.minor === null) return;
    const body = {
      kind: asset.kind,
      assetId: asset.assetId,
      startMinor: start.minor.toString(),
      reserveMinor: (reserve.minor ?? 0n).toString(),
      hours: hours === 0 ? null : hours,
    };
    const done = await act.run(
      `auction:${JSON.stringify(body)}`,
      (options) => api('createAuction', { body }, options),
      { touch: TRADE_TOUCH, done: t.auctions.created, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="auction-sheet"
      title={t.auctions.create}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.auctions.createAction,
        disabled: start.minor === null,
        onPress: () => void publish(),
      }}
    >
      <Txt w="bold" c="inkStrong">
        {asset.title}
      </Txt>
      <MoneyField testID="auction-start" label={t.auctions.startPrice} input={start} />
      <MoneyField
        testID="auction-reserve"
        label={t.auctions.reservePrice}
        input={reserve}
        hint={t.auctions.reserveHint}
      />
      <Options
        label={t.auctions.duration}
        testID="auction-hours"
        value={hours}
        onChange={setHours}
        options={HOURS.map((value) => ({
          value,
          label: value === 0 ? t.auctions.friday : t.auctions.hours(value),
          ...(value === 0 ? { hint: t.auctions.fridayHint } : {}),
        }))}
      />
      <Txt v="label" c="inkSoft">
        {t.auctions.sellerFee}
      </Txt>
    </ActionSheet>
  );
}

/* ---------- عروض اللاعبين ---------- */

const KIND_ICON = {
  belonging: 'box',
  stock: 'box',
  property: 'building',
  shares: 'briefcase',
  branch: 'store',
  vehicle: 'car',
} as const;

export function ListingItem({
  listing,
  onPress,
  last,
  ...rest
}: {
  readonly listing: ListingDto;
  readonly onPress: () => void;
  readonly last: boolean;
} & Pick<ItemProps, 'trailing'>) {
  const many = listing.left > 1 && listing.kind !== 'shares';
  const tone: Tone = listing.kind === 'shares' ? 'gold' : 'green';
  return (
    <Item
      testID={`listing-${listing.reference}`}
      {...(listing.goodId === null
        ? { icon: KIND_ICON[listing.kind], tone }
        : { leading: <GoodPicture id={listing.goodId} size={46} /> })}
      title={listing.title}
      subtitle={[listing.seller, many ? t.market.left(listing.left.toLocaleString('en-US')) : null]
        .filter((part) => part !== null)
        .join('، ')}
      minor={
        listing.kind === 'shares'
          ? (BigInt(listing.unitMinor) * BigInt(listing.left)).toString()
          : listing.unitMinor
      }
      currency={listing.currency}
      note={
        listing.sharePpm !== null
          ? t.market.share(percent(listing.sharePpm, 1))
          : many
            ? t.market.each
            : undefined
      }
      onPress={onPress}
      last={last}
      {...rest}
    />
  );
}

/** تفاصيل عرض لاعب: شراء مباشر أو مساومة، باسم اللاعب أو باسم شركته. */
export function ListingSheet({
  listing,
  onClose,
}: {
  readonly listing: ListingDto;
  readonly onClose: () => void;
}) {
  const act = useAct();
  const goods = listing.kind === 'stock' || listing.kind === 'belonging';
  const firmOnly = listing.kind === 'branch';
  const canFirm = listing.kind !== 'belonging' && listing.kind !== 'vehicle';
  const mine = useRead('companies', {}, { enabled: canFirm && !listing.mine });
  const firms = (mine.data?.companies ?? []).filter(
    ({ status, role }) => status === 'active' && (role === 'owner' || role === 'ceo'),
  );
  const [buyer, setBuyer] = useState<string>(firmOnly ? '' : 'me');
  const chosen = buyer === '' ? (firms[0]?.id ?? '') : buyer;
  const firm = useRead(
    'company',
    { params: { id: chosen } },
    { enabled: goods && chosen !== 'me' && chosen !== '' },
  );
  const branches = firm.data?.branches ?? [];
  const [branch, setBranch] = useState<string | null>(null);
  const branchId = branch ?? branches[0]?.id;
  // حصة الشركة تنباع كاملة كما عُرضت، والبضاعة بأي كمية.
  const whole = listing.kind === 'shares';
  const [quantity, setQuantity] = useState(whole ? listing.left : 1);
  const [offering, setOffering] = useState(false);
  const price = useAmount(listing.currency, null);
  const total = BigInt(listing.unitMinor) * BigInt(quantity);
  const offerUnit =
    price.minor === null ? null : whole ? price.minor / BigInt(quantity) : price.minor;
  const target = {
    ...(chosen === 'me' || chosen === '' ? {} : { companyId: chosen }),
    ...(goods && chosen !== 'me' && branchId !== undefined ? { branchId } : {}),
  };
  const blocked =
    (firmOnly && firms.length === 0) || (goods && chosen !== 'me' && branchId === undefined);

  const buy = async () => {
    const body = { quantity, unitMinor: listing.unitMinor, ...target };
    const done = await act.run(
      `buy:${listing.id}:${JSON.stringify(body)}`,
      (options) => api('buyListing', { params: { id: listing.id }, body }, options),
      { touch: TRADE_TOUCH, done: t.market.purchased, inline: true },
    );
    if (done !== undefined) onClose();
  };
  const offer = async () => {
    if (offerUnit === null || offerUnit <= 0n) return;
    const body = { quantity, unitMinor: offerUnit.toString(), ...target };
    const done = await act.run(
      `offer:${listing.id}:${JSON.stringify(body)}`,
      (options) => api('makeOffer', { params: { id: listing.id }, body }, options),
      { touch: TRADE_TOUCH, done: t.market.offerSent, inline: true },
    );
    if (done !== undefined) onClose();
  };
  const withdraw = async () => {
    const done = await act.run(
      `withdraw:${listing.id}`,
      () => api('cancelListing', { params: { id: listing.id } }),
      { touch: TRADE_TOUCH, done: t.market.withdrawn, inline: true },
    );
    if (done !== undefined) onClose();
  };

  const action = listing.mine
    ? listing.status === 'open'
      ? { label: t.market.withdraw, danger: true, onPress: () => void withdraw() }
      : undefined
    : offering
      ? {
          label: t.market.offerSend,
          disabled: offerUnit === null || offerUnit <= 0n || blocked,
          onPress: () => void offer(),
        }
      : {
          label: t.market.pay(money(total.toString(), listing.currency)),
          disabled: blocked,
          onPress: () => void buy(),
        };
  return (
    <ActionSheet
      open
      testID="listing-sheet"
      title={listing.title}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={action}
      {...(listing.mine || !listing.negotiable || listing.status !== 'open'
        ? {}
        : {
            secondary: {
              label: offering
                ? t.market.pay(money(total.toString(), listing.currency))
                : t.market.offer,
              onPress: () => setOffering(!offering),
            },
          })}
    >
      <Tags>
        <Tag text={t.market.kinds[listing.kind]} />
        <Tag text={listing.negotiable ? t.market.negotiable : t.market.fixed} tone="gray" />
        {listing.sharePpm === null ? null : (
          <Tag text={t.market.share(percent(listing.sharePpm, 1))} tone="gold" />
        )}
      </Tags>
      {listing.detail === '' ? null : <Txt c="inkSoft">{listing.detail}</Txt>}
      <Card>
        <Detail label={t.market.seller} value={listing.seller} />
        <Detail label={t.market.city} value={listing.cityName} />
        <Detail
          label={whole || listing.left === 1 ? t.market.priceAll : t.market.price}
          value={money(whole ? total.toString() : listing.unitMinor, listing.currency)}
          strong
        />
        <Detail label={t.market.reference} value={listing.reference} latin last />
      </Card>
      {listing.mine || listing.status !== 'open' ? null : (
        <>
          {!whole && listing.left > 1 ? (
            <Quantity value={quantity} max={listing.left} onChange={setQuantity} />
          ) : null}
          {canFirm && firms.length > 0 ? (
            <View style={styles.group}>
              <Txt v="label" w="semibold">
                {t.market.buyAs}
              </Txt>
              <Segments
                label={t.market.buyAs}
                value={chosen}
                onChange={(next) => {
                  setBuyer(next);
                  setBranch(null);
                }}
                options={[
                  ...(firmOnly ? [] : [{ value: 'me', label: t.market.me }]),
                  ...firms.map(({ id, name }) => ({ value: id, label: name })),
                ]}
              />
            </View>
          ) : null}
          {firmOnly && firms.length === 0 ? (
            <Notice tone="warning" text={t.market.needCompany} />
          ) : null}
          {goods && chosen !== 'me' && firm.data !== undefined ? (
            branches.length === 0 ? (
              <Notice tone="warning" text={t.market.needBranch} />
            ) : (
              <View style={styles.group}>
                <Txt v="label" w="semibold">
                  {t.market.toBranch}
                </Txt>
                <Segments
                  label={t.market.toBranch}
                  value={branchId ?? ''}
                  onChange={setBranch}
                  options={branches.map(({ id, name }) => ({ value: id, label: name }))}
                />
              </View>
            )
          ) : null}
          {offering ? (
            <MoneyField
              testID="offer-price"
              label={whole || listing.left === 1 ? t.market.offerTotal : t.market.offerPrice}
              input={price}
              hint={t.market.offerHint}
            />
          ) : null}
        </>
      )}
    </ActionSheet>
  );
}

export const sellersText = (count: number) =>
  t.market.sellers(counted(count, t.market.sellersCount));

const styles = StyleSheet.create({ group: { gap: space.sm } });
