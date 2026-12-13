import { Controller, Get } from '@nestjs/common';
import { Public } from './common/auth-context.js';
import { DbService } from './db/db.service.js';

@Controller('health')
export class HealthController {
  constructor(private readonly db: DbService) {}

  @Public()
  @Get()
  async health() {
    const started = Date.now();
    await this.db.platform((db) => db.query('SELECT 1'));
    return { status: 'ok', db: 'ok', dbLatencyMs: Date.now() - started, time: new Date().toISOString() };
  }
}
