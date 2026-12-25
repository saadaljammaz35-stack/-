import { defineConfig } from 'vitest/config';

/**
 * unit   منطق خالص بلا قاعدة ولا شبكة.
 * server تكامل على PostgreSQL حقيقي: كل ملف يأخذ قاعدة مستقلة منسوخة من قالب مُرحَّل.
 */
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: [
            'packages/{economy,contracts,ui}/src/**/*.test.ts',
            'tests/qa/economy.qa.test.ts',
          ],
        },
      },
      {
        test: {
          name: 'server',
          include: [
            'packages/server/src/**/*.test.ts',
            'tests/qa/{acceptance,boundaries}.qa.test.ts',
            'private/**/*.test.ts',
          ],
          globalSetup: ['packages/server/src/testing/global-setup.ts'],
          testTimeout: 60_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
