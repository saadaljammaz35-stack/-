'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { halalasToDecimalString, normalizeDigits, parseSarToHalalas } from '@tasanad/domain';
import { useI18n } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { useCan } from '@/lib/session';
import { Alert, Badge, Button, Empty, ErrorState, Field, Input, Loading, Modal, Money, Num, PageHeader, Select, Table, Td } from '@/components/ui';

interface Product {
  id: string;
  categoryId: string | null;
  categoryName: string | null;
  nameAr: string;
  nameEn: string | null;
  kind: 'SIMPLE' | 'RECIPE' | 'STOCKED' | 'SERVICE';
  price: number;
  cost: number | null;
  sku: string | null;
  barcode: string | null;
  active: boolean;
  hasRecipe: boolean;
  variantCount: number;
  durationMinutes: number | null;
}
interface Category {
  id: string;
  nameAr: string;
  nameEn: string | null;
  active: boolean;
}

const KINDS: Record<Product['kind'], [string, string]> = {
  SIMPLE: ['منتج عادي', 'Simple'],
  RECIPE: ['بوصفة (يخصم مكونات)', 'Recipe (deducts ingredients)'],
  STOCKED: ['مخزون مباشر', 'Stocked item'],
  SERVICE: ['خدمة', 'Service'],
};

function toH(v: string): number | null {
  if (!v.trim()) return null;
  try {
    return parseSarToHalalas(v);
  } catch {
    return null;
  }
}

