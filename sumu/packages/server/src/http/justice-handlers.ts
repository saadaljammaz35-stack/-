import type { justiceRoutes } from '@sumu/contracts';
import type { Deps } from '../deps.ts';
import * as courts from '../modules/courts.ts';
import * as security from '../modules/security.ts';
import type { Handlers } from './handlers.ts';

const ok = { ok: true } as const;

export const justiceHandlers = (deps: Deps): Pick<Handlers, keyof typeof justiceRoutes> => ({
  justice: async (_input, { actor }) => {
    const [cases, grounds, reports, restrictions] = await Promise.all([
      courts.myCases(deps, actor),
      courts.myGrounds(deps, actor),
      security.myReports(deps, actor),
      security.myRestrictions(deps, actor),
    ]);
    return { cases, grounds, reports, restrictions };
  },
  caseGround: ({ params, query }, { actor }) =>
    courts.caseGround(deps, actor, params.claim, params.id, query.companyId),
  fileCase: ({ body }, { actor, key }) => courts.fileCase(deps, actor, key, body),
  courtCase: ({ params }, { actor }) => courts.courtCase(deps, actor, params.id),
  caseRecords: ({ params }, { actor }) => courts.caseRecords(deps, actor, params.id),
  addEvidence: ({ params, body }, { actor, key }) =>
    courts.addEvidence(deps, actor, key, params.id, body),
  replyCase: ({ params, body }, { actor, key }) =>
    courts.replyCase(deps, actor, key, params.id, body),
  offerSettlement: ({ params, body }, { actor, key }) =>
    courts.offerSettlement(deps, actor, key, params.id, body),
  answerSettlement: ({ params, body }, { actor, key }) =>
    courts.answerSettlement(deps, actor, key, params.id, params.settlementId, body),
  acceptVerdict: ({ params }, { actor, key }) => courts.acceptVerdict(deps, actor, key, params.id),
  appealVerdict: ({ params, body }, { actor, key }) =>
    courts.appealVerdict(deps, actor, key, params.id, body.note),
  payVerdict: ({ params, body }, { actor, key }) =>
    courts.payVerdict(deps, actor, key, params.id, body.amountMinor),
  withdrawCase: async ({ params }, { actor, key }) => {
    await courts.withdrawCase(deps, actor, key, params.id);
    return ok;
  },
  fileReport: ({ body }, { actor, key }) => security.fileReport(deps, actor, key, body),
  appealReport: ({ params, body }, { actor }) =>
    security.appealReport(deps, actor, params.id, body.note),
});
