import { defineConfig } from "vite-plus"

/**
 * `@api-spec/jv`: oxfmt, oxlint (type-aware, with type check), vitest and the build, with the linter's gates
 * (cyclomatic complexity <= 10 per function, nesting <= 4, functions <= 60 lines, files <= 400 lines, no `any`,
 * no non-null assertions, no floating promises, 100 % coverage of `src`). Ajv and Spectral are the test oracle only.
 * The benchmarks are their own project in `bench/` (`@api-spec/jv-bench`), outside these gates and the package.
 */
export default defineConfig({
  fmt: {
    semi: false,
    printWidth: 120,
    ignorePatterns: ["dist/**", "coverage/**", "**/*.{md,json,yaml,yml,html}", "test/fixtures/**", "bench/**"],
  },
  lint: {
    ignorePatterns: ["**/node_modules/**", "dist/**", "coverage/**", "test/fixtures/**", "bench/**"],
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
      // oxlint 1.97 (vite-plus 1.10) reports `return voidCall()` in a `void` function; that tail call is this code's style
      "typescript/consistent-return": "off",
      "unicorn/no-array-sort": "off",
    },
    overrides: [
      {
        files: ["test/**"],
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
    ],
  },
  test: {
    pool: "forks",
    testTimeout: 120_000,
    include: ["test/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/**/types.ts"],
      reporter: ["text-summary", "json-summary"],
      thresholds: { lines: 100, functions: 100, statements: 100, branches: 100 },
    },
  },
  pack: {
    entry: { index: "src/index.ts", examples: "src/examples.ts", internal: "src/internal.ts" },
    format: ["esm"],
    platform: "neutral",
    target: "node22",
    dts: true,
    sourcemap: true,
    clean: true,
    fixedExtension: true,
  },
})
