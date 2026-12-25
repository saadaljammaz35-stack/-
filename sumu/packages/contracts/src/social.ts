import { z } from './zod.ts';
import { byId, Ok, route } from './define.ts';
import {
  Currency,
  Id,
  Instant,
  Minor,
  Notification,
  PlayerCard,
  PositiveMinor,
  PublicNo,
} from './schemas.ts';

/** عقود المجتمع والرسائل والأخبار (القسم 27). */

/** نص ينكتب من لاعب: بدون رموز قلب الاتجاه المخفية، وأقصى فراغ سطر واحد. */
const Written = (min: number, max: number) =>
  z
    .string()
    .transform((value) =>
      value
        .normalize('NFC')
        .replace(/[\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
        .replace(/[^\S\n]+/g, ' ')
        .replace(/ ?\n ?/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim(),
    )
    .pipe(z.string().min(min).max(max));
const Note = Written(10, 500);
const Cursor = z.string().max(120).optional();

export const ATTACHMENT_KINDS = [
  'listing',
  'auction',
  'job',
  'property',
  'company',
  'stock',
  'news',
] as const;
const AttachmentKind = z.enum(ATTACHMENT_KINDS);
const AttachmentRef = z.object({ kind: AttachmentKind, id: Id });

/** مرفق من اللعبة بمعرّفه. حالته تنقرا وقت العرض، فالعرض المنتهي يبان منتهي على طول. */
export const Attachment = AttachmentRef.extend({
  title: z.string(),
  subtitle: z.string(),
  priceMinor: Minor.nullable(),
  currency: Currency.nullable(),
  live: z.boolean(),
  status: z.string(),
  link: Notification.shape.link,
}).meta({ id: 'Attachment' });

export const Picture = z
  .object({
    /** مسار على نفس الخادم. */
    path: z.string(),
    width: z.number().int(),
    height: z.number().int(),
  })
  .meta({ id: 'Picture' });

/** كاتب المنشور: لاعب أو صفحة شركة. */
export const PostAuthor = z
  .discriminatedUnion('kind', [
    z.object({ kind: z.literal('character'), player: PlayerCard }),
    z.object({
      kind: z.literal('company'),
      id: Id,
      name: z.string(),
      logo: z.string(),
      colour: z.string(),
      verified: z.boolean(),
    }),
  ])
  .meta({ id: 'PostAuthor' });

const PostBase = z.object({
  id: Id,
  kind: z.enum(['post', 'reply', 'share']),
  author: PostAuthor,
  mine: z.boolean(),
  status: z.enum(['live', 'removed']),
  body: z.string(),
  tags: z.array(z.string()),
  pictures: z.array(Picture),
  attachment: Attachment.nullable(),
  cityName: z.string(),
  createdAt: Instant,
});

export const Post = PostBase.extend({
  poll: z
    .object({
      options: z.array(z.object({ text: z.string(), votes: z.number().int().nullable() })),
      /** النتيجة تبان بعد ما يصوّت أو ينتهي وقته. */
      total: z.number().int(),
      mine: z.number().int().nullable(),
      endsAt: Instant,
      closed: z.boolean(),
    })
    .nullable(),
  /** المنشور المعاد نشره. null مع kind = share يعني أصله انشال. */
  shared: PostBase.nullable(),
  replyTo: z.object({ id: Id, name: z.string() }).nullable(),
  /** إعلان أو رعاية مدفوعة، ومين دفع. */
  sponsored: z
    .object({ label: z.enum(['ad', 'sponsor']), text: z.string(), by: z.string() })
    .nullable(),
  likes: z.number().int(),
  replies: z.number().int(),
  shares: z.number().int(),
  liked: z.boolean(),
  reshared: z.boolean(),
  /** صاحبه فاتح الباب لعروض الرعاية. */
  sponsorable: z.boolean(),
  /** يشوفها صاحبه بس. */
  removal: z
    .object({
      reason: z.string(),
      appeal: z.enum(['open', 'accepted', 'rejected']).nullable(),
      decision: z.string().nullable(),
    })
    .nullable(),
}).meta({ id: 'Post' });

const PostList = z.object({ items: z.array(Post), nextCursor: z.string().nullable() });

export const SocialPage = z
  .object({
    kind: z.enum(['character', 'company']),
    player: PlayerCard.nullable(),
    company: z
      .object({
        id: Id,
        name: z.string(),
        logo: z.string(),
        colour: z.string(),
        sectorName: z.string(),
        cityName: z.string(),
        verified: z.boolean(),
        stockId: Id.nullable(),
      })
      .nullable(),
    bio: z.string(),
    followers: z.number().int(),
    following: z.number().int().nullable(),
    posts: z.number().int(),
    mine: z.boolean(),
    iFollow: z.boolean(),
    followsMe: z.boolean(),
    muted: z.boolean(),
    blocked: z.boolean(),
    canMessage: z.boolean(),
    /** شركات اللاعب المعلنة، أو عروض الشركة وفرصها المفتوحة. */
    companies: z.array(
      z.object({ id: Id, name: z.string(), logo: z.string(), colour: z.string() }),
    ),
    offers: z.array(Attachment),
  })
  .meta({ id: 'SocialPage' });

export const SocialSettings = z
  .object({
    bio: z.string(),
    messagePolicy: z.enum(['open', 'requests', 'closed']),
    policies: z.array(z.object({ id: z.string(), name: z.string(), about: z.string() })),
    limits: z.object({
      post: z.number().int(),
      message: z.number().int(),
      images: z.number().int(),
      bio: z.number().int(),
      pollHours: z.array(z.number().int()),
    }),
    /** الشركات اللي يقدر ينشر باسمها. */
    pages: z.array(z.object({ id: Id, name: z.string(), logo: z.string(), colour: z.string() })),
  })
  .meta({ id: 'SocialSettings' });

export const Campaign = z
  .object({
    id: Id,
    reference: z.string(),
    label: z.enum(['ad', 'sponsor']),
    status: z.enum(['asked', 'active', 'done', 'refused']),
    postId: Id,
    excerpt: z.string(),
    payer: z.string(),
    author: z.string(),
    /** أنا الدافع، أو أنا صاحب المنشور المرعي. */
    side: z.enum(['payer', 'author']),
    currency: Currency,
    budgetMinor: Minor,
    spentMinor: Minor,
    refundedMinor: Minor,
    priceMinor: Minor,
    reach: z.number().int(),
    engaged: z.number().int(),
    startsAt: Instant.nullable(),
    endsAt: Instant,
    createdAt: Instant,
  })
  .meta({ id: 'Campaign' });

export const Studio = z
  .object({
    followers: z.number().int(),
    newFollowers: z.number().int(),
    posts: z.number().int(),
    engaged: z.number().int(),
    top: z.array(Post),
    verification: z.object({
      verified: z.boolean(),
      status: z.enum(['open', 'accepted', 'rejected', 'revoked']).nullable(),
      decision: z.string().nullable(),
    }),
    creator: z.object({
      eligible: z.boolean(),
      needs: z.array(z.object({ text: z.string(), done: z.boolean() })),
      payAt: Instant,
      explain: z.string(),
    }),
    earnings: z.array(
      z.object({
        day: z.string(),
        source: z.enum(['pool', 'sponsor']),
        engaged: z.number().int(),
        sharePpm: z.number().int(),
        amountMinor: Minor,
        currency: Currency,
      }),
    ),
    campaigns: z.array(Campaign),
    ad: z.object({
      reachMinor: Minor,
      minBudgetMinor: Minor,
      maxBudgetMinor: Minor,
      days: z.array(z.number().int()),
      currency: Currency,
    }),
  })
  .meta({ id: 'Studio' });

export const ChatMessage = z
  .object({
    id: Id,
    seq: z.number().int(),
    kind: z.enum(['text', 'event']),
    author: PlayerCard,
    mine: z.boolean(),
    status: z.enum(['live', 'deleted', 'removed']),
    body: z.string(),
    picture: Picture.nullable(),
    attachment: Attachment.nullable(),
    createdAt: Instant,
  })
  .meta({ id: 'ChatMessage' });

export const ChatThread = z
  .object({
    id: Id,
    kind: z.enum(['direct', 'group']),
    name: z.string(),
    /** الطرف الثاني في المحادثة الثنائية. */
    with: PlayerCard.nullable(),
    state: z.enum(['active', 'request', 'left']),
    owner: z.boolean(),
    members: z.number().int(),
    muted: z.boolean(),
    unread: z.number().int(),
    last: z
      .object({ text: z.string(), mine: z.boolean(), author: z.string(), at: Instant })
      .nullable(),
    at: Instant,
  })
  .meta({ id: 'ChatThread' });

export const ChatPage = z
  .object({
    thread: ChatThread,
    members: z.array(
      z.object({ player: PlayerCard, role: z.enum(['owner', 'member']), waiting: z.boolean() }),
    ),
    messages: z.array(ChatMessage),
    /** رسائل أقدم من هذا الرقم. */
    before: z.number().int().nullable(),
    /** آخر رقم قراه الطرف الثاني في الثنائية. */
    seenSeq: z.number().int(),
    canSend: z.boolean(),
  })
  .meta({ id: 'ChatPage' });

const TOPICS = [
  'market',
  'company',
  'bank',
  'aviation',
  'property',
  'auction',
  'event',
  'club',
  'city',
] as const;
export const NewsItem = z
  .object({
    id: Id,
    topic: z.enum(TOPICS),
    topicName: z.string(),
    cityName: z.string().nullable(),
    title: z.string(),
    body: z.string(),
    /** وقت الحدث نفسه. */
    happenedAt: Instant,
    link: Notification.shape.link,
    /** خبر يقدر اللاعب يرفقه بمنشور. */
    shareable: z.boolean(),
  })
  .meta({ id: 'NewsItem' });

const Target = z.union([z.object({ publicNo: PublicNo }), z.object({ companyId: Id })]);
const TargetQuery = z.object({ publicNo: PublicNo.optional(), companyId: Id.optional() });
const WRITE_ERRORS = ['VALIDATION', 'NOT_FOUND', 'CONTENT_PRIVATE', 'RATE_LIMITED'] as const;

export const socialRoutes = {
  feed: route({
    method: 'GET',
    path: '/v1/social/feed',
    auth: 'player',
    summary: 'الموجز: مدينتي، الأحدث، العام، واللي أتابعهم',
    query: z.object({
      tab: z.enum(['city', 'latest', 'public', 'following']).default('city'),
      tag: z.string().trim().min(2).max(30).optional(),
      cursor: Cursor,
    }),
    response: PostList,
  }),
  trends: route({
    method: 'GET',
    path: '/v1/social/trends',
    auth: 'player',
    summary: 'الوسوم الرائجة بعدد الكتّاب المختلفين آخر 24 ساعة',
    response: z.object({
      items: z.array(
        z.object({ tag: z.string(), posts: z.number().int(), authors: z.number().int() }),
      ),
    }),
  }),
  post: route({
    method: 'GET',
    path: '/v1/social/posts/{id}',
    auth: 'player',
    summary: 'منشور وردوده',
    params: byId,
    query: z.object({ cursor: Cursor }),
    response: z.object({
      post: Post,
      parent: Post.nullable(),
      replies: z.array(Post),
      nextCursor: z.string().nullable(),
    }),
    errors: ['NOT_FOUND'],
  }),
  createPost: route({
    method: 'POST',
    path: '/v1/social/posts',
    auth: 'player',
    idempotent: true,
    summary: 'منشور أو رد أو مشاركة',
    body: z.object({
      body: Written(0, 500).default(''),
      companyId: Id.optional(),
      media: z.array(Id).max(4).default([]),
      poll: z
        .object({ options: z.array(Written(1, 40)).min(2).max(4), hours: z.number().int() })
        .optional(),
      attachment: AttachmentRef.optional(),
      replyTo: Id.optional(),
      share: Id.optional(),
      sponsorable: z.boolean().default(false),
    }),
    response: Post,
    errors: [...WRITE_ERRORS, 'FORBIDDEN', 'MEDIA_INVALID', 'ANSWERED', 'COMPANY_INACTIVE'],
  }),
  deletePost: route({
    method: 'DELETE',
    path: '/v1/social/posts/{id}',
    auth: 'player',
    summary: 'حذف منشوري',
    params: byId,
    response: Ok,
    errors: ['NOT_FOUND'],
  }),
  likePost: route({
    method: 'POST',
    path: '/v1/social/posts/{id}/like',
    auth: 'player',
    summary: 'إعجاب أو سحبه',
    params: byId,
    body: z.object({ on: z.boolean() }),
    response: z.object({ likes: z.number().int(), liked: z.boolean() }),
    errors: ['NOT_FOUND', 'RATE_LIMITED'],
  }),
  votePoll: route({
    method: 'POST',
    path: '/v1/social/posts/{id}/vote',
    auth: 'player',
    summary: 'صوت واحد في الاستطلاع',
    params: byId,
    body: z.object({ choice: z.number().int().min(0).max(3) }),
    response: Post,
    errors: ['NOT_FOUND', 'STAGE_PASSED', 'ANSWERED'],
  }),
  appealPost: route({
    method: 'POST',
    path: '/v1/social/posts/{id}/appeal',
    auth: 'player',
    summary: 'اعتراض على إزالة منشوري',
    params: byId,
    body: z.object({ note: Note }),
    response: Post,
    errors: ['NOT_FOUND', 'STAGE_PASSED'],
  }),
  attachment: route({
    method: 'GET',
    path: '/v1/social/attachments/{kind}/{id}',
    auth: 'player',
    summary: 'معاينة مرفق قبل نشره',
    params: AttachmentRef,
    response: Attachment,
    errors: ['NOT_FOUND'],
  }),
  attachables: route({
    method: 'GET',
    path: '/v1/social/attachables',
    auth: 'player',
    summary: 'عروضي ومزاداتي ووظائفي وشركاتي اللي أقدر أرفقها',
    response: z.object({ items: z.array(Attachment) }),
  }),
  playerPage: route({
    method: 'GET',
    path: '/v1/social/players/{publicNo}',
    auth: 'player',
    summary: 'صفحة لاعب',
    params: z.object({ publicNo: PublicNo }),
    response: SocialPage,
    errors: ['NOT_FOUND'],
  }),
  companyPage: route({
    method: 'GET',
    path: '/v1/social/companies/{id}',
    auth: 'player',
    summary: 'صفحة شركة',
    params: byId,
    response: SocialPage,
    errors: ['NOT_FOUND'],
  }),
  pagePosts: route({
    method: 'GET',
    path: '/v1/social/pages/posts',
    auth: 'player',
    summary: 'منشورات صفحة',
    query: TargetQuery.extend({ cursor: Cursor }),
    response: PostList,
    errors: ['NOT_FOUND', 'VALIDATION'],
  }),
  people: route({
    method: 'GET',
    path: '/v1/social/pages/people',
    auth: 'player',
    summary: 'المتابعون، أو اللي يتابعهم',
    query: TargetQuery.extend({ side: z.enum(['followers', 'following']), cursor: Cursor }),
    response: z.object({ items: z.array(PlayerCard), nextCursor: z.string().nullable() }),
    errors: ['NOT_FOUND', 'VALIDATION'],
  }),
  follow: route({
    method: 'POST',
    path: '/v1/social/follow',
    auth: 'player',
    summary: 'متابعة لاعب أو شركة أو تركها',
    body: z.object({ target: Target, on: z.boolean() }),
    response: z.object({ followers: z.number().int(), iFollow: z.boolean() }),
    errors: ['NOT_FOUND', 'VALIDATION', 'RATE_LIMITED'],
  }),
  mutePlayer: route({
    method: 'POST',
    path: '/v1/social/mute',
    auth: 'player',
    summary: 'كتم لاعب أو فكه',
    body: z.object({ publicNo: PublicNo, on: z.boolean() }),
    response: Ok,
    errors: ['NOT_FOUND', 'VALIDATION'],
  }),
  socialSettings: route({
    method: 'GET',
    path: '/v1/social/settings',
    auth: 'player',
    summary: 'نبذتي ومين يراسلني',
    response: SocialSettings,
  }),
  updateSocial: route({
    method: 'PATCH',
    path: '/v1/social/settings',
    auth: 'player',
    summary: 'تعديل النبذة وإعداد الرسائل',
    body: z.object({
      bio: Written(0, 160).optional(),
      messagePolicy: z.enum(['open', 'requests', 'closed']).optional(),
    }),
    response: SocialSettings,
    errors: ['VALIDATION', 'CONTENT_PRIVATE'],
  }),
  uploadMedia: route({
    method: 'POST',
    path: '/v1/media',
    auth: 'player',
    summary: 'رفع صورة مضغوطة. الخادم ينظفها من بيانات الموقع والجهاز',
    body: z.object({ data: z.string().min(100).max(560_000) }),
    response: Picture.extend({ id: Id }),
    errors: ['MEDIA_INVALID', 'RATE_LIMITED'],
  }),

  /* ---------- صناع المحتوى والإعلان ---------- */

  studio: route({
    method: 'GET',
    path: '/v1/social/studio',
    auth: 'player',
    summary: 'أداء حسابي وأرباحه وإعلاناته',
    response: Studio,
  }),
  requestVerification: route({
    method: 'POST',
    path: '/v1/social/verification',
    auth: 'player',
    idempotent: true,
    summary: 'طلب توثيق يراجعه مشرف. ما له علاقة بالاشتراك',
    body: z.object({ companyId: Id.optional(), note: Note }),
    response: Ok,
    errors: [
      'VALIDATION',
      'NOT_FOUND',
      'FORBIDDEN',
      'CASE_EXISTS',
      'STAGE_PASSED',
      'COMPANY_INACTIVE',
    ],
  }),
  startCampaign: route({
    method: 'POST',
    path: '/v1/social/campaigns',
    auth: 'player',
    idempotent: true,
    summary: 'إعلان عن منشوري أو رعاية منشور غيري',
    body: z.object({
      postId: Id,
      budgetMinor: PositiveMinor,
      days: z.number().int().min(1).max(30),
      companyId: Id.optional(),
      accountId: Id.optional(),
    }),
    response: Campaign,
    errors: [
      'VALIDATION',
      'NOT_FOUND',
      'FORBIDDEN',
      'INSUFFICIENT_FUNDS',
      'AMOUNT_TOO_SMALL',
      'AD_OPEN',
      'NOT_SPONSORABLE',
      'COMPANY_INACTIVE',
      'ACCOUNT_UNAVAILABLE',
    ],
  }),
  answerCampaign: route({
    method: 'POST',
    path: '/v1/social/campaigns/{id}/answer',
    auth: 'player',
    idempotent: true,
    summary: 'موافقة صاحب المنشور على الرعاية أو رفضها',
    params: byId,
    body: z.object({ accept: z.boolean() }),
    response: Campaign,
    errors: ['NOT_FOUND', 'STAGE_PASSED'],
  }),
  stopCampaign: route({
    method: 'POST',
    path: '/v1/social/campaigns/{id}/stop',
    auth: 'player',
    idempotent: true,
    summary: 'إيقاف الإعلان ورجوع الباقي',
    params: byId,
    response: Campaign,
    errors: ['NOT_FOUND', 'STAGE_PASSED'],
  }),

  /* ---------- الرسائل ---------- */

  threads: route({
    method: 'GET',
    path: '/v1/messages',
    auth: 'player',
    summary: 'المحادثات أو طلبات المراسلة',
    query: z.object({ tab: z.enum(['active', 'request']).default('active') }),
    response: z.object({
      items: z.array(ChatThread),
      requests: z.number().int(),
      unread: z.number().int(),
    }),
  }),
  thread: route({
    method: 'GET',
    path: '/v1/messages/{id}',
    auth: 'player',
    summary: 'محادثة ورسائلها من الأحدث',
    params: byId,
    query: z.object({ before: z.coerce.number().int().positive().optional() }),
    response: ChatPage,
    errors: ['NOT_FOUND'],
  }),
  openDirect: route({
    method: 'POST',
    path: '/v1/messages/direct',
    auth: 'player',
    summary: 'يفتح محادثة مع لاعب',
    body: z.object({ publicNo: PublicNo }),
    response: z.object({ id: Id }),
    errors: ['NOT_FOUND', 'MESSAGES_CLOSED', 'VALIDATION'],
  }),
  createGroup: route({
    method: 'POST',
    path: '/v1/messages/groups',
    auth: 'player',
    idempotent: true,
    summary: 'مجموعة جديدة',
    body: z.object({ name: Written(2, 40), members: z.array(PublicNo).min(1).max(49) }),
    response: z.object({ id: Id }),
    errors: [
      'NOT_FOUND',
      'VALIDATION',
      'CONTENT_PRIVATE',
      'RATE_LIMITED',
      'MESSAGES_CLOSED',
      'GROUP_FULL',
    ],
  }),
  updateGroup: route({
    method: 'PATCH',
    path: '/v1/messages/{id}',
    auth: 'player',
    summary: 'تغيير اسم المجموعة أو كتم التنبيهات',
    params: byId,
    body: z.object({ name: Written(2, 40).optional(), muted: z.boolean().optional() }),
    response: ChatThread,
    errors: ['NOT_FOUND', 'FORBIDDEN', 'CONTENT_PRIVATE', 'VALIDATION'],
  }),
  changeMembers: route({
    method: 'POST',
    path: '/v1/messages/{id}/members',
    auth: 'player',
    summary: 'إضافة أعضاء أو إخراج عضو',
    params: byId,
    body: z.object({
      add: z.array(PublicNo).max(49).default([]),
      remove: PublicNo.optional(),
    }),
    response: Ok,
    errors: ['NOT_FOUND', 'FORBIDDEN', 'GROUP_FULL', 'MESSAGES_CLOSED', 'VALIDATION'],
  }),
  sendMessage: route({
    method: 'POST',
    path: '/v1/messages/{id}/send',
    auth: 'player',
    idempotent: true,
    summary: 'إرسال رسالة',
    params: byId,
    body: z.object({
      body: Written(0, 1_000).default(''),
      media: Id.optional(),
      attachment: AttachmentRef.optional(),
    }),
    response: ChatMessage,
    errors: [...WRITE_ERRORS, 'MESSAGES_CLOSED', 'MEDIA_INVALID'],
  }),
  deleteMessage: route({
    method: 'DELETE',
    path: '/v1/messages/items/{id}',
    auth: 'player',
    summary: 'حذف رسالتي عند الكل',
    params: byId,
    response: Ok,
    errors: ['NOT_FOUND'],
  }),
  readThread: route({
    method: 'POST',
    path: '/v1/messages/{id}/read',
    auth: 'player',
    summary: 'قريت لين هذا الرقم',
    params: byId,
    body: z.object({ seq: z.number().int().min(0) }),
    response: Ok,
    errors: ['NOT_FOUND'],
  }),
  answerRequest: route({
    method: 'POST',
    path: '/v1/messages/{id}/answer',
    auth: 'player',
    summary: 'قبول طلب مراسلة أو دعوة مجموعة أو رفضها',
    params: byId,
    body: z.object({ accept: z.boolean() }),
    response: Ok,
    errors: ['NOT_FOUND', 'STAGE_PASSED'],
  }),
  leaveThread: route({
    method: 'POST',
    path: '/v1/messages/{id}/leave',
    auth: 'player',
    summary: 'حذف المحادثة من عندي أو الخروج من المجموعة',
    params: byId,
    response: Ok,
    errors: ['NOT_FOUND'],
  }),

  /* ---------- الأخبار ---------- */

  news: route({
    method: 'GET',
    path: '/v1/news',
    auth: 'player',
    summary: 'أخبار النظام المرتبطة بأحداث حصلت',
    query: z.object({ topic: z.enum(TOPICS).optional(), cursor: Cursor }),
    response: z.object({
      topics: z.array(z.object({ id: z.enum(TOPICS), name: z.string() })),
      items: z.array(NewsItem),
      nextCursor: z.string().nullable(),
    }),
  }),
};

const Reason = z.string().trim().min(10).max(300);
export const AdminContent = z
  .object({
    verifications: z.array(
      z.object({
        id: Id,
        reference: z.string(),
        player: z.object({ publicNo: PublicNo, displayName: z.string() }),
        companyName: z.string().nullable(),
        note: z.string(),
        followers: z.number().int(),
        createdAt: Instant,
      }),
    ),
    appeals: z.array(
      z.object({
        id: Id,
        author: z.string(),
        body: z.string(),
        reason: z.string(),
        note: z.string(),
        createdAt: Instant,
      }),
    ),
    posts: z.array(
      z.object({
        id: Id,
        author: z.object({ publicNo: PublicNo, displayName: z.string() }),
        companyName: z.string().nullable(),
        body: z.string(),
        status: z.enum(['live', 'deleted', 'removed']),
        pictures: z.array(Picture),
        likes: z.number().int(),
        replies: z.number().int(),
        createdAt: Instant,
      }),
    ),
    campaigns: z.object({
      active: z.number().int(),
      heldMinor: Minor,
    }),
  })
  .meta({ id: 'AdminContent' });

export const adminSocialRoutes = {
  adminContent: route({
    method: 'GET',
    path: '/admin/v1/content',
    auth: 'admin',
    summary: 'طلبات التوثيق والاعتراضات وآخر المنشورات',
    query: z.object({ q: z.string().trim().max(60).optional() }),
    response: AdminContent,
  }),
  adminDecideVerification: route({
    method: 'POST',
    path: '/admin/v1/content/verifications/{id}',
    auth: 'admin',
    summary: 'قبول التوثيق أو رفضه بسبب',
    params: byId,
    body: z.object({ accepted: z.boolean(), decision: Reason }),
    response: Ok,
    errors: ['STAGE_PASSED'],
  }),
  adminRevokeVerification: route({
    method: 'POST',
    path: '/admin/v1/content/verified/revoke',
    auth: 'admin',
    summary: 'سحب التوثيق بسبب',
    body: z.object({ target: Target, reason: Reason }),
    response: Ok,
    errors: ['NOT_FOUND', 'STAGE_PASSED'],
  }),
  adminRemovePost: route({
    method: 'POST',
    path: '/admin/v1/content/posts/{id}/remove',
    auth: 'admin',
    summary: 'إزالة منشور بسبب يوصل لصاحبه',
    params: byId,
    body: z.object({ reason: Reason }),
    response: Ok,
    errors: ['NOT_FOUND', 'STAGE_PASSED'],
  }),
  adminDecideRemoval: route({
    method: 'POST',
    path: '/admin/v1/content/posts/{id}/appeal',
    auth: 'admin',
    summary: 'رد على اعتراض إزالة. القبول يرجّع المنشور',
    params: byId,
    body: z.object({ accepted: z.boolean(), decision: Reason }),
    response: Ok,
    errors: ['NOT_FOUND', 'STAGE_PASSED'],
  }),
};

export type AttachmentDto = z.infer<typeof Attachment>;
export type AttachmentRefDto = z.infer<typeof AttachmentRef>;
export type PictureDto = z.infer<typeof Picture>;
export type PostDto = z.infer<typeof Post>;
export type PostAuthorDto = z.infer<typeof PostAuthor>;
export type SocialPageDto = z.infer<typeof SocialPage>;
export type SocialSettingsDto = z.infer<typeof SocialSettings>;
export type CampaignDto = z.infer<typeof Campaign>;
export type StudioDto = z.infer<typeof Studio>;
export type ChatMessageDto = z.infer<typeof ChatMessage>;
export type ChatThreadDto = z.infer<typeof ChatThread>;
export type ChatPageDto = z.infer<typeof ChatPage>;
export type NewsItemDto = z.infer<typeof NewsItem>;
export type AdminContentDto = z.infer<typeof AdminContent>;
