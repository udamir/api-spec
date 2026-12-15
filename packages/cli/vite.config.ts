import { defineConfig } from 'vite-plus';

/**
 * One config for the whole toolchain: oxfmt, oxlint (type-aware, with type check), vitest and tsdown.
 * Quality gates: cyclomatic complexity <= 8 per function, nesting <= 3, functions <= 60 lines,
 * no `any`, no non-null assertions, no floating promises, 100 % coverage of `src/`. Tests live in `test/`: unit tests
 * mirroring `src/`, the end-to-end (`test/e2e`) and load (`test/load`) suites in projects of their own.
 */
export default defineConfig({
  // `@api-spec/lint` (a workspace package) from its sources under test, as the linter's own tests run it
  resolve: { conditions: ['source'] },
  ssr: { resolve: { conditions: ['source'], externalConditions: ['source'] } },
  fmt: {
    singleQuote: true,
    printWidth: 120,
    ignorePatterns: [
      'dist/**',
      'coverage/**',
      'test/fixtures/**',
      'test/lint/fixtures/**',
      'test/**/__golden__/**',
      'test/e2e/golden/**',
    ],
  },
  lint: {
    ignorePatterns: ['dist/**', 'coverage/**', 'test/fixtures/**', 'test/lint/fixtures/**', 'test/e2e/golden/**'],
    options: { typeAware: true, typeCheck: true },
    categories: { correctness: 'error', suspicious: 'error' },
    rules: {
      complexity: ['error', { max: 8 }],
      'max-depth': ['error', { max: 3 }],
      'max-lines-per-function': ['error', { max: 60, skipBlankLines: true, skipComments: true }],
      'max-params': ['error', { max: 4 }],
      'max-nested-callbacks': ['error', { max: 3 }],
      'no-console': 'error',
      eqeqeq: 'error',
      'typescript/no-explicit-any': 'error',
      'typescript/no-non-null-assertion': 'error',
      'typescript/no-floating-promises': 'error',
      'typescript/no-misused-promises': 'error',
      'typescript/await-thenable': 'error',
      'typescript/no-unsafe-argument': 'error',
      'typescript/no-unsafe-assignment': 'error',
      'typescript/no-unsafe-call': 'error',
      'typescript/no-unsafe-member-access': 'error',
      'typescript/no-unsafe-return': 'error',
      'typescript/switch-exhaustiveness-check': 'error',
      'typescript/consistent-type-imports': 'error',
      // oxlint 1.97 (vite-plus 1.10) reports `return voidCall()` in a `void` function; that tail call is this code's style
      'typescript/consistent-return': 'off',
      'unicorn/no-array-sort': 'off',
    },
    overrides: [
      {
        files: ['test/**'],
        rules: {
          'max-lines-per-function': 'off',
          'max-nested-callbacks': 'off',
          'typescript/no-non-null-assertion': 'off',
        },
      },
      {
        // the `aspec lint` command group keeps the linter's complexity gate, under which it was written
        files: ['src/lint-command/**'],
        rules: { complexity: ['error', { max: 10 }] },
      },
      {
        // the command group's tests read JSON results and fixtures, and the parity suites print their tallies
        files: ['test/lint-command/**', 'test/lint/**'],
        rules: {
          complexity: 'off',
          'no-console': 'off',
          'typescript/no-unsafe-type-assertion': 'off',
          'typescript/no-unsafe-assignment': 'off',
        },
      },
      {
        files: ['src/cli/main.ts', 'src/cli/io.ts', 'src/lint-command/main.ts', 'src/lint-command/io.ts'],
        rules: { 'no-console': 'off' },
      },
    ],
  },
  test: {
    pool: 'forks',
    testTimeout: 120_000,
    projects: [
      // unit tests mirror `src/`; `test/lint` also holds the `aspec lint` command against Spectral's CLI harness and
      // Redocly CLI's cases
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['test/**/*.test.ts'],
          exclude: ['**/node_modules/**', 'test/e2e/**', 'test/load/**'],
        },
      },
      {
        extends: true,
        test: {
          name: 'e2e',
          include: ['test/e2e/**/*.test.ts'],
          testTimeout: 600_000,
          hookTimeout: 600_000,
          globalSetup: ['test/e2e/support/build.ts'],
        },
      },
      { extends: true, test: { name: 'load', include: ['test/load/**/*.test.ts'], testTimeout: 3_600_000 } },
    ],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/types.ts', 'src/cli/main.ts', 'src/lint-command/main.ts'],
      reporter: ['text-summary', 'json-summary', 'html'],
      thresholds: { lines: 100, functions: 100, statements: 100, branches: 100 },
    },
  },
  pack: {
    entry: { aspec: 'src/cli/main.ts', 'aspec-merge-file': 'src/merge/driverMain.ts' },
    format: ['esm'],
    platform: 'node',
    target: 'node22',
    outExtensions: () => ({ js: '.mjs' }),
    dts: false,
    sourcemap: true,
    clean: true,
    // Source modules have no import-time side effects (only the two process entries do), so a module whose exports
    // are unused is dropped together with its imports: the rule sets the CLI imports from module indexes no longer
    // pull every module and npm package into the startup chunk; each command chunk loads its own.
    treeshake: {
      moduleSideEffects: (id, external) => external || /[\\/]src[\\/](cli[\\/]main|merge[\\/]driverMain)\.ts$/.test(id),
    },
  },
});
