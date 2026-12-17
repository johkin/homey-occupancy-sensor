import js from '@eslint/js';
import ts from 'typescript-eslint';

export default ts.config(
  { ignores: ['.homeybuild/'] },
  js.configs.recommended,
  ...ts.configs.recommended,
  {
    files: ['settings/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: { document: 'readonly' },
    },
    rules: { '@typescript-eslint/no-unused-vars': 'off', 'no-unused-vars': 'error' },
  },
);
