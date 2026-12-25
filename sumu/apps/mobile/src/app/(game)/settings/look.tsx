import { HOME_WIDGETS, type HomeWidget, type Wallpaper, WALLPAPERS } from '@sumu/contracts';
import { colors, radius, space } from '@sumu/ui';
import { Image, StyleSheet, View } from 'react-native';
import { changePhone } from '../../../features/phone.ts';
import { WIDGET_ICON } from '../../../features/widgets.tsx';
import { tick } from '../../../lib/haptics.ts';
import { useHome } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { wallpaperArt } from '../../../theme/art.ts';
import { Icon } from '../../../ui/Icon.tsx';
import { IconButton } from '../../../ui/IconButton.tsx';
import { useLayout } from '../../../ui/layout.ts';
import { Press } from '../../../ui/Press.tsx';
import { Card, Section, ToggleRow } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Toggle } from '../../../ui/Toggle.tsx';
import { Txt } from '../../../ui/Txt.tsx';

/** القسمان 5 و6: خلفية الجوال، وبطاقات الرئيسية وترتيبها، وشاشة القفل. كل تغيير ينحفظ على طول. */
export default function Look() {
  const phone = useHome().data?.phone;
  if (phone === undefined) return null;
  return (
    <Screen testID="look" title={t.look.title} fallback="/settings">
      <View style={styles.content}>
        <Section title={t.look.wallpaper}>
          <Txt v="label" c="inkSoft">
            {t.look.wallpaperHint}
          </Txt>
          <Wallpapers
            value={phone.wallpaper}
            onChange={(wallpaper) => void changePhone({ wallpaper })}
          />
        </Section>
        <Section title={t.look.widgets}>
          <Txt v="label" c="inkSoft">
            {t.look.widgetsHint}
          </Txt>
          <Widgets value={phone.widgets} />
        </Section>
        <Card>
          <ToggleRow
            testID="lock-toggle"
            title={t.look.lock}
            subtitle={t.look.lockHint}
            value={phone.lockScreen}
            onChange={(lockScreen) => void changePhone({ lockScreen })}
            last
          />
        </Card>
      </View>
    </Screen>
  );
}

const GAP = 10;

function Wallpapers({
  value,
  onChange,
}: {
  readonly value: Wallpaper | null;
  readonly onChange: (value: Wallpaper | null) => void;
}) {
  const { width, margin, cramped } = useLayout();
  const across = cramped ? 2 : 3;
  const cell = (width - margin * 2 - GAP * (across - 1)) / across;
  return (
    <View style={styles.grid} accessibilityRole="radiogroup" accessibilityLabel={t.look.wallpaper}>
      {[null, ...WALLPAPERS].map((id) => {
        const chosen = value === id;
        const name = id === null ? t.look.none : t.look.wallpapers[id];
        return (
          <Press
            key={id ?? 'none'}
            testID={`wallpaper-${id ?? 'none'}`}
            accessibilityRole="radio"
            accessibilityState={{ checked: chosen, selected: chosen }}
            accessibilityLabel={name}
            onPress={() => {
              tick();
              onChange(id);
            }}
            style={{ width: cell }}
          >
            <View style={[styles.sample, { height: cell * 1.5 }, chosen && styles.chosen]}>
              {id === null ? (
                <Icon name="block" size={28} color={colors.inkSoft} />
              ) : (
                <Image
                  source={wallpaperArt[id].deep}
                  resizeMode="cover"
                  style={styles.picture}
                  accessible={false}
                  aria-hidden
                />
              )}
              {chosen ? (
                <View style={styles.tick}>
                  <Icon name="check" size={16} color={colors.surface} weight={2.6} />
                </View>
              ) : null}
            </View>
            <Txt v="label" w={chosen ? 'bold' : 'medium'} center numberOfLines={2}>
              {name}
            </Txt>
          </Press>
        );
      })}
    </View>
  );
}

function Widgets({ value }: { readonly value: readonly HomeWidget[] }) {
  // الظاهر أول بترتيبه، والمخفي تحته بترتيبه الأصلي.
  const rows = [...value, ...HOME_WIDGETS.filter((id) => !value.includes(id))];
  const save = (widgets: readonly HomeWidget[]) => {
    tick();
    void changePhone({ widgets: [...widgets] });
  };
  const move = (index: number, by: -1 | 1) => {
    const next = [...value];
    const [item] = next.splice(index, 1);
    if (item !== undefined) next.splice(index + by, 0, item);
    save(next);
  };
  return (
    <Card>
      {rows.map((id, row) => {
        const index = value.indexOf(id);
        const shown = index !== -1;
        const name = t.look.names[id];
        return (
          <View key={id} style={[styles.widget, row < rows.length - 1 && styles.line]}>
            <Press
              testID={`widget-toggle-${id}`}
              accessibilityRole="switch"
              accessibilityState={{ checked: shown }}
              accessibilityLabel={name}
              accessibilityHint={t.look.about[id]}
              onPress={() => save(shown ? value.filter((item) => item !== id) : [...value, id])}
              style={styles.main}
            >
              <View style={styles.mainRow}>
                <Icon name={WIDGET_ICON[id]} size={23} color={colors.greenDarker} />
                <View style={styles.text}>
                  <Txt w="semibold" c="inkStrong">
                    {name}
                  </Txt>
                  <Txt v="caption" c="inkSoft">
                    {t.look.about[id]}
                  </Txt>
                </View>
                <Toggle value={shown} />
              </View>
            </Press>
            {shown ? (
              <View style={styles.arrows}>
                <IconButton
                  testID={`widget-up-${id}`}
                  icon="up"
                  size={21}
                  label={t.look.up(name)}
                  disabled={index === 0}
                  color={index === 0 ? colors.fieldBorder : colors.greenDarker}
                  onPress={() => move(index, -1)}
                />
                <IconButton
                  testID={`widget-down-${id}`}
                  icon="down"
                  size={21}
                  label={t.look.down(name)}
                  disabled={index === value.length - 1}
                  color={index === value.length - 1 ? colors.fieldBorder : colors.greenDarker}
                  onPress={() => move(index, 1)}
                />
              </View>
            ) : null}
          </View>
        );
      })}
    </Card>
  );
}

const styles = StyleSheet.create({
  content: { gap: space.xl, paddingTop: space.sm },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP },
  sample: {
    borderRadius: radius.tile,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    marginBottom: 6,
  },
  chosen: { borderWidth: 3, borderColor: colors.green },
  picture: { width: '100%', height: '100%' },
  tick: {
    position: 'absolute',
    top: 8,
    end: 8,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: colors.green,
    alignItems: 'center',
    justifyContent: 'center',
  },
  widget: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  line: { borderBottomWidth: 1, borderBottomColor: colors.lineWarm },
  main: { flexGrow: 1, flexBasis: 200, paddingVertical: 10 },
  mainRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  text: { flex: 1 },
  arrows: { flexDirection: 'row' },
});
