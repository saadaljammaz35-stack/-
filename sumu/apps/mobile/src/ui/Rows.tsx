import { colors, type IconName, radius, space } from '@sumu/ui';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Icon } from './Icon.tsx';
import { Inset } from './inset.ts';
import { Press } from './Press.tsx';
import { Toggle } from './Toggle.tsx';
import { Txt } from './Txt.tsx';

/** سطر «عنوان ← قيمة» في المراجعة والإيصال والتفاصيل. يُقرأ جملة واحدة. */
export function Detail({
  label,
  value,
  latin = false,
  strong = false,
  spoken,
  children,
  last = false,
  testID,
}: {
  readonly label: string;
  readonly value?: string;
  readonly latin?: boolean;
  readonly strong?: boolean;
  readonly spoken?: string;
  readonly children?: ReactNode;
  readonly last?: boolean;
  readonly testID?: string;
}) {
  return (
    <View
      testID={testID}
      accessible={children === undefined}
      accessibilityLabel={children === undefined ? `${label}، ${spoken ?? value ?? ''}` : undefined}
      style={[styles.detail, !last && styles.line]}
    >
      <Txt c="inkSoft" style={styles.detailLabel}>
        {label}
      </Txt>
      {children ?? (
        <Txt
          w={strong ? 'bold' : 'semibold'}
          c="inkStrong"
          latin={latin}
          style={styles.detailValue}
        >
          {value}
        </Txt>
      )}
    </View>
  );
}

export function Card({
  children,
  tone = 'plain',
  testID,
}: {
  readonly children: ReactNode;
  readonly tone?: 'plain' | 'mint';
  readonly testID?: string;
}) {
  return (
    <View testID={testID} style={[styles.card, tone === 'mint' ? styles.mint : styles.plain]}>
      <Inset value={34}>{children}</Inset>
    </View>
  );
}

export function Section({
  title,
  action,
  children,
}: {
  readonly title?: string;
  readonly action?: {
    readonly label: string;
    readonly onPress: () => void;
    readonly icon?: IconName;
  };
  readonly children?: ReactNode;
}) {
  return (
    <View style={styles.section}>
      {title === undefined ? null : (
        <View style={styles.sectionHead}>
          <Txt w="bold" c="inkStrong" accessibilityRole="header" style={styles.sectionTitle}>
            {title}
          </Txt>
          {action === undefined ? null : (
            <Press onPress={action.onPress} accessibilityLabel={action.label} hitSlop={6}>
              <View style={styles.sectionAction}>
                {action.icon === undefined ? null : (
                  <Icon name={action.icon} size={17} color={colors.greenLink} weight={2.4} />
                )}
                <Txt
                  w={action.icon === undefined ? 'semibold' : 'bold'}
                  c="greenLink"
                  style={styles.sectionActionText}
                >
                  {action.label}
                </Txt>
              </View>
            </Press>
          )}
        </View>
      )}
      {children}
    </View>
  );
}

interface NavRowProps {
  readonly icon?: IconName;
  readonly title: string;
  readonly subtitle?: string;
  readonly value?: string;
  readonly onPress: () => void;
  readonly danger?: boolean;
  readonly last?: boolean;
  readonly leading?: ReactNode;
  readonly trailing?: ReactNode;
  readonly accessibilityLabel?: string;
  readonly testID?: string;
}

/** صف يفتح وجهة. السهم يشير يساراً لأن القراءة من اليمين. */
export function NavRow({
  icon,
  title,
  subtitle,
  value,
  onPress,
  danger = false,
  last = false,
  leading,
  trailing,
  accessibilityLabel,
  testID,
}: NavRowProps) {
  return (
    <Press
      testID={testID}
      onPress={onPress}
      accessibilityLabel={
        accessibilityLabel ??
        [title, value, subtitle].filter((part) => part !== undefined).join('، ')
      }
      style={[styles.navRow, !last && styles.line]}
    >
      <View style={styles.navInner}>
        {leading ??
          (icon === undefined ? null : (
            <View style={[styles.navIcon, danger && styles.navIconDanger]}>
              <Icon name={icon} size={21} color={danger ? colors.danger : colors.greenDarker} />
            </View>
          ))}
        <View style={styles.navText}>
          <Txt w="semibold" c={danger ? 'danger' : 'inkStrong'}>
            {title}
          </Txt>
          {subtitle === undefined ? null : (
            <Txt v="label" c="inkSoft">
              {subtitle}
            </Txt>
          )}
        </View>
        {value === undefined ? null : (
          <Txt v="label" c="inkSoft" style={styles.navValue}>
            {value}
          </Txt>
        )}
        {trailing ?? <Icon name="forward" size={18} color={colors.inkFaint} />}
      </View>
    </Press>
  );
}

export function ToggleRow({
  title,
  subtitle,
  value,
  onChange,
  last = false,
  testID,
}: {
  readonly title: string;
  readonly subtitle?: string;
  readonly value: boolean;
  readonly onChange: (value: boolean) => void;
  readonly last?: boolean;
  readonly testID?: string;
}) {
  return (
    <Press
      testID={testID}
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      aria-checked={value}
      accessibilityLabel={title}
      accessibilityHint={subtitle}
      onPress={() => onChange(!value)}
      style={[styles.navRow, !last && styles.line]}
    >
      <View style={styles.navInner}>
        <View style={styles.navText}>
          <Txt w="semibold" c="inkStrong">
            {title}
          </Txt>
          {subtitle === undefined ? null : (
            <Txt v="label" c="inkSoft">
              {subtitle}
            </Txt>
          )}
        </View>
        <Toggle value={value} />
      </View>
    </Press>
  );
}

export function Divider() {
  return <View style={styles.divider} />;
}

const styles = StyleSheet.create({
  line: { borderBottomWidth: 1, borderBottomColor: colors.lineWarm },
  divider: { height: 1, backgroundColor: colors.lineWarm },
  detail: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    alignContent: 'center',
    columnGap: space.md,
    minHeight: 48,
    paddingVertical: 9,
  },
  detailLabel: { fontSize: 15 },
  detailValue: { flexShrink: 1 },
  card: { borderRadius: radius.tile, paddingHorizontal: 16 },
  plain: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  mint: { backgroundColor: colors.mint },
  section: { gap: space.md },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    // خط مكبّر على شاشة ضيقة: الرابط ينزل تحت العنوان بدل ما يطلع من الشاشة.
    flexWrap: 'wrap',
    alignContent: 'center',
    columnGap: 12,
  },
  sectionTitle: { fontSize: 19.5, lineHeight: 30, flexShrink: 1 },
  sectionAction: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  sectionActionText: { fontSize: 15, lineHeight: 24 },
  navRow: { minHeight: 60, paddingVertical: 9 },
  navInner: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  navIcon: {
    width: 39,
    height: 39,
    borderRadius: 20,
    backgroundColor: colors.mintRow,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navIconDanger: { backgroundColor: colors.dangerSoft },
  navText: { flex: 1, gap: 1 },
  navValue: { flexShrink: 1, maxWidth: '45%' },
});
