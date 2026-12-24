import type { arenaRoutes } from '@sumu/contracts';
import type { Deps } from '../deps.ts';
import * as contests from '../modules/contests.ts';
import * as leaders from '../modules/leaders.ts';
import type { Handlers } from './handlers.ts';

const ok = { ok: true } as const;

export const arenaHandlers = (deps: Deps): Pick<Handlers, keyof typeof arenaRoutes> => ({
  contests: (_input, { actor }) => contests.contests(deps, actor),
  contest: ({ params }, { actor }) => contests.contest(deps, actor, params.id),
  joinContest: ({ params }, { actor, key }) => contests.joinContest(deps, actor, key, params.id),
  startPractice: (_input, { actor, key }) => contests.startPractice(deps, actor, key),
  contestRound: ({ params }, { actor }) => contests.contestRound(deps, actor, params.id),
  answerContest: async ({ params, body }, { actor, key }) => {
    await contests.answerContest(deps, actor, key, params.id, body);
    return ok;
  },
  contestReview: ({ params }, { actor }) => contests.contestReview(deps, actor, params.id),
  contestResults: ({ params, query }, { actor }) =>
    contests.contestResults(deps, actor, params.id, query.after),
  appealContest: async ({ params, body }, { actor, key }) => {
    await contests.appealContest(deps, actor, key, params.id, body.note);
    return ok;
  },
  leaders: ({ query }, { actor }) => leaders.leaders(deps, actor, query),
  leaderStanding: (_input, { actor }) => leaders.leaderStanding(deps, actor),
  appealValuation: ({ body }, { actor, key }) => leaders.appealValuation(deps, actor, key, body),
});
