# Using jv

`@api-spec/jv` validates JSON values against JSON Schema (draft 4, 6, 7, 2019-09 and 2020-12) and reports the same error objects as Ajv. This guide walks through the common tasks; every export and option is listed on the [reference page](/jv/).

## Install

```bash
pnpm add @api-spec/jv
```

The package is ESM and runs on Node 22.18 or later. It has two entries: `@api-spec/jv` for schema validation and `@api-spec/jv/examples` for validating the examples of API documents.

## Validate data against a schema

Create one `SchemaValidator` and reuse it: each schema is prepared on its first check and cached by object identity, so later checks of the same schema object are cheap.

```ts
import { SchemaValidator } from "@api-spec/jv"

const validator = new SchemaValidator()

const schema = {
  type: "object",
  required: ["id", "name"],
  properties: {
    id: { type: "integer" },
    name: { type: "string" },
    status: { enum: ["available", "pending", "sold"] },
  },
  additionalProperties: false,
}

validator.check(schema, { id: 1, name: "Rex" }) // null: valid
validator.check(schema, { id: "1", status: "avaliable", color: "red" }, { allErrors: true })
```

`check` returns `null` when the value is valid. Otherwise it returns the error objects; by default it stops at the first error, and `allErrors: true` collects all of them:

```text
[
  { instancePath: '', schemaPath: '#/required', keyword: 'required', params: { missingProperty: 'name' }, message: "must have required property 'name'" },
  { instancePath: '', schemaPath: '#/additionalProperties', keyword: 'additionalProperties', params: { additionalProperty: 'color' }, message: 'must NOT have additional properties' },
  { instancePath: '/id', schemaPath: '#/properties/id/type', keyword: 'type', params: { type: 'integer' }, message: 'must be integer' },
  { instancePath: '/status', schemaPath: '#/properties/status/enum', keyword: 'enum', params: { allowedValues: [ 'available', 'pending', 'sold' ] }, message: 'must be equal to one of the allowed values' }
]
```

When the schema itself cannot be used, `check` returns a compile issue `{ missing, message }` instead of an array. `missing` is `true` for a reference that cannot be resolved:

```ts
validator.check({ type: "strin" }, "x")
// { missing: false, message: 'schema is invalid: data/type must be equal to one of the allowed values, data/type must be array, data/type must match a schema in anyOf' }

validator.check({ $ref: "#/$defs/missing" }, "x")
// { missing: true, message: "can't resolve reference #/$defs/missing from id #" }
```

Test the result with `Array.isArray(result)` to tell errors from a compile issue.

Schemas that other schemas reference by URI are passed to the constructor in `schemas`:

```ts
const known = new SchemaValidator({
  schemas: { "https://example.com/pet.json": { type: "object", required: ["id"] } },
})
known.check({ $ref: "https://example.com/pet.json" }, {})
// [{ instancePath: '', schemaPath: 'https://example.com/pet.json/required', keyword: 'required', params: { missingProperty: 'id' }, message: "must have required property 'id'" }]
```

To prepare a schema before its first check (at startup, say), call `validator.prepare(schema)`.

## Choose a dialect

The dialect of a check is, in this order: the `dialect` option of the check, the draft named by the schema's `$schema`, else the validator's `defaultDialect` (draft 7 unless you set it). Dialect names: `draft4`, `draft6`, `draft7`, `draft2019-09`, `draft2020-12`, and `auto` (from `$schema`).

```ts
const tuple = { prefixItems: [{ type: "string" }], items: false }

validator.check(tuple, ["a", 1])
// draft 7: prefixItems is unknown, items: false rejects every item
// [{ instancePath: '/0', schemaPath: '#/items/false schema', keyword: 'false schema', params: {}, message: 'boolean schema is false' }]

validator.check(tuple, ["a", 1], { dialect: "draft2020-12" })
// [{ instancePath: '', schemaPath: '#/items', keyword: 'items', params: { limit: 1 }, message: 'must NOT have more than 1 items' }]

new SchemaValidator({ defaultDialect: "draft2020-12" }).check(tuple, ["a", 1]) // the same as the line above
```

A schema with `"$schema": "https://json-schema.org/draft/2020-12/schema"` is checked as 2020-12 without any option.

## Read the errors

Each error object has these fields:

