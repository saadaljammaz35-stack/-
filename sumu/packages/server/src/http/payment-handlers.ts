import type { paymentRoutes } from '@sumu/contracts';
import type { Deps } from '../deps.ts';
import * as companyPayments from '../modules/company-payments.ts';
import * as requests from '../modules/payment-requests.ts';
import * as schedules from '../modules/schedules.ts';
import type { Handlers } from './handlers.ts';

export const paymentHandlers = (deps: Deps): Pick<Handlers, keyof typeof paymentRoutes> => ({
  transferSchedules: async (_input, { actor }) => ({
    schedules: await schedules.schedules(deps, actor),
  }),
  scheduleTransfer: ({ body }, { actor, key }) =>
    schedules.scheduleTransfer(deps, actor, key, body),
  cancelSchedule: ({ params }, { actor }) => schedules.cancelSchedule(deps, actor, params.id),

  paymentRequests: async ({ query }, { actor }) => ({
    requests: await requests.paymentRequests(deps, actor, query.companyId),
  }),
  createPaymentRequest: ({ body }, { actor, key }) =>
    requests.createPaymentRequest(deps, actor, key, body),
  paymentRequest: ({ params }, { actor }) => requests.paymentRequest(deps, actor, params.code),
  cancelPaymentRequest: ({ params }, { actor }) =>
    requests.cancelPaymentRequest(deps, actor, params.code),
  quotePaymentRequest: ({ params, body }, { actor }) =>
    requests.quotePaymentRequest(deps, actor, params.code, body.fromAccountId),

  previewPay: ({ body }, { actor }) => companyPayments.previewPay(deps, actor, body),
  pay: ({ body }, { actor, key }) => companyPayments.pay(deps, actor, key, body),
  companyPayments: ({ params, query }, { actor }) =>
    companyPayments.companyPayments(deps, actor, params.id, query),
  setMandate: ({ params, body }, { actor }) =>
    companyPayments.setMandate(deps, actor, params.id, body),
});
