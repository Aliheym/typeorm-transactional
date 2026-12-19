const js = require('@eslint/js');
const tseslint = require('typescript-eslint');
const prettierRecommended = require('eslint-plugin-prettier/recommended');
const globals = require('globals');

module.exports = tseslint.config(
  {
    ignores: ['eslint.config.js', 'jest.config.js', 'tests/**'],
  },
  js.configs.recommended,
  tseslint.configs.recommendedTypeChecked,
  prettierRecommended,
  {
    languageOptions: {
      parserOptions: {
        project: 'tsconfig.json',
        tsconfigRootDir: __dirname,
      },
      globals: globals.node,
    },
    rules: {
      '@typescript-eslint/member-ordering': ['error'],
      '@typescript-eslint/no-explicit-any': ['warn'],
      '@typescript-eslint/no-unused-vars': ['warn'],
      '@typescript-eslint/no-redundant-type-constituents': ['off'],

      indent: 'off',
      quotes: ['error', 'single', { avoidEscape: true }],
      'linebreak-style': ['error', 'unix'],

      'no-use-before-define': ['error', { functions: false, classes: true, variables: true }],
      '@typescript-eslint/explicit-function-return-type': 'off',
      '@typescript-eslint/no-use-before-define': [
        'error',
        { functions: false, classes: true, variables: true, typedefs: true },
      ],
      '@typescript-eslint/explicit-module-boundary-types': 'off',
      '@typescript-eslint/no-redeclare': ['error', { ignoreDeclarationMerge: true }],

      '@typescript-eslint/explicit-member-accessibility': [
        'error',
        {
          accessibility: 'explicit',
          overrides: {
            accessors: 'no-public',
            constructors: 'no-public',
          },
        },
      ],

      'no-console': ['warn'],
      'eol-last': ['error', 'always'],
      complexity: ['error', 13],
      'max-depth': ['error', 4],
      'max-lines': [
        'error',
        {
          max: 300,
          skipBlankLines: true,
          skipComments: true,
        },
      ],
      'max-lines-per-function': [
        'error',
        {
          max: 150,
          skipBlankLines: true,
          skipComments: true,
          IIFEs: true,
        },
      ],
      'max-nested-callbacks': ['error', 3],
      'max-params': ['error', 5],
      'max-statements': ['error', 22],
      'max-statements-per-line': 2,

      'func-style': ['error', 'expression'],

      '@typescript-eslint/unbound-method': ['off'],

      '@typescript-eslint/no-unsafe-assignment': ['off'],

      '@typescript-eslint/no-unsafe-member-access': ['off'],

      '@typescript-eslint/no-unsafe-return': ['off'],

      '@typescript-eslint/no-misused-promises': [
        'error',
        {
          checksVoidReturn: false,
        },
      ],
    },
  },
);
