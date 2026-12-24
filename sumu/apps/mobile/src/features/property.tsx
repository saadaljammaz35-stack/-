import type { PropertyDto } from '@sumu/contracts';
import { districtsIn } from '@sumu/economy';
import { colors, space } from '@sumu/ui';
import { StyleSheet, View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { counted, factor, money, percent } from '../lib/format.ts';
import { t } from '../strings/index.ts';
import { useLayout } from '../ui/layout.ts';
import { Press } from '../ui/Press.tsx';
import { Tag, Tags, type TagTone } from '../ui/Tag.tsx';
import { Txt } from '../ui/Txt.tsx';
import { PropertyPicture } from './pictures.tsx';

/** السعر الظاهر: عرض اللاعب إن وُجد، وإلا سعر السوق شامل رسوم النقل. */
export const askingOf = (item: PropertyDto): string =>
  item.listing?.priceMinor ?? item.priceMinor ?? item.valueMinor;

const USE_TONE: Readonly<Record<PropertyDto['use'], TagTone>> = {
  idle: 'gray',
  lease: 'mint',
  hq: 'gold',
  branch: 'mint',
  building: 'gold',
};

export function statusOf(item: PropertyDto) {
  if (item.listing !== null) return { text: t.property.listed, tone: 'gold' as const };
  if (item.use === 'lease' && item.rent?.tenant === null) {
    return { text: t.property.waiting, tone: 'gray' as const };
  }
  return { text: t.property.uses[item.use], tone: USE_TONE[item.use] };
}

/** بطاقة عقار: صورته ومكانه ومساحته وسعره وعائده. */
export function PropertyCard({
  item,
  onPress,
}: {
  readonly item: PropertyDto;
  readonly onPress: () => void;
}) {
  const { width, margin } = useLayout();
  const inner = width - margin * 2 - 16;
  const price = money(item.mine ? item.valueMinor : askingOf(item), item.currency);
  const metres = t.property.area(item.area.toLocaleString('en-US'));
  const own = statusOf(item);
  return (
    <Press
      testID={`property-${item.publicNo}`}
      onPress={onPress}
      accessibilityLabel={[item.title, item.districtName, metres, price].join('، ')}
      style={styles.card}
    >
      <PropertyPicture
        type={item.type}
        cityId={item.cityId}
        width={inner}
        height={Math.min(190, inner * 0.44)}
        round={14}
      />
      <View style={styles.text}>
        <View style={styles.row}>
          <Txt w="bold" c="inkStrong" style={styles.grow} numberOfLines={1}>
            {item.title}
          </Txt>
          <Txt w="bold" c="inkStrong">
            {price}
          </Txt>
        </View>
        <Txt v="label" c="inkSoft">
          {[item.districtName, metres, item.typeName].join('، ')}
        </Txt>
        <Tags>
          {item.mine ? <Tag text={own.text} tone={own.tone} /> : null}
          {item.fairRentMinor === '0' ? null : (
            <Tag
              text={t.property.rentDay(
                money(item.rent?.rentMinor ?? item.fairRentMinor, item.currency),
              )}
              tone="mint"
            />
          )}
          {item.type === 'land' ? null : (
            <Tag text={`${t.property.uses.hq} ${factor(item.hqFactorPpm)}`} tone="gold" />
          )}
          {item.conditionPpm < 900_000 ? (
            <Tag
              text={`${t.property.condition} ${percent(item.conditionPpm)}`}
              tone={item.conditionPpm < 600_000 ? 'red' : 'gray'}
            />
          ) : null}
          {!item.mine && item.listing !== null ? (
            <Tag text={item.owner ?? t.property.listed} tone="gray" />
          ) : null}
        </Tags>
      </View>
    </Press>
  );
}

/** بحر أو نهر أو وادي حسب المدينة، وطرق رئيسية. خريطة مبسطة وليست خريطة حقيقية. */
const WATER: Readonly<Record<string, string>> = {
  riyadh: 'M0 60C16 66 18 78 12 100H6C10 80 8 70 0 66Z',
  jeddah: 'M0 0H20C14 12 18 24 12 36C18 52 30 60 28 74C36 86 34 94 40 100H0Z',
  dammam: 'M60 0H100V62C92 56 90 44 84 36C80 22 68 16 60 0Z',
  dubai: 'M0 0H86C74 12 66 14 56 24C40 28 26 32 14 46C8 54 4 60 0 64Z',
  london:
    'M0 66C18 58 26 72 40 66C54 60 60 64 70 58C80 52 86 62 100 56V62C88 68 80 58 72 64C62 70 54 66 42 72C28 78 16 66 0 72Z',
};
const ROADS = 'M-2 30L102 24M-2 52L102 58M-2 78L102 74M34 -2L30 102M60 -2L66 102M86 -2L82 102';

export function CityMap({
  cityId,
  items,
  district,
  onDistrict,
}: {
  readonly cityId: string;
  readonly items: readonly PropertyDto[];
  readonly district: string | null;
  readonly onDistrict: (id: string | null) => void;
}) {
  const { width, margin } = useLayout();
  const side = width - margin * 2;
  const height = Math.min(side * 0.98, 460);
  return (
    <View style={[styles.map, { width: side, height }]}>
      <Svg
        width={side}
        height={height}
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden
      >
        <Rect width={100} height={100} fill="#F2EEE4" />
        <Path d={ROADS} stroke="#FFFFFF" strokeWidth={1.6} fill="none" />
        <Path d={WATER[cityId] ?? ''} fill="#BFDDE3" />
      </Svg>
      {districtsIn(cityId).map((place) => {
        const here = items.filter((item) => item.districtId === place.id);
        const active = district === place.id;
        const count = counted(here.length, t.property.places);
        return (
          <View
            key={place.id}
            style={[
              styles.pin,
              // الخريطة شمالها فوق وشرقها يمين دائماً، فموضعها من اليسار في كل اللغات.
              { left: (place.x / 100) * side - PIN / 2, top: (place.y / 100) * height - 24 },
            ]}
          >
            <Press
              testID={`district-${place.id}`}
              accessibilityLabel={`${place.name}، ${count}`}
              accessibilityState={{ selected: active }}
              onPress={() => onDistrict(active ? null : place.id)}
              style={[styles.bubble, active && styles.active]}
            >
              <Txt v="caption" w="bold" center style={active ? styles.onActive : styles.name}>
                {place.name}
              </Txt>
              <Txt v="caption" center style={active ? styles.onActive : styles.count}>
                {here.length}
              </Txt>
            </Press>
          </View>
        );
      })}
    </View>
  );
}

const PIN = 104;
const styles = StyleSheet.create({
  card: {
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    padding: 7,
    justifyContent: 'flex-start',
  },
  text: { paddingHorizontal: 9, paddingTop: 10, paddingBottom: 7, gap: 5 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  grow: { flex: 1 },
  map: { borderRadius: 22, overflow: 'hidden', borderWidth: 1, borderColor: colors.line },
  pin: { position: 'absolute', width: PIN, alignItems: 'center' },
  bubble: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.fieldBorder,
    backgroundColor: colors.surface,
    alignItems: 'center',
  },
  active: { backgroundColor: colors.greenDeep, borderColor: colors.greenDeep },
  onActive: { color: colors.surface },
  name: { color: colors.inkStrong },
  count: { color: colors.inkSoft },
});
