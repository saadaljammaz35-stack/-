import type { bankingRoutes } from '@sumu/contracts';
import type { Deps } from '../deps.ts';
import * as banks from '../modules/banks.ts';
import * as credit from '../modules/credit.ts';
import * as liquidation from '../modules/liquidation.ts';
import * as loans from '../modules/loans.ts';
import type { Handlers } from './handlers.ts';

const ok = { ok: true } as const;

export const bankingHandlers = (deps: Deps): Pick<Handlers, keyof typeof bankingRoutes> => ({
  banks: (_input, { actor }) => banks.banks(deps, actor),
  bank: ({ params }, { actor }) => banks.bank(deps, actor, params.id),
  foundBank: ({ body }, { actor, key }) => banks.foundBank(deps, actor, key, body),
  bankDesk: ({ params }, { actor }) => banks.bankDesk(deps, actor, params.id),
  editBank: ({ params, body }, { actor }) => banks.editBank(deps, actor, params.id, body),
  editBankCard: ({ params, body }, { actor }) =>
    banks.editBankCard(deps, actor, params.id, params.product, body),
  priceBank: ({ params, body }, { actor, key }) =>
    banks.priceBank(deps, actor, key, params.id, body),
  openBankBranch: ({ params, body }, { actor, key }) =>
    banks.openBankBranch(deps, actor, key, params.id, body),
  moveBankCapital: ({ params, body }, { actor, key }) =>
    banks.moveBankCapital(deps, actor, key, params.id, body),
  addBankManager: ({ params, body }, { actor }) =>
    banks.setBankManager(deps, actor, params.id, body.publicNo, true),
  removeBankManager: ({ params, body }, { actor }) =>
    banks.setBankManager(deps, actor, params.id, body.publicNo, false),
  reviewBankRestriction: ({ params, body }, { actor }) =>
    banks.reviewBankRestriction(deps, actor, params.id, params.restrictionId, body.note),
  closeBank: async ({ params }, { actor, key }) => {
    await banks.closeBank(deps, actor, key, params.id);
    return ok;
  },
  depositClaims: (_input, { actor }) => liquidation.depositClaims(deps, actor),

  credit: ({ query }, { actor }) => credit.credit(deps, actor, query.companyId),
  appealCredit: ({ params, body }, { actor }) =>
    credit.appealCredit(deps, actor, params.id, body.note),

  financing: ({ query }, { actor }) => loans.financing(deps, actor, query.companyId),
  quoteLoan: ({ body }, { actor }) => loans.quoteLoan(deps, actor, body),
  signLoan: ({ params, body }, { actor, key }) =>
    loans.signLoan(deps, actor, key, params.id, body.version),
  loan: ({ params }, { actor }) => loans.loanDetails(deps, actor, params.id),
  payLoan: ({ params, body }, { actor, key }) =>
    loans.payLoan(deps, actor, key, params.id, body.instalments),
  settleLoan: ({ params, body }, { actor, key }) =>
    loans.settleLoan(deps, actor, key, params.id, body.payoffMinor),
  rescheduleLoan: ({ params, body }, { actor, key }) =>
    loans.rescheduleLoan(deps, actor, key, params.id, body.days),
  disputeLoan: ({ params, body }, { actor }) =>
    loans.disputeLoan(deps, actor, params.id, body.note),
});
