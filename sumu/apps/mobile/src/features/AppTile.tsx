import type { ModuleId } from '@sumu/contracts';
import { colors } from '@sumu/ui';
import { Image, StyleSheet, View } from 'react-native';
import { useLooks } from '../lib/looks.ts';
import { t } from '../strings/index.ts';
import { appIcons } from '../theme/art.ts';
import { useLayout } from '../ui/layout.ts';
import { Press } from '../ui/Press.tsx';
import { Txt } from '../ui/Txt.tsx';
import { moduleOf } from './preview.ts';

export const GRID_COLUMNS = 4;
/** هامش الشبكة أصغر من هامش المحتوى لتقع مراكز الأيقونات كما في الصورة 03. */
export const GRID_MARGIN = 12;

/** عرض أطول كلمة في أسماء التطبيقات («التنبيهات») عند الحجم الأساسي. */
const LONGEST_WORD = 60;

interface Grid {
  readonly cell: number;
  readonly icon: number;
  readonly row: number;
  /** أقصى تكبير للاسم: يكبر مع خط الجهاز ما دامت أطول كلمة في سطر واحد غير مقسومة. */
  readonly labelScale: number;
}

export function useGrid(): Grid {
  const { width, scale, fontScale } = useLayout();
  const cell = (width - GRID_MARGIN * 2) / GRID_COLUMNS;
  const icon = Math.min(80, 63.5 * scale);
  const labelScale = Math.max(1, Math.min(1.5, (cell - 4) / LONGEST_WORD));
  // الصف يتسع لاسم من سطرين بحجمه الحالي، فلا يلمس الأيقونة اللي تحته.
  const grown = Math.min(labelScale, Math.max(1, fontScale));
  return { cell, icon, row: icon + 7.5 + 44 * grown, labelScale };
}

/** أيقونة التطبيق بالشكل اللي اختاره اللاعب: الأصلي أو دائري أو بحد ذهبي. */
export function AppGlyph({
  id,
  size,
  look,
}: {
  readonly id: ModuleId;
  readonly size: number;
  /** معاينة شكل قبل لبسه. */
  readonly look?: string | null;
}) {
  const worn = useLooks().icons;
  const shape = look === undefined ? worn : look;
  const image = (inner: number) => (
    <Image
      source={appIcons[id]}
      style={{ width: inner, height: inner }}
      accessible={false}
      aria-hidden
      fadeDuration={0}
    />
  );
  if (shape === 'icons_round') {
    // الصورة أكبر من الدائرة شوي، عشان زوايا الأيقونة ما تبان.
    return (
      <View style={[styles.round, { width: size, height: size, borderRadius: size / 2 }]}>
        {image(size * 1.1)}
      </View>
    );
  }
  if (shape === 'icons_ring') {
    return (
      <View
        style={[
          styles.ring,
          { width: size, height: size, borderRadius: size * 0.29, borderColor: colors.gold },
        ]}
      >
        {image(size - 7)}
      </View>
    );
  }
  return image(size);
}

export function AppLabel({ id }: { readonly id: ModuleId }) {
  const { labelScale } = useGrid();
  return (
    <Txt
      w="semibold"
      center
      numberOfLines={2}
      maxFontSizeMultiplier={labelScale}
      style={styles.label}
    >
      {moduleOf(id).name}
    </Txt>
  );
}

export function AppTile({
  id,
  badge = 0,
  paused = false,
  onPress,
}: {
  readonly id: ModuleId;
  readonly badge?: number;
  /** وحدة موقفة مؤقتاً: تنفتح للقراءة، وأيقونتها باهتة. */
  readonly paused?: boolean;
  readonly onPress: () => void;
}) {
  const { cell, icon, row } = useGrid();
  const { name } = moduleOf(id);
  return (
    <Press
      testID={`app-${id}`}
      onPress={onPress}
      accessibilityLabel={[name, badge > 0 ? badge : null, paused ? t.paused.tag : null]
        .filter((part) => part !== null)
        .join('، ')}
      style={{ width: cell, minHeight: row, justifyContent: 'flex-start', alignItems: 'center' }}
    >
      <View>
        <View style={paused ? styles.paused : null}>
          <AppGlyph id={id} size={icon} />
        </View>
        {badge > 0 ? (
          <View style={styles.badge}>
            <Txt w="bold" center allowFontScaling={false} style={styles.badgeText}>
              {badge > 99 ? '+99' : badge}
            </Txt>
          </View>
        ) : null}
      </View>
      <AppLabel id={id} />
    </Press>
  );
}

const styles = StyleSheet.create({
  paused: { opacity: 0.38 },
  round: { overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  ring: { borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 14, lineHeight: 21, marginTop: 8, paddingHorizontal: 2 },
  badge: {
    position: 'absolute',
    top: -6,
    start: -7,
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    paddingHorizontal: 5,
    borderWidth: 2,
    borderColor: colors.paper,
    backgroundColor: '#A6761F',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontSize: 11.5, lineHeight: 17, color: colors.surface },
});
