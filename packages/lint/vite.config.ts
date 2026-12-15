import { defineConfig } from "vite-plus"

/**
 * One config for the linter: oxfmt, oxlint (type-aware, with type check), vitest and the one `vp pack` build. Quality
 * gates: cyclomatic complexity <= 10 per function, nesting <= 4, functions <= 60 lines, files <= 400 lines, no `any`, no
 * non-null assertions, no floating promises, 100 % coverage of `src`. Tests live in `test/`, mirroring `src/`; the
 * GraphQL parity suite (`test/graphql-parity`) has its own vitest root (`pnpm test:graphql`). The benchmarks are the
 * project `bench/` (`@api-spec/lint-bench`) with its own checks.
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
      "test/**/fixtures/**",
      "test/graphql-parity/seeds/**",
      "src/rules/schemas/**",
      "bench/**",
    ],
  },
  lint: {
    ignorePatterns: ["**/node_modules/**", "**/dist/**", "coverage/**", "test/**/fixtures/**", "bench/**"],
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
        files: ["test/**", "scripts/**"],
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
    exclude: ["test/graphql-parity/**", "**/node_modules/**"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/**/types.ts"],
      reporter: ["text-summary", "json-summary"],
      thresholds: { lines: 100, functions: 100, statements: 100, branches: 100 },
    },
  },
  // One build: the entries of `@api-spec/lint` and the process entries its code starts (pool workers, protobuf chunk
  // workers, the module hook's loader thread), each next to the chunks that load it; shared code is split into chunks
  // loaded on first use.
  pack: {
    entry: {
      index: "src/index.ts",
      embed: "src/embed.ts",
      rule: "src/rule.ts",
      kinds: "src/kinds.ts",
      convert: "src/convert.ts",
      compat: "src/compat.ts",
      reporters: "src/reporters.ts",
      "reporters-redocly": "src/reporters-redocly.ts",
      internal: "src/internal.ts",
      worker: "src/linter/worker.ts",
      "proto-chunk-worker": "src/parse/proto/chunk-worker.ts",
      "async-hooks": "src/compat/hook/async-hooks.ts",
    },
    format: ["esm"],
    platform: "node",
    target: "node22",
    dts: true,
    sourcemap: true,
    clean: true,
    fixedExtension: true,
    inputOptions: { resolve: { conditionNames: ["source", "import", "default"] } },
  },
})
