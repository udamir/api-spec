# ASpec TypeScript Client Generation: Requirements and Design

**Version:** 0.1 (draft)  
**Date:** 30 September 2026  
**Phase:** follows the core delivery plan of the technical design (HLD §11); covers the "TS DTO package" job that HLD §9.6 leaves out of scope (decision 24)  
**Related documents:** [Technical design](../ASPEC-Technical-Design.md) (the HLD), [Detailed design](ASPEC-Detailed-Design-v1.8.md) (the DD), [cBridge validation](ASPEC-cBridge-Validation.md)  
**Reference contract:** cBridge Control Plane REST (`cbridge/protocols/control-plane-rest`), generator bundle of 30 September 2026: 164 operations, 110 paths, 201 component schemas

## 1. Purpose and scope

An ASpec repository publishes two bundles after every merge to the main branch (HLD §9.6). This document designs the job that turns the **generator bundle** into a TypeScript client package:

- one npm package per API repository, built in that repository's main pipeline
- `axios` as a **peer dependency**: the package never bundles or configures its own HTTP client; the consumer passes an `AxiosInstance`
- **one function per operation**, named by its `operationId`, that performs the call with axios and returns typed data
- **every schema as a runtime validator**, in **Zod or Yup**, selected per repository in the manifest; the chosen library is the second peer dependency
- TypeScript types for every schema, independent of the validator library

The generator is a new aspec command, `aspec generate ts`, so it shares the bundle, the naming rules, the determinism guarantees and the change classifier with the rest of the tool.

**Not in scope:** server stubs, mock servers, other HTTP clients (fetch, ky), other languages (the Java DTO job is designed separately), React Query or SWR hooks (they can be layered on the generated functions later, §12).

### 1.1 Requirements

| ID | Requirement |
| --- | --- |
| TG-01 | The output is a publishable npm package: `package.json`, ES module and CommonJS builds, type declarations, README and CHANGELOG. |
| TG-02 | `axios` is a peer dependency (`^1.7`), never a dependency. The package imports only types and the `isAxiosError` helper from it. |
| TG-03 | Every operation of the bundle becomes one exported async function that performs the request through a caller-supplied `AxiosInstance`. |
| TG-04 | Every component schema and every named inline schema has an exported TypeScript type and an exported validator. |
| TG-05 | The validator library is configurable: `zod` (Zod 4) or `yup` (Yup 1). The chosen library is a peer dependency; the other one is not referenced anywhere in the package. |
| TG-06 | Switching the validator library does not change any exported TypeScript type or function signature. |
| TG-07 | Runtime validation of requests and responses is configurable per client (`off`, `warn`, `throw`), off by default for requests and `warn` by default for responses. |
| TG-08 | Error responses documented in the contract are typed: a non-2xx response is thrown as an error whose `status` and `data` form a discriminated union of the operation's documented error responses. |
| TG-09 | The output is deterministic: the same bundle and configuration give byte-identical files (HLD §7.2 invariants). |
| TG-10 | The package version is derived from the change classification of the API, so a breaking API change is a major version (§5.5). |
| TG-11 | The package is tree-shakeable: importing one operation does not pull in the validators of unrelated operations. |

## 2. Inputs and outputs

**Inputs**, all produced by `aspec bundle` in the same pipeline (HLD §4, §9.6):

- `dist/<name>.generator.yaml`: the generator bundle. `allOf` is kept (`--allof keep`), so inheritance and composition survive; every schema reference is internal (`#/components/schemas/<Name>`); examples are materialized.
- `dist/bundle.json`: API name, `info.version`, source digest, output hashes and the opaque `package` metadata from `aspec.yaml`, which carries the generator configuration (§4).
- For versioning only: the generator bundle of the previously published package version (§5.5).

**Outputs:** `dist/ts/` containing the package sources, the compiled package and `<npm-name>-<version>.tgz`, plus `dist/ts/generate.json`, a report in the agent report contract (HLD §5.6) with the generated file list, the version decision and every mapping finding (§6.9).

The generator reads the bundle only. It never reads the tree, so a package can be regenerated from an archived bundle, and the tree layout (`folders` or `paths`) does not matter.

## 3. The package contract (consumer view)

### 3.1 Installation

