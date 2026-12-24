import type { VehicleDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { Image, StyleSheet, View } from 'react-native';
import { money, percent } from '../lib/format.ts';
import { t } from '../strings/index.ts';
import { vehiclePictures } from '../theme/art.ts';
import { Icon } from '../ui/Icon.tsx';
import { Press } from '../ui/Press.tsx';
import { Tag, Tags, type TagTone } from '../ui/Tag.tsx';
import { Txt } from '../ui/Txt.tsx';

export const GARAGE_TOUCH = ['balance', 'garage', 'travel', 'market', 'auction'] as const;

const FLOOR: Readonly<Record<string, string>> = {
  common: '#EEF2F0',
  rare: '#FAEFD9',
  limited: '#EFE7F7',
};
export const RARITY_TONE: Readonly<Record<string, TagTone>> = {
  common: 'gray',
  rare: 'gold',
  limited: 'gold',
};

/** صورة المركبة على أرضية ندرتها. زخرفة، والاسم مكتوب بجنبها. */
export function VehiclePicture({
  image,
  rarity,
  width,
  height = typeof width === 'number' ? width * 0.5 : 96,
}: {
  readonly image: string;
  readonly rarity: string;
  readonly width: number | '100%';
  readonly height?: number;
}) {
  return (
    <View
      aria-hidden
      style={[styles.floor, { width, height, backgroundColor: FLOOR[rarity] ?? colors.mintPill }]}
    >
      {vehiclePictures[image] === undefined ? (
        <Icon name="car" size={height * 0.4} color={colors.greenDarker} />
      ) : (
        <Image
          source={vehiclePictures[image]}
          style={{ width: '86%', height: height * 0.9 }}
          resizeMode="contain"
          accessible={false}
          fadeDuration={0}
        />
      )}
    </View>
  );
}

const USE_TONE: Readonly<Record<VehicleDto['use'], TagTone>> = {
  idle: 'gray',
  rented: 'mint',
  transit: 'gold',
  trip: 'gold',
  fleet: 'mint',
};

export function VehicleCard({
  item,
  width,
  onPress,
}: {
  readonly item: VehicleDto;
  readonly width: number;
  readonly onPress: () => void;
}) {
  const value = money(item.valueMinor, item.currency);
  return (
    <Press
      testID={`vehicle-${item.plate.replaceAll(' ', '')}`}
      onPress={onPress}
      accessibilityLabel={[item.name, item.kindName, value].join('، ')}
      style={styles.card}
    >
      <VehiclePicture
        image={item.image}
        rarity={item.rarity}
        width={width - 16}
        height={Math.min(170, width * 0.4)}
      />
      <View style={styles.text}>
        <View style={styles.row}>
          <Txt w="bold" c="inkStrong" style={styles.grow}>
            {item.name}
          </Txt>
          <Txt w="bold" c="inkStrong">
            {value}
          </Txt>
        </View>
        <Txt v="label" c="inkSoft">
          {[item.city.name, item.colour, item.plate].join('، ')}
        </Txt>
        <Tags>
          <Tag text={t.garage.uses[item.use]} tone={USE_TONE[item.use]} />
          {item.use === 'rented' ? (
            <Tag text={t.garage.rentOn(money(item.rentMinor, item.currency))} />
          ) : null}
          {item.conditionPpm === null ? null : (
            <Tag
              text={`${t.garage.condition} ${percent(item.conditionPpm)}`}
              tone={item.conditionPpm < 600_000 ? 'red' : 'gray'}
            />
          )}
          {item.insuredUntil === null ? <Tag text={t.garage.notInsured} tone="gray" /> : null}
        </Tags>
      </View>
    </Press>
  );
}

const styles = StyleSheet.create({
  floor: { borderRadius: 15, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  card: {
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    padding: 7,
    gap: 9,
  },
  text: { gap: 6, paddingHorizontal: 7, paddingBottom: 7 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  grow: { flexGrow: 1 },
});
