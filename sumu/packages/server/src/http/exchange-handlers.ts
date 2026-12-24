import type { exchangeRoutes } from '@sumu/contracts';
import { transact } from '../db/tx.ts';
import type { Deps } from '../deps.ts';
import * as exchange from '../modules/exchange.ts';
import * as offers from '../modules/exchange-offers.ts';
import * as view from '../modules/exchange-view.ts';
import type { Handlers } from './handlers.ts';

const ok = { ok: true } as const;

export const exchangeHandlers = (deps: Deps): Pick<Handlers, keyof typeof exchangeRoutes> => ({
  exchanges: (_input, { actor }) => view.exchanges(deps, actor),
  stocks: async ({ query }, { actor }) => ({ items: await view.stocks(deps, actor, query) }),
  stock: ({ params }, { actor }) => view.stockDetails(deps, actor, params.id),
  stockChart: ({ params, query }, { actor }) =>
    view.stockChart(deps, actor, params.id, query.range),
  previewOrder: ({ params, body }, { actor }) => view.previewOrder(deps, actor, params.id, body),
  placeOrder: async ({ params, body }, { actor, key }) => {
    const { id } = await exchange.placeOrder(deps, actor, key, params.id, body);
    return view.orderById(deps, actor, id);
  },
  cancelOrder: async ({ params }, { actor }) => {
    await transact(deps, (trx) => exchange.cancelOrder(deps, actor, trx, params.id));
    return view.orderById(deps, actor, params.id);
  },
  portfolio: ({ query }, { actor }) => view.portfolio(deps, actor, query.companyId),
  addStockAlert: ({ params, body }, { actor }) => view.addAlert(deps, actor, params.id, body),
  removeStockAlert: async ({ params }, { actor }) => {
    await view.removeAlert(deps, actor, params.id);
    return ok;
  },
  stockNews: async ({ query }, { actor }) => ({
    items: await view.stockNews(deps, actor, query.exchange),
  }),
  stockOffers: async (_input, { actor }) => ({ items: await offers.stockOffers(deps, actor) }),
  previewOffer: ({ params, body }, { actor }) => offers.previewOffer(deps, actor, params.id, body),
  subscribeOffer: ({ params, body }, { actor, key }) =>
    offers.subscribeOffer(deps, actor, key, params.id, body),
  cancelSubscription: ({ params }, { actor }) => offers.cancelSubscription(deps, actor, params.id),
});
