import { defaultLayout, type ModuleId, type PhoneLayout } from '@sumu/contracts';
import { colors, motion, space } from '@sumu/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { AppGlyph, AppLabel, GRID_COLUMNS, GRID_MARGIN, useGrid } from '../../features/AppTile.tsx';
import { removedFrom } from '../../features/layout.ts';
import { changePhone } from '../../features/phone.ts';
import { moduleOf } from '../../features/preview.ts';
import { tick } from '../../lib/haptics.ts';
import { useBack } from '../../lib/nav.ts';
import { useHome } from '../../lib/queries.ts';
import { t } from '../../strings/index.ts';
import { Button } from '../../ui/Button.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { useLayout } from '../../ui/layout.ts';
import { Press } from '../../ui/Press.tsx';
import { Screen } from '../../ui/Screen.tsx';
import { Txt } from '../../ui/Txt.tsx';

type Group = keyof PhoneLayout;
interface Slot {
  readonly group: Group;
  readonly index: number;
}

const GAP = 58;

/** ترتيب التطبيقات: تبديل بضغطتين، أو سحب بعد ضغطة مطوّلة، ولا يُحفظ شي قبل «تم». */
export default function Arrange() {
  const home = useHome().data;
  if (home === undefined) return null;
  return <Board initial={home.phone.layout} worldKind={home.world.kind} />;
}

