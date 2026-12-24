import type { worldRoutes } from '@sumu/contracts';
import type { Deps } from '../deps.ts';
import * as fx from '../modules/exchange-desk.ts';
import * as civic from '../modules/government.ts';
import * as perks from '../modules/perks.ts';
import * as travel from '../modules/travel.ts';
import * as vehicles from '../modules/vehicles.ts';
import type { Handlers } from './handlers.ts';

const ok = { ok: true } as const;

export const worldHandlers = (deps: Deps): Pick<Handlers, keyof typeof worldRoutes> => ({
  fxRates: () => fx.fxRates(deps),
  quoteFx: ({ body }, { actor }) => fx.quoteFx(deps, actor, body),
  confirmFx: ({ params }, { actor, key }) => fx.confirmFx(deps, actor, key, params.id),

  travel: (_input, { actor }) => travel.travel(deps, actor),
  travelOptions: ({ params }, { actor }) => travel.travelOptions(deps, actor, params.id),
  bookTrip: ({ body }, { actor, key }) => travel.bookTrip(deps, actor, key, body),
  trip: async ({ params }, { actor }) => {
    await travel.landDue(deps, actor);
    return travel.trip(deps, actor, params.id);
  },
  cancelTrip: ({ params }, { actor, key }) => travel.cancelTrip(deps, actor, key, params.id),

  vehicleMarket: (_input, { actor }) => vehicles.vehicleMarket(deps, actor),
  garage: (_input, { actor }) => vehicles.garage(deps, actor),
  vehicle: ({ params }, { actor }) => vehicles.vehicleDetails(deps, actor, params.id),
  buyVehicle: ({ body }, { actor, key }) => vehicles.buyVehicle(deps, actor, key, body),
  sellVehicle: ({ params, body }, { actor, key }) =>
    vehicles.sellVehicle(deps, actor, key, params.id, body.priceMinor),
  repairVehicle: ({ params, body }, { actor, key }) =>
    vehicles.repairVehicle(deps, actor, key, params.id, body.priceMinor),
  insureVehicle: ({ params, body }, { actor, key }) =>
    vehicles.insureVehicle(deps, actor, key, params.id, body.priceMinor),
  rentVehicle: ({ params, body }, { actor }) =>
    vehicles.rentVehicle(deps, actor, params.id, body.on),
  moveVehicle: ({ params, body }, { actor, key }) =>
    vehicles.moveVehicle(deps, actor, key, params.id, body),
  inspectVehicle: ({ params }, { actor, key }) =>
    vehicles.inspectVehicle(deps, actor, key, params.id),

  government: (_input, { actor }) => civic.government(deps, actor),
  requestService: ({ body }, { actor, key }) => civic.requestService(deps, actor, key, body),
  submitRequest: ({ params }, { actor, key }) => civic.submitRequest(deps, actor, key, params.id),
  cancelRequest: async ({ params }, { actor }) => {
    await civic.cancelRequest(deps, actor, params.id);
    return ok;
  },
  appealRequest: ({ params, body }, { actor }) =>
    civic.appealRequest(deps, actor, params.id, body.note),
  payFine: ({ params }, { actor, key }) => civic.payFine(deps, actor, key, params.id),
  disputeFine: async ({ params, body }, { actor }) => {
    await civic.disputeFine(deps, actor, params.id, body.note);
    return ok;
  },

  perks: (_input, { actor }) => perks.perks(deps, actor),
  buyPerk: ({ body }, { actor, key }) => perks.buyPerk(deps, actor, key, body),
});
