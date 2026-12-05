// Vendor-only slices of catalog rules (owner decision 2026-12-04): checks a vendor makes that native fast-lint rules do
// not, kept in the catalog so that the vendor's ids and presets reproduce the vendor's results while native
// configuration and `fast-lint:*` presets never select them.
//
// Redocly's OpenAPI 3.0 type tree reads `x-webhooks` as webhooks (path items), so every Redocly rule that visits path
// items, operations, parameters, responses, media types, schemas below them or operation servers also reports there
// (corpus evidence in design 15 §15.4: 217 `operation-tags`, 1,526 `parameter-description` results; examples at
// `#/x-webhooks/…`). OpenAPI 3.0 `x-webhooks` is an extension and is not linted natively (D-57). The list follows
// Redocly's visitors by category; each native port (C4) confirmed its rule against Redocly's unit tests and corpus (the
// path-key rules added by C4b: Redocly visits the `x-webhooks` keys as path items' keys). A rule whose Redocly aliases
// name facets has one vendor cell per facet (`x-webhooks:<facet>`), so each alias keeps its own.

export interface VendorFacetSource {
  readonly name: string
  readonly vendor: "redocly"
  readonly versions: readonly "oas3_0"[]
  readonly summary: string
  readonly rules: readonly string[]
}

export const VENDOR_FACETS: readonly VendorFacetSource[] = [
  {
    name: "x-webhooks",
    vendor: "redocly",
    versions: ["oas3_0"],
    summary: "OpenAPI 3.0 `x-webhooks` linted as webhooks (Redocly); an extension, not linted natively (D-57)",
    rules: [
      "path-params",
      "paths-kebab-case",
      "path-declarations-must-exist",
      "path-keys-no-trailing-slash",
      "path-http-verbs-order",
      "operation-tags",
      "operation-tag-defined",
      "operation-singular-tag",
      "operation-description",
      "operation-summary",
      "parameter-description",
      "no-unsafe-markdown",
      "operation-operationId",
      "operation-operationId-unique",
      "operation-operationId-valid-in-url",
      "operation-parameters",
      "operation-success-response",
      "operation-4xx-response",
      "operation-4xx-problem-details-rfc7807",
      "response-contains-header",
      "response-contains-property",
      "request-mime-type",
      "response-mime-type",
      "boolean-parameter-prefixes",
      "array-parameter-serialization",
      "spec-no-invalid-parameter-combinations",
      "no-server-example.com",
      "no-server-trailing-slash",
      "server-variables",
      "operation-security-defined",
      "operation-security-required",
      "typed-enum",
      "duplicated-entry-in-enum",
      "no-schema-type-mismatch",
      "no-required-schema-properties-undefined",
      "no-illogical-composition-keywords",
      "nullable-type-sibling",
      "required-string-property-missing-min-length",
      "scalar-property-missing-example",
      "valid-schema-example",
      "valid-media-example",
    ],
  },
]
