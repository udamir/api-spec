# Changelog

## 1.0.0-rc.1

First release of `@api-spec/jv`, the JSON Schema validator and example-validation engine of aspec lint. This is the release candidate of 1.0.0, published under the `next` dist-tag (`npm install @api-spec/jv@next`); 1.0.0 follows with the same code.

### Highlights

- **Ajv's results without Ajv.** Schemas of draft 4, 6, 7, 2019-09 and 2020-12 are prepared once and interpreted, without code generation: the verdicts, Ajv error objects and compile errors are those Ajv 8.20.0 gives with Spectral's configuration (ajv-formats "full" formats, `unevaluatedProperties`/`unevaluatedItems`, `$dynamicRef`, ajv-errors' `errorMessage` with its templates), checked against Ajv on the JSON-Schema-Test-Suite and on generated schemas. There is no Ajv at run time, and the package has no runtime dependencies.
- **Spectral's messages.** `SchemaValidator.results` returns exactly what Spectral 6.17.1's `schema` function reports (better-ajv-errors wording, suggestions, paths); `DocumentValidator` gives the results of Spectral's `oasExample` and `oasSchema` for the schemas of a document addressed by JSON pointer, with OpenAPI's request/response scope and `nullable`.
- **Example validation.** `@api-spec/jv/examples` validates the examples and defaults of OpenAPI 2.0–3.2, AsyncAPI 2.x and 3.x, Arazzo 1.x and GraphQL (GraphAPI) documents against their schemas, with the semantics of Spectral, of Redocly CLI 2.87.0 or of aspec lint's native rules (`semantics: "spectral" | "redocly" | "native"`), one validator per document. It needs neither the linter nor Node's built-in modules, so it also runs in browsers and workers.
- **Fast.** Every example check Spectral's `oasExample` makes on the 54 OpenAPI documents of aspec lint's test corpus (18,554 checks) takes 0.56 s with `DocumentValidator`, setup included, against 8.2 s in Spectral, with the same results.

### Entries

| Entry | What it is | Compatibility |
|---|---|---|
| `@api-spec/jv` | `SchemaValidator` (standalone schemas, Spectral's `schema` function), `DocumentValidator` (the schemas of one document by JSON pointer), `betterAjvErrors`, `equal` and their types | frozen: removing or changing a member needs a new major version |
| `@api-spec/jv/examples` | `exampleValidator`, `validateExample`, `exampleSites`, `schemaPositions`, `holdsExamples` and their types | frozen |
| `@api-spec/jv/internal` | the Spectral function kernels `@api-spec/lint` runs its Spectral rules with | internal: no compatibility guarantee, any release may change it; `@api-spec/lint` depends on the exact `@api-spec/jv` version it was built with |

`SchemaNode` (what `DocumentValidator.nodeAt` returns) and `PreparedSchema` (what `SchemaValidator.prepare` returns) are opaque handles: they are only passed back to the validator that made them.

```ts
import { SchemaValidator } from "@api-spec/jv"
import { validateExample } from "@api-spec/jv/examples"

const validator = new SchemaValidator()
validator.check({ type: "string", minLength: 2 }, "a") // Ajv's error objects, or null when valid
validator.results("a", ["info", "title"], { schema: { type: "string", minLength: 2 } }) // Spectral's messages

validateExample(document, "/components/schemas/Pet", { name: 1 }, { semantics: "redocly", version: "oas3_0", scope: "request" })
```

### Known differences from Ajv

- Three JSON-Schema-Test-Suite schemas on which Ajv overflows its stack while compiling are validated.
- URIs are resolved with WHATWG URL rules where Ajv uses fast-uri; they agree on every reference of the test suites but differ on some relative bases.
- Validation stops at a fixed depth (320 levels of data under a recursive schema; Ajv reaches about 5,400) with "Maximum call stack size exceeded", the message Spectral reports for Ajv's overflow; no schema or value makes a public method throw.
- Where ajv-errors or Ajv's generated code throws (some `errorMessage` templates, member names such as `constructor`), the messages are given instead.

### Requirements

Node.js 22.18 or newer, or a browser for `@api-spec/jv/examples`. ES modules only (no CommonJS build). The type declarations are tested with TypeScript 5.4 and 7.0, with `node16` and `bundler` module resolution.
