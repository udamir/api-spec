import { defineConfig } from "vite-plus"

/** The private workspace packages under `packages/lint/` (bundled into `@api-spec/lint`). */
const PACKAGES =
  "{adapters,cli,compat,core,engine,functions,kinds,library,loader,model,query,reporters,resolver,rulesets}"

/**
 * One config for the linter (`@api-spec/lint` and its private workspace packages): oxfmt, oxlint (type-aware, with type
 * check), vitest and the one `vp pack` build. Quality gates: cyclomatic complexity <= 10 per function, nesting <= 4,
 * functions <= 60 lines, files <= 400 lines, no `any`, no non-null assertions, no floating promises, 100 % coverage of
 * `<package>/src` and of `src` (the facade's entries).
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
      `${PACKAGES}/test/fixtures/**`,
      "rulesets/src/schemas/**",
      "bench/results/**",
    ],
  },
  lint: {
    ignorePatterns: [
      "**/node_modules/**",
      "**/dist/**",
      "coverage/**",
      `${PACKAGES}/test/fixtures/**`,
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
        files: ["**/*.test.ts", `${PACKAGES}/test/**`, "test-support/**", "scripts/**", "bench/**"],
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
        files: ["cli/src/main.ts", "cli/src/io.ts"],
        rules: { "no-console": "off" },
      },
    ],
  },
  test: {
    pool: "forks",
    testTimeout: 120_000,
    include: [`${PACKAGES}/src/**/*.test.ts`, `${PACKAGES}/test/**/*.test.ts`, "src/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: [`${PACKAGES}/src/**/*.ts`, "src/**/*.ts"],
      exclude: ["**/src/**/*.test.ts", "**/src/**/types.ts", "cli/src/main.ts"],
      reporter: ["text-summary", "json-summary"],
      thresholds: { lines: 100, functions: 100, statements: 100, branches: 100 },
    },
  },
  // One build: the entries of `@api-spec/lint` and the process entries its code starts (pool workers, protobuf chunk
  // workers, the module hook's loader thread), each next to the chunks that load it; the private workspace packages
  // are bundled, shared code split into chunks loaded on first use.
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
      cli: "src/cli.ts",
      worker: "library/src/worker.ts",
      "proto-chunk-worker": "adapters/src/proto/chunk-worker.ts",
      "async-hooks": "compat/src/hook/async-hooks.ts",
    },
    format: ["esm"],
    platform: "node",
    target: "node22",
    dts: true,
    sourcemap: true,
    clean: true,
    fixedExtension: true,
    deps: { alwaysBundle: [/^@api-spec\/lint-/] },
    inputOptions: { resolve: { conditionNames: ["source", "import", "default"] } },
  },
})
