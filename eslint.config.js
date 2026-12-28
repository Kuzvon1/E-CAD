// @ts-check
import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

/**
 * Paketgrenzen (siehe docs/ARCHITECTURE.md): Abhängigkeiten zeigen nur zum Kern.
 * Diese Regeln erzwingen das statisch, damit Verstöße in `pnpm lint` auffallen.
 */
const nodeBuiltins = ['node:*', 'fs', 'fs/*', 'path', 'os', 'child_process', 'worker_threads'];
const uiAndRuntime = ['electron', 'react', 'react-dom', 'react/*', 'react-dom/*'];

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '.claude/**',
      // Hilfsdateien, Messprofile und der Cache von electron-builder.
      'tmp/**',
      '**/dist/**',
      '**/out/**',
      '**/build/**',
      '**/release/**',
      '**/coverage/**',
      '**/playwright-report/**',
      '**/test-results/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.node },
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      eqeqeq: ['error', 'always'],
      'no-console': 'error',
    },
  },
  {
    files: ['**/*.js', '**/*.mjs', '**/*.cjs'],
    ...tseslint.configs.disableTypeChecked,
  },
  // core: rein, keine UI, keine DB, kein Dateisystem, keine anderen @ecad-Pakete
  {
    files: ['packages/core/src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [...nodeBuiltins, ...uiAndRuntime, '@ecad/*'],
              message:
                '@ecad/core darf weder Node/Dateisystem, UI, Electron noch andere Pakete importieren.',
            },
          ],
        },
      ],
    },
  },
  // contracts: nur Typen und Konstanten, keine Laufzeitabhängigkeiten
  {
    files: ['packages/core/src/contracts/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(?!\\./)',
              message:
                'Contracts importieren nur relativ aus contracts/ (keine Laufzeitabhängigkeiten).',
            },
          ],
        },
      ],
    },
  },
  // Bibliothekspakete: keine UI/Electron, keine App-Abhängigkeit
  {
    files: ['packages/*/src/**/*.ts'],
    ignores: ['packages/core/src/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['electron', '@ecad/desktop', '@ecad/desktop/*'],
              message: 'Pakete unter packages/ dürfen Electron und die App nicht kennen.',
            },
          ],
        },
      ],
    },
  },
  // reports und io: reine Funktionen auf dem Modell; nur @ecad/core, kein Node, keine UI (Review M5 N1).
  // io bekommt Plattformfunktionen (z. B. zlib) injiziert (ADR 0037).
  {
    files: ['packages/reports/src/**/*.ts', 'packages/io/src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                ...nodeBuiltins,
                ...uiAndRuntime,
                '@ecad/*',
                '!@ecad/core',
                '@ecad/desktop/*',
              ],
              message:
                'reports und io importieren nur @ecad/core (kein Node, keine UI, keine anderen Pakete).',
            },
          ],
        },
      ],
    },
  },
  // render: Szenenaufbau und SVG-Backend sind DOM-frei (ADR 0007), damit Golden-Tests in Node laufen
  // und packages/io (PDF, M9) dieselbe Display-Liste nutzen kann.
  {
    files: ['packages/render/src/scene/**/*.ts', 'packages/render/src/svg/**/*.ts'],
    rules: {
      'no-restricted-globals': [
        'error',
        ...[
          'window',
          'document',
          'navigator',
          'requestAnimationFrame',
          'Path2D',
          'OffscreenCanvas',
          'HTMLCanvasElement',
          'CanvasRenderingContext2D',
          'performance',
        ].map((name) => ({ name, message: 'Szene/SVG müssen DOM-frei bleiben (ADR 0007).' })),
      ],
    },
  },
  // React-Regeln für alle TSX-Dateien
  {
    files: ['examples/**/*.js'],
    // Plugins kennen nur das globale Objekt `ecad` (ADR 0069).
    languageOptions: { globals: { ecad: 'readonly' } },
  },
  {
    files: ['apps/**/*.tsx'],
    ...reactHooks.configs.flat.recommended,
  },
  // Renderer: läuft in der Sandbox, kein Node, kein Electron, keine DB
  {
    files: ['apps/desktop/src/renderer/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [...nodeBuiltins, 'electron', '@ecad/db', '@ecad/db/*'],
              message: 'Der Renderer greift nur über window.ecad (Preload) auf Main zu.',
            },
          ],
        },
      ],
    },
  },
  // Plugin-Sandbox: die beiden Skripte laufen als Text in Startseite bzw. Web Worker (ADR 0068).
  {
    files: ['apps/desktop/src/plugin-sandbox/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: { ...globals.browser, ...globals.worker, ECAD_SANDBOX: 'readonly' },
    },
  },
  prettier,
);
