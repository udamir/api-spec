# @api-spec/jv

Interpreting JSON Schema validator with Ajv-identical errors and Spectral messages. Schemas are prepared once into node graphs, without code generation, and validated by an interpreter that reproduces what Spectral 6.17.1 gets from Ajv 8.20.0 (with ajv-formats 2.1.1 and @stoplight/better-ajv-errors 1.0.3): the same verdicts, the same Ajv error objects, the same compile errors and the same Spectral messages.

Dialects: draft 4, 6, 7, 2019-09 and 2020-12, selected as Spectral's `schema` function selects them, plus the OpenAPI context of the example rules (request/response scope, OpenAPI 3.0 `nullable`, OpenAPI 2.0 `x-nullable`). ajv-errors' `errorMessage` (on Spectral's allErrors instances, message templates included) and the evaluated properties and items Ajv merges at run time for `unevaluatedProperties`/`unevaluatedItems` are interpreted natively. There is no Ajv at run time: Ajv 8.20.0, ajv-errors 3.0.0 and ajv-draft-04 1.0.0 are dev dependencies, the test oracle.

## Entries

| Entry | Contents | Compatibility |
|---|---|---|
| `@api-spec/jv` | Schema validation: `SchemaValidator`, `DocumentValidator`, `betterAjvErrors`, `equal` and their types (below) | public; before 1.0 a breaking change raises the minor version, frozen at 1.0 |
| `@api-spec/jv/examples` | The example-validation engine ([below](#example-validation-api-specjvexamples)) | public; before 1.0 a breaking change raises the minor version, frozen at 1.0 |
| `@api-spec/jv/internal` | The Spectral-kernel helpers `@api-spec/lint` runs its Spectral functions with ([below](#internal-no-compatibility-guarantee-api-specjvinternal)) | **internal: no compatibility guarantee** |

`SchemaNode` (what `nodeAt` returns) and `PreparedSchema` (what `prepare` returns) are opaque handles: they have no public members, cannot be constructed and are only passed back to the validator that made them.

Extension points (what a host supplies to adapt the validator, part of the frozen API): `SchemaValidatorOptions.schemas` (schemas known by key, as `ajv.addSchema`), `SchemaFunctionOptions.prepareResults` (Spectral's hook on the Ajv errors before they are worded), `DocumentValidatorOptions.overlay` (a changed view of the document without copying it), and in `@api-spec/jv/examples` `ExampleValidatorOptions.schemas` (the schema positions a host's own walk found).

## `@api-spec/jv`

| Export | Semantics |
|---|---|
| `new SchemaValidator(options?)` | Standalone validation with the semantics of Spectral's `schema` function by default (`presets.ajv`: a plain Ajv). One instance plays the role of Spectral's Ajv instances for one document: prepared schemas are cached per Ajv instance (`draft4`, default, `draft2019-09`, `draft2020-12`) and allErrors setting, by schema object identity or, for a schema with a string `$id`, by `$id` (Ajv's `getSchema($id) ?? compile(schema)`). Options: the [parameters](#parameters-and-presets) and `schemas` (extension point: `{ key: schema }` known to the instance, `ajv.addSchema(schema, key)`). |
| `validator.check(schema, value, { dialect?, allErrors? })` | `null` (valid), the Ajv error objects (`AjvError[]`), or the `CompileIssue` Ajv throws (`{ missing, message }`; `missing` marks a `MissingRefError`). The dialect is resolved like Spectral: the option, or `detectDialect(schema)` for `auto`/none, else `defaultDialect`. The meta-schema issue ("schema is invalid: …") follows `metaValidation` (default: the first check of a schema object only, as Ajv caches a schema before checking it). |
| `validator.results(value, path, { schema, dialect?, allErrors?, prepareResults?, missingRefs? })` | Exactly the results of Spectral's `schema` function (`{ message, path }[]`): `#{{print("property")}}must exist` for `undefined`; a compile issue as its message (nothing for a missing reference with `missingRefs: "ignore"`, Spectral's `rule.resolved`); otherwise `prepareResults(errors)` (extension point) is called, then the better-ajv-errors messages with Spectral's post-processing. |
| `validator.prepare(schema, options?)` | Prepares and caches the schema ahead of its first check; returns the opaque `PreparedSchema` handle. |
| `new DocumentValidator(document, options?)` | Validation of the schemas of one raw (unresolved) document, addressed by JSON pointer, with the results Spectral's `oasExample`/`oasSchema` get for the resolved, prepared copy by default. Each raw schema object is prepared once and shared by every position and scope that reaches it; `$ref` is followed by pointer; a reference Spectral's resolver leaves unresolved (a cycle, json-ref-resolver's rule; a missing target) makes Ajv throw `MissingRefError`. Options: the [parameters](#parameters-and-presets), `dialect` (`draft4` for OpenAPI 2.0/3.0, default; `draft2020-12` for 3.1/3.2) and `overlay` (extension point: a `Map` from objects of the document to the objects to read instead: a changed view of the document without copying it; schema objects, reference targets, discriminator mappings and the search for cut references read through it; it requires `metaValidation: "off"` and no `nullableMessage`, which read the document itself). The search for cut references walks the whole document once, on the first reference the validator prepares, and not at all with `cycles: "follow"`. ajv-errors' `errorMessage` applies to checks with allErrors (unless `ignoreErrorMessage`), as on Spectral's allErrors instance; evaluated properties and items merged at run time are replayed on the resolved tree. |
| `doc.nodeAt(pointer)` | The prepared node (the opaque `SchemaNode` handle) of the schema at a local pointer (`/a/b` or `#/a/b`), or `undefined`. |
| `doc.check(node, value, { scope?, allErrors? })` | `null`, the Ajv errors, `"skip"` (Ajv cannot compile the schema because of a missing or cut reference: Spectral ignores that on resolved rules), or the compile issue (message reported by Spectral). `scope` (the API side, `Scope`): `"request"` (readOnly properties are not required), `"response"` (writeOnly properties are not required), `null` or absent (neither); relaxed exactly where oasExample's `relaxRequired` relaxes (not under `not`, not under keywords json-schema-traverse does not visit). With the default `metaValidation: "every"` the meta-schema check runs on every call, as oasExample hands Ajv a fresh copy each time: the verdict is memoized per raw schema object (references included), the message is computed on Spectral's copy only for an invalid schema. |
| `doc.results(node, value, path, options?)` | What oasExample/oasSchema return for one example value at `path`. |
| `betterAjvErrors(errors, propertyPath, targetValue)` | The better-ajv-errors 1.0.3 port: `{ error, path, suggestion? }[]`. |
| `equal(a, b)` | Value equality of JSON values, as Ajv's `const`, `enum` and `uniqueItems` compare them (`NaN` equals `NaN`; prototypes are not compared), on json-crawl's `equal`, with no depth limit. |
| `presets` | The core parameters of Spectral and of a plain Ajv ([above](#parameters-and-presets)). |
| Types | `CoreParameters`, `CorePresets`, `MetaValidation`, `AjvError`, `CompileIssue`, `CheckResult`, `CheckOptions`, `Scope` (`"request" \| "response" \| null`), `Segment`, `DialectName`, `DocumentValidatorOptions`, `SchemaFunctionOptions`, `SchemaResult`, `SchemaValidatorOptions`, `StandaloneCheck`, `PreparedSchema` and `SchemaNode` (opaque handles), `BetterError`. |

Dialect detection (`detectDialect`) is not public: `SchemaValidator` applies it for `dialect: "auto"` (or none), and its answer is spectral-formats' (an Ajv instance name, not a `DialectName`); it is in `@api-spec/jv/internal`.

### Parameters and presets

Every behaviour in which the engines jv reproduces differ is a parameter of `SchemaValidatorOptions` and `DocumentValidatorOptions` (`CoreParameters`), resolved once when the validator is created. A preset is a plain object of values: spread it into the options and override what you need, `new SchemaValidator({ ...presets.ajv, unicodeRegExp: false })`. A boolean parameter defaults to `false`; members marked as a parity quirk exist to reproduce one vendor exactly.

| Parameter | Type = default (standalone / document) | What it changes |
|---|---|---|
| `defaultDialect` | dialect = `draft7` | Dialect of a standalone schema whose check and `$schema` name none. |
| `isolatedMetaSchemas` | boolean = `false` | Each dialect knows only its own meta-schema (a plain Ajv); default: Spectral's draft-07 instance also knows draft-06 and draft-04. |
| `metaValidation` | `"off" \| "first" \| "every"` = `first` / `every` | When a schema is checked against its meta-schema. |
| `acceptBooleanRoot` | boolean = `false` | A boolean standalone schema compiles (Ajv); default: Spectral's `Invalid value used as weak map key`. Parity quirk. |
| `duplicateIdError` | boolean = `false` | Another standalone schema with a known `$id` fails its first check (Ajv); default: the first schema is reused (Spectral). Parity quirk. |
| `unicodeRegExp` | boolean = `false` | `pattern` and `patternProperties` compile with the `u` flag (Ajv's option). |
| `ignoreFormats` | boolean = `false` | `format` and `format*imum` are not checked (Ajv's `validateFormats: false`). |
| `refSiblings` | `"drop" \| "apply"` = `apply` / `drop` | Keywords next to `$ref` apply with it (2019-09+, OpenAPI 3.1+) or are ignored (Spectral's resolved tree). |
| `cycles` | `"cut" \| "follow"` = `follow` / `cut` | References on cycles are cut as Spectral's resolver cuts them, or followed as Ajv follows them. |
| `missingRefs` | `"report" \| "ignore"` = `report` / `ignore` | A missing or cut reference is a result, or no result (Spectral's resolved rules). |
| `multipleOfPrecision` | number = none | Ajv's `multipleOfPrecision` (Redocly: 6). |
| `discriminator` | boolean = `false` | Ajv's `discriminator` keyword as Redocly's Ajv fork implements it. |
| `oas2` | boolean = `false` | `x-nullable` is `nullable`; a boolean `required` is ignored (OpenAPI 2.0). |
| `nullableMessage` | boolean = `false` | Type errors of `nullable: true` schemas end with `,null` (Spectral's `rewriteNullable`). |
| `ignoreErrorMessage` | boolean = `false` | `errorMessage` is not a keyword (an Ajv without ajv-errors). |
| `ownPropertiesOnly` | boolean = `false` | Members are read as own members only; default: inherited members count, as Ajv reads `data[name]`. |
| `maxDepth` | number = `640` | Nesting at which validation stops with "Maximum call stack size exceeded"; only lower values are safe. |

`presets.spectral` is Spectral's `schema` function (the standalone defaults); `presets.ajv` is a plain Ajv 8.20.0 with ajv-formats and without ajv-errors.

## Example validation: `@api-spec/jv/examples`

The example engine: example values of OpenAPI 2.0–3.2, AsyncAPI 2.x/3.x, Arazzo 1.x and GraphAPI 1.0 documents validated against their schemas with the semantics of Spectral, Redocly CLI or aspec lint's native rules, on one validator per document. Its only runtime dependency is json-crawl; it has no Node built-in and no dependency on the linter (`@api-spec/lint` uses it; viewers, diff tools and CLIs can use it alone; it runs in browsers and workers). The root entry stays lean: hosts that only validate schemas never load it.

```ts
import { exampleSites, exampleValidator, validateExample } from "@api-spec/jv/examples"

const validator = exampleValidator(bundle, { semantics: "native", version: "oas3_1" })
for (const site of exampleSites(bundle, "oas3_1"))
  for (const result of validator.validateSite(site.kind, site.value, site.at, site.scope))
    console.log(result.path.join("/"), result.message)

validateExample(bundle, "/components/schemas/Pet", { name: 1 }, { semantics: "redocly", version: "oas3_0", scope: "request" })
```

| Export | What it does |
|---|---|
| `exampleValidator(root, { semantics?, version, parameters?, schemas?, ...parameters })` | The validator of a bundle for these options, created on first use and shared by every caller with the same root and options; its `DocumentValidator` is prepared on the first item. `semantics`: the preset the [parameters](#parameters-of-the-example-engine) start from: `spectral`, `redocly`, `native` (default) or `ajv` (below). `version`: `oas2`, `oas3_0`, `oas3_1`, `oas3_2`, `async2`, `async3`, `arazzo1`, `graphapi1`. `schemas` (extension point): the schema positions the closed views close (`{ path, value }[]`; a linter passes the schema nodes of its walk); default: the built-in table (`schemaPositions`). `validator.parameters` holds the resolved parameters. |
| `validator.itemsAt(kind, value, at, scope)` | The example items of a site as the semantics finds them: `{ schema, value, at, scope, member, allErrors?, erroredAt? }` (`schema` is the pointer of the schema in the bundle, `at` the written path of the value, `member` where it comes from: `example`, `examples`, `default`, `payload`, `headers`). Site kinds: `oas:MediaType`, `oas:Parameter`, `oas:Header`, `oas:Response` (2.0 `examples` by MIME type), `oas:Schema`, `asyncapi:Message`, `asyncapi:Schema`, `arazzo:Schema`, `gql:Argument`, `gql:InputField`. `scope` is the API side (`request`: readOnly members are not required; `response`: writeOnly members are not required; `null`: neither). |
| `validator.validate(item)` | The results of one item: `{ path, message, onKey, suggest?, kind }[]`, `path` the written path in the bundle of the offending member (the caller maps it to its origin), `kind` `invalid` or `errored` (the schema does not compile). Memoized per source location: an object value validated against the same schema node, scope and wording (a component example referenced from many sites) is validated once and its results are placed at each item. |
| `validator.validateSite(kind, value, at, scope)` | Every item of a site, validated (Spectral: one schema compile for the site's items, as `oasExample` does). |
| `validateExample(root, schema, value, options)` | One example against the schema at a pointer or path of a document, for hosts that do not lint (viewer example panels, a diff checking that changed examples still conform, a CLI). Options: the validator's, `scope` (default `null`), `at`. |
| `exampleSites(root, version)`, `schemaPositions(root, version)` | The built-in site table: the sites that hold examples (with their API side: request bodies and parameters `request`, responses and their headers `response`, inverted in callbacks and webhooks) and the schema positions of a document. |
| `holdsExamples(kind, value)` | Whether a site of this kind can hold examples (a host skips the others before asking for items). |
| `presets`, `resolveParameters(options)` | The presets per semantics (`presets.native("oas3_1")`: every parameter of that version, frozen) and the parameters a validator with these options resolves. |
| Types | `ExampleValidator`, `ExampleValidatorOptions` (extension point: `schemas`), `ExampleParameters`, `ResolvedExampleParameters`, `ItemRules`, `Wording`, `Templates`, `DetailFormatter`, `DetailContext`, `ValidateExampleOptions`, `ExampleItem`, `ExampleMember`, `ExampleResult`, `ExampleSite`, `ExampleVersion`, `SchemaPosition`, `Semantics`, `SiteKind`, `Scope`, `JsonPath`, `Segment`, `Suggestion`. |

The semantics, each byte-identical to the rules it reproduces (aspec lint's differentials are its tests):

- `spectral`: spectral-rulesets' `oasExample` (Spectral's items: one `example` or the `examples` map, `x-example` and `default` of 2.0 schemas; `cleanSchema`; `relaxRequired` by scope, not under `not`; OpenAPI 3.0 `nullable` and 2.0 `x-nullable` with Spectral's `,null` message; draft 4 for 2.0/3.0, the declared `jsonSchemaDialect` of 3.1+; the meta-schema check on every call, the compile issue reported once per site), `asyncApi2MessageExamplesValidation` (each example's `payload` and `headers`, all errors, draft 7) and better-ajv-errors' wording.
- `redocly`: Redocly CLI 2.87.0's example rules (`no-invalid-media-type-examples`, `no-invalid-parameter-examples`, `no-invalid-schema-examples`): its items (the media type's side from its nearest parameter, request body or response; `dataValue` of 3.2 Example Objects), its Ajv fork played on a 2020-12 view of the bundle through the validator's `overlay` (no copy): `cycles: "follow"`, `discriminator: true`, `multipleOfPrecision: 6`, closed objects except in composition branches, draft 4 bounds; `readOnly`/`writeOnly` members reported in request/response examples; "Example value must conform to the schema: …" with `suggest` for enums; "Example validation errored: …" at the schema for a schema that does not compile (the one compile error Redocly drops, dropped).
- `native`: Spectral's verdicts with aspec lint's wording ("Example does not match the schema: …", "Default does not match …"); every written example (references followed, `externalValue` skipped), JSON Schema `examples` items of 3.1+, AsyncAPI and Arazzo schemas; keywords next to `$ref` apply where the version's schema dialect is 2019-09 or later (OpenAPI 3.1+, Arazzo, GraphAPI) and are ignored in OpenAPI 2.0/3.0 and AsyncAPI (draft 7); `closed: true` validates a 2020-12 copy of the bundle with closed objects.
- `ajv`: a plain Ajv 8.20.0 with ajv-formats on the native items: Ajv's verdicts and messages, one result per error.

Arazzo inputs (workflow and component `inputs`: `examples` items and `default`, JSON Schema 2020-12) and GraphAPI defaults (arguments and input fields against their types: built-in scalars as JSON types, `Int` 32-bit, custom scalars any value, enums by value name, input objects closed with non-null fields without a default required, a list also accepting one item, `null` where the type is nullable) have no vendor rule: every semantics validates them with the native items. ProtoAPI has no examples to validate (the protobuf build checks defaults).

In `@api-spec/lint`, tree rules get the document's validator from their rule context (`ctx.examples(options)`, one per document, semantics, version and `closed`, shared by every rule of the run).

### Parameters of the example engine

A semantics is a preset of `ExampleParameters`, resolved for the document's version: `presets.native("oas3_1")` holds every value. The options merge over it in order: the preset of `semantics`, then `parameters` (a host-defined preset), then the options' own members. Top-level members replace; `dialects`, `wording` and `wording.templates` merge member by member; `items` merge per site kind, then per field (`null` removes a kind). `{ semantics: "redocly" }` and `{ parameters: presets.redocly(version) }` validate alike.

- The core parameters above (except `defaultDialect`), with `metaValidation` also `firstPerSite` (Spectral's `oasExample`: one compile per site).
- `dialects` (per version), `readJsonSchemaDialect` (OpenAPI 3.1+: `jsonSchemaDialect`), `closed` (objects with `properties` closed; validates in 2020-12), `allErrors`, `refValues` (`resolve` or `literal`), `compileIssueAt` (`value` or `schema`), `forbidScopedMembers` (`readOnly` in requests, `writeOnly` in responses).
- `items`: per site kind, the members read and how (`ItemRules`: `members`, `examplesMap`, `valueFields`, `exampleRefs`, `side` and others).
- `wording`: `errors` (`grouped` or `each`), `detail` (`betterAjv`, `ajvAnnotated`, `ajv`, or a function `(error, { value, path, errors }) => string`), `notes`, `suggestions`, `extraAtKey`, `decodePaths`, `normalize`, and `templates` with `{detail}`, `{details}`, `{subject}` and `{name}` placeholders.

Validators are shared per root and resolved parameters; a `detail` function takes part in that key by identity, so pass the same function to share a validator.

## Internal (no compatibility guarantee): `@api-spec/jv/internal`

**internal: no compatibility guarantee.** The Spectral-kernel helpers `@api-spec/lint` runs its Spectral functions with. They are not covered by semver: any release, a patch included, may change or remove them. `@api-spec/lint` depends on the exact version of `@api-spec/jv` it was built with (pnpm's `workspace:*` writes that version on publish), so the two always match; other consumers should use `@api-spec/jv` and `@api-spec/jv/examples`. The entry's API report is still reviewed (`packages/api-check/reports/jv/internal.api.md`), so every change is visible.

| Export | What it is |
|---|---|
| `schemaResults(errors, path, value)` | Spectral's `schema` function wording for Ajv errors: better-ajv-errors, the suggestion joined, `Item at index N`, the unmatched `oneOf`/`anyOf` note, error paths appended to `path`. |
| `plainResults(errors, path, value)` | better-ajv-errors as `asyncApiPayloadValidation` words it (suggestion joined, no further post-processing). |
| `rewriteNullable(schema, errors)` | oasSchema's `rewriteNullable`, for callers of `SchemaValidator` with a `prepareResults` hook. |
| `issueResults(issue, path, resolved)` | A compile issue as Spectral reports it. |
| `detectDialect(schema)`, `extractDraftVersion(uri)`, `resolveDialect(option, schema)` | spectral-formats' dialect detection and the `schema` function's dialect choice. |
| `oasExampleResults`, `oasSchemaResults`, `scopeKey`, `messageExampleResults`, `schemaExampleResults`, `payloadExampleResults`, `standaloneHost`, `redoclyProblem` | The kernels of Spectral's example functions (`oasExample` with its memo key, `oasSchema`, `asyncApi2MessageExamplesValidation`, `asyncApiSchemaValidation`, parser-js's message examples) for a Spectral rule host, which passes its document's Ajv instances (`SpectralHost`), and Redocly's wording of one Ajv error. |
| Types | `OasExampleCall`, `ExampleOptions`, `OasSchemaCall`, `SpectralHost`, `SpectralPlan`, `SchemaFragment`, `ExampleProblem`, and the public types their signatures use (re-exported). |

## Using it for Spectral's functions

- `schema`: one `SchemaValidator` per document; `validator.results(targetVal, context.path, { ...options, missingRefs: rule.resolved ? "ignore" : "report" })`.
- `oasExample`, `oasSchema` on document schemas: one `DocumentValidator` per document and dialect; map the resolved-tree path of the schema to its raw pointer by following local `$ref`s before each step; `results(node, value, path, { scope })` per example value. Rule-supplied schemas (`oasSchema` with options) go through `SchemaValidator` with `prepareResults: (errors) => rewriteNullable(schema, errors)` for OpenAPI 2.0/3.0 (and the OpenAPI 2.0 `x-nullable` rewrite of the schema copy).
- `asyncApiDocumentSchema`: `SchemaValidator.results` with `allErrors: true` and the function's own `prepareResults` and `filterRefErrors` (they belong to the functions package); references to `http://json-schema.org/draft-07/schema` and draft-04 resolve to the instance's meta-schemas, as in Spectral. Prepared schemas are cached by `$id`, so the AsyncAPI schema is prepared once per validator.
- `asyncApiPayloadValidation`: `new SchemaValidator({ unicodeRegExp: true, schemas: { [version]: payloadSchema } })` and `plainResults` (`@api-spec/jv/internal`).
- `asyncApi2MessageExamplesValidation`: `SchemaValidator.results` with `allErrors: true`.
- `oasDocumentSchema`: `SchemaValidator.check` with `allErrors: true` and `unicodeRegExp: true`, the referenced schemas passed as `schemas`; the results equal those of Spectral's precompiled validators (ajv-errors `errorMessage`, run-time evaluated properties of the 3.1/3.2 schemas).

## Compatibility

Verdicts, Ajv error objects, compile errors and messages equal those of Ajv 8.20.0 (with ajv-formats 2.1.1 and ajv-errors 3.0.0) and Spectral 6.17.1, checked against them and the JSON-Schema-Test-Suite for every dialect. Unknown keywords are ignored, as Spectral's Ajv runs with `strict: false`. No schema or value makes a public method throw: nesting deeper than 640 `validate` calls (and endless recursion) is reported as "Maximum call stack size exceeded", as Spectral reports Ajv's overflow.

<!-- bench:summary:start -->
## Benchmark

|  | jv | Ajv |
|---|---:|---:|
| Document schemas, first pass (9,078 checks) | 98.7 ms | 962 ms |
| Document schemas, warm pass | 1.72 ms | 2.49 ms |
| Standalone schemas, first pass (8,831 checks) | 49.7 ms | 683 ms |
| Standalone schemas, warm pass | 1.90 ms | 2.98 ms |
| Compile the document schemas | 48.1 ms | 881 ms |
| Import | 4.46 ms | 11.1 ms |

Medians of fresh processes on Apple M5 Pro, Node v26.13.1; lower is better. The workload is every `example` and `default` next to a schema in 60 real OpenAPI documents. Method, ranges and environment: [bench/](bench/README.md).
<!-- bench:summary:end -->
