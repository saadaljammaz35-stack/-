import type { MarketGoodDto } from '@sumu/contracts';
import { useState } from 'react';
import { t } from '../strings/index.ts';
import { Field } from '../ui/Field.tsx';
import { Item } from '../ui/Item.tsx';
import { Card } from '../ui/Rows.tsx';
import { Sheet } from '../ui/Sheet.tsx';
import { Empty } from '../ui/States.tsx';
import { GoodPicture } from './pictures.tsx';

/** اختيار سلعة من سوق المدينة بالبحث. */
export function GoodSheet({
  open,
  title,
  goods,
  onPick,
  onClose,
}: {
  readonly open: boolean;
  readonly title: string;
  readonly goods: readonly MarketGoodDto[];
  readonly onPick: (id: string) => void;
  readonly onClose: () => void;
}) {
  const [text, setText] = useState('');
  const wanted = text.trim();
  const shown = goods.filter(({ name }) => wanted === '' || name.includes(wanted));
  return (
    <Sheet open={open} title={title} onClose={onClose} testID="good-sheet">
      <Field
        testID="good-search"
        label={t.market.search}
        labelHidden
        placeholder={t.market.search}
        icon="search"
        value={text}
        onChangeText={setText}
      />
      {shown.length === 0 ? (
        <Empty icon="search" title={t.market.noMatch} />
      ) : (
        <Card>
          {shown.map((good, index) => (
            <Item
              key={good.id}
              testID={`pick-${good.id}`}
              leading={<GoodPicture id={good.id} category={good.category} size={42} />}
              title={good.name}
              minor={good.priceMinor}
              currency={good.currency}
              onPress={() => onPick(good.id)}
              last={index === shown.length - 1}
            />
          ))}
        </Card>
      )}
    </Sheet>
  );
}
