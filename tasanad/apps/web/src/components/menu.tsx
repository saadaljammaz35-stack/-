'use client';

import { useState } from 'react';
import { useI18n } from '@/i18n';
import { Button, cx, Modal, Money } from './ui';

export interface Option {
  id: string;
  nameAr: string;
  nameEn: string | null;
  priceDelta: number;
}
export interface MenuProduct {
  id: string;
  categoryId: string | null;
  nameAr: string;
  nameEn: string | null;
  kind: string;
  price: number;
  barcode: string | null;
  variants: Option[];
  modifierGroupIds: string[];
}
export interface ModGroup {
  id: string;
  nameAr: string;
  nameEn: string | null;
  minSelect: number;
  maxSelect: number;
  options: Option[];
}
/** اختيار الحجم والإضافات (نقطة البيع والمتجر الإلكتروني). */
export function OptionsModal({ product, groups, onClose, onAdd }: { product: MenuProduct; groups: ModGroup[]; onClose: () => void; onAdd: (v: Option | null, mods: Option[]) => void }) {
  const { t, locale } = useI18n();
  const [variant, setVariant] = useState<Option | null>(product.variants[0] ?? null);
  const [sel, setSel] = useState<Record<string, string[]>>({});
  const name = (o: { nameAr: string; nameEn: string | null }) => (locale === 'ar' ? o.nameAr : o.nameEn ?? o.nameAr);
  const invalid = groups.find((g) => (sel[g.id]?.length ?? 0) < g.minSelect);
  function toggle(g: ModGroup, id: string) {
    setSel((s) => {
      const cur = s[g.id] ?? [];
      if (cur.includes(id)) return { ...s, [g.id]: cur.filter((x) => x !== id) };
      if (g.maxSelect === 1) return { ...s, [g.id]: [id] };
      if (cur.length >= g.maxSelect) return s;
      return { ...s, [g.id]: [...cur, id] };
    });
  }
  return (
    <Modal open onClose={onClose} title={name(product)}>
      <div className="space-y-5">
        {product.variants.length > 0 && (
          <fieldset>
            <legend className="mb-2 text-sm font-bold">{t('الحجم', 'Size')}</legend>
            <div className="flex flex-wrap gap-2">
              {product.variants.map((v) => (
                <button key={v.id} type="button" onClick={() => setVariant(v)} className={cx('rounded-xl border px-4 py-2 text-sm font-semibold', variant?.id === v.id ? 'border-primary bg-primary text-on-primary' : 'border-border')}>
                  {name(v)} {v.priceDelta !== 0 && <span className="num opacity-80">(+<Money value={v.priceDelta} />)</span>}
                </button>
              ))}
            </div>
          </fieldset>
        )}
        {groups.map((g) => (
          <fieldset key={g.id}>
            <legend className="mb-2 text-sm font-bold">
              {name(g)} {g.minSelect > 0 && <span className="text-xs text-danger">({t('مطلوب', 'required')})</span>}
            </legend>
            <div className="flex flex-wrap gap-2">
              {g.options.map((o) => {
                const on = sel[g.id]?.includes(o.id);
                return (
                  <button key={o.id} type="button" aria-pressed={on} onClick={() => toggle(g, o.id)} className={cx('rounded-xl border px-4 py-2 text-sm font-semibold', on ? 'border-primary bg-primary text-on-primary' : 'border-border')}>
                    {name(o)} {o.priceDelta !== 0 && <span className="opacity-80">(+<Money value={o.priceDelta} />)</span>}
                  </button>
                );
              })}
            </div>
          </fieldset>
        ))}
        <Button
          className="w-full"
          size="lg"
          disabled={!!invalid}
          onClick={() => onAdd(variant, groups.flatMap((g) => g.options.filter((o) => sel[g.id]?.includes(o.id))))}
          data-testid="options-add"
        >
          {t('أضف للطلب', 'Add to order')}
        </Button>
      </div>
    </Modal>
  );
}

