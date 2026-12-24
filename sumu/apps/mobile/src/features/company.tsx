import type {
  BranchDetailsDto,
  CompanyCardDto,
  CompanyDetailsDto,
  MyCompanyDto,
} from '@sumu/contracts';
import {
  type CurrencyCode,
  isSectorId,
  SECTORS,
  type SectorDef,
  type SectorId,
} from '@sumu/economy';
import { colors, type IconName, space } from '@sumu/ui';
import { StyleSheet, View } from 'react-native';
import { counted, money, percent } from '../lib/format.ts';
import { t } from '../strings/index.ts';
import { Money } from '../ui/Money.tsx';
import { Press } from '../ui/Press.tsx';
import { Card, Detail } from '../ui/Rows.tsx';
import { Tag, type TagTone } from '../ui/Tag.tsx';
import { Txt } from '../ui/Txt.tsx';
import { COMPANY_COLOURS, COMPANY_LOGOS, CompanyLogo } from './pictures.tsx';

export const COMPANY_TOUCH = [
  'balance',
  'company',
  'market',
  'property',
  'career',
  'freelance',
] as const;

export const SECTOR_ICON: Readonly<Record<SectorId, IconName>> = {
  food: 'store',
  trade: 'box',
  industry: 'factory',
  tech: 'laptop',
  transport: 'truck',
  real_estate: 'building',
  media: 'megaphone',
  sports: 'ball',
  health: 'crossMedical',
  education: 'book',
  energy: 'bolt',
  agriculture: 'leaf',
  telecom: 'antenna',
  tourism: 'bed',
  finance: 'coins',
};

export const sectorOf = (id: string): SectorDef | undefined =>
  isSectorId(id) ? SECTORS[id] : undefined;

const TONE: Readonly<Record<CompanyCardDto['status'], TagTone>> = {
  draft: 'gold',
  active: 'mint',
  restructuring: 'red',
  bankrupt: 'red',
  closed: 'gray',
  merged: 'gray',
};

export const CompanyStatus = ({ status }: { readonly status: CompanyCardDto['status'] }) => (
  <Tag text={t.company.status[status]} tone={TONE[status]} />
);

/** بطاقة منشأة في «منشآتي»: خزينتها وربح يومها وأهم شيء يحتاج تصرف. */
export function CompanyRow({
  company,
  onPress,
}: {
  readonly company: MyCompanyDto;
  readonly onPress: () => void;
}) {
  const { currency } = company;
  const profit = BigInt(company.todayProfitMinor);
  return (
    <Press
      testID={`company-${company.publicNo}`}
      onPress={onPress}
      accessibilityLabel={[
        company.name,
        company.sectorName,
        `${t.company.cash} ${money(company.cashMinor, currency)}`,
        company.alert,
      ]
        .filter((part) => part !== null)
        .join('، ')}
      style={styles.card}
    >
      <View style={styles.head}>
        <CompanyLogo logo={company.logo} colour={company.colour} size={52} />
        <View style={styles.grow}>
          <Txt w="bold" c="inkStrong" numberOfLines={1}>
            {company.name}
          </Txt>
          <Txt v="label" c="inkSoft">
            {[
              company.sectorName,
              company.cityName,
              counted(company.branches, t.company.branchCount),
            ].join('، ')}
          </Txt>
        </View>
        <CompanyStatus status={company.status} />
      </View>
      <View style={styles.numbers}>
        <View style={styles.number}>
          <Txt v="caption" c="inkSoft">
            {t.company.cash}
          </Txt>
          <Txt w="bold" c="inkStrong">
            {money(company.cashMinor, currency)}
          </Txt>
        </View>
        <View style={styles.number}>
          <Txt v="caption" c="inkSoft">
            {t.company.today}
          </Txt>
          <Txt w="bold" c={profit < 0n ? 'danger' : profit > 0n ? 'positive' : 'inkStrong'}>
            {money(company.todayProfitMinor, currency)}
          </Txt>
        </View>
        <View style={styles.number}>
          <Txt v="caption" c="inkSoft">
            {t.company.roles[company.role]}
          </Txt>
          <Txt w="bold" c="inkStrong">
            {percent(company.sharePpm, 1)}
          </Txt>
        </View>
      </View>
      {company.alert === null ? null : (
        <View style={styles.alert}>
          <Txt v="label" w="semibold" style={styles.alertText}>
            {company.alert}
          </Txt>
        </View>
      )}
    </Press>
  );
}

type Pnl = CompanyDetailsDto['today'];

/** قائمة دخل قصيرة: من المبيعات إلى الصافي، والبنود الصفرية ما تظهر. */
export function PnlCard({ pnl, currency }: { readonly pnl: Pnl; readonly currency: CurrencyCode }) {
  const minus = (minor: string) => (BigInt(minor) < 0n ? (-BigInt(minor)).toString() : minor);
  const show = (minor: string) => money(minor, currency);
  const lines = (
    [
      [t.company.pnl.cogs, pnl.cogsMinor],
      [t.company.pnl.wages, pnl.wagesMinor],
      [t.company.pnl.rent, pnl.rentMinor],
      [t.company.pnl.utilities, pnl.utilitiesMinor],
      [t.company.pnl.other, pnl.otherMinor],
    ] as const
  ).filter(([, minor]) => minor !== '0');
  return (
    <Card>
      <Detail label={t.company.pnl.sales} value={show(pnl.salesMinor)} strong />
      {lines.map(([label, minor]) => (
        <Detail key={label} label={label} value={show(minus(minor))} />
      ))}
      <Detail label={t.company.pnl.units} value={pnl.units.toLocaleString('en-US')} />
      <Detail testID="pnl-net" label={t.company.pnl.net} value={show(pnl.netMinor)} strong last />
    </Card>
  );
}