| Field | Meaning |
| --- | --- |
| `instancePath` | JSON pointer of the invalid value in the data (`""` for the value itself) |
| `schemaPath` | URI fragment of the failing keyword in the schema (`#/properties/id/type`) |
| `keyword` | the failing keyword (`type`, `required`, `errorMessage`, …) |
| `params` | the keyword's parameters (`{ type: "integer" }`, `{ missingProperty: "name" }`, …) |
| `message` | the keyword's message, or the custom message of an `errorMessage` keyword |
| `propertyName` | set on `propertyNames` errors: the property name the error is about |
| `emUsed` | set on errors that an `errorMessage` replaced |

The `errorMessage` keyword is supported natively in checks with `allErrors: true`:

```ts
const named = { type: "object", required: ["id"], errorMessage: { required: { id: "A pet needs an id" } } }
validator.check(named, {}, { allErrors: true })
// [{ instancePath: '', schemaPath: '#/errorMessage', keyword: 'errorMessage', params: { errors: [...] }, message: 'A pet needs an id' }]
```

### Messages for people

`describeErrors(errors, propertyPath, value)` turns the error objects into one readable message per place in the value. It groups errors by instance path, drops redundant levels and adds a suggestion for a mistyped enum string:

```ts
import { describeErrors } from "@api-spec/jv"

const value = { id: "1", status: "avaliable", color: "red" }
const errors = validator.check(schema, value, { allErrors: true })
if (Array.isArray(errors)) describeErrors(errors, [], value)
// [
//   { error: 'Object must have required property "name"', path: '' },
//   { error: 'Property "color" is not expected to be here', path: '' },
//   { error: '"id" property type must be integer', path: '/id' }
// ]
```

The enum error is left out here because its parent has other problems. On its own it reads:

```ts
import type { ValidationError } from "@api-spec/jv"

const status = { type: "object", properties: { status: { enum: ["available", "pending", "sold"] } } }
describeErrors(validator.check(status, { status: "avaliable" }) as ValidationError[], [], { status: "avaliable" })
// [{
//   error: '"status" property must be equal to one of the allowed values: "available", "pending", "sold"',
//   path: '/status',
//   suggestion: 'Did you mean "available"?'
// }]
```

`validator.results(value, path, { schema })` does the check and the wording in one call and puts each message at a path of your own (for a linter, the place of the value in a document):

```ts
validator.results({ id: "1" }, ["components", "examples", "Pet", "value"], {
  schema: { type: "object", properties: { id: { type: "integer" } } },
})
// [{ message: '"id" property type must be integer', path: ['components', 'examples', 'Pet', 'value', 'id'] }]
```

`schemaResults` and `plainResults` word error objects you already have the same way (with and without notes such as `Item at index N`).

## Validate the schemas of a document

`DocumentValidator` validates against schemas inside one document (an OpenAPI or AsyncAPI description, say), addressed by JSON pointer. The document is used as it is: `$ref` is followed by pointer, and each schema object is prepared once however many places reach it.

```ts
import { DocumentValidator } from "@api-spec/jv"

const doc = {
  openapi: "3.0.3",
  paths: {},
  components: {
    schemas: {
      Pet: {
        type: "object",
        required: ["id", "name"],
        properties: {
          id: { type: "integer", readOnly: true },
          name: { type: "string" },
          tag: { $ref: "#/components/schemas/Tag" },
        },
      },
      Tag: { type: "string", nullable: true },
    },
  },
}

const documentValidator = new DocumentValidator(doc)
const pet = documentValidator.nodeAt("/components/schemas/Pet")! // also "#/components/schemas/Pet"

documentValidator.check(pet, { name: "Rex" })
// [{ instancePath: '', schemaPath: '#/required', keyword: 'required', params: { missingProperty: 'id' }, message: "must have required property 'id'" }]

documentValidator.check(pet, { name: "Rex" }, { scope: "request" }) // null: readOnly "id" is not required in a request
documentValidator.check(pet, { id: 1, name: "Rex", tag: null })     // null: Tag is nullable
```

- `nodeAt(pointer)` returns the schema at a pointer, or `undefined` when there is none.
- `check(node, value, { scope, allErrors })` returns `null`, the errors, a compile issue, or `"skip"` when the schema does not compile because of a missing or cut reference. `scope: "request"` does not require `readOnly` properties, `scope: "response"` does not require `writeOnly` properties.
- `results(node, value, path, options)` gives worded messages at your path, as `SchemaValidator.results` does.

