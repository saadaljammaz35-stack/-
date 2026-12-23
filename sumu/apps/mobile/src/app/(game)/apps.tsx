import { type ModuleDef, MODULES, type ModuleId, moduleStatus } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppGlyph } from '../../features/AppTile.tsx';
import { removedFrom } from '../../features/layout.ts';
import { changePhone } from '../../features/phone.ts';
import { useOpenModule } from '../../features/PreviewSheet.tsx';
import { useHome } from '../../lib/queries.ts';
import { t } from '../../strings/index.ts';
import { Field } from '../../ui/Field.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { Press } from '../../ui/Press.tsx';
import { Screen } from '../../ui/Screen.tsx';
import { Empty } from '../../ui/States.tsx';
import { Txt } from '../../ui/Txt.tsx';

/** يوحّد الهمزات والتاء المربوطة حتى يلقى البحث «العقارات» لو انكتبت «عقارات» أو بلا همزة. */
const fold = (text: string) =>
  text
    .replace(/[\u064b-\u0652\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .trim();

export default function AllApps() {
  const home = useHome().data;
  const open = useOpenModule();
  const [query, setQuery] = useState('');
  if (home === undefined) return null;

  const { apps, other } = home.phone.layout;
  const shown = new Set<ModuleId>([...apps, ...other]);
  const wanted = fold(query);
  const found = MODULES.filter(
    (module) =>
      moduleStatus(module, home.world.kind) !== 'hidden' && fold(module.name).includes(wanted),
  );

  const toggle = ({ id, placement }: ModuleDef) => {
    const visible = shown.has(id);
    const next = visible
      ? { apps: apps.filter((item) => item !== id), other: other.filter((item) => item !== id) }
      : placement === 'other'
        ? { apps, other: [...other, id] }
        : { apps: [...apps, id], other };
    void changePhone({ layout: { ...next, removed: removedFrom(home.world.kind, next) } });
  };

  return (
    <Screen title={t.apps.title} fallback="/" testID="all-apps">
      <Field
        testID="apps-search"
        label={t.apps.search}
        labelHidden
        placeholder={t.apps.search}
        icon="search"
        value={query}
        onChangeText={setQuery}
        autoCorrect={false}
      />
      {found.length === 0 ? <Empty icon="search" title={t.apps.empty(query.trim())} /> : null}
      <View style={styles.list}>
        {found.map((module) => {
          const { id, name, placement } = module;
          const pinned = shown.has(id);
          const fixed = module.pinned === true || placement === 'featured';
          const live = moduleStatus(module, home.world.kind) === 'live';
          return (
            <View key={id} style={styles.row}>
              <Press
                testID={`all-${id}`}
                accessibilityLabel={live ? name : `${name}، ${t.apps.preview}`}
                onPress={() => open(id)}
                style={styles.open}
              >
                <View style={styles.app}>
                  <AppGlyph id={id} size={46} />
                  <View style={styles.name}>
                    <Txt w="semibold" c="inkStrong">
                      {name}
                    </Txt>
                    <Txt v="caption" c="inkSoft">
                      {live
                        ? fixed
                          ? t.apps.fixed
                          : pinned
                            ? t.apps.pinned
                            : t.apps.notPinned
                        : t.apps.preview}
                    </Txt>
                  </View>
                </View>
              </Press>
              {fixed ? null : (
                <Press
                  testID={`pin-${id}`}
                  accessibilityLabel={pinned ? t.apps.unpin(name) : t.apps.pin(name)}
                  onPress={() => toggle(module)}
                  style={[styles.pin, pinned && styles.pinOn]}
                >
                  <Icon
                    name={pinned ? 'check' : 'plus'}
                    size={18}
                    color={pinned ? colors.surface : colors.greenDarker}
                    weight={2.3}
                  />
                </Press>
              )}
            </View>
          );
        })}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { paddingTop: space.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.lineWarm,
  },
  open: { flex: 1, paddingVertical: 9 },
  app: { flexDirection: 'row', alignItems: 'center', gap: 13 },
  name: { flex: 1 },
  pin: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    backgroundColor: colors.mintPill,
  },
  pinOn: { backgroundColor: colors.green },
});
