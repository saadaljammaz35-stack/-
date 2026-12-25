import type { adminOperationRoutes, phoneRoutes } from '@sumu/contracts';
import type { Deps } from '../deps.ts';
import { adminMarket } from '../modules/admin-market.ts';
import { approvals, decideApproval } from '../modules/approvals.ts';
import * as notes from '../modules/notes.ts';
import * as pauses from '../modules/pauses.ts';
import * as wanted from '../modules/wanted.ts';
import type { Handlers } from './handlers.ts';

const OK = { ok: true } as const;

export const phoneHandlers = (deps: Deps): Pick<Handlers, keyof typeof phoneRoutes> => ({
  notes: (_input, { actor }) => notes.notes(deps, actor),
  addNote: ({ body }, { actor, key }) => notes.addNote(deps, actor, key, body),
  editNote: ({ params, body }, { actor }) => notes.editNote(deps, actor, params.id, body),
  deleteNote: async ({ params }, { actor }) => {
    await notes.deleteNote(deps, actor, params.id);
    return OK;
  },
  wantedList: ({ query }, { actor }) => wanted.wantedList(deps, actor, query),
  wanted: ({ params }, { actor }) => wanted.oneWanted(deps, actor, params.id),
  addWanted: ({ body }, { actor, key }) => wanted.addWanted(deps, actor, key, body),
  fillWanted: ({ params, body }, { actor, key }) =>
    wanted.fillWanted(deps, actor, key, params.id, body),
  cancelWanted: async ({ params }, { actor }) => {
    await wanted.cancelWanted(deps, actor, params.id);
    return OK;
  },
});

export const operationHandlers = (
  deps: Deps,
): Pick<Handlers, keyof typeof adminOperationRoutes> => ({
  adminPauses: (_input, { actor }) => pauses.adminPauses(deps, actor),
  adminPause: async ({ body }, { actor }) => {
    await pauses.pauseArea(deps, actor, body);
    return OK;
  },
  adminResume: async ({ params, body }, { actor }) => {
    await pauses.resumeArea(deps, actor, params.id, body.reason);
    return OK;
  },
  adminApprovals: (_input, { actor }) => approvals(deps, actor),
  adminDecideApproval: ({ params, body }, { actor }) =>
    decideApproval(deps, actor, params.id, body),
  adminMarket: ({ query }, { actor }) => adminMarket(deps, actor, query.cityId),
});
