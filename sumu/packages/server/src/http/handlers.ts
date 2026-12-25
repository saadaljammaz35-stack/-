import {
  AVATARS,
  type RouteName,
  type RouteOutput,
  type RouteParsed,
  routes,
} from '@sumu/contracts';
import type { Deps } from '../deps.ts';
import * as admin from '../modules/admin.ts';
import * as adminWorld from '../modules/admin-world.ts';
import * as security from '../modules/security.ts';
import * as auth from '../modules/auth.ts';
import * as contests from '../modules/contests.ts';
import * as studio from '../modules/studio.ts';
import * as bank from '../modules/bank.ts';
import * as demo from '../modules/demo.ts';
import * as inbox from '../modules/inbox.ts';
import { economyReport } from '../modules/economy-report.ts';
import * as monitoring from '../modules/monitoring.ts';
import * as players from '../modules/players.ts';
import { limit } from '../modules/rate-limit.ts';
import * as tasks from '../modules/tasks.ts';
import * as transfers from '../modules/transfers.ts';
import { landDue } from '../modules/travel.ts';
import { arenaHandlers } from './arena-handlers.ts';
import { clubHandlers } from './club-handlers.ts';
import { socialHandlers } from './social-handlers.ts';
import { storeHandlers } from './store-handlers.ts';
import { bankingHandlers } from './banking-handlers.ts';
import { economyHandlers } from './economy-handlers.ts';
import { exchangeHandlers } from './exchange-handlers.ts';
import { incomeHandlers } from './income-handlers.ts';
import { justiceHandlers } from './justice-handlers.ts';
import { paymentHandlers } from './payment-handlers.ts';
import { operationHandlers, phoneHandlers } from './extra-handlers.ts';
import { workHandlers } from './work-handlers.ts';
import { venturesHandlers } from './ventures-handlers.ts';
import { worldHandlers } from './world-handlers.ts';

type ActorFor<A> = A extends 'player'
  ? players.PlayerActor
  : A extends 'user'
    ? players.UserActor
    : A extends 'admin'
      ? admin.AdminActor
      : null;

export interface Context<A> {
  readonly actor: ActorFor<A>;
  readonly ip: string;
  /** مفتاح عدم التكرار. الموجّه يضمن وجوده للمسارات التي تشترطه. */
  readonly key: string;
}

export type Handlers = {
  readonly [N in RouteName]: (
    input: RouteParsed<N>,
    context: Context<(typeof routes)[N]['auth']>,
  ) => Promise<RouteOutput<N>>;
};

const ok = { ok: true } as const;