function Board({
  initial,
  worldKind,
}: {
  readonly initial: PhoneLayout;
  readonly worldKind: 'play' | 'demo';
}) {
  const back = useBack('/');
  const { margin } = useLayout();
  const { cell, row } = useGrid();
  const [layout, setLayout] = useState(initial);
  const [picked, setPicked] = useState<ModuleId | null>(null);
  const [message, setMessage] = useState<string>(t.arrange.hint);
  const [busy, setBusy] = useState(false);

  const appRows = Math.ceil(layout.apps.length / GRID_COLUMNS);
  const otherRows = Math.ceil(layout.other.length / GRID_COLUMNS);
  const otherTop = Math.max(1, appRows) * row + GAP;

  const place = useCallback(
    ({ group, index }: Slot) => ({
      // أول تطبيق على اليمين، والمسافة سالبة لأنها يساراً من حد الشاشة الأيمن.
      x: -(GRID_MARGIN + cell * (index % GRID_COLUMNS)),
      y: (group === 'apps' ? 0 : otherTop) + Math.floor(index / GRID_COLUMNS) * row,
    }),
    [cell, row, otherTop],
  );

  const swap = (first: ModuleId, second: ModuleId) =>
    setLayout((current) => {
      const change = (ids: readonly ModuleId[]) =>
        ids.map((id) => (id === first ? second : id === second ? first : id));
      return { apps: change(current.apps), other: change(current.other) };
    });

  /** المتصفح يرسل ضغطة بعد إفلات السحب. ما نعتبرها اختياراً. */
  const dragged = useRef(false);
  const touch = () => {
    dragged.current = false;
  };

  const press = (id: ModuleId) => {
    if (dragged.current) return;
    if (picked === null) {
      setPicked(id);
      setMessage(t.arrange.picked(moduleOf(id).name));
      return;
    }
    setPicked(null);
    if (picked === id) {
      setMessage(t.arrange.hint);
      return;
    }
    swap(picked, id);
    setMessage(t.arrange.swapped(moduleOf(picked).name, moduleOf(id).name));
    tick();
  };

  /** أقرب خانة لمركز الأيقونة المسحوبة، مع إزاحة البقية مباشرة. */
  const hover = useCallback(
    (id: ModuleId, x: number, y: number) =>
      setLayout((current) => {
        const group: Group =
          current.other.length > 0 && y + row / 2 > otherTop - GAP / 2 ? 'other' : 'apps';
        const from: Group = current.apps.includes(id) ? 'apps' : 'other';
        // ما نفرّغ مجموعة كاملة بالسحب: تبقى فيها أيقونة لتستقبل غيرها.
        if (from !== group && current[from].length === 1) return current;
        const target = current[group].filter((item) => item !== id);
        const column = Math.round((-x - GRID_MARGIN) / cell);
        const line = Math.round((y - (group === 'apps' ? 0 : otherTop)) / row);
        const index = Math.min(
          target.length,
          Math.max(0, line) * GRID_COLUMNS + Math.min(GRID_COLUMNS - 1, Math.max(0, column)),
        );
        if (from === group && current[group][index] === id) return current;
        target.splice(index, 0, id);
        return {
          ...current,
          [from]: current[from].filter((item) => item !== id),
          [group]: target,
        };
      }),
    [cell, row, otherTop],
  );

  const lift = useCallback(() => {
    dragged.current = true;
    setPicked(null);
    setMessage(t.arrange.hint);
    tick();
  }, []);

  const remove = (id: ModuleId) => {
    setPicked(null);
    setLayout(({ apps, other }) => ({
      apps: apps.filter((item) => item !== id),
      other: other.filter((item) => item !== id),
    }));
    setMessage(t.arrange.removed(moduleOf(id).name));
  };

  const base = useMemo(() => defaultLayout(worldKind), [worldKind]);
  const isBase =
    base.apps.join() === layout.apps.join() && base.other.join() === layout.other.join();

  const save = async () => {
    setBusy(true);
    const saved = await changePhone({
      layout: isBase
        ? null
        : {
            apps: [...layout.apps],
            other: [...layout.other],
            removed: removedFrom(worldKind, layout),
          },
    });
    setBusy(false);
    if (saved) back();
  };

  const tiles = (['apps', 'other'] as const)
    .flatMap((group) => layout[group].map((id, index) => ({ id, ...place({ group, index }) })))
    // ترتيب ثابت في الشجرة: تبقى الأيقونة المسحوبة نفس العنصر مهما تغيّر مكانها.
    .sort((a, b) => (a.id < b.id ? -1 : 1));

  return (
    <Screen
      testID="arrange"
      title={t.arrange.title}
      fallback="/"
      style={styles.flush}
      footer={
        <View style={styles.actions}>
          <View style={styles.action}>
            <Button
              testID="arrange-done"
              label={t.common.done}
              busy={busy}
              onPress={() => void save()}
            />
          </View>
          <View style={styles.action}>
            <Button
              testID="arrange-cancel"
              kind="secondary"
              label={t.common.cancel}
              disabled={busy}
              onPress={back}
            />
          </View>
        </View>
      }
    >
      <View
        style={[styles.hint, { marginHorizontal: margin }]}
        accessibilityLiveRegion="polite"
        aria-live="polite"
      >
        <Txt testID="arrange-message" v="label" w="semibold" c="greenDarker" center>
          {message}
        </Txt>
      </View>
      <View style={{ height: otherTop + otherRows * row }}>
        {layout.other.length === 0 ? null : (
          <View
            style={[styles.other, { top: otherTop - GAP + 6, start: margin + 1, end: margin + 1 }]}
          >
            <View style={styles.divider} />
            <Txt v="heading" w="bold" c="inkStrong" accessibilityRole="header">
              {t.home.other}
            </Txt>
          </View>
        )}
        {tiles.map(({ id, x, y }) => (
          <Tile
            key={id}
            id={id}
            x={x}
            y={y}
            picked={picked === id}
            onTouch={touch}
            onPress={() => press(id)}
            onLift={lift}
            onHover={hover}
            onRemove={moduleOf(id).pinned === true ? undefined : () => remove(id)}
          />
        ))}
      </View>
      {isBase ? null : (
        <Button
          testID="arrange-reset"
          kind="quiet"
          label={t.arrange.reset}
          onPress={() => {
            setPicked(null);
            setMessage(t.arrange.hint);
            setLayout(base);
          }}
        />
      )}
    </Screen>
  );
}

