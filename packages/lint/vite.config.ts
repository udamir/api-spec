import { defineConfig } from "vite-plus"

/**
 * One config for the whole workspace: oxfmt, oxlint (type-aware, with type check) and vitest.
 * Quality gates: cyclomatic complexity <= 10 per function, nesting <= 4, functions <= 60 lines,
 * files <= 400 lines, no `any`, no non-null assertions, no floating promises, 100 % coverage of
 * `packages/<name>/src`. Each package builds itself with `vp pack` (its own `vite.config.ts`).
 */
export default defineConfig({
  resolve: { conditions: ["source"] },
  ssr: { resolve: { conditions: ["source"], externalConditions: ["source"] } },
  fmt: {
    semi: false,
    printWidth: 120,
    ignorePatterns: [
      "**/dist/**",
      "coverage/**",
      "**/*.{md,json,yaml,yml,html,proto}",
      "packages/*/test/fixtures/**",
      "packages/rulesets/src/schemas/**",
      "bench/results/**",
    ],
  },
  lint: {
    ignorePatterns: [
      "**/node_modules/**",
      "**/dist/**",
      "coverage/**",
      "packages/*/test/fixtures/**",
      "bench/results/**",
    ],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    options: { typeAware: true, typeCheck: true },
    categories: { correctness: "error", suspicious: "error" },
    rules: {
      "vite-plus/prefer-vite-plus-imports": "error",
      complexity: ["error", { max: 10 }],
      "max-depth": ["error", { max: 4 }],
      "max-lines-per-function": ["error", { max: 60, skipBlankLines: true, skipComments: true }],
      "max-lines": ["error", { max: 400, skipBlankLines: true, skipComments: true }],
      "max-params": ["error", { max: 4 }],
      "max-nested-callbacks": ["error", { max: 3 }],
      "no-console": "error",
      eqeqeq: ["error", "always", { null: "ignore" }],
      "import/no-cycle": "error",
      "typescript/no-explicit-any": "error",
      "typescript/no-non-null-assertion": "error",
      "typescript/no-floating-promises": "error",
      "typescript/no-misused-promises": "error",
      "typescript/await-thenable": "error",
      "typescript/no-unsafe-argument": "error",
      "typescript/no-unsafe-assignment": "error",
      "typescript/no-unsafe-call": "error",
      "typescript/no-unsafe-member-access": "error",
      "typescript/no-unsafe-return": "error",
      "typescript/switch-exhaustiveness-check": "error",
      "typescript/consistent-type-imports": "error",
      "unicorn/no-array-sort": "off",
    },
    overrides: [
      {
        files: ["**/*.test.ts", "packages/*/test/**", "test-support/**", "scripts/**", "bench/**"],
        rules: {
          "max-lines-per-function": "off",
          "max-lines": "off",
          "max-nested-callbacks": "off",
          complexity: "off",
          "max-depth": "off",
          "typescript/no-non-null-assertion": "off",
          "typescript/no-unsafe-type-assertion": "off",
          "typescript/no-unsafe-assignment": "off",
          "typescript/no-unsafe-member-access": "off",
          "typescript/no-unsafe-argument": "off",
          "typescript/no-unsafe-call": "off",
          "typescript/no-unsafe-return": "off",
          "no-console": "off",
        },
      },
      {
        files: ["packages/cli/src/main.ts", "packages/cli/src/io.ts"],
        rules: { "no-console": "off" },
      },
    ],
  },
  test: {
    pool: "forks",
    testTimeout: 120_000,
    include: ["packages/*/src/**/*.test.ts", "packages/*/test/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["packages/*/src/**/*.ts"],
      exclude: ["packages/*/src/**/*.test.ts", "packages/*/src/**/types.ts", "packages/cli/src/main.ts"],
      reporter: ["text-summary", "json-summary"],
      thresholds: { lines: 100, functions: 100, statements: 100, branches: 100 },
    },
  },
})
