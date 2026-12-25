import type { economyRoutes } from '@sumu/contracts';
import type { Deps } from '../deps.ts';
import * as auctions from '../modules/auctions.ts';
import * as ops from '../modules/branch-ops.ts';
import * as companies from '../modules/companies.ts';
import * as view from '../modules/company-view.ts';
import * as listings from '../modules/listings.ts';
import * as making from '../modules/manufacturing.ts';
import * as market from '../modules/market.ts';
import * as property from '../modules/property.ts';
import * as supply from '../modules/supply.ts';
import type { Handlers } from './handlers.ts';

const ok = { ok: true } as const;

export const economyHandlers = (deps: Deps): Pick<Handlers, keyof typeof economyRoutes> => ({
  cityMarket: (_input, { actor }) => market.cityMarket(deps, actor),
  marketGood: ({ params }, { actor }) => market.marketGood(deps, actor, params.id),
  buyGood: ({ body }, { actor, key }) => market.buyGood(deps, actor, key, body),
  belongings: (_input, { actor }) => market.belongings(deps, actor),
  sellBelonging: ({ params, body }, { actor, key }) =>
    market.sellBelonging(deps, actor, key, params.id, body),
  watch: async ({ body }, { actor }) => {
    await market.watch(deps, actor, body);
    return ok;
  },

  listings: ({ query }, { actor }) => listings.listings(deps, actor, query),
  listing: ({ params }, { actor }) => listings.oneListing(deps.db, actor, params.id),
  trading: (_input, { actor }) => listings.trading(deps, actor),
  createListing: ({ body }, { actor, key }) => listings.createListing(deps, actor, key, body),
  cancelListing: async ({ params }, { actor }) => {
    await listings.cancelListing(deps, actor, params.id);
    return ok;
  },
  buyListing: ({ params, body }, { actor, key }) =>
    listings.buyListing(deps, actor, key, params.id, body),
  makeOffer: ({ params, body }, { actor, key }) =>
    listings.makeOffer(deps, actor, key, params.id, body),
  answerOffer: ({ params, body }, { actor, key }) =>
    listings.answerOffer(deps, actor, key, params.id, body.accept),
  cancelOffer: async ({ params }, { actor }) => {
    await listings.cancelOffer(deps, actor, params.id);
    return ok;
  },

  properties: ({ query }, { actor }) => property.properties(deps, actor, query.cityId),
  propertyMarket: ({ query }, { actor }) => property.propertyMarket(deps, actor, query.cityId),
  myProperties: (_input, { actor }) => property.myProperties(deps, actor),
  property: ({ params }, { actor }) => property.propertyDetails(deps, actor, params.id),
  buyProperty: ({ params, body }, { actor, key }) =>
    property.buyProperty(deps, actor, key, params.id, body),
  sellProperty: ({ params, body }, { actor, key }) =>
    property.sellProperty(deps, actor, key, params.id, body.priceMinor),
  rentProperty: ({ params, body }, { actor }) =>
    property.rentProperty(deps, actor, params.id, body.rentMinor),
  setHeadquarters: ({ params, body }, { actor }) =>
    property.setHeadquarters(deps, actor, params.id, body.on),
  developProperty: ({ params, body }, { actor, key }) =>
    property.developProperty(deps, actor, key, params.id, body.priceMinor),
  repairProperty: ({ params, body }, { actor, key }) =>
    property.repairProperty(deps, actor, key, params.id, body.priceMinor),

  companies: (_input, { actor }) => companies.companies(deps, actor),
  findCompany: async ({ query }, { actor }) => ({
    items: await companies.findCompanies(deps, actor, query.q),
  }),
  foundCompany: ({ body }, { actor, key }) => companies.foundCompany(deps, actor, key, body),
  answerInvite: ({ params, body }, { actor, key }) =>
    companies.answerInvite(deps, actor, key, params.id, body.accept),
  cancelDraft: async ({ params }, { actor }) => {
    await companies.cancelDraft(deps, actor, params.id);
    return ok;
  },
  company: ({ params }, { actor }) => view.companyDetails(deps, actor, params.id),
  updateCompany: ({ params, body }, { actor }) =>
    companies.updateCompany(deps, actor, params.id, body),
  injectCapital: ({ params, body }, { actor, key }) =>
    companies.injectCapital(deps, actor, key, params.id, BigInt(body.amountMinor)),
  propose: ({ params, body }, { actor, key }) =>
    companies.propose(deps, actor, key, params.id, body),
  vote: ({ params, body }, { actor }) => companies.vote(deps, actor, params.id, body.approve),
  setRole: async ({ params, body }, { actor }) => {
    await companies.setRole(deps, actor, params.id, body);
    return ok;
  },
  payClaims: ({ params }, { actor, key }) => ops.payCompanyClaims(deps, actor, key, params.id),
  postJob: ({ params, body }, { actor }) => ops.postJob(deps, actor, params.id, body),
  closeJob: async ({ params }, { actor }) => {
    await ops.closeJob(deps, actor, params.id);
    return ok;
  },
  endEmployment: async ({ params, body }, { actor, key }) => {
    await ops.endEmployment(deps, actor, key, params.id, body);
    return ok;
  },

  branchForecast: ({ params, query }, { actor }) =>
    ops.branchForecast(deps, actor, params.id, query),
  premises: ({ params }, { actor }) => ops.premises(deps, actor, params.id),
  openBranch: async ({ params, body }, { actor, key }) =>
    view.branchDetails(deps, actor, await ops.openBranch(deps, actor, key, params.id, body)),
  branch: ({ params }, { actor }) => view.branchDetails(deps, actor, params.id),
  updateBranch: async ({ params, body }, { actor }) => {
    await ops.updateBranch(deps, actor, params.id, body);
    return view.branchDetails(deps, actor, params.id);
  },
  setProduct: async ({ params, body }, { actor }) => {
    await ops.setProduct(deps, actor, params.id, body);
    return view.branchDetails(deps, actor, params.id);
  },
  upgradeBranch: async ({ params, body }, { actor, key }) => {
    await ops.upgradeBranch(deps, actor, key, params.id, body.priceMinor);
    return view.branchDetails(deps, actor, params.id);
  },
  closeBranch: ({ params }, { actor, key }) => ops.closeBranch(deps, actor, key, params.id),

  supplyQuotes: ({ params, query }, { actor }) =>
    supply.supplyQuotes(deps, actor, params.id, query),
  orderSupply: ({ params, body }, { actor, key }) =>
    supply.orderSupply(deps, actor, key, params.id, body),
  moveStock: ({ params, body }, { actor, key }) =>
    supply.moveStock(deps, actor, key, params.id, body),
  sellWholesale: ({ params, body }, { actor, key }) =>
    ops.sellWholesale(deps, actor, key, params.id, body),
  startRun: ({ params, body }, { actor, key }) =>
    making.startRun(deps, actor, key, params.id, body),
  shipments: async (_input, { actor }) => {
    const { companies: mine } = await companies.companies(deps, actor);
    return {
      serverTime: deps.clock.now().toISOString(),
      items: await supply.shipments(
        deps,
        actor,
        mine
          .filter((item) => item.role !== 'partner' && item.role !== 'auditor')
          .map((item) => item.id),
      ),
    };
  },
  receiveShipment: ({ params }, { actor, key }) =>
    supply.receiveShipment(deps, actor, key, params.id),
  returnShipment: ({ params, body }, { actor, key }) =>
    supply.returnShipment(deps, actor, key, params.id, body.quantity),
  research: async ({ params, body }, { actor, key }) => {
    await making.research(deps, actor, key, params.id, body);
    return ok;
  },
  offerLicence: ({ params, body }, { actor }) => making.offerLicence(deps, actor, params.id, body),
  answerLicence: ({ params, body }, { actor }) =>
    making.answerLicence(deps, actor, params.id, body.accept),

  auctions: (_input, { actor }) => auctions.auctions(deps, actor),
  auction: ({ params }, { actor }) => auctions.auction(deps, actor, params.id),
  createAuction: ({ body }, { actor, key }) => auctions.createAuction(deps, actor, key, body),
  bid: ({ params, body }, { actor, key }) =>
    auctions.bid(deps, actor, key, params.id, body.amountMinor),
  cancelAuction: async ({ params }, { actor }) => {
    await auctions.cancelAuction(deps, actor, params.id);
    return ok;
  },
});
