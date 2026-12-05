import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-restricted-syntax': [
        'error',
        {
          selector: "MemberExpression[object.name='Math'][property.name='random']",
          message: 'Math.random is forbidden in engines and data: results must be reproducible. Use a seeded PRNG.',
        },
      ],
    },
  },
  globalIgnores([
    '.next/**',
    'out/**',
    'ios/**',
    'build/**',
    'next-env.d.ts',
    'public/vendor/**',
    'public/sw.js',
    'playwright-report/**',
    'test-results/**',
  ]),
]);
