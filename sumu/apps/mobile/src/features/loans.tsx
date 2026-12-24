import type { CreditDto, LoanDto } from '@sumu/contracts';
import { colors, type IconName } from '@sumu/ui';
import { View } from 'react-native';
import { money } from '../lib/format.ts';
import { t } from '../strings/index.ts';
import { Item } from '../ui/Item.tsx';
import { Progress } from '../ui/Progress.tsx';
import { Tag, Tags, type TagTone } from '../ui/Tag.tsx';
import { Txt } from '../ui/Txt.tsx';

export const LOAN_TOUCH = [
  'balance',
  'banking',
  'property',
  'garage',
  'company',
  'freelance',
] as const;

export const PRODUCT_ICON: Readonly<Record<LoanDto['product'], IconName>> = {
  personal: 'wallet',
  property: 'building',
  vehicle: 'car',
  project: 'briefcase',
};
export const LOAN_TONE: Readonly<Record<LoanDto['status'], TagTone>> = {
  active: 'mint',
  late: 'red',
  disputed: 'gold',
  defaulted: 'red',
  closed: 'gray',
  written_off: 'gray',
};

export function LoanItem({
  loan,
  onPress,
  last,
}: {
  readonly loan: LoanDto;
  readonly onPress: () => void;
  readonly last: boolean;
}) {
  const live = loan.closedAt === null;
  return (
    <Item
      testID={`loan-${loan.reference}`}
      icon={PRODUCT_ICON[loan.product]}
      tone={loan.status === 'late' || loan.status === 'defaulted' ? 'red' : live ? 'green' : 'gray'}
      title={loan.title}
      subtitle={`${loan.bank}، ${t.financing.progress(loan.daysPaid, loan.days)}`}
      minor={live ? loan.leftMinor : loan.totalMinor}
      currency={loan.currency}
      note={live ? t.financing.left : undefined}
      onPress={onPress}
      last={last}
    >
      {live ? <Progress value={loan.daysPaid / loan.days} label={loan.title} height={6} /> : null}
      <Tags>
        <Tag text={t.financing.status[loan.status]} tone={LOAN_TONE[loan.status]} />
        {live ? (
          <Tag
            text={`${t.financing.instalment} ${money(loan.instalmentMinor, loan.currency)}`}
            tone="gray"
          />
        ) : null}
      </Tags>
    </Item>
  );
}

const GRADE_COLOUR: Readonly<Record<CreditDto['grade'], string>> = {
  new: colors.inkFaint,
  troubled: colors.danger,
  weak: '#C2612C',
  fair: colors.gold,
  good: '#7F9A3A',
  very_good: colors.green,
  excellent: colors.greenDarker,
};

/** درجة السجل على مقياس بين حديه. اللون يساعد والاسم والرقم يكفون. */
export function CreditGauge({
  grade,
  score,
  min,
  max,
  onDark = false,
}: Pick<CreditDto, 'grade' | 'score' | 'min' | 'max'> & { readonly onDark?: boolean }) {
  return (
    <View style={{ gap: 6 }}>
      <View
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'baseline',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <Txt
          v="title"
          w="bold"
          testID="credit-grade"
          style={{ color: onDark ? colors.offWhite : colors.inkStrong }}
        >
          {t.credit.grades[grade]}
        </Txt>
        <Txt
          v="label"
          w="semibold"
          style={{ color: onDark ? 'rgba(253, 248, 242, 0.86)' : colors.inkSoft }}
        >
          {t.credit.outOf(score, max)}
        </Txt>
      </View>
      <Progress
        value={(score - min) / (max - min)}
        label={t.credit.title}
        color={onDark ? colors.goldBright : GRADE_COLOUR[grade]}
        {...(onDark ? { track: 'rgba(253, 248, 242, 0.2)' } : {})}
      />
    </View>
  );
}
