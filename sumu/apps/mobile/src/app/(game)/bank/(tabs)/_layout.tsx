import { colors, type IconName } from '@sumu/ui';
import { type BottomTabBarProps, Tabs } from 'expo-router/js-tabs';
import { StyleSheet, View } from 'react-native';
import { preview } from '../../../../features/preview.ts';
import { useHome } from '../../../../lib/queries.ts';
import { t } from '../../../../strings/index.ts';
import { Icon } from '../../../../ui/Icon.tsx';
import { MAX_WIDTH } from '../../../../ui/layout.ts';
import { Press } from '../../../../ui/Press.tsx';
import { Txt } from '../../../../ui/Txt.tsx';

export default function BankTabs() {
  return (
    <Tabs
      screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: colors.bankPaper } }}
      tabBar={(props) => <BankBar {...props} />}
    >
      <Tabs.Screen name="index" />
      <Tabs.Screen name="accounts" />
      <Tabs.Screen name="more" />
    </Tabs>
  );
}

interface Item {
  readonly route: string | null;
  readonly label: string;
  readonly icon: IconName;
  readonly activeIcon?: IconName;
}

/** شريط البنك السفلي: الرئيسية، الحسابات، التمويل، المزيد من اليمين (الصورة 04). */
function BankBar({ state, insets, navigateToTab }: BottomTabBarProps) {
  const demo = useHome().data?.world.kind === 'demo';
  const items: readonly Item[] = [
    { route: 'index', label: t.bank.nav.home, icon: 'homeLine', activeIcon: 'home' },
    { route: 'accounts', label: t.bank.nav.accounts, icon: 'wallet' },
    // التمويل يُبنى في المرحلة الرابعة: موضعه المعتمد يظهر في العرض، ويختفي من عالم اللعب.
    ...(demo ? [{ route: null, label: t.bank.nav.finance, icon: 'coins' as const }] : []),
    { route: 'more', label: t.bank.nav.more, icon: 'more' },
  ];
  const current = state.routes[state.index]?.name;
  const keyOf = (route: string) => state.routes.find(({ name }) => name === route)?.key;

  return (
    <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, 6) }]}>
      <View accessibilityRole="tablist" style={styles.row}>
        {items.map(({ route, label, icon, activeIcon }) => {
          const active = route !== null && route === current;
          const color = active ? colors.greenDeep : colors.inkSoft;
          return (
            <Press
              key={label}
              testID={`bank-tab-${route ?? 'finance'}`}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => {
                if (route === null) {
                  preview.set({ title: t.preview.title, body: t.bank.notBuilt.finance });
                  return;
                }
                const key = keyOf(route);
                if (!active && key !== undefined) navigateToTab(key);
              }}
              style={styles.item}
            >
              <View style={styles.center}>
                <Icon name={active ? (activeIcon ?? icon) : icon} size={29} color={color} />
                <Txt
                  w={active ? 'bold' : 'medium'}
                  maxFontSizeMultiplier={1.3}
                  style={[styles.label, { color }]}
                >
                  {label}
                </Txt>
              </View>
            </Press>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    backgroundColor: '#FEFDFD',
    borderTopWidth: 1,
    borderTopColor: colors.lineWarm,
    paddingTop: 5,
  },
  row: { flexDirection: 'row', width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center' },
  item: { flex: 1, minHeight: 58 },
  center: { alignItems: 'center', gap: 2 },
  label: { fontSize: 14, lineHeight: 21 },
});
