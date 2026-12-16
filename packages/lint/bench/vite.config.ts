import { defineConfig } from "vite-plus"

/**
 * The benchmark project's checks (oxfmt, oxlint with type check), as for `@api-spec/lint`'s `test/` and `scripts/`:
 * benchmarks are scripts, so the size and complexity limits of `src/` do not apply. Benchmarks run from source with
 * `node --conditions=source` or against the built packages.
 */
export default defineConfig({
  resolve: { conditions: ["source"] },
  fmt: {
    semi: false,
    printWidth: 120,
    ignorePatterns: ["**/node_modules/**", "**/*.{md,json,yaml,yml,proto}", "results/**", "lib/config/**"],
  },
  lint: {
    ignorePatterns: ["**/node_modules/**", "results/**", "lib/config/**"],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    options: { typeAware: true, typeCheck: true },
    categories: { correctness: "error", suspicious: "error" },
    rules: {
      "vite-plus/prefer-vite-plus-imports": "error",
      "max-params": ["error", { max: 4 }],
      eqeqeq: ["error", "always", { null: "ignore" }],
      "import/no-cycle": "error",
      "typescript/no-explicit-any": "error",
      "typescript/no-floating-promises": "error",
      "typescript/no-misused-promises": "error",
      "typescript/await-thenable": "error",
      "typescript/switch-exhaustiveness-check": "error",
      "typescript/consistent-type-imports": "error",
      "unicorn/no-array-sort": "off",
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
})