export function createHandlers(deps: Deps): Handlers {
  return {
    health: async () => {
      await deps.db.selectFrom('currencies').select('code').limit(1).execute();
      return {
        ok: true,
        serverTime: deps.clock.now().toISOString(),
        apiVersion: deps.config.version,
      };
    },
    startOptions: async () => ({ cities: await players.cities(deps.db), avatars: [...AVATARS] }),

    register: ({ body }, { ip }) => auth.register(deps, ip, body),
    login: ({ body }, { ip }) => auth.login(deps, ip, body),
    recover: ({ body }, { ip }) => auth.recover(deps, ip, body),
    startDemo: ({ body }, { ip }) => demo.startDemo(deps, ip, body.device),
    logout: async (_input, { actor }) => {
      await auth.revokeSession(deps, actor, actor.sessionId);
      return ok;
    },
    sessions: async (_input, { actor }) => ({ sessions: await auth.listSessions(deps, actor) }),
    revokeSession: async ({ params }, { actor }) => {
      await auth.revokeSession(deps, actor, params.id);
      return ok;
    },
    changePassword: async ({ body }, { actor }) => {
      await auth.changePassword(deps, actor, body);
      return ok;
    },
    newRecoveryCode: ({ body }, { actor }) => auth.newRecoveryCodeFor(deps, actor, body.password),
    deleteAccount: async ({ body }, { actor }) => {
      await auth.deleteAccount(deps, actor, body.password);
      return ok;
    },

    me: (_input, { actor }) => players.me(deps.db, deps, actor),
    createCharacter: ({ body }, { actor, key }) => players.createCharacter(deps, actor, key, body),
    home: async (_input, { actor }) => {
      await landDue(deps, actor);
      return players.home(deps, actor);
    },
    updateProfile: ({ body }, { actor }) => players.updateProfile(deps, actor, body),
    updatePhone: ({ body }, { actor }) => players.updatePhone(deps, actor, body),
    events: ({ query }, { actor }) => inbox.eventsAfter(deps, actor, query.after),

    searchPlayers: async ({ query }, { actor }) => {
      await limit(deps, 'search.player', actor.characterId);
      return { players: await players.searchPlayers(deps, actor, query.q) };
    },
    blocks: async (_input, { actor }) => ({ players: await players.blockedList(deps, actor) }),
    block: async ({ body }, { actor }) => {
      await players.setBlocked(deps, actor, body.publicNo, true);
      return ok;
    },
    unblock: async ({ params }, { actor }) => {
      await players.setBlocked(deps, actor, params.publicNo, false);
      return ok;
    },

    bankAccounts: async (_input, { actor }) => ({
      accounts: await bank.listAccounts(deps.db, actor.characterId),
      asOf: deps.clock.now().toISOString(),
    }),
    bankTransactions: ({ query }, { actor }) => bank.statement(deps, actor, query),
    bankTransaction: ({ params }, { actor }) => bank.entryDetails(deps, actor, params.id),

    beneficiaries: async (_input, { actor }) => ({
      beneficiaries: await transfers.listBeneficiaries(deps, actor),
    }),
    addBeneficiary: ({ body }, { actor }) => transfers.addBeneficiary(deps, actor, body),
    renameBeneficiary: ({ params, body }, { actor }) =>
      transfers.renameBeneficiary(deps, actor, params.id, body.nickname),
    removeBeneficiary: async ({ params }, { actor }) => {
      await transfers.removeBeneficiary(deps, actor, params.id);
      return ok;
    },
    quoteTransfer: ({ body }, { actor }) => transfers.quoteTransfer(deps, actor, body),
    confirmTransfer: ({ body }, { actor, key }) =>
      transfers.confirmTransfer(deps, actor, key, body.quoteId),
    transfers: ({ query }, { actor }) => transfers.listTransfers(deps, actor, query),
    transferByKey: ({ params }, { actor }) => transfers.transferByKey(deps, actor, params.key),
    transfer: ({ params }, { actor }) => transfers.getTransfer(deps, actor, params.id),

    tasks: async (_input, { actor }) => ({ tasks: await tasks.listTasks(deps, actor) }),
    acceptTask: ({ params }, { actor }) => tasks.acceptTask(deps, actor, params.id),
    submitTask: ({ params, body }, { actor }) =>
      tasks.submitTask(deps, actor, params.id, body.optionId),

    notifications: ({ query }, { actor }) => inbox.listNotifications(deps, actor, query),
    readNotifications: async ({ body }, { actor }) => ({
      unread: await inbox.markRead(deps, actor, body.ids),
    }),

    ...incomeHandlers(deps),
    ...paymentHandlers(deps),
    ...workHandlers(deps),
    ...phoneHandlers(deps),
    ...operationHandlers(deps),
    ...economyHandlers(deps),
    ...worldHandlers(deps),
    ...bankingHandlers(deps),
    ...exchangeHandlers(deps),
    ...venturesHandlers(deps),
    ...justiceHandlers(deps),
    ...arenaHandlers(deps),
    ...socialHandlers(deps),
    ...clubHandlers(deps),
    ...storeHandlers(deps),

    adminLogin: ({ body }, { ip }) => admin.adminLogin(deps, ip, body),
    adminLogout: async (_input, { actor }) => {
      await admin.adminLogout(deps, actor);
      return ok;
    },
    adminMe: async (_input, { actor }) => admin.adminDto(actor),
    adminOverview: (_input, { actor }) => {
      admin.requirePermission(actor, 'overview');
      return monitoring.overview(deps);
    },
    adminEconomy: ({ query }, { actor }) => economyReport(deps, actor, query),
    adminLedgerCheck: async (_input, { actor }) => {
      admin.requirePermission(actor, 'ledger.check');
      const result = await monitoring.reconcile(deps.db, deps);
      await admin.audit(deps.db, deps, {
        adminId: actor.adminId,
        action: 'ledger.check',
        details: { drifted: result.drifted.length, unbalanced: result.unbalanced.length },
      });
      return result;
    },
    adminTransactions: ({ query }, { actor }) => {
      admin.requirePermission(actor, 'ledger.read');
      return admin.adminTransactions(deps, query);
    },
    adminJobs: async ({ query }, { actor }) => {
      admin.requirePermission(actor, 'jobs.read');
      return { jobs: await admin.adminJobs(deps, query.status) };
    },
    adminRetryJob: async ({ params, body }, { actor }) => {
      admin.requirePermission(actor, 'jobs.retry');
      await admin.retryJob(deps, actor, params.id, body.reason);
      return ok;
    },
    adminPlayers: async ({ query }, { actor }) => {
      admin.requirePermission(actor, 'players.read');
      return { players: await admin.findPlayers(deps, query.q) };
    },
    adminPlayer: ({ params }, { actor }) => {
      admin.requirePermission(actor, 'players.read');
      return admin.playerDetails(deps, actor, params.publicNo);
    },
    adminSuspend: async ({ params, body }, { actor }) => {
      admin.requirePermission(actor, 'players.suspend');
      await admin.changePlayerStatus(deps, actor, params.publicNo, body);
      return ok;
    },
    adminCompensate: ({ params, body }, { actor, key }) => {
      admin.requirePermission(actor, 'compensate');
      return admin.compensate(deps, actor, key, params.publicNo, body);
    },
    adminBanks: async (_input, { actor }) => {
      admin.requirePermission(actor, 'banks.read');
      return { items: await adminWorld.adminBanks(deps) };
    },
    adminOrderBank: async ({ params, body }, { actor }) => {
      admin.requirePermission(actor, 'banks.order');
      await adminWorld.adminOrderBank(deps, actor, params.id, body);
      return ok;
    },
    adminExchange: async (_input, { actor }) => {
      admin.requirePermission(actor, 'exchange.read');
      return adminWorld.adminExchange(deps);
    },
    adminOrderStock: async ({ params, body }, { actor }) => {
      admin.requirePermission(actor, 'exchange.order');
      await adminWorld.adminOrderStock(deps, actor, params.id, body);
      return ok;
    },
    adminCloseStockFlag: async ({ params, body }, { actor }) => {
      admin.requirePermission(actor, 'exchange.order');
      await adminWorld.adminCloseStockFlag(deps, actor, params.id, body);
      return ok;
    },
    adminReports: async ({ query }, { actor }) => {
      admin.requirePermission(actor, 'reports.read');
      return security.adminReports(deps, actor, query.status);
    },
    adminDecideReport: async ({ params, body }, { actor }) => {
      admin.requirePermission(actor, 'reports.decide');
      await security.adminDecideReport(deps, actor, params.id, body);
      return ok;
    },
    adminCases: async (_input, { actor }) => {
      admin.requirePermission(actor, 'courts.read');
      return security.adminCases(deps);
    },
    adminContests: (_input, { actor }) => {
      admin.requirePermission(actor, 'contests.read');
      return contests.adminContests(deps);
    },
    adminCancelContest: async ({ params, body }, { actor }) => {
      admin.requirePermission(actor, 'contests.manage');
      await contests.cancelContest(deps, actor, params.id, body.reason);
      return ok;
    },
    adminCorrectContest: async ({ params, body }, { actor }) => {
      admin.requirePermission(actor, 'contests.manage');
      return { changed: await contests.correctContest(deps, actor, params.id, body) };
    },
    adminDecideAppeal: async ({ params, body }, { actor }) => {
      admin.requirePermission(actor, 'contests.manage');
      await contests.decideAppeal(deps, actor, params.id, body);
      return ok;
    },
    adminContent: ({ query }, { actor }) => {
      admin.requirePermission(actor, 'content.read');
      return studio.adminContent(deps, query.q);
    },
    adminDecideVerification: async ({ params, body }, { actor }) => {
      admin.requirePermission(actor, 'content.moderate');
      await studio.decideVerification(deps, actor, params.id, body);
      return ok;
    },
    adminRevokeVerification: async ({ body }, { actor }) => {
      admin.requirePermission(actor, 'content.moderate');
      await studio.revokeVerification(deps, actor, body);
      return ok;
    },
    adminRemovePost: async ({ params, body }, { actor }) => {
      admin.requirePermission(actor, 'content.moderate');
      await studio.adminRemovePost(deps, actor, params.id, body.reason);
      return ok;
    },
    adminDecideRemoval: async ({ params, body }, { actor }) => {
      admin.requirePermission(actor, 'content.moderate');
      await studio.adminDecideRemoval(deps, actor, params.id, body);
      return ok;
    },
    adminSettings: async (_input, { actor }) => {
      admin.requirePermission(actor, 'settings.read');
      return { settings: await admin.listSettings(deps) };
    },
    adminChangeSetting: ({ params, body }, { actor }) => {
      admin.requirePermission(actor, 'settings.write');
      return admin.changeSetting(deps, actor, params.key, { ...body, value: body.value });
    },
    adminAudit: ({ query }, { actor }) => {
      admin.requirePermission(actor, 'audit.read');
      return admin.auditEntries(deps, query);
    },
  };
}
