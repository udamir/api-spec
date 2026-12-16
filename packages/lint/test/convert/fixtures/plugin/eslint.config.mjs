export default [
  {
    files: ["**/*.graphql"],
    rules: {
      "@graphql-eslint/naming-convention": ["error", { types: "PascalCase" }],
      "@graphql-eslint/require-description": "warn",
      "no-console": "error",
    },
  },
]
