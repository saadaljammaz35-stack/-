import type { ShipmentDto } from '@sumu/contracts';
import { useState } from 'react';
import { api } from '../lib/api.ts';
import { useServerNow } from '../lib/clock.ts';
import { duration, money, percent, when } from '../lib/format.ts';
import { leftUntil } from '../lib/time-left.ts';
import { t } from '../strings/index.ts';
import { ActionSheet } from '../ui/ActionSheet.tsx';
import { Item } from '../ui/Item.tsx';
import { Card, Detail } from '../ui/Rows.tsx';
import { Tag, Tags } from '../ui/Tag.tsx';
import { GoodPicture } from './pictures.tsx';
import { Quantity, TRADE_TOUCH } from './trade.tsx';
import { useAct } from './useAct.ts';

export function ShipmentItem({
  shipment,
  now,
  onPress,
  last,
}: {
  readonly shipment: ShipmentDto;
  readonly now: Date;
  readonly onPress: () => void;
  readonly last: boolean;
}) {
  return (
    <Item
      testID={`shipment-${shipment.reference}`}
      leading={<GoodPicture id={shipment.goodId} size={48} />}
      title={`${shipment.goodName}، ${shipment.quantity.toLocaleString('en-US')} ${shipment.unit}`}
      subtitle={
        shipment.status === 'transit'
          ? t.shipments.arrives(leftUntil(shipment.dueAt, now))
          : t.shipments.status[shipment.status]
      }
      value={shipment.buyer}
      note={t.shipments.kinds[shipment.kind]}
      onPress={onPress}
      last={last}
    />
  );
}

export function ShipmentSheet({
  shipment,
  onClose,
}: {
  readonly shipment: ShipmentDto;
  readonly onClose: () => void;
}) {
  const act = useAct();
  const now = useServerNow();
  const [back, setBack] = useState(false);
  const [quantity, setQuantity] = useState(1);
  const show = (minor: string) => money(minor, shipment.currency);
  const receive = async () => {
    const done = await act.run(
      `receive:${shipment.id}`,
      (options) => api('receiveShipment', { params: { id: shipment.id } }, options),
      { touch: TRADE_TOUCH, done: t.shipments.received, inline: true },
    );
    if (done !== undefined) onClose();
  };
  const giveBack = async () => {
    const done = await act.run(
      `return:${shipment.id}:${quantity}`,
      (options) =>
        api('returnShipment', { params: { id: shipment.id }, body: { quantity } }, options),
      { touch: TRADE_TOUCH, done: t.shipments.returned, inline: true },
    );
    if (done !== undefined) onClose();
  };
  const costs = [
    [t.shipments.goods, shipment.goodsMinor],
    [t.shipments.shipping, shipment.shippingMinor],
    [t.shipments.duties, shipment.dutiesMinor],
    [t.shipments.insurance, shipment.insuranceMinor],
  ].filter(([, minor]) => minor !== '0') as [string, string][];
  return (
    <ActionSheet
      open
      testID="shipment-sheet"
      title={shipment.goodName}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={
        back
          ? { label: t.shipments.giveBack, onPress: () => void giveBack() }
          : shipment.canReceive
            ? { label: t.shipments.receive, onPress: () => void receive() }
            : undefined
      }
      {...(shipment.canReturn && !back
        ? { secondary: { label: t.shipments.giveBack, onPress: () => setBack(true) } }
        : {})}
    >
      <Tags>
        <Tag
          text={t.shipments.status[shipment.status]}
          tone={shipment.status === 'arrived' ? 'gold' : 'mint'}
        />
        {shipment.delayMinutes === 0 ? null : (
          <Tag text={t.shipments.late(duration(shipment.delayMinutes * 60))} tone="red" />
        )}
        {shipment.damaged === 0 ? null : (
          <Tag text={t.shipments.damaged(shipment.damaged.toLocaleString('en-US'))} tone="red" />
        )}
        {shipment.insured ? <Tag text={t.shipments.insured} tone="gray" /> : null}
      </Tags>
      {back ? (
        <Quantity value={quantity} max={shipment.quantity} onChange={setQuantity} />
      ) : (
        <Card>
          <Detail label={t.shipments.from} value={shipment.seller} />
          <Detail label={t.shipments.to} value={shipment.buyer} />
          <Detail
            label={t.shipments.quantity}
            value={`${shipment.quantity.toLocaleString('en-US')} ${shipment.unit}`}
          />
          <Detail label={t.shipments.quality} value={percent(shipment.quality * 10_000)} />
          {costs.map(([label, minor]) => (
            <Detail key={label} label={label} value={show(minor)} />
          ))}
          {shipment.totalMinor === '0' ? null : (
            <Detail label={t.shipments.total} value={show(shipment.totalMinor)} strong />
          )}
          <Detail
            label={
              shipment.status === 'transit'
                ? t.shipments.arrives(leftUntil(shipment.dueAt, now))
                : t.shipments.number
            }
            value={shipment.status === 'transit' ? when(shipment.dueAt, now) : shipment.reference}
            last
          />
        </Card>
      )}
    </ActionSheet>
  );
}
