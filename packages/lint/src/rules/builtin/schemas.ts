// The document schemas: Spectral's OpenAPI 2.0, 3.0, 3.1 and 3.2 schemas with the schemas they reference (vendored
// from @stoplight/spectral-rulesets 1.23.1 `src/oas/schemas`, see `schemas/*/README.md`), and the AsyncAPI schemas of
// `@asyncapi/specs` (the version Spectral 6.17.1 uses). Both are loaded on first use.

import type { AsyncApiSpecs, OasDocumentSchemas } from "../functions.ts"

/** The schemas `createOasDocumentSchema` takes. */
export const loadOasSchemas = async (): Promise<OasDocumentSchemas> => {
  const [oas2_0, oas3_0, oas3_1, oas3_2, draft4, draft2020, validation, dialect31, meta31, dialect32, meta32] =
    await Promise.all([
      import("../schemas/oas/v2.0.json", { with: { type: "json" } }),
      import("../schemas/oas/v3.0.json", { with: { type: "json" } }),
      import("../schemas/oas/v3.1/index.json", { with: { type: "json" } }),
      import("../schemas/oas/v3.2/index.json", { with: { type: "json" } }),
      import("../schemas/json-schema/draft-04.json", { with: { type: "json" } }),
      import("../schemas/json-schema/draft-2020-12/index.json", { with: { type: "json" } }),
      import("../schemas/json-schema/draft-2020-12/validation.json", { with: { type: "json" } }),
      import("../schemas/oas/v3.1/dialect.schema.json", { with: { type: "json" } }),
      import("../schemas/oas/v3.1/meta.schema.json", { with: { type: "json" } }),
      import("../schemas/oas/v3.2/dialect.schema.json", { with: { type: "json" } }),
      import("../schemas/oas/v3.2/meta.schema.json", { with: { type: "json" } }),
    ])
  return {
    oas2_0: oas2_0.default,
    oas3_0: oas3_0.default,
    oas3_1: oas3_1.default,
    oas3_2: oas3_2.default,
    references: [draft4, draft2020, validation, dialect31, meta31, dialect32, meta32].map((module) => module.default),
  }
}

/** `@asyncapi/specs`' `schemas` (`"2.0.0"` … `"3.1.0"`). */
export const loadAsyncApiSpecs = async (): Promise<AsyncApiSpecs> => (await import("@asyncapi/specs")).default.schemas
