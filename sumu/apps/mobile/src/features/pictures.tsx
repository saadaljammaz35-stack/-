import { colors, type IconName, icons } from '@sumu/ui';
import { Image, StyleSheet, View } from 'react-native';
import { cityPictures, goodPictures, propertyPictures } from '../theme/art.ts';
import { ltr } from '../lib/format.ts';
import { Icon } from '../ui/Icon.tsx';
import { Tag } from '../ui/Tag.tsx';

/** لون بلاطة كل صنف. الرسم نفسه بلا خلفية. */
const TILE: Readonly<Record<string, string>> = {
  food: '#FBF0DC',
  fashion: '#F5E8EE',
  electronics: '#E7EEF8',
  home: '#EFEAE0',
  luxury: '#F7EFD9',
  materials: '#ECEFEA',
  supplies: '#E6F1F1',
};

/** صورة السلعة على بلاطة صنفها. زخرفة، والاسم مكتوب بجنبها. */
export function GoodPicture({
  id,
  category,
  size = 56,
  wide = false,
}: {
  readonly id: string | null;
  readonly category?: string | undefined;
  readonly size?: number;
  /** البلاطة تملأ عرض البطاقة والصورة في وسطها. */
  readonly wide?: boolean;
}) {
  const source = id === null ? undefined : goodPictures[id];
  return (
    <View
      aria-hidden
      style={[
        styles.tile,
        {
          width: wide ? '100%' : size,
          height: size,
          borderRadius: Math.min(18, size * 0.28),
          backgroundColor: TILE[category ?? ''] ?? colors.mintPill,
        },
      ]}
    >
      {source === undefined ? (
        <Icon name="box" size={size * 0.5} color={colors.greenDarker} />
      ) : (
        <Image
          source={source}
          style={{ width: size * 0.86, height: size * 0.86 }}
          resizeMode="contain"
          accessible={false}
          fadeDuration={0}
        />
      )}
    </View>
  );
}

const SKY: Readonly<Record<string, string>> = {
  riyadh: '#F8EEDC',
  jeddah: '#E1F1F4',
  dammam: '#E3EEF7',
  dubai: '#FBEBDD',
  london: '#E9EDF0',
};

/** المبنى وخلفه أفق مدينته. */
export function PropertyPicture({
  type,
  cityId,
  width,
  height = width * 0.62,
  round = 18,
}: {
  readonly type: string;
  readonly cityId: string;
  readonly width: number;
  readonly height?: number;
  readonly round?: number;
}) {
  const art = Math.min(width, height / 0.62);
  return (
    <View
      aria-hidden
      style={[
        styles.scene,
        { width, height, borderRadius: round, backgroundColor: SKY[cityId] ?? '#F1F1EC' },
      ]}
    >
      <Image
        source={cityPictures[cityId]}
        style={[styles.back, { width, height: width / 3, bottom: height * 0.09 }]}
        resizeMode="stretch"
        accessible={false}
        fadeDuration={0}
      />
      <View style={[styles.ground, { height: height * 0.098 }]} />
      <Image
        source={propertyPictures[type]}
        style={{ width: art, height: art * 0.62 }}
        resizeMode="contain"
        accessible={false}
        fadeDuration={0}
      />
    </View>
  );
}

/** شعارات الشركات: رموز اللعبة نفسها على لون يختاره المؤسس. */
export const COMPANY_LOGOS = [
  'store',
  'building',
  'factory',
  'leaf',
  'truck',
  'laptop',
  'antenna',
  'bed',
  'book',
  'crossMedical',
  'plane',
  'megaphone',
  'wrench',
  'coins',
  'gem',
  'crown',
  'star',
  'bolt',
  'globe',
  'layers',
] as const satisfies readonly IconName[];
export const COMPANY_COLOURS = [
  '#075247',
  '#1D4F80',
  '#8D3147',
  '#8A5A0E',
  '#5434B4',
  '#0F6B8C',
  '#3D6B2E',
  '#2B3A3A',
] as const;

export function CompanyLogo({
  logo,
  colour,
  size = 48,
}: {
  readonly logo: string;
  readonly colour: string;
  readonly size?: number;
}) {
  return (
    <View
      aria-hidden
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.3,
        backgroundColor: colour,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon
        name={logo in icons ? (logo as IconName) : 'building'}
        size={size * 0.56}
        color="#FDF8F2"
        weight={1.8}
      />
    </View>
  );
}

export const changeText = (bps: number): string =>
  ltr(`${bps > 0 ? '+' : bps < 0 ? '−' : ''}${Math.abs(bps / 100).toFixed(1)}%`);

/** تغيّر السعر بسهم ولون ونص، فاللون ما هو وحده الدليل. */
export function Change({ bps }: { readonly bps: number }) {
  if (bps === 0) return <Tag text={changeText(0)} tone="gray" />;
  return (
    <Tag text={changeText(bps)} tone={bps > 0 ? 'mint' : 'red'} icon={bps > 0 ? 'up' : 'down'} />
  );
}

const styles = StyleSheet.create({
  tile: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  scene: { overflow: 'hidden', alignItems: 'center', justifyContent: 'flex-end' },
  back: { position: 'absolute', start: 0 },
  ground: { position: 'absolute', bottom: 0, start: 0, end: 0, backgroundColor: '#D9BC8C' },
});