The `dialect` option sets the dialect of the document's schemas: `draft4` (the default, for OpenAPI 2.0 and 3.0) or `draft2020-12` (OpenAPI 3.1 and 3.2).

```ts
const v31 = new DocumentValidator(
  { openapi: "3.1.0", components: { schemas: { Id: { $ref: "#/components/schemas/Base", minimum: 1 }, Base: { type: "integer" } } } },
  { dialect: "draft2020-12", refSiblings: "apply" },
)
v31.check(v31.nodeAt("/components/schemas/Id")!, 0)
// [{ instancePath: '', schemaPath: '#/minimum', keyword: 'minimum', params: { comparison: '>=', limit: 1 }, message: 'must be >= 1' }]
```

By default a reference on a cycle is cut, so a recursive schema gives `"skip"`. With `cycles: "follow"` it validates:

```ts
const tree = { components: { schemas: { Node: { type: "object", properties: { next: { $ref: "#/components/schemas/Node" } } } } } }
const follow = new DocumentValidator(tree, { cycles: "follow" })
follow.check(follow.nodeAt("/components/schemas/Node")!, { next: { next: 1 } })
// [{ instancePath: '/next/next', schemaPath: '#/properties/next/properties/next/type', keyword: 'type', params: { type: 'object' }, message: 'must be object' }]
```

## Parameters and presets

