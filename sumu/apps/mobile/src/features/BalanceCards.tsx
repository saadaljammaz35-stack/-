import type { BankAccountDto, HomeDto } from '@sumu/contracts';
import { colors } from '@sumu/ui';
import type { ReactNode } from 'react';
import { Image, type ImageSourcePropType, StyleSheet, View } from 'react-native';
import { t } from '../strings/index.ts';
import { useLooks } from '../lib/looks.ts';
import { cardArt, cardLooks } from '../theme/art.ts';
import { Icon } from '../ui/Icon.tsx';
import { useLayout } from '../ui/layout.ts';
import { Money } from '../ui/Money.tsx';
import { Press } from '../ui/Press.tsx';
import { Txt } from '../ui/Txt.tsx';

const ON_CARD = colors.offWhite;
const CARD_SOFT = 'rgba(253, 248, 242, 0.86)';
/** البطاقة تصغر مع الشاشة، والنص الصغير يوقف عند هذا الحد ليبقى مقروءاً. */
const SMALLEST = 12.5;

/** «4826 ••••»: الأرقام يميناً والنقاط يساراً كما في الصورة 04. */
export const maskedNo = (last4: string) => `${last4} ••••`;

export function accountTypeName(account: Pick<BankAccountDto, 'type'>): string {
  return account.type === 'savings' ? t.bank.savings : t.bank.current;
}

function Surface({
  source,
  width,
  height,
  round,
  children,
}: {
  readonly source: ImageSourcePropType;
  readonly width: number;
  readonly height: number;
  readonly round: number;
  readonly children: ReactNode;
}) {
  return (
    <View
      style={{ width, height, borderRadius: round, overflow: 'hidden', backgroundColor: '#013C31' }}
    >
      <Image
        source={source}
        resizeMode="cover"
        accessible={false}
        style={{ position: 'absolute', width, height, borderRadius: round }}
      />
      {children}
    </View>
  );
}

function EyeButton({
  hidden,
  onPress,
  size,
}: {
  readonly hidden: boolean;
  readonly onPress: () => void;
  readonly size: number;
}) {
  return (
    <Press
      testID="toggle-balance"
      onPress={onPress}
      accessibilityLabel={hidden ? t.home.show : t.home.hide}
      accessibilityState={{ checked: hidden }}
      hitSlop={6}
      style={styles.eye}
    >
      <Icon name={hidden ? 'eyeOff' : 'eye'} size={size} color={ON_CARD} weight={1.7} />
    </Press>
  );
}

/** بطاقة الحساب في بنك سمو (الصورة 04): نسبة 1.70، والمعلومات يميناً والرسم يساراً. */
export function BankCard({
  account,
  hidden,
  onToggle,
  onChoose,
  width,
}: {
  readonly account: BankAccountDto;
  readonly hidden: boolean;
  readonly onToggle: () => void;
  readonly onChoose?: () => void;
  readonly width: number;
}) {
  const s = width / 395;
  const { card } = useLooks();
  const art = (card === null ? undefined : cardLooks[card]) ?? cardArt;
  return (
    <Surface source={art.bank} width={width} height={width / 1.7} round={22 * Math.min(1.2, s)}>
      <View
        style={[
          styles.fill,
          { paddingHorizontal: 21 * s, paddingTop: 13 * s, paddingBottom: 19 * s },
        ]}
      >
        <View style={[styles.top, { marginStart: -9 }]}>
          <EyeButton hidden={hidden} onPress={onToggle} size={27 * s} />
          <Txt
            w="semibold"
            allowFontScaling={false}
            style={{ fontSize: 16.5 * s, lineHeight: 26 * s, color: ON_CARD }}
          >
            {t.bank.balance}
          </Txt>
        </View>
        <View style={{ marginTop: 11 * s }}>
          <Money
            testID="bank-balance"
            minor={account.availableMinor}
            currency={account.currency}
            hidden={hidden}
            size={33.5 * s}
            currencySize={17 * s}
            fixed
            room={196 * s}
            gap={8 * s}
            color={ON_CARD}
            spokenLabel={t.bank.balance}
          />
        </View>
        <View style={styles.grow} />
        <Press
          onPress={onChoose}
          disabled={onChoose === undefined}
          accessibilityLabel={`${account.name}، ${t.bank.accountEnding(account.last4)}`}
          accessibilityHint={onChoose === undefined ? undefined : t.bank.chooseAccount}
          style={styles.account}
        >
          <View style={styles.top}>
            <Txt
              w="semibold"
              allowFontScaling={false}
              style={{ fontSize: 17 * s, lineHeight: 27 * s, color: ON_CARD }}
            >
              {accountTypeName(account)}
            </Txt>
            {onChoose === undefined ? null : (
              <Icon name="down" size={17 * s} color={ON_CARD} weight={2.2} />
            )}
          </View>
          <Txt
            w="medium"
            allowFontScaling={false}
            style={{ fontSize: 16.5 * s, lineHeight: 26 * s, color: CARD_SOFT }}
          >
            {maskedNo(account.last4)}
          </Txt>
        </Press>
      </View>
    </Surface>
  );
}

