import type { StockOfferDto } from '@sumu/contracts';
import { space } from '@sumu/ui';
import { useState } from 'react';
import { View } from 'react-native';
import { api } from '../lib/api.ts';
import { useServerNow } from '../lib/clock.ts';
import { money, percent } from '../lib/format.ts';
import { useRead } from '../lib/queries.ts';
import { leftUntil } from '../lib/time-left.ts';
import { t } from '../strings/index.ts';
import { ActionSheet } from '../ui/ActionSheet.tsx';
import { Button } from '../ui/Button.tsx';
import { Item } from '../ui/Item.tsx';
import { Progress } from '../ui/Progress.tsx';
import { Card, Detail } from '../ui/Rows.tsx';
import { Segments } from '../ui/Segments.tsx';
import { Tag, Tags } from '../ui/Tag.tsx';
import { Txt } from '../ui/Txt.tsx';
import { count, STOCK_TOUCH } from './stocks.tsx';
import { Quantity } from './trade.tsx';
import { useAct } from './useAct.ts';

export function OfferItem({
  offer,
  onPress,
}: {
  readonly offer: StockOfferDto;
  readonly onPress: () => void;
}) {
  const now = useServerNow();
  return (
    <Item
      boxed
      testID={`offer-${offer.code}`}
      icon="chart"
      tone={offer.status === 'open' ? 'gold' : 'gray'}
      title={offer.name}
      subtitle={`${offer.code}، ${offer.sector}`}
      minor={offer.priceMinor}
      currency={offer.currency}
      note={t.stocks.offerPrice}
      onPress={onPress}
    >
      <Progress
        value={Math.min(1, offer.coveragePpm / 1_000_000)}
        label={`${t.stocks.coverage} ${percent(offer.coveragePpm)}`}
      />
      <Tags>
        <Tag
          text={
            offer.status === 'open'
              ? t.stocks.offerCloses(leftUntil(offer.closesAt, now))
              : t.stocks.offerStatus[offer.status]
          }
          tone={offer.status === 'open' ? 'gold' : 'gray'}
        />
        <Tag text={`${t.stocks.coverage} ${percent(offer.coveragePpm)}`} tone="mint" />
        {offer.mine === null || offer.mine.status === 'cancelled' ? null : (
          <Tag
            text={`${t.stocks.mySubscription} ${count(offer.mine.shares)}`}
            tone="gray"
            icon="check"
          />
        )}
      </Tags>
    </Item>
  );
}

/** تفاصيل طرح والاكتتاب فيه باسم اللاعب أو شركة يديرها. */
export function SubscribeSheet({
  offer,
  onClose,
}: {
  readonly offer: StockOfferDto;
  readonly onClose: () => void;
}) {
  const act = useAct();
  const companies = useRead('companies', {});
  const firms = (companies.data?.companies ?? []).filter(
    ({ id, status, role, currency }) =>
      id !== offer.companyId &&
      status === 'active' &&
      currency === offer.currency &&
      (role === 'owner' || role === 'ceo'),
  );
  const [buyer, setBuyer] = useState('me');
  const [shares, setShares] = useState(offer.minShares);
  const show = (minor: string) => money(minor, offer.currency);
  const open = offer.status === 'open';
  const mine = offer.mine !== null && offer.mine.status !== 'cancelled' ? offer.mine : null;
  const total = BigInt(shares) * BigInt(offer.priceMinor);
  const subscribe = async () => {
    const body = {
      shares: String(shares),
      ...(buyer === 'me' ? {} : { companyId: buyer }),
    };
    const done = await act.run(
      `subscribe:${offer.id}:${JSON.stringify(body)}`,
      (options) => api('subscribeOffer', { params: { id: offer.id }, body }, options),
      { touch: STOCK_TOUCH, done: t.stocks.subscribed, inline: true },
    );
    if (done !== undefined) onClose();
  };
  const withdraw = async () => {
    if (mine === null) return;
    const done = await act.run(
      `unsubscribe:${mine.id}`,
      () => api('cancelSubscription', { params: { id: mine.id } }),
      { touch: STOCK_TOUCH, done: t.stocks.withdrawn, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="subscribe-sheet"
      title={offer.name}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      {...(open && mine === null
        ? {
            action: {
              label: t.stocks.subscribeFor(show(total.toString())),
              disabled: shares < offer.minShares,
              onPress: () => void subscribe(),
            },
          }
        : {})}
    >
      <Txt c="inkSoft">{offer.bio}</Txt>
      <Card>
        <Detail label={t.stocks.offerPrice} value={show(offer.priceMinor)} strong />
        <Detail label={t.stocks.offerShare} value={percent(offer.offerPpm)} />
        <Detail label={t.stocks.offerSize} value={show(offer.raiseMinor)} />
        <Detail label={t.stocks.offerValue} value={show(offer.valueMinor)} />
        <Detail label={t.stocks.fair} value={show(offer.fairMinor)} />
        <Detail label={t.stocks.coverage} value={percent(offer.coveragePpm)} last />
      </Card>
      {mine === null ? null : (
        <Card tone="mint">
          <Detail
            label={t.stocks.mySubscription}
            value={t.stocks.shares(count(mine.shares))}
            strong
            last={mine.status !== 'allotted'}
          />
          {mine.status === 'allotted' ? (
            <Detail
              label={t.stocks.allotted}
              value={t.stocks.shares(count(mine.allotted))}
              strong
              last
            />
          ) : null}
        </Card>
      )}
      {open && mine === null ? (
        <View style={{ gap: space.md }}>
          {firms.length === 0 ? null : (
            <Segments
              label={t.stocks.asWho}
              value={buyer}
              onChange={setBuyer}
              options={[
                { value: 'me', label: t.stocks.me },
                ...firms.map(({ id, name }) => ({ value: id, label: name })),
              ]}
            />
          )}
          <Quantity
            label={t.stocks.quantity}
            value={shares}
            onChange={setShares}
            max={Number(offer.shares)}
          />
          <Txt v="label" c="inkSoft">
            {`${t.stocks.subscribeHint} ${t.stocks.minFill(percent(offer.minFillPpm))}`}
          </Txt>
        </View>
      ) : null}
      {open && mine !== null && mine.status === 'open' ? (
        <Button
          testID="withdraw-subscription"
          kind="secondary"
          label={t.stocks.withdraw}
          busy={act.busy !== null}
          onPress={() => void withdraw()}
        />
      ) : null}
    </ActionSheet>
  );
}