Every behaviour in which validators differ is an option of both validators: Unicode patterns, formats, `$ref` siblings, cycles, missing references, the OpenAPI `discriminator`, `nullable` messages, meta-schema checks and more. The [reference](/jv/#parameters-and-presets) lists each one with its defaults. A few examples:

```ts
new SchemaValidator().check({ pattern: "^\\p{Lu}" }, "Abc")
// [{ ..., keyword: 'pattern', message: 'must match pattern "^\\p{Lu}"' }]: no `u` flag by default
new SchemaValidator({ unicodeRegExp: true }).check({ pattern: "^\\p{Lu}" }, "Abc") // null

const nullable = new DocumentValidator({ openapi: "3.0.3", components: { schemas: { Tag: { type: "string", nullable: true } } } }, { nullableMessage: true })
nullable.check(nullable.nodeAt("#/components/schemas/Tag")!, 5)
// [{ instancePath: '', schemaPath: '#/type', keyword: 'type', params: { type: 'string' }, message: 'must be string,null' }]
```

To get the behaviour of a particular tool, spread its preset into the options and override what you need:

- `presets.spectral`: Spectral's `schema` function (the defaults of `SchemaValidator`).
- `presets.ajv`: a plain Ajv instance with ajv-formats and without ajv-errors.

```ts
import { presets, SchemaValidator } from "@api-spec/jv"

const asAjv = new SchemaValidator({ ...presets.ajv })
asAjv.check(true, 1) // null: Ajv accepts a boolean schema
new SchemaValidator().check(true, 1) // { missing: false, message: 'Invalid value used as weak map key' }

asAjv.check(named, {}, { allErrors: true }) // errorMessage is not a keyword for plain Ajv
// [{ instancePath: '', schemaPath: '#/required', keyword: 'required', params: { missingProperty: 'id' }, message: "must have required property 'id'" }]

const custom = new SchemaValidator({ ...presets.ajv, unicodeRegExp: false })
```

## Validate the examples of an API document

`@api-spec/jv/examples` finds the examples of an OpenAPI (2.0 to 3.2), AsyncAPI (2.x, 3.x), Arazzo or GraphAPI document and validates each one against its schema. Pass the document with its references in place (one file, or a bundle of several).

```ts
import { exampleSites, exampleValidator } from "@api-spec/jv/examples"

const doc = {
  openapi: "3.1.0",
  info: { title: "Pets", version: "1.0.0" },
  paths: {
    "/pets": {
      post: {
        requestBody: {
          content: {
            "application/json": { schema: { $ref: "#/components/schemas/Pet" }, example: { name: 42 } },
          },
        },
        responses: {
          "200": {
            description: "OK",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/Pet" },
                examples: { rex: { value: { id: 1, name: "Rex", status: "avaliable" } } },
              },
            },
          },
        },
      },
    },
  },
  components: {
    schemas: {
      Pet: {
        type: "object",
        required: ["id", "name"],
        properties: {
          id: { type: "integer", readOnly: true },
          name: { type: "string" },
          status: { enum: ["available", "pending", "sold"] },
        },
      },
    },
  },
}

const validator = exampleValidator(doc, { version: "oas3_1" })
for (const site of exampleSites(doc, "oas3_1"))
  for (const result of validator.validateSite(site.kind, site.value, site.at, site.scope))
    console.log(JSON.stringify(result.path), result.message)
```

```text
["paths","/pets","post","requestBody","content","application/json","example","name"] Example does not match the schema: "name" property type must be string
["paths","/pets","post","responses","200","content","application/json","examples","rex","value","status"] Example does not match the schema: "status" property must be equal to one of the allowed values: "available", "pending", "sold"; did you mean "available"?
```

The request example has no `id` and passes: `exampleSites` gives each site its API side (`request` for request bodies and parameters, `response` for responses and their headers), so `readOnly` and `writeOnly` properties are handled as the specification says.

- `version` is the document's version: `oas2`, `oas3_0`, `oas3_1`, `oas3_2`, `async2`, `async3`, `arazzo1` or `graphapi1`.
- Each result has `path` (where the offending value is written in the document), `message`, `kind` (`invalid`, or `errored` when the schema does not compile), `onKey`, and `suggest` with the allowed values of an enum where the preset gives them.
- `exampleValidator` returns the same validator for the same document and options, so call it wherever you need it.

The same works for AsyncAPI message examples:

```ts
const events = {
  asyncapi: "3.0.0",
  info: { title: "Events", version: "1.0.0" },
  components: {
    messages: {
      PetAdded: {
        payload: { type: "object", required: ["id"], properties: { id: { type: "integer" } } },
        examples: [{ name: "bad", payload: { id: "one" } }],
      },
    },
  },
}
const asyncValidator = exampleValidator(events, { version: "async3" })
for (const site of exampleSites(events, "async3"))
  for (const result of asyncValidator.validateSite(site.kind, site.value, site.at, site.scope))
    console.log(site.kind, result.path.join("/"), result.message)
// asyncapi:Message components/messages/PetAdded/examples/0/payload/id Example does not match the schema: "id" property type must be integer
```

### One example at a time

`validateExample` checks one value against the schema at a pointer, for tools that do not walk the whole document (an example panel in a viewer, a check in a diff tool):

```ts
import { validateExample } from "@api-spec/jv/examples"

validateExample(doc, "/components/schemas/Pet", { name: "Rex" }, { version: "oas3_1", scope: "response" })
// [{ path: [], message: 'Example does not match the schema: Object must have required property "id"', onKey: false, kind: 'invalid' }]

validateExample(doc, "/components/schemas/Pet", { name: "Rex" }, { version: "oas3_1", scope: "request" })
// []

validateExample(doc, "/components/schemas/Pet", { id: 1, name: "Rex", extra: 1 }, { version: "oas3_1", closed: true })
// [{ path: [], message: 'Example does not match the schema: Object must not have unevaluated properties', onKey: false, kind: 'invalid' }]
```

`closed: true` treats every object schema with `properties` as closed, so undeclared members in examples are reported.

### Match a tool's example checks

`semantics` picks the preset the example checks start from: `native` (the default, aspec lint's own wording), `spectral`, `redocly` or `ajv`. Each gives the verdicts and messages of that tool. For the response example above:

```ts
exampleValidator(doc, { semantics: "spectral", version: "oas3_1" })
// "status" property must be equal to one of the allowed values: "available", "pending", "sold". Did you mean "available"?
exampleValidator(doc, { semantics: "redocly", version: "oas3_1" })
// Example value must conform to the schema: `status` property must be equal to one of the allowed values "available", "pending", "sold".
exampleValidator(doc, { semantics: "ajv", version: "oas3_1" })
// must be equal to one of the allowed values
```

Any parameter can be overridden next to `semantics` (`{ semantics: "spectral", version: "oas3_0", allErrors: true }`); `validator.parameters` shows the values a validator uses. The [reference](/jv/#parameters-of-the-example-engine) lists them.
