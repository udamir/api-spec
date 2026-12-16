# @api-spec/jv

Interpreting JSON Schema validator. Schemas are prepared once into node graphs, without code generation, and validated by an interpreter: verdicts, error objects (`instancePath`, `schemaPath`, `keyword`, `params`, `message`), compile errors and result messages. Every behaviour in which validators differ is a parameter; presets give the values that match a given tool.

Dialects: draft 4, 6, 7, 2019-09 and 2020-12, chosen by option or by `$schema`, plus the OpenAPI context of example validation (request/response scope, OpenAPI 3.0 `nullable`, OpenAPI 2.0 `x-nullable`). The `errorMessage` keyword (with all errors, message templates included) and the evaluated properties and items that `unevaluatedProperties`/`unevaluatedItems` see, including those merged at run time, are interpreted natively. No runtime dependency besides json-crawl.

## Entries

| Entry | Contents | Compatibility |
|---|---|---|
| `@api-spec/jv` | Schema validation: `SchemaValidator`, `DocumentValidator`, `describeErrors`, the result helpers, `equal` and their types (below) | public; before 1.0 a breaking change raises the minor version, frozen at 1.0 |
| `@api-spec/jv/examples` | The example-validation engine ([below](#example-validation-api-specjvexamples)) | public; before 1.0 a breaking change raises the minor version, frozen at 1.0 |

`SchemaNode` (what `nodeAt` returns) and `PreparedSchema` (what `prepare` returns) are opaque handles: they have no public members, cannot be constructed and are only passed back to the validator that made them.

Extension points (what a host supplies to adapt the validator, part of the frozen API): `SchemaValidatorOptions.schemas` (schemas known by key or URI, for references), `SchemaFunctionOptions.prepareResults` (a hook on the validation errors before they are worded), `DocumentValidatorOptions.overlay` (a changed view of the document without copying it), and in `@api-spec/jv/examples` `ExampleValidatorOptions.schemas` (the schema positions a host's own walk found).

## `@api-spec/jv`

| Export | Semantics |
|---|---|
| `new SchemaValidator(options?)` | Standalone validation. One instance holds the prepared schemas of one document's checks: cached per dialect instance (`draft4`, default, `draft2019-09`, `draft2020-12`) and all-errors setting, by schema object identity or, for a schema with a string `$id`, by `$id` (a second object with the same `$id` reuses the first, unless `duplicateIdError`). Options: the [parameters](#parameters-and-presets) and `schemas` (extension point: `{ key: schema }` known to the instance, for references). |
| `validator.check(schema, value, { dialect?, allErrors? })` | `null` (valid), the error objects (`ValidationError[]`), or the `CompileIssue` (`{ missing, message }`; `missing` marks an unresolvable reference). The dialect: the option, or `detectDialect(schema)` for `auto`/none, else `defaultDialect`. The meta-schema issue ("schema is invalid: …") follows `metaValidation` (default: the first check of a schema object only). |
| `validator.results(value, path, { schema, dialect?, allErrors?, prepareResults?, missingRefs? })` | `{ message, path }[]`: for `undefined`, one result with the template `#{{print("property")}}must exist` (the host renders the property name); a compile issue as its message (nothing for a missing reference with `missingRefs: "ignore"`); otherwise `prepareResults(errors)` (extension point) is called, then the grouped error descriptions with notes (`Item at index N`, the unmatched `oneOf`/`anyOf` note). |
| `validator.prepare(schema, options?)` | Prepares and caches the schema ahead of its first check; returns the opaque `PreparedSchema` handle. |
| `new DocumentValidator(document, options?)` | Validation of the schemas of one raw (unresolved) document, addressed by JSON pointer, with the results of validating the resolved, prepared copy by default. Each raw schema object is prepared once and shared by every position and scope that reaches it; `$ref` is followed by pointer; a reference on a cycle is cut (with `cycles: "cut"`) and, like a missing target, makes the schema fail to compile with a missing-reference issue. Options: the [parameters](#parameters-and-presets), `dialect` (`draft4` for OpenAPI 2.0/3.0, default; `draft2020-12` for 3.1/3.2) and `overlay` (extension point: a `Map` from objects of the document to the objects to read instead: a changed view of the document without copying it; schema objects, reference targets, discriminator mappings and the search for cut references read through it; it requires `metaValidation: "off"` and no `nullableMessage`, which read the document itself). The search for cut references walks the whole document once, on the first reference the validator prepares, and not at all with `cycles: "follow"`. The `errorMessage` keyword applies to checks with all errors (unless `ignoreErrorMessage`); evaluated properties and items merged at run time are replayed on the resolved tree. |
| `doc.nodeAt(pointer)` | The prepared node (the opaque `SchemaNode` handle) of the schema at a local pointer (`/a/b` or `#/a/b`), or `undefined`. |
| `doc.check(node, value, { scope?, allErrors? })` | `null`, the errors, `"skip"` (the schema does not compile because of a missing or cut reference), or the compile issue. `scope` (the API side, `Scope`): `"request"` (readOnly properties are not required), `"response"` (writeOnly properties are not required), `null` or absent (neither); relaxed where the schema walk reaches (not under `not`, not under members that hold no subschema). With the default `metaValidation: "every"` the meta-schema check runs on every call: the verdict is memoized per raw schema object (references included), the message is computed on the prepared copy only for an invalid schema. |
| `doc.results(node, value, path, options?)` | The results of one example value at `path`. |
| `describeErrors(errors, propertyPath, targetValue)` | The grouped error description: errors grouped in a tree by instance path, redundant `anyOf` and enum-only levels dropped, each group worded as one message: `{ error, path, suggestion? }[]`. |
| `schemaResults(errors, path, value)` | The lint results of validation errors, as `results` gives them: the grouped descriptions with the suggestion joined, the notes (`Item at index N`, the unmatched `oneOf`/`anyOf` note), each path the target `path` followed by the error's instance path. |
| `plainResults(errors, path, value)` | The same results without the notes. |
| `rewriteNullable(schema, errors)` | Appends `,null` to the message of every `type` error whose schema has `nullable: true` (in place; what `nullableMessage` does, for a `prepareResults` hook). |
| `rawSchema(node)` | The schema object a `SchemaNode` was prepared from (the document's own object at its place). |
| `equal(a, b)` | Value equality of JSON values, as `const`, `enum` and `uniqueItems` compare them (`NaN` equals `NaN`; prototypes are not compared), with no depth limit. |
| `presets` | Core parameter values that match given tools ([below](#parameters-and-presets)). |
| Types | `CoreParameters`, `CorePresets`, `MetaValidation`, `ValidationError`, `CompileIssue`, `CheckResult`, `CheckOptions`, `Scope` (`"request" \| "response" \| null`), `Segment`, `DialectName`, `DocumentValidatorOptions`, `SchemaFunctionOptions`, `SchemaResult`, `SchemaValidatorOptions`, `StandaloneCheck`, `PreparedSchema` and `SchemaNode` (opaque handles), `ErrorDescription`. |

Dialect detection (`detectDialect`) is not public: `SchemaValidator` applies it for `dialect: "auto"` (or none).

### Parameters and presets

Every behaviour in which validators differ is a parameter of `SchemaValidatorOptions` and `DocumentValidatorOptions` (`CoreParameters`), resolved once when the validator is created. A preset is a plain object of values: spread it into the options and override what you need, `new SchemaValidator({ ...presets.ajv, unicodeRegExp: false })`. A boolean parameter defaults to `false`.

| Parameter | Type = default (standalone / document) | What it changes |
|---|---|---|
| `defaultDialect` | dialect = `draft7` | Dialect of a standalone schema whose check and `$schema` name none. |
| `isolatedMetaSchemas` | boolean = `false` | Each dialect knows only its own meta-schema; default: the draft-07 instance also knows draft-06 and draft-04. |
| `metaValidation` | `"off" \| "first" \| "every"` = `first` / `every` | When a schema is checked against its meta-schema. |
| `acceptBooleanRoot` | boolean = `false` | A boolean standalone schema compiles; default: a non-object schema fails with `Invalid value used as weak map key`. |
| `duplicateIdError` | boolean = `false` | Another standalone schema with a known `$id` fails its first check; default: the first schema with that `$id` is reused. |
| `unicodeRegExp` | boolean = `false` | `pattern` and `patternProperties` compile with the `u` flag. |
| `ignoreFormats` | boolean = `false` | `format` and `format*imum` are not checked. |
| `refSiblings` | `"drop" \| "apply"` = `apply` / `drop` | Keywords next to `$ref` apply with it (2019-09+, OpenAPI 3.1+) or are ignored (as in a resolved tree). |
| `cycles` | `"cut" \| "follow"` = `follow` / `cut` | References on cycles are cut (left unresolved) or followed. |
| `missingRefs` | `"report" \| "ignore"` = `report` / `ignore` | A missing or cut reference is a result, or no result. |
| `multipleOfPrecision` | number = none | `multipleOf` holds when the quotient is within `1e-<digits>` of an integer. |
| `discriminator` | boolean = `false` | `discriminator` is a validation keyword: the tag selects the `oneOf` (else `anyOf`) branch by `mapping` or by the tag property's `const`/`enum`. |
| `oas2` | boolean = `false` | `x-nullable` is `nullable`; a boolean `required` is ignored (OpenAPI 2.0). |
| `nullableMessage` | boolean = `false` | Type errors of `nullable: true` schemas end with `,null`. |
| `ignoreErrorMessage` | boolean = `false` | `errorMessage` is not a keyword. |
| `ownPropertiesOnly` | boolean = `false` | Members are read as own members only; default: inherited members count. |
| `maxDepth` | number = `640` | Nesting at which validation stops with "Maximum call stack size exceeded"; only lower values are safe. |

Presets: `presets.spectral` matches Spectral 6.17.1's `schema` function (the standalone defaults); `presets.ajv` matches a plain Ajv 8.20.0 with ajv-formats 2.1.1 and without ajv-errors.

## Example validation: `@api-spec/jv/examples`

The example engine: example values of OpenAPI 2.0–3.2, AsyncAPI 2.x/3.x, Arazzo 1.x and GraphAPI 1.0 documents validated against their schemas, on one validator per document, with the parameters of a preset. Its only runtime dependency is json-crawl; it has no Node built-in and no dependency on the linter (`@api-spec/lint` uses it; viewers, diff tools and CLIs can use it alone; it runs in browsers and workers). The root entry stays lean: hosts that only validate schemas never load it.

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
| `validator.itemsAt(kind, value, at, scope)` | The example items of a site by the item rules of its kind: `{ schema, value, at, scope, member, allErrors?, erroredAt? }` (`schema` is the pointer of the schema in the bundle, `at` the written path of the value, `member` where it comes from: `example`, `examples`, `default`, `payload`, `headers`). Site kinds: `oas:MediaType`, `oas:Parameter`, `oas:Header`, `oas:Response` (2.0 `examples` by MIME type), `oas:Schema`, `asyncapi:Message`, `asyncapi:Schema`, `arazzo:Schema`, `gql:Argument`, `gql:InputField`. `scope` is the API side (`request`: readOnly members are not required; `response`: writeOnly members are not required; `null`: neither). |
| `validator.validate(item)` | The results of one item: `{ path, message, onKey, suggest?, kind }[]`, `path` the written path in the bundle of the offending member (the caller maps it to its origin), `kind` `invalid` or `errored` (the schema does not compile). Memoized per source location: an object value validated against the same schema node, scope and wording (a component example referenced from many sites) is validated once and its results are placed at each item. |
| `validator.validateSite(kind, value, at, scope)` | Every item of a site, validated (with `metaValidation: "firstPerSite"`, one schema compile for the site's items). |
| `validateExample(root, schema, value, options)` | One example against the schema at a pointer or path of a document, for hosts that do not lint (viewer example panels, a diff checking that changed examples still conform, a CLI). Options: the validator's, `scope` (default `null`), `at`. |
| `exampleSites(root, version)`, `schemaPositions(root, version)` | The built-in site table: the sites that hold examples (with their API side: request bodies and parameters `request`, responses and their headers `response`, inverted in callbacks and webhooks) and the schema positions of a document. |
| `holdsExamples(kind, value)` | Whether a site of this kind can hold examples (a host skips the others before asking for items). |
| `problemFormatter(wording)` | A function that words one validation error as an example problem (`{ path, message, onKey, suggest? }`) in a resolved wording (`presets.<semantics>(version).wording`), as an example check words each error alone. |
| `presets`, `resolveParameters(options)` | The presets per semantics (`presets.native("oas3_1")`: every parameter of that version, frozen) and the parameters a validator with these options resolves. |
| Types | `ExampleValidator`, `ExampleValidatorOptions` (extension point: `schemas`), `ExampleParameters`, `ResolvedExampleParameters`, `ItemRules`, `Wording`, `Templates`, `DetailFormatter`, `DetailContext`, `ValidateExampleOptions`, `ExampleItem`, `ExampleMember`, `ExampleResult`, `ExampleProblem`, `ExampleSite`, `ExampleVersion`, `SchemaPosition`, `Semantics`, `SiteKind`, `Scope`, `JsonPath`, `Segment`, `Suggestion`. |

The presets (`semantics`), each the parameter values that match one tool's example rules (aspec lint's differentials are their tests):

- `spectral`: Spectral 6.17.1's `oasExample` and AsyncAPI example functions: one schema compile per site, OpenAPI 3.0 `nullable` and 2.0 `x-nullable` with the `,null` message, draft 4 for 2.0/3.0 and the declared `jsonSchemaDialect` of 3.1+, grouped wording with notes.
- `redocly`: Redocly CLI 2.87.0's example rules: a closed 2020-12 view of the bundle (an `overlay`, no copy), followed cycles, `discriminator`, `multipleOfPrecision: 6`, `readOnly`/`writeOnly` members reported, one result per error with `suggest` for enums, compile issues at the schema.
- `native`: aspec lint's own rules: the `spectral` verdicts with one-sentence wording ("Example does not match the schema: …", "Default does not match …"); every written example (references followed, `externalValue` skipped), JSON Schema `examples` items of 3.1+, AsyncAPI and Arazzo schemas; keywords next to `$ref` apply where the version's schema dialect is 2019-09 or later; `closed: true` validates a 2020-12 copy of the bundle with closed objects.
- `ajv`: a plain Ajv 8.20.0 with ajv-formats on the native items: its verdicts and messages, one result per error.

Arazzo inputs (workflow and component `inputs`: `examples` items and `default`, JSON Schema 2020-12) and GraphAPI defaults (arguments and input fields against their types: built-in scalars as JSON types, `Int` 32-bit, custom scalars any value, enums by value name, input objects closed with non-null fields without a default required, a list also accepting one item, `null` where the type is nullable) are validated with the native items by every preset. ProtoAPI has no examples to validate (the protobuf build checks defaults).

In `@api-spec/lint`, tree rules get the document's validator from their rule context (`ctx.examples(options)`, one per document, semantics, version and `closed`, shared by every rule of the run).

### Parameters of the example engine

A semantics is a preset of `ExampleParameters`, resolved for the document's version: `presets.native("oas3_1")` holds every value. The options merge over it in order: the preset of `semantics`, then `parameters` (a host-defined preset), then the options' own members. Top-level members replace; `dialects`, `wording` and `wording.templates` merge member by member; `items` merge per site kind, then per field (`null` removes a kind). `{ semantics: "redocly" }` and `{ parameters: presets.redocly(version) }` validate alike.

- The core parameters above (except `defaultDialect`), with `metaValidation` also `firstPerSite` (a site's values compile the schema once: only the first is checked against the meta-schema).
- `dialects` (per version), `readJsonSchemaDialect` (OpenAPI 3.1+: `jsonSchemaDialect`), `closed` (objects with `properties` closed; validates in 2020-12), `allErrors`, `refValues` (`resolve` or `literal`), `compileIssueAt` (`value` or `schema`), `forbidScopedMembers` (`readOnly` in requests, `writeOnly` in responses).
- `items`: per site kind, the members read and how (`ItemRules`: `members`, `examplesMap`, `valueFields`, `exampleRefs`, `side` and others).
- `wording`: `errors` (`grouped` or `each`), `detail` (`phrased`: the grouped description's text; `annotated`: the error message with the property name, `type ` before type errors, an enum's values and the unexpected member's name; `raw`: the error message; or a function `(error, { value, path, errors }) => string`), `notes`, `suggestions`, `extraAtKey`, `decodePaths`, `normalize`, and `templates` with `{detail}`, `{details}`, `{subject}` and `{name}` placeholders.

Validators are shared per root and resolved parameters; a `detail` function takes part in that key by identity, so pass the same function to share a validator.

## Compatibility

Verdicts, error objects, compile errors and messages are checked against Ajv 8.20.0 (with ajv-formats 2.1.1 and ajv-errors 3.0.0), Spectral 6.17.1 and Redocly CLI 2.87.0 through their presets, and against the JSON-Schema-Test-Suite for every dialect. Unknown keywords are ignored. No schema or value makes a public method throw: nesting deeper than 640 `validate` calls (and endless recursion) is reported as "Maximum call stack size exceeded".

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
