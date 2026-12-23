import { AVATARS, type AvatarKeyDto } from '@sumu/contracts';
import { colors } from '@sumu/ui';
import { StyleSheet, View } from 'react-native';
import { t } from '../strings/index.ts';
import { AvatarImage } from '../ui/Avatar.tsx';
import { Press } from '../ui/Press.tsx';

/** اختيار الصورة الرمزية، في إنشاء الشخصية وفي تعديل الملف. */
export function AvatarPicker({
  value,
  width,
  onChange,
}: {
  readonly value: AvatarKeyDto;
  readonly width: number;
  readonly onChange: (avatar: AvatarKeyDto) => void;
}) {
  const cell = width / 4;
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={t.create.avatarTitle}
      style={styles.avatars}
    >
      {AVATARS.map((avatar, index) => {
        const selected = avatar === value;
        return (
          <Press
            key={avatar}
            testID={`avatar-${avatar}`}
            accessibilityRole="radio"
            accessibilityLabel={`${t.create.avatarTitle} ${index + 1}`}
            accessibilityState={{ checked: selected, selected }}
            onPress={() => onChange(avatar)}
            style={{ width: cell, alignItems: 'center', paddingVertical: 7 }}
          >
            <View style={[styles.ring, selected && styles.selected]}>
              <AvatarImage avatar={avatar} size={Math.min(72, cell - 18)} />
            </View>
          </Press>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  avatars: { flexDirection: 'row', flexWrap: 'wrap' },
  ring: { borderRadius: 60, borderWidth: 3, borderColor: 'transparent', padding: 3 },
  selected: { borderColor: colors.green },
});