/** بطاقة الرئيسية (الصورة 03): الرصيد واليوم والوظيفة، وأفق المدينة يساراً. */
export function HomeCard({
  home,
  hidden,
  onToggle,
  onOpen,
  onFindJob,
  width,
}: {
  readonly home: HomeDto;
  readonly hidden: boolean;
  readonly onToggle: () => void;
  readonly onOpen: () => void;
  readonly onFindJob: () => void;
  readonly width: number;
}) {
  const s = width / 372;
  const { card } = useLooks();
  const small = Math.max(SMALLEST, 14.5 * s);
  const line = { fontSize: small, lineHeight: small * 1.6, color: ON_CARD };
  const bottom = 12 * s;
  return (
    <Surface
      source={((card === null ? undefined : cardLooks[card]) ?? cardArt).home}
      width={width}
      height={Math.max(120, 140 * s)}
      round={24 * Math.min(1.2, s)}
    >
      <Press
        testID="home-balance-card"
        onPress={onOpen}
        dim={0.92}
        accessibilityLabel={t.bank.title}
        style={styles.fill}
      >
        <View style={styles.fill} />
      </Press>
      <View
        pointerEvents="box-none"
        style={[
          StyleSheet.absoluteFill,
          { paddingHorizontal: 22 * s, paddingTop: 9 * s, paddingBottom: bottom },
        ]}
      >
        <View style={styles.top} pointerEvents="box-none">
          <Txt w="medium" allowFontScaling={false} pointerEvents="none" style={line}>
            {t.home.balance}
          </Txt>
          <EyeButton hidden={hidden} onPress={onToggle} size={22 * s} />
        </View>
        <View pointerEvents="none" style={{ marginTop: -5 * s }}>
          <Money
            testID="home-balance"
            minor={home.account.availableMinor}
            currency={home.account.currency}
            decimals="auto"
            hidden={hidden}
            size={34 * s}
            currencySize={17 * s}
            fixed
            room={190 * s}
            gap={8 * s}
            color={ON_CARD}
            spokenLabel={t.home.balance}
          />
        </View>
        <View style={styles.grow} pointerEvents="none" />
        <View style={[styles.meta, { alignItems: 'flex-end' }]} pointerEvents="box-none">
          <Txt w="medium" allowFontScaling={false} pointerEvents="none" style={line}>
            {t.home.day(home.world.day)}
          </Txt>
          <Txt w="bold" allowFontScaling={false} pointerEvents="none" style={line}>
            •
          </Txt>
          {home.job === null ? (
            <Press
              testID="find-job"
              onPress={onFindJob}
              style={[
                styles.metaLink,
                // النص مكانه مع بقية السطر، ومساحة اللمس كاملة وتنتهي عند حافة البطاقة.
                {
                  paddingBottom: bottom,
                  marginBottom: -bottom,
                  marginTop: small * 1.6 + bottom - 44,
                },
              ]}
            >
              <Txt w="semibold" allowFontScaling={false} style={[line, styles.underline]}>
                {t.home.lookingForJob}
              </Txt>
            </Press>
          ) : (
            <Txt w="bold" allowFontScaling={false} pointerEvents="none" style={line}>
              {home.job.title}
            </Txt>
          )}
        </View>
      </View>
    </Surface>
  );
}

/** شريط الحساب المصدر في التحويل (الصورة 05). بلا عين، والضغط يبدّل الحساب عند تعدد الحسابات. */
export function SourceStrip({
  account,
  hidden,
  onChoose,
  width,
}: {
  readonly account: BankAccountDto;
  readonly hidden: boolean;
  readonly onChoose?: () => void;
  readonly width: number;
}) {
  const s = width / 393;
  const small = (size: number) => {
    const fontSize = Math.max(SMALLEST, size * s);
    return { fontSize, lineHeight: fontSize * 1.55 };
  };
  return (
    <Surface source={cardArt.transfer} width={width} height={125 * s} round={18 * Math.min(1.2, s)}>
      <Press
        testID="transfer-source"
        disabled={onChoose === undefined}
        onPress={onChoose}
        dim={0.92}
        accessibilityLabel={`${t.transfer.from}، ${accountTypeName(account)}، ${t.bank.accountEnding(account.last4)}`}
        style={styles.fill}
      >
        <View style={[styles.fill, { paddingHorizontal: 21 * s, paddingVertical: 12 * s }]}>
          <Txt w="medium" allowFontScaling={false} style={[small(15), { color: ON_CARD }]}>
            {t.bank.balance}
          </Txt>
          <Money
            minor={account.availableMinor}
            currency={account.currency}
            hidden={hidden}
            size={30 * s}
            currencySize={17 * s}
            fixed
            room={190 * s}
            gap={8 * s}
            color={ON_CARD}
          />
          <View style={styles.grow} />
          <View style={[styles.meta, { gap: 14 * s }]}>
            <Txt w="medium" allowFontScaling={false} style={[small(15.5), { color: CARD_SOFT }]}>
              {maskedNo(account.last4)}
            </Txt>
            <Txt w="medium" allowFontScaling={false} style={[small(13), { color: ON_CARD }]}>
              {accountTypeName(account)}
            </Txt>
            {onChoose === undefined ? null : (
              <Icon name="down" size={16 * s} color={ON_CARD} weight={2.2} />
            )}
          </View>
        </View>
      </Press>
    </Surface>
  );
}

export function useCardWidth(margin = 10): number {
  const { width } = useLayout();
  return width - margin * 2;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  grow: { flex: 1 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  eye: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  account: { alignSelf: 'flex-start', alignItems: 'flex-start', minHeight: 44 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  metaLink: { minHeight: 44, justifyContent: 'flex-end' },
  underline: { textDecorationLine: 'underline' },
});