type ForecastShape = NonNullable<BranchDetailsDto['upgrade']>['now'];

/** توقع فرع قبل الدفع: المبيعات والمصاريف والربح، وأثر البيع الضعيف. */
export function ForecastCard({
  forecast,
  currency,
}: {
  readonly forecast: ForecastShape;
  readonly currency: CurrencyCode;
}) {
  const show = (minor: string) => money(minor, currency);
  return (
    <View style={styles.block}>
      <Card tone="mint">
        <Detail label={t.branch.revenue} value={show(forecast.revenueMinor)} />
        <Detail label={t.branch.costs} value={show(forecast.costOfSalesMinor)} />
        <Detail label={`${t.branch.wages} (${forecast.staff})`} value={show(forecast.wagesMinor)} />
        <Detail label={t.branch.rent} value={show(forecast.rentMinor)} />
        <Detail label={t.branch.utilities} value={show(forecast.utilitiesMinor)} />
        <Detail
          testID="forecast-profit"
          label={t.branch.profit}
          value={show(forecast.profitMinor)}
          strong
          last
        />
      </Card>
      <Card>
        <Detail label={t.branch.weak} value={show(forecast.weakMinor)} />
        <Detail label={t.branch.breakEven} value={show(forecast.breakEvenMinor)} />
        <Detail label={t.branch.setup} value={show(forecast.setupMinor)} />
        <Detail
          label={t.branch.payback}
          value={
            forecast.paybackDays === null
              ? t.branch.never
              : counted(Math.max(1, Math.ceil(forecast.paybackDays)), {
                  one: 'يوم',
                  two: 'يومين',
                  few: 'أيام',
                  many: 'يوم',
                })
          }
          last
        />
      </Card>
      {forecast.neighbours === 0 ? null : (
        <Txt v="label" c="inkSoft">
          {t.branch.neighbours(counted(forecast.neighbours, t.company.branchCount))}
        </Txt>
      )}
      {forecast.managementPpm >= 1_000_000 ? null : (
        <Txt v="label" style={{ color: colors.warning }}>
          {t.branch.managementAfter(percent(forecast.managementPpm))}
        </Txt>
      )}
    </View>
  );
}

/** الرقم الكبير على البطاقة الخضراء. */
export const HeroMoney = ({
  minor,
  currency,
  label,
  testID,
}: {
  readonly minor: string;
  readonly currency: CurrencyCode;
  readonly label: string;
  readonly testID?: string;
}) => (
  <Money
    {...(testID === undefined ? {} : { testID })}
    minor={minor}
    currency={currency}
    decimals="auto"
    size={32}
    currencySize={16}
    color={colors.offWhite}
    spokenLabel={label}
  />
);

export function LogoPicker({
  logo,
  colour,
  onLogo,
  onColour,
}: {
  readonly logo: string;
  readonly colour: string;
  readonly onLogo: (logo: string) => void;
  readonly onColour: (colour: string) => void;
}) {
  return (
    <>
      <Txt v="label" w="semibold">
        {t.company.logo}
      </Txt>
      <View style={styles.logos} accessibilityRole="radiogroup" accessibilityLabel={t.company.logo}>
        {COMPANY_LOGOS.map((id, index) => (
          <Press
            key={id}
            testID={`logo-${id}`}
            accessibilityRole="radio"
            accessibilityState={{ checked: id === logo, selected: id === logo }}
            accessibilityLabel={`${t.company.logo} ${index + 1}`}
            onPress={() => onLogo(id)}
            style={[styles.logo, id === logo && styles.picked]}
          >
            <CompanyLogo logo={id} colour={colour} size={42} />
          </Press>
        ))}
      </View>
      <Txt v="label" w="semibold">
        {t.company.colour}
      </Txt>
      <View
        style={styles.logos}
        accessibilityRole="radiogroup"
        accessibilityLabel={t.company.colour}
      >
        {COMPANY_COLOURS.map((value, index) => (
          <Press
            key={value}
            accessibilityRole="radio"
            accessibilityState={{ checked: value === colour, selected: value === colour }}
            accessibilityLabel={`${t.company.colour} ${index + 1}`}
            onPress={() => onColour(value)}
            style={[styles.logo, value === colour && styles.picked]}
          >
            <View style={[styles.colour, { backgroundColor: value }]} />
          </Press>
        ))}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    padding: 14,
    gap: 12,
    justifyContent: 'flex-start',
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  grow: { flex: 1 },
  numbers: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  number: { flexGrow: 1, minWidth: 90, gap: 1 },
  alert: {
    borderRadius: 12,
    backgroundColor: colors.warningSoft,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  alertText: { color: colors.warning },
  block: { gap: space.md },
  logos: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  logo: {
    padding: 5,
    borderRadius: 19,
    borderWidth: 2,
    borderColor: 'transparent',
    alignItems: 'center',
  },
  picked: { borderColor: colors.greenDeep },
  colour: { width: 42, height: 42, borderRadius: 13 },
});
