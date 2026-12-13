import { Injectable } from '@nestjs/common';
import { DEFAULT_COMMISSION_POLICY, DEFAULT_PARTNER_PROGRAM, type CommissionPolicy, type PartnerProgramConfig, type PlatformTaxConfig } from '@tasanad/domain';
import { DbService, maybe, type Db } from '../../db/db.service.js';

/**
 * إعدادات المنصة القابلة للتحكم من لوحة المؤسس. كل تغيير يُحفظ في السجل التاريخي.
 */
export interface SettingsMap {
  'platform.vat': PlatformTaxConfig;
  'commission.policy': CommissionPolicy;
  'partners.program': PartnerProgramConfig;
  'support.contacts': { whatsapp: string | null; email: string | null };
  'onboarding.sla': { minBusinessDays: number; maxBusinessDays: number };
  'subscription.policy': { graceDays: number; retentionDays: number };
}

export const SETTINGS_DEFAULTS: SettingsMap = {
  // الوضع الضريبي للمنصة لم يُحسم بعد: لا تُضاف ولا تُفترض ضريبة حتى يضبطها المؤسس قبل التشغيل التجاري.
  'platform.vat': { mode: 'NONE', rateBp: 1500 },
  'commission.policy': DEFAULT_COMMISSION_POLICY,
  'partners.program': DEFAULT_PARTNER_PROGRAM,
  // لا نخترع أرقام تواصل: تُضبط من لوحة المؤسس
  'support.contacts': { whatsapp: null, email: null },
  'onboarding.sla': { minBusinessDays: 1, maxBusinessDays: 5 },
  'subscription.policy': { graceDays: 15, retentionDays: 90 },
};

export type SettingKey = keyof SettingsMap;

@Injectable()
export class SettingsService {
  constructor(private readonly db: DbService) {}

  async get<K extends SettingKey>(key: K, db?: Db): Promise<SettingsMap[K]> {
    const run = async (c: Db) => {
      const r = await maybe<{ value: SettingsMap[K] }>(c, `SELECT value FROM system_settings WHERE key = $1`, [key]);
      return r ? { ...SETTINGS_DEFAULTS[key], ...r.value } : SETTINGS_DEFAULTS[key];
    };
    return db ? run(db) : this.db.platform(run);
  }

  async all(): Promise<SettingsMap> {
    return this.db.platform(async (db) => {
      const out = { ...SETTINGS_DEFAULTS } as Record<string, unknown>;
      for (const r of (await db.query(`SELECT key, value FROM system_settings`)).rows as { key: string; value: object }[]) {
        if (r.key in out) out[r.key] = { ...(out[r.key] as object), ...r.value };
      }
      return out as unknown as SettingsMap;
    });
  }

  async set<K extends SettingKey>(db: Db, key: K, value: SettingsMap[K], userId: string | null): Promise<void> {
    const old = await maybe<{ value: unknown }>(db, `SELECT value FROM system_settings WHERE key=$1 FOR UPDATE`, [key]);
    await db.query(
      `INSERT INTO system_settings (key, value, updated_by, updated_at) VALUES ($1,$2,$3,now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [key, JSON.stringify(value), userId],
    );
    await db.query(`INSERT INTO system_settings_history (key, old_value, new_value, changed_by) VALUES ($1,$2,$3,$4)`, [
      key,
      old ? JSON.stringify(old.value) : null,
      JSON.stringify(value),
      userId,
    ]);
  }
}
