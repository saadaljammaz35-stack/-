import type { adminStoreRoutes, storeRoutes } from '@sumu/contracts';
import type { Deps } from '../deps.ts';
import { adminStore } from '../modules/admin-store.ts';
import { gems } from '../modules/gems.ts';
import * as goals from '../modules/goals.ts';
import * as referrals from '../modules/referrals.ts';
import * as store from '../modules/store.ts';
import type { Handlers } from './handlers.ts';

export const storeHandlers = (
  deps: Deps,
): Pick<Handlers, keyof typeof storeRoutes | keyof typeof adminStoreRoutes> => ({
  store: (_input, { actor }) => store.store(deps, actor),
  buyItem: ({ params, body }, { actor, key }) =>
    store.buyItem(deps, actor, key, params.id, body.gems),
  refundItem: ({ params }, { actor, key }) => store.refundItem(deps, actor, key, params.id),
  equipItem: ({ body }, { actor }) => store.equipItem(deps, actor, body),
  gems: ({ query }, { actor }) => gems(deps, actor, query),
  goals: (_input, { actor }) => goals.goals(deps, actor),
  claimGoal: ({ params }, { actor, key }) => goals.claimGoal(deps, actor, key, params.id),
  referral: (_input, { actor }) => referrals.referral(deps, actor),
  useReferral: ({ body }, { actor }) => referrals.useReferral(deps, actor, body.code),
  adminStore: (_input, { actor }) => adminStore(deps, actor),
});
