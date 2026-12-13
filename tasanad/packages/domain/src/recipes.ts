/**
 * الوصفات واستهلاك المكونات والقدرة على البيع.
 * الكميات بالوحدات الأساسية (جرام، مل، قطعة) وتُقرّب إلى ثلاث خانات عشرية.
 */
export type UnitCode = 'g' | 'kg' | 'ml' | 'l' | 'pcs';

export interface RecipeLine {
  itemId: string;
  quantity: number;
}

export interface ProductRecipeSpec {
  /** وصفة المنتج الأساسية */
  base: RecipeLine[];
  /** وصفات خاصة لكل حجم/متغير (تحل محل الأساسية بالكامل عند الاختيار) */
  variants?: Record<string, RecipeLine[]>;
}

export interface ModifierConsumption {
  optionId: string;
  /** مكونات تضاف (مثل: شوت إضافي = ١٨ جرام بن) */
  adds?: RecipeLine[];
  /** استبدال مكون بآخر (مثل: حليب الشوفان بدل الحليب العادي) */
  replaces?: { fromItemId: string; toItemId: string }[];
}

export function q3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export interface ConsumptionLineInput {
  recipe: ProductRecipeSpec | null;
  variantId?: string | null;
  quantity: number;
  modifiers?: ModifierConsumption[];
}

/** يحسب الكميات المطلوبة من كل مكون لسطر طلب واحد. */
export function consumptionForLine(input: ConsumptionLineInput): Map<string, number> {
  const out = new Map<string, number>();
  if (!input.recipe) return out;
  const lines =
    (input.variantId && input.recipe.variants?.[input.variantId]) || input.recipe.base;
  const perUnit = new Map<string, number>();
  for (const l of lines) perUnit.set(l.itemId, (perUnit.get(l.itemId) ?? 0) + l.quantity);
  for (const m of input.modifiers ?? []) {
    for (const r of m.replaces ?? []) {
      const qty = perUnit.get(r.fromItemId);
      if (qty !== undefined) {
        perUnit.delete(r.fromItemId);
        perUnit.set(r.toItemId, (perUnit.get(r.toItemId) ?? 0) + qty);
      }
    }
    for (const a of m.adds ?? []) perUnit.set(a.itemId, (perUnit.get(a.itemId) ?? 0) + a.quantity);
  }
  for (const [item, qty] of perUnit) out.set(item, q3(qty * input.quantity));
  return out;
}

export function mergeConsumption(maps: Iterable<Map<string, number>>): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of maps) for (const [k, v] of m) out.set(k, q3((out.get(k) ?? 0) + v));
  return out;
}

export interface CapacityResult {
  capacity: number;
  limitingItemId: string | null;
}

/**
 * عدد الوحدات الممكن تحضيرها من المخزون الحالي.
 * مثال: بن ١٦٢٠ج / ١٨ = ٩٠، حليب ٢٤٠٠مل / ٢٠٠ = ١٢، أكواب ١١٠، أغطية ١١٠ → ١٢ (الحليب).
 */
export function capacityFor(recipe: readonly RecipeLine[], stock: ReadonlyMap<string, number>): CapacityResult {
  let capacity = Number.POSITIVE_INFINITY;
  let limiting: string | null = null;
  for (const line of recipe) {
    if (line.quantity <= 0) continue;
    const available = Math.max(0, stock.get(line.itemId) ?? 0);
    const units = Math.floor(q3(available / line.quantity) + 1e-9);
    if (units < capacity) {
      capacity = units;
      limiting = line.itemId;
    }
  }
  if (capacity === Number.POSITIVE_INFINITY) return { capacity: 0, limitingItemId: null };
  return { capacity, limitingItemId: limiting };
}

/** تحويل الوحدات إلى الوحدة الأساسية. */
export function toBaseUnit(qty: number, unit: UnitCode): { qty: number; unit: 'g' | 'ml' | 'pcs' } {
  switch (unit) {
    case 'kg':
      return { qty: q3(qty * 1000), unit: 'g' };
    case 'l':
      return { qty: q3(qty * 1000), unit: 'ml' };
    case 'g':
    case 'ml':
    case 'pcs':
      return { qty: q3(qty), unit };
  }
}

/** متوسط الاستهلاك اليومي وتوقع أيام النفاد (حساب رياضي، بدون ذكاء اصطناعي). */
export function daysUntilStockout(onHand: number, consumedLastNDays: number, days: number): number | null {
  if (days <= 0 || consumedLastNDays <= 0) return null;
  const perDay = consumedLastNDays / days;
  return Math.floor(onHand / perDay);
}
