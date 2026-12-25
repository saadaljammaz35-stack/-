import type { StoreItemDto } from '@sumu/contracts';
import { colors } from '@sumu/ui';
import { Image, StyleSheet, View } from 'react-native';
import { useHome } from '../lib/queries.ts';
import { cardLooks } from '../theme/art.ts';
import { Face } from '../ui/Face.tsx';
import { Icon } from '../ui/Icon.tsx';
import { Txt } from '../ui/Txt.tsx';
import { AppGlyph } from './AppTile.tsx';

export const STORE_TOUCH = ['store', 'phone'] as const;

/** معاينة المقتنى بشكله الحقيقي قبل ما يأخذه: على صورة اللاعب وبطاقته وتطبيقاته. */
export function CosmeticPreview({
  item,
  width,
}: {
  readonly item: Pick<StoreItemDto, 'id' | 'kind'> & {
    readonly colours: readonly [string, string];
  };
  readonly width: number;
}) {
  const home = useHome();
  const height = width * 0.66;
  const box = [styles.box, { width, height, borderRadius: width * 0.12 }];
  if (item.kind === 'frame') {
    const avatar = home.data?.character.avatar ?? 'star';
    return (
      <View aria-hidden style={[box, { backgroundColor: item.colours[1] }]}>
        <Face player={{ avatar, honour: null, frame: item.id }} size={height * 0.76} />
      </View>
    );
  }
  if (item.kind === 'card') {
    return (
      <View aria-hidden style={[box, { backgroundColor: item.colours[1] }]}>
        <Image
          source={cardLooks[item.id]?.bank}
          resizeMode="cover"
          accessible={false}
          fadeDuration={0}
          style={{
            width: width * 0.84,
            height: (width * 0.84) / 1.7,
            borderRadius: width * 0.06,
          }}
        />
      </View>
    );
  }
  if (item.kind === 'theme') {
    return (
      <View
        aria-hidden
        style={[box, styles.screen, { backgroundColor: item.colours[0], gap: height * 0.09 }]}
      >
        <View
          style={{
            width: width * 0.76,
            height: height * 0.34,
            borderRadius: width * 0.05,
            backgroundColor: colors.greenDarker,
          }}
        />
        <View style={{ flexDirection: 'row', gap: width * 0.05 }}>
          {[0, 1, 2].map((key) => (
            <View
              key={key}
              style={{
                width: width * 0.22,
                height: height * 0.3,
                borderRadius: width * 0.05,
                backgroundColor: colors.surface,
                borderWidth: 1,
                borderColor: item.colours[1],
              }}
            />
          ))}
        </View>
      </View>
    );
  }
  return (
    <View aria-hidden style={[box, { backgroundColor: item.colours[1] }]}>
      <View style={[styles.icons, { gap: width * 0.05 }]}>
        {(['main_bank', 'city_market', 'real_estate'] as const).map((id) => (
          <AppGlyph key={id} id={id} size={width * 0.25} look={item.id} />
        ))}
      </View>
    </View>
  );
}

/** عدد الجواهر برمزها. */
export function Gems({
  value,
  size = 16,
  light = false,
}: {
  readonly value: number;
  readonly size?: number;
  readonly light?: boolean;
}) {
  return (
    <View style={styles.gems}>
      <Icon name="gem" size={size * 1.15} color={light ? colors.goldBright : '#8A5A0E'} />
      <Txt
        w="bold"
        c={light ? 'offWhite' : 'inkStrong'}
        style={{ fontSize: size, lineHeight: size * 1.5 }}
      >
        {value.toLocaleString('en-US')}
      </Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  screen: { borderWidth: 1, borderColor: colors.line },
  icons: { flexDirection: 'row' },
  gems: { flexDirection: 'row', alignItems: 'center', gap: 5 },
});
