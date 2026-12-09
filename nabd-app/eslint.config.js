// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', '.expo/*', 'node_modules/*'],
  },
  {
    rules: {
      // Money is integer halalas everywhere. Floating-point parsing of amounts is a bug.
      'no-restricted-globals': [
        'error',
        { name: 'parseFloat', message: 'Use parseAmount() from @/lib/money for amounts.' },
      ],
      'no-console': ['warn', { allow: ['warn', 'error'] }],
    },
  },
]);
