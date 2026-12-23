import type { AvatarKeyDto } from '@sumu/contracts';
import { colors, initialOf } from '@sumu/ui';
import { memo } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { avatarArt } from '../theme/art.ts';
import { circleColors } from '../theme/circles.ts';
import { Icon } from './Icon.tsx';
import { Txt } from './Txt.tsx';

export const AvatarImage = memo(function AvatarImage({
  avatar,
  size,
}: {
  readonly avatar: AvatarKeyDto;
  readonly size: number;
}) {
  return (
    <Image
      source={avatarArt[avatar]}
      style={{ width: size, height: size, borderRadius: size / 2 }}
      accessible={false}
      aria-hidden
      fadeDuration={0}
    />
  );
});

interface LetterCircleProps {
  readonly name: string;
  readonly avatar: AvatarKeyDto;
  readonly size: number;
  readonly selected?: boolean;
  readonly color?: string;
  readonly textColor?: string;
}

/** دائرة بأول حرف من الاسم. المختار أخضر داكن بحد وعلامة صح كما في الصورة 05. */
export function LetterCircle({
  name,
  avatar,
  size,
  selected = false,
  color,
  textColor,
}: LetterCircleProps) {
  const back = selected ? colors.greenDarker : (color ?? circleColors[avatar]);
  const front = selected ? colors.surface : (textColor ?? '#172A28');
  return (
    <View
      style={[
        styles.ring,
        {
          width: size + 10,
          height: size + 10,
          borderRadius: size,
          borderColor: selected ? '#A9CFB7' : 'transparent',
        },
      ]}
    >
      <View
        style={[
          styles.circle,
          { width: size, height: size, borderRadius: size / 2, backgroundColor: back },
        ]}
      >
        <Txt
          w="bold"
          center
          allowFontScaling={false}
          style={{ fontSize: size * 0.44, lineHeight: size * 0.74, color: front }}
        >
          {initialOf(name)}
        </Txt>
      </View>
      {selected ? (
        <View style={styles.badge}>
          <Icon name="check" size={15} color={colors.greenDarker} weight={2.6} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  ring: { borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  circle: { alignItems: 'center', justifyContent: 'center' },
  badge: {
    position: 'absolute',
    bottom: 2,
    start: -1,
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2,
    borderColor: colors.bankPaper,
    backgroundColor: '#BFE3CB',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
