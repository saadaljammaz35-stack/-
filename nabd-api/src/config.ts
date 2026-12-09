export interface Config {
  accessTokenTtlSeconds: number;
  sessionTtlDays: number;
  otp: {
    ttlSeconds: number;
    maxAttempts: number;
    resendAfterSeconds: number;
    perPhonePerHour: number;
    perIpPerHour: number;
  };
  /** Browser origins allowed to call the API (the web build). Native apps send no Origin. */
  corsOrigins: string[];
}

export const defaultConfig: Config = {
  accessTokenTtlSeconds: 15 * 60,
  sessionTtlDays: 30,
  otp: {
    ttlSeconds: 5 * 60,
    maxAttempts: 5,
    resendAfterSeconds: 60,
    perPhonePerHour: 5,
    perIpPerHour: 30,
  },
  corsOrigins: [],
};

export function configFromEnv(env: Record<string, string | undefined>): Config {
  return {
    ...defaultConfig,
    corsOrigins: (env.CORS_ORIGINS ?? '')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
  };
}
