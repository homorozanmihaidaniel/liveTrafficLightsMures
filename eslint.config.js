// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', 'calibrator/data/*'],
  },
  {
    files: ['calibrator/**/*.js'],
    languageOptions: {
      globals: {
        Buffer: 'readonly',
        __dirname: 'readonly',
        process: 'readonly',
      },
    },
  },
  {
    files: ['calibrator/public/**/*.js'],
    languageOptions: {
      globals: {
        L: 'readonly',
      },
    },
  },
]);
