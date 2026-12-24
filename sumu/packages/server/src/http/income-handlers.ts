import type { incomeRoutes } from '@sumu/contracts';
import type { Deps } from '../deps.ts';
import * as accounts from '../modules/accounts.ts';
import * as careers from '../modules/careers.ts';
import * as cards from '../modules/cards.ts';
import * as finance from '../modules/finance.ts';
import * as freelance from '../modules/freelance.ts';
import * as membership from '../modules/membership.ts';
import * as subscriptions from '../modules/subscriptions.ts';
import * as savings from '../modules/savings.ts';
import * as study from '../modules/study.ts';
import type { Handlers } from './handlers.ts';

const ok = { ok: true } as const;

export const incomeHandlers = (deps: Deps): Pick<Handlers, keyof typeof incomeRoutes> => ({
  membership: (_input, { actor }) => membership.membership(deps, actor),
  startTrial: ({ body }, { actor, key }) => membership.startTrial(deps, actor, key, body.tier),
  simulateMembership: ({ body }, { actor, key }) =>
    subscriptions.simulateMembership(deps, actor, key, body),
  sandboxMembership: ({ body }, { actor, key }) =>
    subscriptions.sandboxMembership(deps, actor, key, body.action),
  resumeMembership: (_input, { actor }) => subscriptions.resumeMembership(deps, actor),
  cancelMembership: (_input, { actor }) => subscriptions.cancelMembership(deps, actor),

  freelance: (_input, { actor }) => freelance.freelance(deps, actor),
  startFreelance: (_input, { actor }) => freelance.start(deps, actor),
  collectFreelance: (_input, { actor, key }) => freelance.collect(deps, actor, key),
  upgradeFreelance: ({ body }, { actor, key }) => freelance.upgrade(deps, actor, key, body),
  autoCollect: ({ body }, { actor }) => freelance.setAutoCollect(deps, actor, body.on),

  careers: (_input, { actor }) => careers.careers(deps, actor),
  applyForJob: ({ body }, { actor, key }) => careers.apply(deps, actor, key, body.openingId),
  interview: ({ params, body }, { actor }) =>
    careers.interview(deps, actor, params.id, body.option),
  negotiateOffer: ({ params }, { actor }) => careers.negotiate(deps, actor, params.id),
  acceptOffer: ({ params, body }, { actor, key }) =>
    careers.accept(deps, actor, key, params.id, body.leaveCurrent),
  declineOffer: async ({ params }, { actor }) => {
    await careers.decline(deps, actor, params.id);
    return ok;
  },
  contract: ({ params }, { actor }) => careers.contractDetails(deps, actor, params.id),
  resign: ({ params }, { actor, key }) => careers.resign(deps, actor, key, params.id),
  workTask: ({ params }, { actor }) => careers.openWorkTask(deps, actor, params.id),
  answerWorkTask: ({ params, body }, { actor }) =>
    careers.answerWorkTask(deps, actor, params.id, body.option),
  payslips: async (_input, { actor }) => ({ payslips: await careers.payslips(deps, actor) }),

  study: (_input, { actor }) => study.study(deps, actor),
  enrol: ({ body }, { actor, key }) => study.enrol(deps, actor, key, body),

  cards: ({ query }, { actor }) => cards.cards(deps, actor, query.accountId),
  issueCard: ({ body }, { actor, key }) => cards.issueCard(deps, actor, key, body),
  updateCard: ({ params, body }, { actor }) => cards.updateCard(deps, actor, params.id, body),
  cancelCard: async ({ params }, { actor }) => {
    await cards.cancelCard(deps, actor, params.id);
    return ok;
  },
  cardCharges: async ({ params }, { actor }) => ({
    charges: await cards.cardCharges(deps, actor, params.id),
  }),

  openAccount: ({ body }, { actor, key }) => accounts.openAccount(deps, actor, key, body),
  updateAccount: ({ params, body }, { actor }) =>
    accounts.updateAccount(deps, actor, params.id, body),
  closeAccount: async ({ params }, { actor }) => {
    await accounts.closeAccount(deps, actor, params.id);
    return ok;
  },
  moveMoney: async ({ body }, { actor, key }) => {
    await accounts.moveMoney(deps, actor, key, body);
    return ok;
  },

  savings: (_input, { actor }) => savings.savings(deps, actor),
  createGoal: ({ body }, { actor, key }) => savings.createGoal(deps, actor, key, body),
  updateGoal: ({ params, body }, { actor }) => savings.updateGoal(deps, actor, params.id, body),
  moveGoal: ({ params, body }, { actor, key }) =>
    savings.moveGoal(deps, actor, key, params.id, body),
  closeGoal: async ({ params }, { actor }) => {
    await savings.closeGoal(deps, actor, params.id);
    return ok;
  },
  openDeposit: ({ body }, { actor, key }) => savings.openDeposit(deps, actor, key, body),
  breakDeposit: ({ params }, { actor, key }) => savings.breakDeposit(deps, actor, key, params.id),

  finance: ({ query }, { actor }) => finance.financeSummary(deps, actor, query),
});
