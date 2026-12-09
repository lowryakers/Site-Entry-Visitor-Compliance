// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/test-results/**',
      '**/playwright-report/**',
      'apps/api/src/db/schema.gen.ts',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      // `const { dropped, ...kept } = value` is how a field is left out of a copy.
      '@typescript-eslint/no-unused-vars': ['error', { ignoreRestSiblings: true }],
      // A promise nobody awaits is a job, alert or write that can fail silently.
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      'no-console': 'error',
    },
  },
  {
    files: ['**/*.js', '**/*.mjs'],
    ...tseslint.configs.disableTypeChecked,
  },
  {
    files: ['apps/api/**/*.ts'],
    languageOptions: { globals: globals.node },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['@app/web', '@app/web/*'], message: 'The API never imports the web app.' },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/api/scripts/**/*.ts'],
    rules: { 'no-console': 'off' },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
  },
  {
    // Plain scripts served as they are to the public site's pages (decision 0030).
    files: ['apps/web/public/**/*.js'],
    languageOptions: { globals: globals.browser, sourceType: 'script' },
  },
  {
    // What ships to a phone. Tests and scripts run in Node and never reach a
    // visitor, so they may validate with the real schemas.
    files: ['apps/web/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          // Contracts come in as types only, so the validation library never
          // reaches a visitor's phone. Values come from '@app/shared/locale'.
          paths: [
            {
              name: '@app/shared',
              allowTypeImports: true,
              message: "Import types only from @app/shared; values come from '@app/shared/locale'.",
            },
          ],
          patterns: [
            {
              group: ['@app/api', '@app/api/*'],
              message: 'The web app talks to the API over HTTP, using contracts from @app/shared.',
            },
          ],
        },
      ],
    },
  },
  {
    // React's rules apply to the app's own code, not to tests or scripts.
    files: ['apps/web/src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  {
    files: ['apps/web/scripts/**', 'apps/web/e2e/**', '**/*.config.ts'],
    languageOptions: { globals: globals.node },
    rules: { 'no-console': 'off' },
  },
  {
    files: ['packages/shared/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['@app/*'], message: '@app/shared depends on nothing else in this repo.' },
          ],
        },
      ],
    },
  },
);