```json
{
  "name": "@cbridge/control-plane-rest",
  "version": "1.4.0",
  "type": "module",
  "sideEffects": false,
  "exports": {
    ".": { "types": "./dist/index.d.ts", "import": "./dist/index.js", "require": "./dist/index.cjs" },
    "./schemas": { "types": "./dist/schemas/index.d.ts", "import": "./dist/schemas/index.js", "require": "./dist/schemas/index.cjs" },
    "./types": { "types": "./dist/types/index.d.ts" }
  },
  "peerDependencies": { "axios": "^1.7.0", "zod": "^4.0.0" },
  "aspec": { "api": "cbridge-control-plane", "infoVersion": "1.0.0", "sourceDigest": "sha256:59f9…", "validator": "zod" }
}
```

With `validator: yup` the second peer dependency is `"yup": "^1.4.0"`. The package has no runtime `dependencies`: the small runtime it needs (§7) is generated into the package.

### 3.2 Usage

```ts
import axios from 'axios';
import { createClient, getApiV1CoreSymbols, deleteApiV1CoreSymbol, isApiError } from '@cbridge/control-plane-rest';

const http = axios.create({ baseURL: 'https://cp.example.com', withCredentials: true });
http.interceptors.request.use((c) => { c.headers.Authorization = `Bearer ${token()}`; return c; });

const cp = createClient(http, { validateResponses: 'throw' });

const page = await getApiV1CoreSymbols(cp, { query: { limit: 50, search: 'EUR' } });
page.symbols[0]?.name; // typed

try {
  await deleteApiV1CoreSymbol(cp, { path: { symbol_id: '42' }, headers: { 'tenant-id': tenant } });
} catch (e) {
  if (isApiError(e, deleteApiV1CoreSymbol) && e.status === 404) e.data.error.errorCode; // CpEntityNotFound
  else throw e;
}
```

- `createClient(instance, options)` returns a small `ApiClient` handle: the axios instance plus the client options (validation modes, int64 policy, hooks). It holds no state beyond that.
- Operations are **standalone functions** taking the client first, not methods of a class, so bundlers drop the unused ones (TG-11). For discoverability, `createClient` also has a grouped form, `createGroupedClient(http)`, whose properties are the resource folders of the tree (`cp.core.symbols.list(...)`); it is generated from the same functions and is optional (§8.4).
- The base URL, authentication and retries are the consumer's axios configuration. The contract's `servers` list is exported as `servers` for information only; cBridge has none.

### 3.3 What a call returns and throws

