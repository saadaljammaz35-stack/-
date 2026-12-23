import js from '@eslint/js';
import tseslint from 'typescript-eslint';

/**
 * قواعد السلامة المالية التي لا يعبّر عنها نظام الأنواع:
 * المبالغ bigint بأصغر وحدة، والعشوائية التي تحمي شيئاً تأتي من مولّد آمن، والوعود لا تُترك بلا متابعة.
 */
const money = {
  'no-restricted-globals': [
    'error',
    {
      name: 'parseFloat',
      message: 'المبالغ أعداد صحيحة بالهللة. استعمل parseMajor من @sumu/economy.',
    },
  ],
  'no-restricted-properties': [
    'error',
    {
      object: 'Math',
      property: 'random',
      message: 'استعمل مولّداً آمناً (crypto) أو عشوائية ببذرة ثابتة.',
    },
    { object: 'Number', property: 'parseFloat', message: 'لا يُحفظ مبلغ في رقم عائم.' },
  ],
};

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.expo/**',
      '.data/**',
      'docs/**',
      'test-results/**',
      'playwright-report/**',
      'apps/mobile/ios/**',
      'apps/mobile/android/**',
      'apps/mobile/src/theme/art.ts',
      '**/*.d.ts',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      ...money,
      eqeqeq: ['error', 'always'],
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': [
        'error',
        { checksVoidReturn: { attributes: false } },
      ],
      '@typescript-eslint/await-thenable': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': [
        'error',
        { considerDefaultExhaustiveForUnions: true },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-non-null-assertion': 'off',
      // TypeScript يفحص الأسماء غير المعرّفة بدقة أعلى.
      'no-undef': 'off',
    },
  },
  {
    files: ['packages/**/*.ts', 'apps/api/**/*.ts', 'apps/worker/**/*.ts'],
    ignores: ['**/*.test.ts', '**/testing/**'],
    rules: { 'no-console': ['error', { allow: ['warn', 'error', 'info'] }] },
  },
  {
    // أصول الجوال تُربط بـ require لأن Metro يحلّها وقت البناء.
    files: ['apps/mobile/**/*.{ts,tsx,js}'],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
);
