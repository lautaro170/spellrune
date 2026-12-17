import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const sharedRestricted = [
  '@spellrune/server',
  '@spellrune/server/*',
  '@spellrune/client',
  '@spellrune/client/*',
  'colyseus',
  'colyseus/*',
  '@colyseus/*',
  'pixi.js',
  'pixi.js/*',
];

const simulationRestricted = [
  'colyseus',
  'colyseus/*',
  '@colyseus/*',
  '@spellrune/server/room',
  '@spellrune/server/room/*',
];

export default tseslint.config(
  {
    ignores: ['**/dist/**', '**/node_modules/**', '**/coverage/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{js,mjs}'],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },
  {
    files: ['**/*.ts'],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.browser,
      },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    files: ['packages/shared/src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: sharedRestricted },
      ],
    },
  },
  {
    files: [
      'packages/server/src/sim/**/*.ts',
      'packages/server/src/combat/**/*.ts',
      'packages/server/src/runes/**/*.ts',
      'packages/server/src/pve/**/*.ts',
      'packages/server/src/match/**/*.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: simulationRestricted },
      ],
    },
  },
  {
    files: ['packages/client/src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            '@spellrune/server',
            '@spellrune/server/*',
            'colyseus',
            'colyseus/*',
          ],
        },
      ],
    },
  },
);