function Tile({
  id,
  x,
  y,
  picked,
  onTouch,
  onPress,
  onLift,
  onHover,
  onRemove,
}: {
  readonly id: ModuleId;
  readonly x: number;
  readonly y: number;
  readonly picked: boolean;
  readonly onTouch: () => void;
  readonly onPress: () => void;
  readonly onLift: () => void;
  readonly onHover: (id: ModuleId, x: number, y: number) => void;
  readonly onRemove: (() => void) | undefined;
}) {
  const { cell, icon, row } = useGrid();
  const reduced = useReducedMotion();
  const { name } = moduleOf(id);
  const left = useSharedValue(x);
  const top = useSharedValue(y);
  const home = useSharedValue({ x, y });
  const start = useSharedValue({ x, y });
  const lifted = useSharedValue(false);
  const duration = reduced ? 0 : motion.calm;

  useEffect(() => {
    home.value = { x, y };
    if (lifted.value) return;
    left.value = withTiming(x, { duration });
    top.value = withTiming(y, { duration });
  }, [x, y, duration, home, left, top, lifted]);

  const drag = usePanGesture({
    activateAfterLongPress: 220,
    onActivate: () => {
      'worklet';
      lifted.value = true;
      start.value = { x: left.value, y: top.value };
      scheduleOnRN(onLift);
    },
    onUpdate: (event) => {
      'worklet';
      left.value = start.value.x + event.translationX;
      top.value = start.value.y + event.translationY;
      scheduleOnRN(onHover, id, left.value, top.value);
    },
    onFinalize: () => {
      'worklet';
      if (!lifted.value) return;
      lifted.value = false;
      left.value = withTiming(home.value.x, { duration });
      top.value = withTiming(home.value.y, { duration });
    },
  });

  const style = useAnimatedStyle(() => ({
    zIndex: lifted.value ? 2 : 1,
    opacity: lifted.value ? 0.92 : 1,
    transform: [
      { translateX: left.value },
      { translateY: top.value },
      { scale: withTiming(lifted.value ? 1.1 : 1, { duration }) },
    ],
  }));

  return (
    <Animated.View style={[styles.tile, { width: cell, height: row }, style]}>
      <GestureDetector gesture={drag}>
        <Press
          testID={`tile-${id}`}
          accessibilityLabel={onRemove === undefined ? `${name}، ${t.arrange.pinned}` : name}
          accessibilityState={{ selected: picked }}
          onPressIn={onTouch}
          onPress={onPress}
          style={[styles.press, { width: cell, height: row }]}
        >
          <View style={[styles.glyph, picked && styles.picked]}>
            <AppGlyph id={id} size={icon - 4} />
          </View>
          <AppLabel id={id} />
        </Press>
      </GestureDetector>
      {onRemove === undefined ? null : (
        <Press
          testID={`remove-${id}`}
          accessibilityLabel={t.arrange.removeApp(name)}
          onPress={onRemove}
          hitSlop={4}
          style={[styles.remove, { start: (cell - icon) / 2 - 17 }]}
        >
          <View style={styles.removeDisc}>
            <Icon name="close" size={14} color={colors.surface} weight={3} />
          </View>
        </Press>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  flush: { paddingHorizontal: 0 },
  hint: {
    backgroundColor: colors.mint,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: space.lg,
  },
  tile: { position: 'absolute', start: 0, top: 0 },
  press: { alignItems: 'center', justifyContent: 'flex-start' },
  glyph: { borderRadius: 20, borderWidth: 2, borderColor: 'transparent' },
  picked: { borderColor: colors.green, backgroundColor: colors.mint },
  remove: {
    position: 'absolute',
    top: -14,
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeDisc: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: colors.paper,
    backgroundColor: colors.inkSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  other: { position: 'absolute', gap: 8 },
  divider: { height: 1, backgroundColor: colors.lineWarm },
  actions: { flexDirection: 'row', gap: 10 },
  action: { flex: 1 },
});
