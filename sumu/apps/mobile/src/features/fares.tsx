import type { FaresDto } from '@sumu/contracts';
import { AIRLINE_POLICY, type CurrencyCode } from '@sumu/economy';
import { View } from 'react-native';
import { bps, money } from '../lib/format.ts';
import { t } from '../strings/index.ts';
import { Stepper } from '../ui/Stepper.tsx';
import { Txt } from '../ui/Txt.tsx';

type Cabin = 'economy' | 'business' | 'first';
export type FareLevels = Readonly<Record<Cabin, number>>;
const CABINS: readonly Cabin[] = ['economy', 'business', 'first'];
const STEP = 1_000;

/** السعر عند نسبة من السعر المتعارف. الحد الأدنى والأعلى من سياسة الخادم نفسها. */
export const faresAt = (levels: FareLevels, reference: FaresDto): FaresDto => {
  const at = (cabin: Cabin) => {
    const minor = (BigInt(reference[cabin]) * BigInt(levels[cabin])) / 10_000n;
    return (minor < 1n ? 1n : minor).toString();
  };
  return { economy: at('economy'), business: at('business'), first: at('first') };
};

export const levelsOf = (fares: FaresDto, reference: FaresDto): FareLevels => {
  const of = (cabin: Cabin) => {
    const base = Number(reference[cabin]);
    const level = base === 0 ? 10_000 : (Number(fares[cabin]) / base) * 10_000;
    return Math.round(level / STEP) * STEP;
  };
  return { economy: of('economy'), business: of('business'), first: of('first') };
};

export function FareSteppers({
  levels,
  reference,
  currency,
  seats,
  onChange,
}: {
  readonly levels: FareLevels;
  readonly reference: FaresDto;
  readonly currency: CurrencyCode;
  readonly seats: Readonly<Record<Cabin, number>>;
  readonly onChange: (levels: FareLevels) => void;
}) {
  return (
    <View style={{ gap: 10 }}>
      {CABINS.filter((cabin) => seats[cabin] > 0).map((cabin) => (
        <Stepper
          key={cabin}
          testID={`fare-${cabin}`}
          label={t.travel.cabins[cabin]}
          value={levels[cabin]}
          min={AIRLINE_POLICY.minFareBps}
          max={AIRLINE_POLICY.maxFareBps}
          step={STEP}
          onChange={(value) => onChange({ ...levels, [cabin]: value })}
          format={(value) =>
            t.airline.fareOf(
              bps(value),
              money(faresAt({ ...levels, [cabin]: value }, reference)[cabin], currency),
            )
          }
        />
      ))}
      <Txt v="label" c="inkSoft">
        {t.airline.fareHint}
      </Txt>
    </View>
  );
}
