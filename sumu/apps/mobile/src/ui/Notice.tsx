import { colors, type IconName, radius } from '@sumu/ui';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Icon } from './Icon.tsx';
import { Txt } from './Txt.tsx';

type Tone = 'info' | 'success' | 'warning' | 'danger';

const LOOK: Readonly<Record<Tone, { back: string; text: string; icon: IconName }>> = {
  info: { back: colors.mint, text: colors.greenDarker, icon: 'info' },
  success: { back: colors.mint, text: colors.greenDarker, icon: 'check' },
  warning: { back: colors.warningSoft, text: colors.warning, icon: 'alert' },
  danger: { back: colors.dangerSoft, text: colors.danger, icon: 'alert' },
};

interface NoticeProps {
  readonly tone?: Tone;
  readonly icon?: IconName;
  readonly title?: string;
  readonly text?: string;
  readonly children?: ReactNode;
  readonly testID?: string;
}

/** ملاحظة داخل الشاشة قرب ما تخصه. الخطأ يُعلن لقارئ الشاشة فور ظهوره. */
export function Notice({ tone = 'info', icon, title, text, children, testID }: NoticeProps) {
  const look = LOOK[tone];
  return (
    <View
      testID={testID}
      accessibilityLiveRegion="polite"
      role={tone === 'danger' ? 'alert' : undefined}
      style={[styles.box, { backgroundColor: look.back }]}
    >
      <Icon name={icon ?? look.icon} size={21} color={look.text} />
      <View style={styles.body}>
        {title === undefined ? null : (
          <Txt w="bold" style={{ color: look.text }}>
            {title}
          </Txt>
        )}
        {text === undefined ? null : (
          <Txt v="label" w="medium" style={{ color: look.text }}>
            {text}
          </Txt>
        )}
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderRadius: radius.chip,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  body: { flex: 1, gap: 2 },
});
