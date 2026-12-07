import { defineConfig } from "vite-plus"

/** The parity runner lints with aspec lint's sources (`@api-spec/jv` and `@api-spec/yaml` through their `source` export condition). */
export default defineConfig({
  resolve: { conditions: ["source"] },
  ssr: { resolve: { conditions: ["source"], externalConditions: ["source"] } },
  test: { pool: "forks", testTimeout: 120_000 },
})
