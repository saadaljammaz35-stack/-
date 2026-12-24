import type { adminClubRoutes, clubRoutes } from '@sumu/contracts';
import type { Deps } from '../deps.ts';
import { requirePermission } from '../modules/admin.ts';
import * as matches from '../modules/club-matches.ts';
import * as people from '../modules/club-people.ts';
import * as clubs from '../modules/clubs.ts';
import type { Handlers } from './handlers.ts';

const ok = { ok: true } as const;

export const clubHandlers = (
  deps: Deps,
): Pick<Handlers, keyof typeof clubRoutes | keyof typeof adminClubRoutes> => ({
  clubs: (_input, { actor }) => clubs.clubsHome(deps, actor),
  foundClub: ({ body }, { actor, key }) => clubs.foundClub(deps, actor, key, body),
  clubList: ({ query }, { actor }) => clubs.clubList(deps, actor, query.q),
  clubRanking: ({ query }, { actor }) => matches.clubRanking(deps, actor, query.discipline),
  clubMarket: ({ query }, { actor }) => people.clubMarket(deps, actor, query),

  startAthlete: ({ body }, { actor, key }) => people.startAthlete(deps, actor, key, body),
  trainAthlete: (_input, { actor, key }) => people.trainAthlete(deps, actor, key),
  retireAthlete: async (_input, { actor }) => {
    await people.retireAthlete(deps, actor);
    return ok;
  },
  answerContract: ({ params, body }, { actor, key }) =>
    people.answerContract(deps, actor, key, params.id, body.accept),
  leaveClub: ({ params }, { actor, key }) => people.leaveClub(deps, actor, key, params.id),

  club: ({ params }, { actor }) => clubs.club(deps, actor, params.id),
  updateClub: ({ params, body }, { actor }) => clubs.updateClub(deps, actor, params.id, body),
  fundClub: ({ params, body }, { actor, key }) => clubs.fundClub(deps, actor, key, params.id, body),
  upgradeClub: ({ params, body }, { actor, key }) =>
    clubs.upgradeClub(deps, actor, key, params.id, body),
  openTeam: ({ params, body }, { actor, key }) =>
    clubs.openTeam(deps, actor, key, params.id, body.discipline),
  closeClub: async ({ params }, { actor, key }) => {
    await clubs.closeClub(deps, actor, key, params.id);
    return ok;
  },
  clubManager: ({ params, body }, { actor }) => clubs.setClubManager(deps, actor, params.id, body),
  answerClubInvite: async ({ params, body }, { actor }) => {
    await clubs.answerClubInvite(deps, actor, params.id, body.accept);
    return ok;
  },
  signPerson: async ({ params, body }, { actor, key }) => {
    await people.signPerson(deps, actor, key, params.id, body);
    return clubs.club(deps, actor, params.id);
  },
  renewContract: ({ params, body }, { actor, key }) =>
    people.renewContract(deps, actor, key, params.id, body),
  endContract: async ({ params, body }, { actor, key }) => {
    await people.endContract(deps, actor, key, params.id, body.buyoutMinor);
    return ok;
  },
  sellPerson: async ({ params, body }, { actor, key }) => {
    await people.sellPerson(deps, actor, key, params.id, body.priceMinor);
    return ok;
  },
  offerTransfer: async ({ params, body }, { actor, key }) => {
    await people.offerTransfer(deps, actor, key, params.id, body);
    return clubs.club(deps, actor, params.id);
  },
  answerTransfer: ({ params, body }, { actor, key }) =>
    people.answerTransfer(deps, actor, key, params.id, body.accept),
  takeSponsor: ({ params, body }, { actor, key }) =>
    clubs.takeSponsor(deps, actor, key, params.id, body.key),
  offerSponsorship: ({ params, body }, { actor, key }) =>
    clubs.offerSponsorship(deps, actor, key, params.id, body),
  answerSponsorship: ({ params, body }, { actor, key }) =>
    clubs.answerSponsorship(deps, actor, key, params.id, body.accept),

  team: ({ params }, { actor }) => matches.team(deps, actor, params.id),
  setTeam: ({ params, body }, { actor }) => matches.setTeam(deps, actor, params.id, body),
  enterTrial: ({ params }, { actor, key }) => matches.enterTrial(deps, actor, key, params.id),
  tournaments: ({ query }, { actor }) => matches.tournaments(deps, actor, query.discipline),
  tournament: ({ params }, { actor }) => matches.tournament(deps, actor, params.id),
  match: ({ params }, { actor }) => matches.match(deps, actor, params.id),

  adminClubs: ({ query }, { actor }) => {
    requirePermission(actor, 'content.read');
    return clubs.adminClubs(deps, query.q);
  },
  adminRenameClub: async ({ params, body }, { actor }) => {
    requirePermission(actor, 'content.moderate');
    await clubs.adminRenameClub(deps, actor.adminId, params.id, body);
    return ok;
  },
});
