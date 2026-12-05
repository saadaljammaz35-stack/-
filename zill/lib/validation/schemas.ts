/** Zod schemas for every API input. Shared by Route Handlers and tests. */
import { z } from 'zod';
import { MAX_WALKING_SPEED_MPS, MIN_WALKING_SPEED_MPS } from '@/lib/constants/engine';

export const isoDateTime = z.iso.datetime({ offset: true });
export const lng = z.number().finite().min(-180).max(180);
export const lat = z.number().finite().min(-90).max(90);
export const lngLat = z.tuple([lng, lat]);
export const datasetId = z.string().regex(/^[a-z0-9-]{1,64}$/);

/** Either coordinates or the id of a place in the dataset. */
export const pointRef = z.union([z.object({ lngLat }), z.object({ placeId: z.string().min(1).max(80) })]);

export const preferencesSchema = z.object({
  walkingSpeedPreset: z.enum(['slow', 'normal', 'fast', 'custom']).default('normal'),
  walkingSpeedMetersPerSecond: z.number().min(MIN_WALKING_SPEED_MPS).max(MAX_WALKING_SPEED_MPS).default(1.2),
  routeMode: z.enum(['fastest', 'shortest', 'shade', 'adaptive']).default('adaptive'),
  maxTimeIncreasePct: z.number().min(0).max(100).default(20),
  wheelchair: z.boolean().default(false),
  avoidSteps: z.boolean().default(false),
  avoidSteepSlopes: z.boolean().default(false),
  includeRestStop: z.boolean().default(false),
  restDwellMinutes: z.number().min(0).max(30).default(3),
  weights: z
    .object({
      directSun: z.number().min(0).max(20),
      longestContinuousSun: z.number().min(0).max(20),
      unknownExposure: z.number().min(0).max(20),
    })
    .optional(),
});

export const routesRequest = z.object({
  datasetId,
  origin: pointRef,
  destination: pointRef,
  departureIso: isoDateTime,
  preferences: preferencesSchema.default(preferencesSchema.parse({})),
  /** Extra closures for what-if analysis (Research Lab); never persisted. */
  extraClosedEdgeIds: z.array(z.string().max(120)).max(200).default([]),
  includeWeather: z.boolean().default(true),
});
export type RoutesRequest = z.infer<typeof routesRequest>;

export const shadowsRequest = z.object({
  datasetId,
  timeIso: isoDateTime,
  /** Optional clip bbox [w,s,e,n] in degrees; defaults to the dataset's routing bbox. */
  bbox: z.tuple([lng, lat, lng, lat]).optional(),
});

export const solarQuery = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  time: isoDateTime.optional(),
});

export const weatherQuery = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  date: isoDateTime.optional(),
});

export const servicesQuery = z.object({
  datasetId,
  type: z.enum(['water', 'rest', 'toilets', 'medical', 'shade']).optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
});

const restrictionWindow = {
  validFromIso: isoDateTime.nullable().default(null),
  validToIso: isoDateTime.nullable().default(null),
};

export const restrictionCreate = z
  .object({
    datasetId,
    edgeIds: z.array(z.string().min(1).max(120)).min(1).max(100),
    status: z.enum(['CLOSED', 'RESTRICTED', 'UNVERIFIED', 'OPEN']),
    reason: z.string().trim().min(3).max(300),
    ...restrictionWindow,
  })
  .refine((r) => !r.validFromIso || !r.validToIso || Date.parse(r.validFromIso) < Date.parse(r.validToIso), { message: 'validFromIso must be before validToIso', path: ['validToIso'] });

export const restrictionPatch = z
  .object({
    status: z.enum(['CLOSED', 'RESTRICTED', 'UNVERIFIED', 'OPEN']).optional(),
    reason: z.string().trim().min(3).max(300).optional(),
    validFromIso: isoDateTime.nullable().optional(),
    validToIso: isoDateTime.nullable().optional(),
  })
  .refine((p) => Object.keys(p).length > 0, { message: 'Nothing to update' });

export const servicePatch = z.object({
  datasetId,
  availability: z.enum(['AVAILABLE', 'UNAVAILABLE', 'UNKNOWN']),
  note: z.string().trim().max(300).nullable().default(null),
});

export const forecastQuery = z.object({
  datasetId,
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export const researchRunRequest = z.object({
  datasetId,
  /** Local (Asia/Riyadh) date for generated cases. */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  maxCases: z.number().int().min(1).max(120).default(40),
  preferences: preferencesSchema.partial().default({}),
});
