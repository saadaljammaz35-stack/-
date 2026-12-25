import type { workRoutes } from '@sumu/contracts';
import type { Deps } from '../deps.ts';
import * as requests from '../modules/work-requests.ts';
import * as staff from '../modules/work-staff.ts';
import type { Handlers } from './handlers.ts';

const OK = { ok: true } as const;

export const workHandlers = (deps: Deps): Pick<Handlers, keyof typeof workRoutes> => ({
  attend: async ({ params, body }, { actor }) => {
    await requests.attend(deps, actor, params.id, body.action);
    return OK;
  },
  requestLeave: ({ params, body }, { actor, key }) =>
    requests.requestLeave(deps, actor, key, params.id, body),
  cancelLeave: async ({ params }, { actor }) => {
    await requests.cancelLeave(deps, actor, params.id);
    return OK;
  },
  objectDeduction: ({ params, body }, { actor }) =>
    requests.objectDeduction(deps, actor, params.id, body.note),
  objectReview: ({ params, body }, { actor }) =>
    requests.objectReview(deps, actor, params.id, body.note),
  answerWorkOffer: async ({ params, body }, { actor, key }) => {
    await requests.answerWorkOffer(deps, actor, key, params.id, body.accept);
    return OK;
  },

  companyPeople: ({ params }, { actor }) => staff.companyPeople(deps, actor, params.id),
  employeeFile: ({ params }, { actor }) => staff.employeeFile(deps, actor, params.id),
  decideApplicant: async ({ params, body }, { actor }) => {
    await staff.decideApplicant(deps, actor, params.id, body);
    return OK;
  },
  decideLeave: async ({ params, body }, { actor }) => {
    await staff.decideLeave(deps, actor, params.id, body);
    return OK;
  },
  giveBonus: ({ params, body }, { actor, key }) =>
    staff.giveBonus(deps, actor, key, params.id, body),
  deductPay: ({ params, body }, { actor, key }) =>
    staff.deductPay(deps, actor, key, params.id, body),
  cancelAdjustment: async ({ params }, { actor }) => {
    await staff.cancelAdjustment(deps, actor, params.id);
    return OK;
  },
  offerWork: async ({ params, body }, { actor, key }) => {
    await staff.offerWork(deps, actor, key, params.id, body);
    return OK;
  },
  cancelWorkOffer: async ({ params }, { actor }) => {
    await staff.cancelWorkOffer(deps, actor, params.id);
    return OK;
  },
  reviewEmployee: ({ params, body }, { actor }) =>
    staff.reviewEmployee(deps, actor, params.id, body),
});
