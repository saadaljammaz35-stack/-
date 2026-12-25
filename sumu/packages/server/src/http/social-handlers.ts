import type { socialRoutes } from '@sumu/contracts';
import type { Deps } from '../deps.ts';
import * as campaigns from '../modules/campaigns.ts';
import { uploadMedia } from '../modules/media.ts';
import * as messages from '../modules/messages.ts';
import { newsFeed } from '../modules/news.ts';
import * as social from '../modules/social.ts';
import * as studio from '../modules/studio.ts';
import type { Handlers } from './handlers.ts';

const ok = { ok: true } as const;

export const socialHandlers = (deps: Deps): Pick<Handlers, keyof typeof socialRoutes> => ({
  feed: ({ query }, { actor }) => social.feed(deps, actor, query),
  trends: (_input, { actor }) => social.trends(deps, actor),
  post: ({ params, query }, { actor }) => social.post(deps, actor, params.id, query.cursor),
  createPost: ({ body }, { actor, key }) => social.createPost(deps, actor, key, body),
  deletePost: async ({ params }, { actor }) => {
    await social.deletePost(deps, actor, params.id);
    return ok;
  },
  likePost: ({ params, body }, { actor }) => social.likePost(deps, actor, params.id, body.on),
  votePoll: ({ params, body }, { actor }) => social.votePoll(deps, actor, params.id, body.choice),
  appealPost: ({ params, body }, { actor }) => social.appealPost(deps, actor, params.id, body.note),
  attachment: ({ params }, { actor }) => social.previewAttachment(deps, actor, params),
  attachables: (_input, { actor }) => social.attachables(deps, actor),
  playerPage: ({ params }, { actor }) => social.playerPage(deps, actor, params.publicNo),
  companyPage: ({ params }, { actor }) => social.companyPage(deps, actor, params.id),
  pagePosts: ({ query }, { actor }) => social.pagePosts(deps, actor, query),
  people: ({ query }, { actor }) => social.people(deps, actor, query),
  follow: ({ body }, { actor }) => social.follow(deps, actor, body),
  mutePlayer: async ({ body }, { actor }) => {
    await social.mutePlayer(deps, actor, body.publicNo, body.on);
    return ok;
  },
  socialSettings: (_input, { actor }) => social.socialSettings(deps, actor),
  updateSocial: ({ body }, { actor }) => social.updateSocial(deps, actor, body),
  uploadMedia: ({ body }, { actor }) => uploadMedia(deps, actor, body.data),

  studio: (_input, { actor }) => studio.studio(deps, actor),
  requestVerification: async ({ body }, { actor, key }) => {
    await studio.requestVerification(deps, actor, key, body);
    return ok;
  },
  startCampaign: ({ body }, { actor, key }) => campaigns.startCampaign(deps, actor, key, body),
  answerCampaign: ({ params, body }, { actor, key }) =>
    campaigns.answerCampaign(deps, actor, key, params.id, body.accept),
  stopCampaign: ({ params }, { actor, key }) => campaigns.stopCampaign(deps, actor, key, params.id),

  threads: ({ query }, { actor }) => messages.threads(deps, actor, query.tab),
  thread: ({ params, query }, { actor }) => messages.thread(deps, actor, params.id, query.before),
  openDirect: ({ body }, { actor }) => messages.openDirect(deps, actor, body.publicNo),
  createGroup: ({ body }, { actor, key }) => messages.createGroup(deps, actor, key, body),
  updateGroup: ({ params, body }, { actor }) => messages.updateGroup(deps, actor, params.id, body),
  changeMembers: async ({ params, body }, { actor }) => {
    await messages.changeMembers(deps, actor, params.id, body);
    return ok;
  },
  sendMessage: ({ params, body }, { actor, key }) =>
    messages.sendMessage(deps, actor, key, params.id, body),
  deleteMessage: async ({ params }, { actor }) => {
    await messages.deleteMessage(deps, actor, params.id);
    return ok;
  },
  readThread: async ({ params, body }, { actor }) => {
    await messages.readThread(deps, actor, params.id, body.seq);
    return ok;
  },
  answerRequest: async ({ params, body }, { actor }) => {
    await messages.answerRequest(deps, actor, params.id, body.accept);
    return ok;
  },
  leaveThread: async ({ params }, { actor }) => {
    await messages.leaveThread(deps, actor, params.id);
    return ok;
  },

  news: ({ query }, { actor }) => newsFeed(deps, actor.worldId, query),
});
