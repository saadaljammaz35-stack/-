import type { PlayerCardDto } from '@sumu/contracts';
import { cosmeticOf } from '@sumu/economy';
import { colors } from '@sumu/ui';
import { StyleSheet, View } from 'react-native';
import { AvatarImage } from './Avatar.tsx';
import { Icon } from './Icon.tsx';
import { Txt } from './Txt.tsx';

const HONOUR = { 1: '#C99A3F', 2: '#8FA0A6', 3: '#B0713F' } as const;

/** لون الحلقة: شرف الثلاثة الأوائل أول، وبعده الإطار اللي لابسه اللاعب. */
export function ringOf({
  honour,
  frame,
}: Pick<PlayerCardDto, 'honour' | 'frame'>): { color: string; light: string } | null {
  if (honour !== null) return { color: HONOUR[honour], light: '#F6ECD9' };
  const look = frame === null ? undefined : cosmeticOf(frame);
  return look === undefined ? null : { color: look.colours[0], light: look.colours[1] };
}

/** صورة اللاعب بإطاره وتاجه وتوثيقه. نفس الشكل في الصدارة والمجتمع والرسائل. */
export function Face({
  player,
  size = 44,
}: {
  readonly player: Pick<PlayerCardDto, 'avatar' | 'honour' | 'frame'>;
  readonly size?: number;
}) {
  const ring = ringOf(player);
  const edge = ring === null ? 0 : Math.max(2, Math.round(size / 16));
  const inner = size - edge * 4;
  return (
    <View aria-hidden style={{ width: size, height: size }}>
      {ring === null ? (
        <AvatarImage avatar={player.avatar} size={size} />
      ) : (
        <View
          style={[
            styles.ring,
            {
              width: size,
              height: size,
              borderRadius: size / 2,
              borderWidth: edge,
              borderColor: ring.color,
              backgroundColor: ring.light,
            },
          ]}
        >
          <AvatarImage avatar={player.avatar} size={inner} />
        </View>
      )}
      {player.honour === null ? null : (
        <View
          style={[
            styles.crown,
            {
              width: size * 0.42,
              height: size * 0.42,
              borderRadius: size * 0.21,
              backgroundColor: HONOUR[player.honour],
              top: -size * 0.09,
              end: -size * 0.07,
            },
          ]}
        >
          <Icon name="crown" size={size * 0.27} color={colors.surface} weight={2.2} />
        </View>
      )}
    </View>
  );
}

/** الاسم وعلامة التوثيق بجنبه. */
export function PlayerName({
  name,
  verified,
  size = 16.5,
  lines = 1,
}: {
  readonly name: string;
  readonly verified: boolean;
  readonly size?: number;
  readonly lines?: number;
}) {
  return (
    <View style={styles.name}>
      <Txt
        w="semibold"
        c="inkStrong"
        numberOfLines={lines}
        style={{ fontSize: size, lineHeight: size * 1.5, flexShrink: 1 }}
      >
        {name}
      </Txt>
      {verified ? <Verified size={size} /> : null}
    </View>
  );
}

export function Verified({ size = 16 }: { readonly size?: number }) {
  return (
    <View
      aria-hidden
      style={[
        styles.badge,
        { width: size * 1.05, height: size * 1.05, borderRadius: size, backgroundColor: '#2E7BC4' },
      ]}
    >
      <Icon name="check" size={size * 0.72} color={colors.surface} weight={3.2} />
    </View>
  );
}

const styles = StyleSheet.create({
  ring: { alignItems: 'center', justifyContent: 'center' },
  crown: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: colors.surface,
  },
  name: { flexDirection: 'row', alignItems: 'center', gap: 5, flexShrink: 1 },
  badge: { alignItems: 'center', justifyContent: 'center' },
});
