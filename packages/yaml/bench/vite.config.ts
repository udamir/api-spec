import { defineConfig } from "vite-plus"

/**
 * `@api-spec/yaml-bench`: oxfmt and oxlint (type-aware, with type check) for the benchmark scripts, with the rules of
 * the package's tests (no size or complexity limits; printing allowed).
 */
export default defineConfig({
  fmt: {
    semi: false,
    printWidth: 120,
    ignorePatterns: ["results/**", "**/*.{md,json,yaml,yml,html}"],
  },
  lint: {
    ignorePatterns: ["**/node_modules/**", "results/**"],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    options: { typeAware: true, typeCheck: true },
    categories: { correctness: "error", suspicious: "error" },
    rules: {
      "vite-plus/prefer-vite-plus-imports": "error",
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
    },
  },
})
