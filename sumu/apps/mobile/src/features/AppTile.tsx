import type { ModuleId } from '@sumu/contracts';
import { colors } from '@sumu/ui';
import { Image, StyleSheet, View } from 'react-native';
import { appIcons } from '../theme/art.ts';
import { useLayout } from '../ui/layout.ts';
import { Press } from '../ui/Press.tsx';
import { Txt } from '../ui/Txt.tsx';
import { moduleOf } from './preview.ts';

export const GRID_COLUMNS = 4;
/** هامش الشبكة أصغر من هامش المحتوى لتقع مراكز الأيقونات كما في الصورة 03. */
export const GRID_MARGIN = 12;

export function useGrid(): { readonly cell: number; readonly icon: number; readonly row: number } {
  const { width, scale, fontScale } = useLayout();
  const cell = (width - GRID_MARGIN * 2) / GRID_COLUMNS;
  const icon = Math.min(80, 63.5 * scale);
  // الاسم قد يأخذ سطرين مع تكبير الخط، فيزيد ارتفاع الصف معه بدل أن يتداخل.
  return {
    cell,
    icon,
    row: icon + 29 + 22 * Math.max(1, fontScale) * (fontScale > 1.25 ? 1.7 : 1),
  };
}

export function AppGlyph({ id, size }: { readonly id: ModuleId; readonly size: number }) {
  return (
    <Image
      source={appIcons[id]}
      style={{ width: size, height: size }}
      accessible={false}
      aria-hidden
      fadeDuration={0}
    />
  );
}

export function AppLabel({ id }: { readonly id: ModuleId }) {
  return (
    <Txt w="semibold" center numberOfLines={2} maxFontSizeMultiplier={1.5} style={styles.label}>
      {moduleOf(id).name}
    </Txt>
  );
}

export function AppTile({
  id,
  badge = 0,
  onPress,
}: {
  readonly id: ModuleId;
  readonly badge?: number;
  readonly onPress: () => void;
}) {
  const { cell, icon, row } = useGrid();
  const { name } = moduleOf(id);
  return (
    <Press
      testID={`app-${id}`}
      onPress={onPress}
      accessibilityLabel={badge > 0 ? `${name}، ${badge}` : name}
      style={{ width: cell, minHeight: row, justifyContent: 'flex-start', alignItems: 'center' }}
    >
      <View>
        <AppGlyph id={id} size={icon} />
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
  label: { fontSize: 14.5, lineHeight: 22, marginTop: 7, paddingHorizontal: 2 },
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
