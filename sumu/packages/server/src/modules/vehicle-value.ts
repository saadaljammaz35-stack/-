/** قيمة المركبة من سجلها، تقرأها الشركات والبنوك والمزادات بدون ما تعتمد على صفحة المركبات. */
import { cityOfVehicle, type VehicleModel, vehicleModel, vehicleValueMinor } from '@sumu/economy';
import type { Selectable } from 'kysely';
import type { DB } from '../db/schema.ts';
import { invariant } from '../errors.ts';

export type VehicleRow = Selectable<DB['vehicles']>;

export function modelOf(row: Pick<VehicleRow, 'model'>): VehicleModel {
  const item = vehicleModel(row.model);
  invariant(item !== undefined, `unknown vehicle model ${row.model}`);
  return item;
}

export const vehicleValue = (row: VehicleRow, now: Date): bigint =>
  vehicleValueMinor(
    {
      model: modelOf(row),
      cityId: cityOfVehicle(row.city_id),
      ageDays: Math.max(0, now.getTime() - row.made_at.getTime()) / 86_400_000,
      mileageKm: row.mileage_km,
      conditionPpm: row.condition_ppm,
    },
    now,
  );