- A 2xx response resolves to the **response body**, typed by the documented success response. When an operation documents several success statuses with different bodies, it resolves to `{ status, data }` as a discriminated union instead. A response without content (`204`) resolves to `void`.
- `*.raw(...)` variants (`getApiV1CoreSymbols.raw(cp, args)`) resolve to the full `AxiosResponse` for callers that need headers.
- A documented non-2xx response rejects with `ApiError<Op>`, a subclass of `Error` carrying `status`, `data` (typed per status), `operationId` and the original `AxiosError` as `cause`. An undocumented status rejects with `ApiError` whose `data` is `unknown`. Network errors and cancellations are rethrown unchanged as `AxiosError`.
- A validation failure in `throw` mode rejects with `ValidationError` (direction, operationId, the validator's issues). In `warn` mode it calls `options.onValidationIssue` (default `console.warn`) and returns the data unchanged.

## 4. Configuration

The configuration lives under `package.typescript` in `aspec.yaml`. `package` is opaque to aspec's manifest schema (HLD Appendix B) and is copied into `bundle.json`, so no manifest format change is needed; `aspec generate ts` validates this block against its own JSON Schema (`aspec rules --generator-schema ts`) and reports a violation as IN-006.

```yaml
package:
  typescript:
    name: "@cbridge/control-plane-rest"
    validator: zod            # zod | yup
    registry: https://nexus.example.com/repository/npm-internal/
```

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `name` | npm package name | required | Package name |
| `validator` | `zod` or `yup` | `zod` | Validator library and second peer dependency (TG-05) |
| `axiosRange` | semver range | `^1.7.0` | Peer range for axios |
| `validatorRange` | semver range | `^4.0.0` (zod), `^1.4.0` (yup) | Peer range for the validator |
| `int64` | `number`, `string` or `bigint` | `number` | TS and validator mapping of `int64`/`uint64` integers (§6.4) |
| `decimal` | `number` or `string` | `number` | Mapping of decimal formats such as `numeric(17, 6)` (§6.4) |
| `dateTime` | `string` or `Date` | `string` | Mapping of `date-time` and `date` strings |
| `binary` | `blob`, `arraybuffer` or `stream` | `blob` | Axios `responseType` for binary bodies, and the upload type |
| `unknownKeys` | `strip`, `passthrough` or `strict` | `strip` | Validator policy for keys not in `properties` when `additionalProperties` is absent; `additionalProperties: false` is always strict |
| `defaults.validateRequests` | `off`, `warn`, `throw` | `off` | Default of the client option (TG-07) |
| `defaults.validateResponses` | `off`, `warn`, `throw` | `warn` | Default of the client option |
| `grouping` | `folders`, `tags` or `none` | `folders` | Shape of `createGroupedClient` (§8.4) |
| `firstVersion` | semver | `1.0.0` | Version of the first published package (§5.5) |
| `registry` | URL | none | Publish target; the token comes from the CI variable named in `tokenEnv` |
| `tokenEnv` | variable name | `NPM_TOKEN` | |

## 5. Generation pipeline

### 5.1 Command

```text
aspec generate ts [--bundle dist/<name>.generator.yaml] [--out dist/ts] [--previous <bundle-or-package@version>] [--validator zod|yup] [--no-build] [--pack] [--report <format>[=<file>],…]
```

`--validator` overrides the manifest for experiments; CI never passes it. The command never writes the tree.

### 5.2 Steps

1. **Load** the generator bundle and `bundle.json`; verify the bundle's SHA-256 against `bundle.json` so a stale or hand-edited bundle is refused (exit 3).
2. **Build the intermediate model (IR).** A validator-neutral description of every named type and every operation. Types: `object` (properties in authored order, required set, additional-properties policy), `array`, `tuple`, `union` (from `oneOf`/`anyOf`, with an optional discriminator), `intersection` (from `allOf`), `enum`, `literal`, scalar with constraints, `ref`, `unknown`. Operations: route, parameters by location, request bodies by media type, responses by status and media type, security, deprecation, documentation. The IR is where every OpenAPI 3.1 rule is interpreted once (§6), so the three emitters (types, Zod, Yup) cannot disagree.
3. **Name** every type and function (§6.1) and detect collisions and reserved words.
4. **Emit TypeScript types** (`src/types/*.ts`).
5. **Emit validators** with the configured emitter (`src/schemas/*.ts`), each typed against its TS type (§6.2).
6. **Emit operations** (`src/operations/*.ts`) and the runtime (`src/runtime/*.ts`, §7).
7. **Emit package files:** `package.json`, `README.md` (generated usage and the operation list), `CHANGELOG.md` (from the review classification, §5.5), `tsconfig.json`.
8. **Format** every file with the pinned formatter (Prettier with a fixed configuration), so bytes are stable (TG-09).
9. **Build** with `tsc` (declarations) and esbuild (ESM and CJS), then **self-test** (§9): type check under `strict`, validate every example in the bundle against its generated validator, and run the request-building tests against a recorded axios adapter.
10. **Pack** (`npm pack`) when `--pack` is given, and write the report.

The generator runs the same way locally and in CI; it has no network access except the optional fetch of the previous package for versioning.

### 5.3 Where it runs

A `generate-ts` job in the main-branch pipeline, after `bundle` (HLD §9.6), and optionally in the MR pipeline with `--no-build` as a report job, so that a contract change that the generator cannot map (§6.9) is visible in the MR, not only after merge. Publishing (`npm publish` of the packed tarball) is a separate job that runs only on the main branch and only when the version changed.

### 5.4 Determinism

Files are written in code-point order of their paths; object members follow the authored `properties` order (HLD §2.5, decision 30), enum members the authored `enum` order, and everything else code-point order. No timestamps or absolute paths appear in any file; `package.json` records the source digest instead. The emitters, the formatter and TypeScript are pinned with the aspec version, like the YAML serializer (HLD §2.5).

### 5.5 Versioning

HLD decision 24 leaves package versioning to the package jobs; this design proposes the rule for the TS package (decision T-6, §11):

- The generator compares the current generator bundle with the bundle of the previous published package (stored inside the package as `aspec/bundle.yaml`), using aspec's `compare` classifier (HLD §7.1), the same one `aspec review` uses.
- Any breaking change → major; any non-breaking API change (added operation, added optional field, relaxed constraint) → minor; documentation-only or generator-only changes → patch. A change of the validator library or of any typing option (§4) is breaking for consumers and bumps the major version.
- The first package gets `firstVersion`. `info.version` is recorded in `package.json` for information but never used as the package version, because aspec treats it as ordinary content (decision 24).
- `CHANGELOG.md` gets one section per version, listing changed operations with their classification, generated from the same comparison.

## 6. Schema mapping

### 6.1 Naming

- **Component schemas** keep their component name when it is a valid identifier, which the tree guarantees (`^[A-Za-z0-9._-]+$`, HLD §2.2): `.` and `-` are removed and the next character upper-cased. The type is `ApiV1CoreSymbolsCoreSymbolBase`; its validator is `ApiV1CoreSymbolsCoreSymbolBaseSchema`.
- **Named inline schemas.** Every inline object, enum or union in an operation gets a name derived from its position, using the same words as split's naming policy (HLD §3.4): `<OperationIdPascal>` plus the slot (`Body`, `Response200`, `Error404`, `Query`, `Headers`, `Path`) plus the property path in PascalCase, with `Item` for array items and `Option<n>` for union members: `GetApiV1CoreSymbolsResponse200SymbolsItemOption1`. Scalars with constraints stay inline in their parent.
- **Operations** are the `operationId` unchanged (`getApiV1CoreSymbols`); argument and result types are `<OperationIdPascal>Args`, `<OperationIdPascal>Result` and `<OperationIdPascal>Error`.
- A name that collides after these rules, or that is a reserved word or a global (`Object`, `Date`, `Error`), gets the suffix `_` and a GEN-001 information finding.
- Copies of one model in different resource folders are distinct components in the bundle (HLD decision 51) and stay distinct types. TypeScript's structural typing makes them assignable to each other, so consumers can pass a value of one copy where another is expected; the generator does not merge them, because a later edit to one copy would silently change the other's type.

### 6.2 Types and validators are generated separately

Types are emitted from the IR, not inferred from validators (`z.infer`, `yup.InferType`). This keeps the public types identical for both libraries (TG-06), keeps declaration files small, and avoids Yup's inference gaps (unions, `nullable` versus `optional`). Each validator is declared against its type, so a mapping bug is a compile error in the self-test:

```ts
// types/core-symbols.ts
/** Region name for mapping to GWs */
export type Region = string;

// schemas/core-symbols.ts (zod)
export const RegionSchema = z.string().min(2).max(64).regex(/^[A-Za-z][A-Za-z0-9]{1,63}$/) satisfies z.ZodType<Region>;

// schemas/core-symbols.ts (yup)
export const RegionSchema: yup.Schema<Region> = yup.string().defined().min(2).max(64).matches(/^[A-Za-z][A-Za-z0-9]{1,63}$/);
```

### 6.3 Mapping table

| JSON Schema 2020-12 | TypeScript | Zod 4 | Yup 1 |
| --- | --- | --- | --- |
| `type: string` | `string` | `z.string()` | `yup.string().defined()` |
| `minLength` / `maxLength` / `pattern` | — | `.min()` / `.max()` / `.regex()` | `.min()` / `.max()` / `.matches()` |
| `format: uuid`, `email`, `hostname` | `string` | `z.uuid()`, `z.email()`, `z.string().regex(HOSTNAME)` | `.uuid()`, `.email()`, `.matches(HOSTNAME)` |
| `format: regex` | `string` | `.refine(isRegex)` | `.test('regex', isRegex)` |
| `type: integer` | `number` | `z.int()` | `yup.number().integer()` |
| `type: number` | `number` | `z.number()` | `yup.number()` |
| `minimum` / `maximum` / `exclusiveMinimum` / `exclusiveMaximum` / `multipleOf` | — | `.min()` / `.max()` / `.gt()` / `.lt()` / `.multipleOf()` | `.min()` / `.max()` / `.moreThan()` / `.lessThan()` / `.test()` |
| `type: boolean` | `boolean` | `z.boolean()` | `yup.boolean().defined()` |
| `type: [T, "null"]` | `T \| null` | `.nullable()` | `.nullable()` |
| `enum` (scalar values) | union of literals, plus `export const XValues = [...] as const` | `z.enum([...])` or `z.union(z.literal…)` | `yup.mixed<X>().oneOf([...])` |
| `const` | literal type | `z.literal()` | `yup.mixed().oneOf([v])` |
| `type: object`, `properties`, `required` | `interface` with optional `?` for non-required members | `z.object({...})` | `yup.object({...})` |
| `additionalProperties: false` | exact interface | `z.strictObject()` | `.noUnknown().strict()` on the object |
| `additionalProperties: <schema>` | index signature | `z.object().catchall()` | `.test('additional', …)` |
| absent `additionalProperties` | interface | per `unknownKeys`: `z.object()` (strip) / `z.looseObject()` / `z.strictObject()` | `noUnknown()` when strict, otherwise default |
| `type: array`, `items`, `minItems`, `maxItems`, `uniqueItems` | `T[]` | `z.array().min().max()`, `.refine(unique)` | `yup.array().of().min().max()`, `.test('unique')` |
| `prefixItems` | tuple | `z.tuple()` | `yup.tuple()` |
| `allOf` | intersection `A & B` | `A.and(B)` for two members, `z.intersection` chain otherwise; object-only `allOf` is merged into one `z.object` | object-only `allOf` merged into one `yup.object` (`shape` concat); otherwise `yup.mixed().test()` over all members |
| `oneOf` / `anyOf` | union `A \| B` | `z.union([...])`; `z.discriminatedUnion` when a `discriminator` or a common `const` property exists | `yup.mixed<A \| B>().test('oneOf', …)` over the member schemas (§6.5) |
| `discriminator` with `mapping` | discriminated union | `z.discriminatedUnion(prop, …)` | `yup.lazy((v) => byTag[v[prop]])` |
| `$ref` to a component | type reference | schema constant reference | schema constant reference |
| recursive `$ref` | recursive type | `z.lazy(() => X)` with an explicit `z.ZodType<X>` annotation | `yup.lazy(() => X)` |
| `default` | property stays optional in the type | `.default()` only in request validators, so parsing a response never invents data | `.default()` likewise |
| `readOnly` / `writeOnly` | see §6.6 | | |
| `description`, `title`, `deprecated`, `examples` | JSDoc (`@deprecated`, `@example`) | `.describe()` | `.meta()` |
| `not`, `if/then/else`, `dependentRequired`, `patternProperties`, `unevaluatedProperties` | widest safe type | `.refine()` with a generated check, or `unknown` with GEN-003 | `.test()` likewise |

### 6.4 Numbers, decimals and dates

- **64-bit integers.** cBridge has 113 `int64`/`uint64` integers (entity IDs among them). A JSON number above 2^53 − 1 is already rounded by `JSON.parse` inside axios before any generated code sees it, so a validator cannot detect the loss. The default `int64: number` therefore adds `Number.isSafeInteger` to the validator, which reports values that are already beyond the safe range. `int64: string` is for servers that send such values as strings; `int64: bigint` installs a `transformResponse` that parses with a lossless JSON reader and maps annotated fields to `bigint`, and is opt-in because it changes every consumer's arithmetic.
- **Decimals.** `numeric(17, 6)` is a nonstandard format (18 cBridge numbers). With `decimal: number` it maps to `number`, and the validator checks the scale (at most 6 fraction digits); `decimal: string` keeps exact values for money-like fields. The generator emits GEN-002 for every unknown format it maps to its base type, so a new format is noticed.
- **Unsigned formats** (`uint`, `uint32`, `uint64`) add `.min(0)`.
- **Dates.** `date-time` and `date` stay `string` by default (with ISO format checks). `dateTime: Date` adds a codec: validators transform the string into a `Date` on responses and serialize `Date` back on requests; it is opt-in because it changes types.

### 6.5 Unions without a discriminator

cBridge uses 69 `oneOf` and 19 `anyOf`, none with a `discriminator`. The generator keeps their semantics exactly:

- **Zod:** `anyOf` → `z.union`, which succeeds on the first matching member. `oneOf` → `z.union` plus a `superRefine` that counts matching members and fails when more than one matches, because `oneOf` requires exactly one. When every member is an object with a shared property whose values are distinct literals, the generator uses `z.discriminatedUnion` on it instead (faster and with clearer errors), and records the detected discriminator in the report.
- **Yup** has no union type. The generator emits `yup.mixed<A | B>().test('oneOf', message, (v) => …)`, which runs each member's `isValidSync` and applies the same exactly-one or at-least-one rule. The test returns the issues of the closest member (the one with the fewest errors) so error messages stay useful. Because `mixed` does not cast, unions in Yup validate but do not coerce; the generator documents this in the README of a Yup package.
- For **types**, overlapping object members make the TS union weaker than `oneOf` (TypeScript cannot express "exactly one"), which is accepted and noted in JSDoc.

### 6.6 Request and response views

`readOnly` properties may appear only in responses and `writeOnly` only in requests. When a schema (or anything it references) has either keyword, the generator emits two types and two validators, `XRead` and `XWrite`, and uses `XRead` in response positions and `XWrite` in request positions; `X` is an alias of `XRead`. Schemas without either keyword get one type. The current cBridge contract has none, so it gets single types.

### 6.7 Parameters

For each operation the generator emits `…Path`, `…Query`, `…Headers` and `…Cookies` object types from its parameters, with the parameter names as keys, quoted when needed (`'tenant-id'`, `user-id`). Grouping by location avoids collisions between a path and a query parameter of the same name and keeps the names identical to the contract, which matters because cBridge uses hyphenated names. Required parameters are required keys. Each group has a validator used in `validateRequests` mode.

### 6.8 Media types

| Media type | Request body | Response body |
| --- | --- | --- |
| `application/json` (and `+json`) | typed object, sent as JSON | typed object, parsed by axios |
| `multipart/form-data` (cBridge: 16 imports) | typed object whose `format: binary` properties are `Blob \| File` (browser) or `Blob \| Buffer \| Readable` (Node); converted to `FormData` by the runtime, honouring `encoding` | — |
| `application/x-www-form-urlencoded` | typed object, sent as `URLSearchParams` | — |
| `text/csv`, `text/*` (cBridge: 14 exports) | `string` | `string` (`responseType: 'text'`) |
| `application/octet-stream`, `format: binary` | `Blob`/`ArrayBuffer`/`Buffer` | per `binary` option (`responseType: 'blob'`, `'arraybuffer'` or `'stream'`) |
| several media types for one body | the function takes `{ contentType, body }` as a discriminated union | the `Accept` header lists all; the result is a union keyed by the returned content type |

### 6.9 Mapping findings

The generator reports what it could not map exactly, in the report contract (HLD §5.6), and never fails silently:

| Rule | Level | Condition |
| --- | --- | --- |
| GEN-001 | I | A generated name was changed to avoid a collision or a reserved word |
| GEN-002 | W | Unknown `format`; mapped to the base type |
| GEN-003 | W | A keyword with no validator equivalent (`not`, `unevaluatedProperties`, …) was approximated |
| GEN-004 | E | An operation has no usable success response or an unsupported media type combination; the operation is generated with `unknown` data |
| GEN-005 | W | `oneOf` members overlap for the example values in the bundle (an example matches two members), so "exactly one" will reject valid data |
| GEN-006 | E | A bundle example fails its own generated validator (from the self-test, §9) |

`--strict` makes warnings blocking, like `check --strict`. For cBridge the expected finding is GEN-002 for `numeric(17, 6)` until it is registered as a known decimal format (§6.4). The unsigned formats (`uint`, `uint32`, `uint64`) and `regex` are known. The invalid `format: JWT` on the `CookieToken` security scheme does not affect generation, because security schemes become metadata, not validators; `check` reports it as OA-001.

## 7. Runtime

The package contains a small generated runtime (about 300 lines, no dependencies besides the two peers), identical for every API:

- `createClient(instance, options)` and the options type
- `request(client, op, args, config)`: builds the URL (path parameters percent-encoded per segment), serializes query parameters per `style`/`explode` (`form` with explode for arrays by default, `deepObject`, `pipeDelimited`, `spaceDelimited`), sets headers and cookies, encodes the body per media type, sets `responseType`, calls `instance.request`, and validates per the client options
- `ApiError`, `ValidationError`, `isApiError(err, op?)`
- the validator adapter interface, with one implementation per library, so the runtime itself never imports Zod or Yup directly:

```ts
export interface ValidatorAdapter<S> {
  parse(schema: S, value: unknown, direction: 'request' | 'response'): { ok: true; value: unknown } | { ok: false; issues: Issue[] };
}
```

The Zod adapter uses `safeParse`; the Yup adapter uses `validateSync` with `abortEarly: false` and `stripUnknown` per `unknownKeys`, mapping `ValidationError.inner` to issues. Response validation returns the parsed value (Zod strips unknown keys, applies transforms such as `Date`), so validated data and typed data agree.

**Security.** Each operation carries its security requirements as metadata (`op.security = [['BearerToken'], ['CookieToken']]`). The runtime does not add credentials; the consumer does, usually with an interceptor, which can read `config.aspec.security` to decide. Cookie-based schemes need `withCredentials: true` in browsers; the README says so when the contract has a cookie scheme.

**Cancellation and per-call config.** Every operation takes an optional last argument of type `AxiosRequestConfig` minus the fields the operation owns (`url`, `method`, `data`, `params`), so `signal`, `timeout` and custom headers work as usual.

## 8. Generated code

### 8.1 Package layout

```text
package.json  README.md  CHANGELOG.md  aspec/bundle.yaml
src/
├── index.ts                     # re-exports operations, client, errors
├── runtime/                     # client, request, errors, adapter (zod or yup)
├── types/
│   ├── index.ts
│   ├── shared.ts                # shared enums, types, error models (from shared/ in the tree)
│   └── v1-core-symbols.ts       # one module per resource folder
├── schemas/
│   ├── index.ts
│   ├── shared.ts
│   └── v1-core-symbols.ts
└── operations/
    └── v1-core-symbols.ts       # the operations of one resource folder
```

Modules follow the resource folders of the contract (the path segments without templates, HLD §2.1a), so related code stays together and one import pulls one folder. Shared enums, simple types and error models, recognised by being referenced from several folders, go to `shared.ts`. Each module exports only named constants and functions, and `package.json` declares `sideEffects: false` (TG-11).

### 8.2 An operation

```ts
/**
 * Get Symbols
 * `GET /api/v1/core/symbols`
 */
export async function getApiV1CoreSymbols(client: ApiClient, args: GetApiV1CoreSymbolsArgs = {}, config?: CallConfig): Promise<GetApiV1CoreSymbolsResult> {
  return request(client, getApiV1CoreSymbols.op, args, config);
}
getApiV1CoreSymbols.op = {
  operationId: 'getApiV1CoreSymbols', method: 'get', path: '/api/v1/core/symbols',
  query: GetApiV1CoreSymbolsQuerySchema, headers: GetApiV1CoreSymbolsHeadersSchema,
  responses: { 200: { json: GetApiV1CoreSymbolsResponse200Schema } },
  errors: { 400: { json: CpFieldInvalidSchema }, 401: { json: CpInvalidTokenSchema }, 403: { json: CpForbiddenSchema }, 500: { json: CpInternalErrorSchema } },
  security: [['BearerToken'], ['CookieToken']],
} as const satisfies OperationMeta;
getApiV1CoreSymbols.raw = (client: ApiClient, args: GetApiV1CoreSymbolsArgs = {}, config?: CallConfig) => requestRaw(client, getApiV1CoreSymbols.op, args, config);

export interface GetApiV1CoreSymbolsArgs {
  query?: { excludeDetails?: boolean; limit?: number; search?: string; skip?: number; sort?: string; symbolGroup?: string };
  headers?: { 'tenant-id'?: string };
}
export type GetApiV1CoreSymbolsResult = GetApiV1CoreSymbolsResponse200;
export type GetApiV1CoreSymbolsError = ApiError<400, CpFieldInvalid> | ApiError<401, CpInvalidToken> | ApiError<403, CpForbidden> | ApiError<500, CpInternalError>;
```

The `args` parameter is optional exactly when no path parameter, required query or header parameter, or required body exists.

### 8.3 A multipart upload and a CSV download

```ts
await postApiV1CoreImport(cp, { body: { file: csvFile } });           // FormData built by the runtime
const csv: string = await getApiV1CoreExport(cp, { query: { … } });   // responseType: 'text'
```

### 8.4 Grouped client

`createGroupedClient(http, options)` returns nested objects following the resource folders (`grouping: folders`, the default for the `paths` layout) or the operation tags (`grouping: tags`). Member names are the operation's method plus a short verb derived from the route (`list`, `get`, `create`, `update`, `delete`, or the last literal segment such as `export`, `import`, `validate`), falling back to the `operationId` when two members of a group would clash. The grouped client is a thin wrapper over the standalone functions and is tree-shaken away when unused. The cBridge tag list is not a good grouping (cBridge validation §5: one `CP` tag on 163 operations plus ticket tags), which is why `folders` is the default.

## 9. Verification

The generator's self-test runs on every generation, and its result is part of the report:

- **Type check:** `tsc --noEmit --strict` over the generated sources, including the `satisfies` checks that tie every validator to its type (§6.2).
- **Examples as fixtures:** every example in the bundle (cBridge has about 1,360 `examples` entries and 410 singular `example` values) is validated against the generated validator for its position; a failure is GEN-006. This checks the mapping and, as a side effect, the contract's examples.
- **Request building:** for each operation, a generated test calls the function with a mock axios adapter and checks method, URL, query string, headers and body encoding against a value built independently from the IR.
- **Both libraries:** aspec's own test suite generates the reference contracts with `zod` and with `yup` and checks that the emitted `types/` directories are byte-identical (TG-06), and that both validators accept and reject the same fixture set, except for the documented union coercion difference (§6.5).
- **Determinism:** generating twice gives byte-identical output (TG-09), also on Linux and Windows runners.

## 10. cBridge summary

| Contract fact (generator bundle) | Consequence |
| --- | --- |
| 164 operations, 110 paths, all with `operationId` in the tree | 164 functions, named by `operationId`, in 83 resource-folder modules |
| 201 component schemas, many per-folder copies | 201 types and validators; copies stay distinct types (§6.1) |
| 69 `oneOf`, 19 `anyOf`, 30 `allOf`, no `discriminator` | Zod unions with an exactly-one check for `oneOf`; Yup `mixed().test()` unions (§6.5) |
| 113 `int64`/`uint64` integers, 18 `numeric(17, 6)` numbers | `number` with a safe-integer check; decimal scale check; GEN-002 until the formats are registered (§6.4) |
| 162 header parameters (`tenant-id`), 106 path parameters with names such as `user-id` | Parameters grouped by location with the contract's names (§6.7) |
| 16 `multipart/form-data` imports, 14 `text/csv` exports, 2 binary downloads, 1 form-urlencoded body | FormData, text and binary handling (§6.8) |
| 54 responses without content (mostly `204`) | `Promise<void>` |
| Error responses 400/401/403/404/500 referencing shared error models | Typed `ApiError` union per operation (§3.3) |
| `servers: []`; `BearerToken` (HTTP bearer), `CookieToken` (cookie), `bearer` | Base URL and credentials come from the consumer's axios instance (§7) |
| 8 deprecated operations, 190 deprecated fields | `@deprecated` JSDoc, visible in editors |

## 11. Alternatives and decisions

| Option | Assessment |
| --- | --- |
| Orval | Generates axios functions and Zod schemas, but as separate outputs whose types come from different generators; no Yup; its naming and file layout are its own, and determinism across versions is not guaranteed |
| Hey API `openapi-ts` | Mature plugin system with an axios client and Zod and Valibot plugins; no Yup plugin; its axios client is a bundled runtime dependency rather than a peer of the consumer's instance |
| Kubb | Plugin-based (axios client, Zod); no Yup; a large toolchain to pin |
| openapi-zod-client | Zodios-based client, Zod only, axios wrapped by Zodios |
| **aspec generator (chosen)** | One IR, three emitters; both validator libraries with identical types; operation functions over a caller-supplied `AxiosInstance`; naming aligned with the tree; determinism and versioning shared with aspec |

The evaluation of the external generators is based on their documented features and must be confirmed in the first milestone (§12) before the decision is final. A Yup emitter is the deciding requirement: adding one to an external generator means maintaining a fork or a plugin against its internal model, which costs about as much as the IR here and leaves naming and versioning outside aspec.

**Proposed decisions** (to be recorded in HLD §12 when accepted):

| ID | Decision |
| --- | --- |
| T-1 | TS client generation is an aspec command reading only the generator bundle |
| T-2 | axios and the validator library are peer dependencies; the package has no runtime dependencies |
| T-3 | Operations are standalone functions taking an `ApiClient`; a grouped client is an optional wrapper |
| T-4 | Types are generated from the IR, never inferred from validators; validators are checked against the types |
| T-5 | Non-2xx responses throw a typed `ApiError`; 2xx resolves to the body |
| T-6 | The package version follows the API change classification (breaking → major) and is independent of `info.version` |
| T-7 | `int64` maps to `number` with a safe-integer check by default |

## 12. Open questions and delivery

**Open questions**

- Should the MR pipeline generate and publish prerelease versions (`1.5.0-mr.123.1`) so that frontend branches can consume an unmerged API change?
- Does any consumer need both Zod and Yup at once (for example during a migration)? The design allows one per package; two packages with different names would cover it.
- React Query or SWR hooks: a thin layer over the generated functions, generated only when `package.typescript.hooks` is set, in a later version.
- Should the cBridge contract register `numeric(17, 6)` as `format: decimal` with `x-scale: 6`, so the mapping does not depend on parsing a format string?

**Delivery plan**

| Milestone | Content |
| --- | --- |
| G1 | IR and TS type emitter; naming; confirm the evaluation of §11 on the cBridge bundle |
| G2 | Zod emitter, runtime, JSON operations; examples-as-fixtures self-test |
| G3 | Yup emitter with union tests; identical-types check across both libraries |
| G4 | Multipart, text and binary media types; parameter serialization styles; grouped client |
| G5 | Versioning from the classifier, CHANGELOG, packing, CI and publish jobs; `generate.json` report |