export default function CatalogPage() {
  const { t } = useI18n();
  const can = useCan();
  const products = useQuery({ queryKey: ['products'], queryFn: () => api<Product[]>('/catalog/products') });
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api<Category[]>('/catalog/categories') });
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Product | 'new' | null>(null);
  const [newCat, setNewCat] = useState(false);

  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (products.data ?? []).filter((p) => !s || p.nameAr.toLowerCase().includes(s) || (p.nameEn ?? '').toLowerCase().includes(s) || (p.sku ?? '').toLowerCase().includes(s));
  }, [products.data, search]);

  return (
    <div>
      <PageHeader
        title={t('المنتجات', 'Products')}
        actions={
          <>
            <Input placeholder={t('ابحث…', 'Search…')} value={search} onChange={(e) => setSearch(e.target.value)} className="w-56" aria-label={t('بحث', 'Search')} />
            {can('catalog.manage') && (
              <>
                <Button variant="secondary" onClick={() => setNewCat(true)}>
                  {t('تصنيف جديد', 'New category')}
                </Button>
                <Button onClick={() => setEditing('new')}>{t('منتج جديد', 'New product')}</Button>
              </>
            )}
          </>
        }
      />
      {products.isPending ? (
        <Loading />
      ) : products.isError ? (
        <ErrorState error={products.error} onRetry={() => products.refetch()} />
      ) : rows.length === 0 ? (
        <Empty title={t('ما فيه منتجات', 'No products')} />
      ) : (
        <Table head={[t('المنتج', 'Product'), t('التصنيف', 'Category'), t('النوع', 'Type'), t('السعر', 'Price'), t('التكلفة', 'Cost'), t('الحالة', 'Status'), '']}>
          {rows.map((p) => (
            <tr key={p.id}>
              <Td>
                <span className="font-semibold">{p.nameAr}</span>
                {p.nameEn && <span className="block text-xs text-muted">{p.nameEn}</span>}
                {p.variantCount > 0 && (
                  <span className="text-xs text-muted">
                    <Num>{p.variantCount}</Num> {t('أحجام', 'sizes')}
                  </span>
                )}
              </Td>
              <Td>{p.categoryName ?? '—'}</Td>
              <Td className="text-xs">
                {t(...KINDS[p.kind])}
                {p.kind === 'SERVICE' && p.durationMinutes != null && (
                  <span className="text-muted">
                    {' · '}
                    <Num>{p.durationMinutes}</Num> {t('دقيقة', 'min')}
                  </span>
                )}
              </Td>
              <Td><Money value={p.price} /></Td>
              <Td>{can('reports.cost') || can('catalog.manage') ? <Money value={p.cost} /> : '—'}</Td>
              <Td>{p.active ? <Badge tone="success">{t('مفعّل', 'Active')}</Badge> : <Badge>{t('موقوف', 'Inactive')}</Badge>}</Td>
              <Td>
                {can('catalog.manage') && (
                  <button type="button" className="text-sm font-semibold underline" onClick={() => setEditing(p)}>
                    {t('تعديل', 'Edit')}
                  </button>
                )}
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {editing && <ProductModal product={editing === 'new' ? null : editing} categories={categories.data ?? []} onClose={() => setEditing(null)} />}
      {newCat && <CategoryModal onClose={() => setNewCat(false)} />}
    </div>
  );
}

function ProductModal({ product, categories, onClose }: { product: Product | null; categories: Category[]; onClose: () => void }) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const [f, setF] = useState({
    nameAr: product?.nameAr ?? '',
    nameEn: product?.nameEn ?? '',
    categoryId: product?.categoryId ?? '',
    kind: product?.kind ?? ('SIMPLE' as Product['kind']),
    price: product ? halalasToDecimalString(product.price) : '',
    cost: product?.cost != null ? halalasToDecimalString(product.cost) : '',
    sku: product?.sku ?? '',
    barcode: product?.barcode ?? '',
    active: product?.active ?? true,
    duration: product?.durationMinutes != null ? String(product.durationMinutes) : '',
  });
  const price = toH(f.price);
  const cost = f.cost.trim() ? toH(f.cost) : null;
  // مدة الخدمة بالدقائق: تحدد طول الموعد في الحجوزات (٥–٦٠٠ كما يتحقق الخادم)
  const durationText = normalizeDigits(f.duration.trim());
  const duration = /^\d{1,3}$/.test(durationText) ? Number(durationText) : null;
  const durationInvalid = f.kind === 'SERVICE' && durationText !== '' && (duration === null || duration < 5 || duration > 600);
  const m = useMutation({
    mutationFn: () =>
      api(product ? `/catalog/products/${product.id}` : '/catalog/products', {
        method: product ? 'PUT' : 'POST',
        body: {
          nameAr: f.nameAr.trim(),
          nameEn: f.nameEn.trim() || null,
          categoryId: f.categoryId || null,
          kind: f.kind,
          price,
          cost,
          sku: f.sku.trim() || null,
          barcode: f.barcode.trim() || null,
          active: f.active,
          durationMinutes: f.kind === 'SERVICE' && durationText !== '' ? duration : null,
        },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['products'] });
      onClose();
    },
  });
  return (
    <Modal open onClose={onClose} title={product ? t('تعديل منتج', 'Edit product') : t('منتج جديد', 'New product')}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('الاسم بالعربي', 'Name (Arabic)')} htmlFor="p-name">
          <Input id="p-name" value={f.nameAr} onChange={(e) => setF({ ...f, nameAr: e.target.value })} />
        </Field>
        <Field label={t('الاسم بالإنجليزي', 'Name (English)')} htmlFor="p-name-en">
          <Input id="p-name-en" dir="ltr" value={f.nameEn} onChange={(e) => setF({ ...f, nameEn: e.target.value })} />
        </Field>
        <Field label={t('التصنيف', 'Category')} htmlFor="p-cat">
          <Select id="p-cat" value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value })}>
            <option value="">{t('بدون', 'None')}</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nameAr}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('النوع', 'Type')} htmlFor="p-kind">
          <Select id="p-kind" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as Product['kind'] })}>
            {(Object.keys(KINDS) as Product['kind'][]).map((k) => (
              <option key={k} value={k}>
                {t(...KINDS[k])}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('السعر (ر.س)', 'Price (SAR)')} htmlFor="p-price" error={f.price && price === null ? t('سعر غير صحيح', 'Invalid price') : undefined}>
          <Input id="p-price" dir="ltr" inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} />
        </Field>
        <Field label={t('التكلفة (اختياري)', 'Cost (optional)')} htmlFor="p-cost" error={f.cost && cost === null ? t('مبلغ غير صحيح', 'Invalid amount') : undefined}>
          <Input id="p-cost" dir="ltr" inputMode="decimal" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} />
        </Field>
        <Field label="SKU" htmlFor="p-sku">
          <Input id="p-sku" dir="ltr" value={f.sku} onChange={(e) => setF({ ...f, sku: e.target.value })} />
        </Field>
        <Field label={t('الباركود', 'Barcode')} htmlFor="p-barcode">
          <Input id="p-barcode" dir="ltr" value={f.barcode} onChange={(e) => setF({ ...f, barcode: e.target.value })} />
        </Field>
      </div>
      <label className="mt-4 flex items-center gap-3 text-sm">
        <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />
        {t('متاح للبيع', 'Available for sale')}
      </label>
      {f.kind === 'SERVICE' && (
        <div className="mt-4 max-w-xs">
          <Field
            label={t('مدة الخدمة (دقيقة)', 'Service duration (minutes)')}
            htmlFor="p-duration"
            hint={t('تحدد طول الموعد في الحجوزات. الخدمة بدون مدة ما تظهر للحجز.', 'Sets the appointment length for bookings. A service without a duration cannot be booked.')}
            error={durationInvalid ? t('اكتب مدة من 5 إلى 600 دقيقة', 'Enter 5 to 600 minutes') : undefined}
          >
            <Input id="p-duration" dir="ltr" inputMode="numeric" value={f.duration} onChange={(e) => setF({ ...f, duration: e.target.value })} data-testid="product-duration" />
          </Field>
        </div>
      )}
      {f.kind === 'RECIPE' && <p className="mt-3 text-xs text-muted">{t('مكونات الوصفة يضبطها فريق التجهيز حاليًا.', 'Recipe ingredients are currently set up by our onboarding team.')}</p>}
      {m.isError && (
        <div className="mt-3">
          <Alert tone="danger">{m.error instanceof ApiError ? m.error.text(locale) : 'Error'}</Alert>
        </div>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          {t('إلغاء', 'Cancel')}
        </Button>
        <Button loading={m.isPending} disabled={!f.nameAr.trim() || price === null || (f.cost.trim() !== '' && cost === null) || durationInvalid} onClick={() => m.mutate()}>
          {t('احفظ', 'Save')}
        </Button>
      </div>
    </Modal>
  );
}

function CategoryModal({ onClose }: { onClose: () => void }) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const [nameAr, setName] = useState('');
  const m = useMutation({
    mutationFn: () => api('/catalog/categories', { body: { nameAr: nameAr.trim() } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['categories'] });
      onClose();
    },
  });
  return (
    <Modal open onClose={onClose} title={t('تصنيف جديد', 'New category')}>
      <Field label={t('الاسم', 'Name')} htmlFor="c-name">
        <Input id="c-name" value={nameAr} onChange={(e) => setName(e.target.value)} />
      </Field>
      {m.isError && (
        <div className="mt-3">
          <Alert tone="danger">{m.error instanceof ApiError ? m.error.text(locale) : 'Error'}</Alert>
        </div>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          {t('إلغاء', 'Cancel')}
        </Button>
        <Button loading={m.isPending} disabled={nameAr.trim().length < 2} onClick={() => m.mutate()}>
          {t('احفظ', 'Save')}
        </Button>
      </div>
    </Modal>
  );
}
