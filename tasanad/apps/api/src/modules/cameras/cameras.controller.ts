import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { CAMERA_LIMITS } from '@tasanad/domain';
import { Ctx, Perm, PlatformPerm, Public, Req, type AuthContext, type TasanadRequest } from '../../common/auth-context.js';
import { parse, zUuid } from '../../common/validation.js';
import { rateLimit } from '../../common/rate-limit.js';
import { Errors } from '../../common/errors.js';
import { sha256Hex } from '../../common/crypto.js';
import { CamerasService, isPayloadTooLarge, type IngestBody } from './cameras.service.js';

/** أقصى حجم لطلب الاستلام: ١٢٠ دقيقة أرقام ≈ ١٧ ك.ب — أي شيء أكبر ما هو أرقام مجمعة */
export const CAMERA_INGEST_MAX_BYTES = 32 * 1024;

const zPct = z.number().int().min(0).max(100);
const zZone = z.object({ x: zPct, y: zPct, w: zPct, h: zPct }).strict();
const zLine = z.object({ x1: zPct, y1: zPct, x2: zPct, y2: zPct }).strict();
const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const L = CAMERA_LIMITS;
/** مخطط صارم: أي حقل غير هذي (صورة، لقطة، وجه، معرّف شخص…) يُرفض الطلب كله */
const zBucket = z
  .object({
    start: z.number().int(),
    frames: z.number().int().min(1).max(L.maxFramesPerMinute),
    peopleAvg: z.number().min(0).max(L.maxPeople),
    peopleMax: z.number().int().min(0).max(L.maxPeople),
    queueAvg: z.number().min(0).max(L.maxPeople).nullable(),
    queueMax: z.number().int().min(0).max(L.maxPeople).nullable(),
    entries: z.number().int().min(0).max(L.maxEntriesPerMinute).nullable(),
    waitSeconds: z.number().int().min(0).max(L.maxWaitSeconds).nullable(),
    cpuMs: z.number().int().min(0).max(L.maxCpuMsPerMinute),
  })
  .strict();
const zIngest = z
  .object({
    source: z.enum(['SYNTHETIC', 'LIVE']),
    heartbeat: z
      .object({
        at: z.number().int(),
        streamUp: z.boolean(),
        fps: z.number().min(0).max(60).nullable(),
        latencyMs: z.number().int().min(0).max(600_000).nullable(),
        droppedFrames: z.number().int().min(0).max(1_000_000_000),
        reconnects: z.number().int().min(0).max(1_000_000),
      })
      .strict(),
    buckets: z.array(zBucket).max(L.maxBucketsPerRequest),
  })
  .strict();

function cameraToken(req: TasanadRequest): string {
  const m = /^Camera ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? '');
  if (!m) throw Errors.unauthenticated();
  return m[1]!;
}

@Controller('cameras')
export class CamerasController {
  constructor(private readonly cameras: CamerasService) {}

  @Get()
  @Perm('cameras.view')
  list(@Ctx() ctx: AuthContext) {
    return this.cameras.list(ctx);
  }

  @Get('compare')
  @Perm('cameras.view')
  compare(@Ctx() ctx: AuthContext, @Query() q: unknown) {
    const p = parse(z.object({ from: zDate.optional(), to: zDate.optional() }), q);
    return this.cameras.compare(ctx, p.from, p.to);
  }

  @Put('settings')
  @Perm('cameras.manage')
  settings(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    const b = parse(
      z.object({ queueAlertLength: z.number().int().min(2).max(100).nullable(), servicePerStaffHour: z.number().int().min(1).max(500).nullable() }).strict(),
      body,
    );
    return this.cameras.saveSettings(ctx, b);
  }

  @Post()
  @HttpCode(201)
  @Perm('cameras.manage')
  create(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    const b = parse(z.object({ branchId: zUuid, name: z.string().trim().min(2).max(60) }).strict(), body);
    return this.cameras.create(ctx, b);
  }

  @Get(':id')
  @Perm('cameras.view')
  detail(@Ctx() ctx: AuthContext, @Param('id') id: string, @Query() q: unknown) {
    const p = parse(z.object({ date: zDate.optional() }), q);
    return this.cameras.detail(ctx, parse(zUuid, id), p.date);
  }

  @Get(':id/insights')
  @Perm('cameras.view')
  insights(@Ctx() ctx: AuthContext, @Param('id') id: string, @Query() q: unknown) {
    const p = parse(z.object({ days: z.enum(['7', '14', '28']).default('7') }), q);
    return this.cameras.insights(ctx, parse(zUuid, id), Number(p.days));
  }

  @Patch(':id')
  @Perm('cameras.manage')
  update(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ name: z.string().trim().min(2).max(60).optional(), queueZone: zZone.nullable().optional(), entryLine: zLine.nullable().optional() }).strict(), body);
    return this.cameras.update(ctx, parse(zUuid, id), b);
  }

  @Post(':id/pairing-code')
  @HttpCode(200)
  @Perm('cameras.manage')
  pairingCode(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.cameras.newPairing(ctx, parse(zUuid, id));
  }

  @Post(':id/pause')
  @HttpCode(200)
  @Perm('cameras.manage')
  pause(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.cameras.pause(ctx, parse(zUuid, id));
  }

  @Post(':id/resume')
  @HttpCode(200)
  @Perm('cameras.manage')
  resume(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.cameras.resume(ctx, parse(zUuid, id));
  }

  @Delete(':id')
  @Perm('cameras.manage')
  revoke(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.cameras.revoke(ctx, parse(zUuid, id));
  }
}

/**
 * مسارات خدمة التحليل (apps/vision). بدون جلسة مستخدم: الربط برمز مؤقت، والباقي بترويسة
 * `Authorization: Camera <token>` يتحقق منها هنا (الحارس العام يتركها للمسار).
 */
@Controller('cameras/agent')
export class CameraAgentController {
  constructor(private readonly cameras: CamerasService) {}

  @Public()
  @Post('pair')
  @HttpCode(200)
  pair(@Body() body: unknown, @Req() req: TasanadRequest) {
    rateLimit(`camera-pair:${req.ip}`, 10, 600_000);
    return this.cameras.pair(parse(z.object({ code: z.string().trim().min(8).max(12) }).strict(), body).code);
  }

  @Public()
  @Get('config')
  config(@Req() req: TasanadRequest) {
    const token = cameraToken(req);
    rateLimit(`camera-agent:${sha256Hex(token).slice(0, 24)}`, 30, 60_000);
    return this.cameras.agentConfig(token);
  }

  @Public()
  @Post('ingest')
  @HttpCode(200)
  ingest(@Body() body: unknown, @Req() req: TasanadRequest) {
    const tooLarge = isPayloadTooLarge(req.rawBody?.length, CAMERA_INGEST_MAX_BYTES);
    if (tooLarge) throw tooLarge;
    const token = cameraToken(req);
    rateLimit(`camera-agent:${sha256Hex(token).slice(0, 24)}`, 30, 60_000);
    return this.cameras.ingest(token, parse(zIngest, body) as IngestBody);
  }
}

@Controller('os')
export class CamerasOsController {
  constructor(private readonly cameras: CamerasService) {}

  @Get('cameras')
  @PlatformPerm('os.overview')
  usage() {
    return this.cameras.osUsage();
  }
}
