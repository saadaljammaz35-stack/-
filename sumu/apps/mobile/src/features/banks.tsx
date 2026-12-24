import type { BankDto } from '@sumu/contracts';
import { colors, type IconName } from '@sumu/ui';
import { View } from 'react-native';
import { bps, days, money, percent } from '../lib/format.ts';
import { t } from '../strings/index.ts';
import { Icon } from '../ui/Icon.tsx';
import { Detail } from '../ui/Rows.tsx';

export const BANK_COLOUR: Readonly<Record<BankDto['colour'], string>> = {
  green: '#075247',
  navy: '#1D3F6B',
  gold: '#8A5A0E',
  maroon: '#7A2A3E',
  slate: '#3C4A50',
  teal: '#0F6B74',
};
const EMBLEM: Readonly<Record<BankDto['emblem'], IconName>> = {
  palm: 'leaf',
  falcon: 'bolt',
  dune: 'layers',
  star: 'star',
  wave: 'globe',
  gate: 'bank',
};
export const emblemIcon = (emblem: BankDto['emblem']): IconName => EMBLEM[emblem];

export function BankLogo({
  bank,
  size = 48,
}: {
  readonly bank: Pick<BankDto, 'colour' | 'emblem'>;
  readonly size?: number;
}) {
  return (
    <View
      aria-hidden
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.3,
        backgroundColor: BANK_COLOUR[bank.colour],
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name={EMBLEM[bank.emblem]} size={size * 0.56} color={colors.offWhite} weight={1.8} />
    </View>
  );
}

export function transferPrice(terms: BankDto['terms']): string {
  const flat = terms.transferFlatMinor === '0' ? null : money(terms.transferFlatMinor, 'SAR');
  const share = terms.transferBps === 0 ? null : bps(terms.transferBps);
  if (flat !== null && share !== null) return t.banks.transferBoth(flat, share);
  return flat ?? share ?? t.banks.transferFree;
}

/** أسعار البنك المعلنة: التحويل والبطاقة والتمويل والودائع. */
export const BankPrices = ({ bank }: { readonly bank: BankDto }) => (
  <>
    <Detail label={t.banks.transfer} value={transferPrice(bank.terms)} />
    <Detail label={t.banks.card} value={t.banks.ofBase(bps(bank.terms.cardFeeBps))} />
    <Detail
      label={t.banks.margin}
      value={t.banks.perDay(percent(bank.terms.loanMarginPpm, 2))}
      last={bank.deposits.length === 0}
    />
    {bank.deposits.map((offer, index) => (
      <Detail
        key={offer.id}
        label={offer.name}
        value={t.banks.depositLine(days(offer.days), bps(offer.profitBps))}
        last={index === bank.deposits.length - 1}
      />
    ))}
  </>
);
