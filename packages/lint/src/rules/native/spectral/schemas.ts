// The native ports of the Spectral checks the native presets ran on Spectral's resolved tree with the official JSON
// Schemas (stage T3): `document-schema`'s AsyncAPI 2.x, AsyncAPI 3.x (resolved) and Arazzo 1.0 cells
// (`asyncapi-schema`, `asyncapi-3-document-resolved`, `arazzo-document-schema`) and `payload-schema`
// (`asyncapi-payload`). Each runs Spectral's function body (`createAsyncApiDocumentCheck`, `createArazzoDocumentCheck`,
// `createAsyncApiPayloadCheck`) on the resolved tree the engine materializes from the bundle on first need
// (`NativeRuleContext.resolvedValues`, values by need) and reports at the bundle paths of the results, so AsyncAPI and
// Arazzo documents need neither the resolver's dereference nor Spectral's runner under the native presets. The schemas load on first use: the rule's `load` gives the engine the promise to
// await before the native rules run. The catalog compiles each port in the place of the Spectral rule it replaces
// (`replaces`), with that rule's texts, formats and locations; the port's reports carry the function's text worded as
// the native profile words it (`catalog/native-wording.ts` of `src/rules`).

import {
  AspecLintError,
  isObject,
  isObjectLike,
  type Format,
  type FunctionResult,
  type JsonPath,
  type NativeRule,
  type NativeRuleContext,
  type ResolvedValues,
  type Segment,
} from "../../../core/index.ts"
import { aas2, aas3, arazzo1_0 } from "../../../model/index.ts"
import type { ArazzoDocumentCheck } from "../../spectral/arazzo/document-schema.ts"
import type { AsyncApiDocumentCheck } from "../../spectral/asyncapi/document-schema.ts"
import type { AsyncApiPayloadCheck } from "../../spectral/asyncapi/schema-functions.ts"
import { settingsOf } from "../schema/document-schema.ts"
import type { NativeRuleImplementation, NativeRuleRequest, NativeSchemas } from "../types.ts"

/** The function's text as one clause (`catalog/native-wording.ts`' `oneClause`). */
const oneClause = (text: string): string =>
  text
    .trim()
    .replace(/\.$/, "")
    .replace(/\. +([A-Z])/g, (_match, letter: string) => `; ${letter.toLowerCase()}`)

/** The schema validator's text as one clause starting with a capital letter (the wording of `SCHEMA_ERROR`). */
const schemaError = (text: string): string => {
  const clause = oneClause(text)
  return clause.charAt(0).toUpperCase() + clause.slice(1)
}

/** What the loaded schemas give: the function bodies. */
interface Checks {
  readonly asyncApi: AsyncApiDocumentCheck
  readonly payload: AsyncApiPayloadCheck
  readonly arazzo: ArazzoDocumentCheck
}

/** The checks of one host's schemas, loaded once per process. */
class Loader {
  readonly #schemas: NativeSchemas
  #checks: Checks | undefined = undefined
  #error: unknown = undefined
  #loading: Promise<void> | undefined = undefined

  constructor(schemas: NativeSchemas) {
    this.#schemas = schemas
  }

  /** The promise to await before the checks run; undefined once loaded (or failed). */
  load(): Promise<void> | undefined {
    if (this.#checks !== undefined || this.#error !== undefined) return undefined
    this.#loading ??= this.#build().then(
      (checks) => {
        this.#checks = checks
      },
      (error: unknown) => {
        this.#error = error
      },
    )
    return this.#loading
  }

  async #build(): Promise<Checks> {
    const [specs, arazzoSchemas, documents, payloads, arazzo] = await Promise.all([
      this.#schemas.asyncApi(),
      this.#schemas.arazzo(),
      import("../../spectral/asyncapi/document-schema.ts"),
      import("../../spectral/asyncapi/schema-functions.ts"),
      import("../../spectral/arazzo/document-schema.ts"),
    ])
    return {
      asyncApi: documents.createAsyncApiDocumentCheck(specs),
      payload: payloads.createAsyncApiPayloadCheck(specs),
      arazzo: arazzo.createArazzoDocumentCheck(arazzoSchemas),
    }
  }

  /** The checks; throws the load's error (a `rule-error` result), or when nothing was loaded. */
  get checks(): Checks {
    if (this.#checks !== undefined) return this.#checks
    throw this.#error ?? new AspecLintError("internal", "The document schemas were not loaded before the lint")
  }
}

const loaders = new WeakMap<NativeSchemas, Loader>()

const loaderOf = (schemas: NativeSchemas | undefined): Loader | undefined => {
  if (schemas === undefined) return undefined
  let loader = loaders.get(schemas)
  if (loader === undefined) loaders.set(schemas, (loader = new Loader(schemas)))
  return loader
}

const NO_SCHEMAS = (): never => {
  throw new AspecLintError("internal", "The host gives no document schemas")
}

/** A check on the document's resolved tree with the run's formats, reporting at bundle paths. */
type Check = (checks: Checks, resolved: ResolvedValues, formats: ReadonlySet<Format>) => FunctionResult[]

/** A rule that runs its check once per document, after the crawl (also where the root is a `$ref`). */
const portRule = (
  spec: { readonly name: string; readonly formats: readonly Format[]; readonly reword: (text: string) => string },
  request: NativeRuleRequest,
  check: Check,
): NativeRule<undefined> => {
  const loader = loaderOf(request.schemas)
  return {
    type: "native",
    name: spec.name,
    description: null,
    message: null,
    severity: 1,
    recommended: true,
    formats: spec.formats,
    documentationUrl: null,
    on: [],
    needs: "raw",
    options: {},
    families: spec.formats.some((format) => format === arazzo1_0) ? ["asyncapi", "arazzo"] : ["asyncapi"],
    load: () => loader?.load(),
    finalize: (_state, context) => {
      const checks = loader === undefined ? NO_SCHEMAS() : loader.checks
      const formats = context.document.formats ?? new Set<Format>()
      const resolved = resolvedOf(context)
      for (const result of check(checks, resolved, formats))
        /* v8 ignore next -- every result of these checks has a path */
        context.report({ message: spec.reword(result.message), path: placeOf(resolved, result.path ?? []) })
    },
  }
}

/**
 * The bundle path of a result's path: the result pipeline decodes the segments of every raw path as Spectral decodes
 * a function's result paths (`~1`, `~0`), so the resolved path is decoded first and the bundle path given back encoded.
 */
const placeOf = (resolved: ResolvedValues, path: JsonPath): JsonPath =>
  resolved.bundlePath(path.map(decodeSegment)).map(encodeSegment)

const decodeSegment = (segment: Segment): string => String(segment).replaceAll("~1", "/").replaceAll("~0", "~")

const encodeSegment = (segment: Segment): string => String(segment).replaceAll("~", "~0").replaceAll("/", "~1")

/** The resolved tree of the run's document; the engine gives it on the walk of the bundle. */
const resolvedOf = (context: NativeRuleContext): ResolvedValues => {
  if (context.resolvedValues === undefined)
    throw new AspecLintError("internal", "The resolved tree is not available on this walk")
  return context.resolvedValues()
}

// ---------------------------------------------------------------------------------------------------------------
// document-schema: the official JSON Schemas of AsyncAPI (resolved) and Arazzo
// ---------------------------------------------------------------------------------------------------------------

const DOCUMENT_DEFAULTS: Readonly<Record<string, unknown>> = { validator: "json-schema", patternSyntax: true }

/** `asyncApiDocumentSchema` with `resolved: true`, or `arazzoDocumentSchema`, by the document's formats. */
const checkDocument: Check = (checks, resolved, formats) => {
  return checks.arazzo(resolved.tree, formats) ?? checks.asyncApi(resolved.tree, formats, true) ?? []
}

/**
 * `document-schema`'s official JSON Schemas for AsyncAPI and Arazzo (`validator: json-schema`, the native default);
 * a request for the type tree is served by the schema group's implementation, so this one gives no rule for it.
 */
export const documentSchemaPort: NativeRuleImplementation = {
  profiles: ["native"],
  families: ["asyncapi", "arazzo"],
  defaults: DOCUMENT_DEFAULTS,
  pins: {
    spectral: { validator: "json-schema" },
    redocly: { validator: "type-tree" },
    vacuum: { patternSyntax: true },
  },
  replaces: ["asyncapi-schema", "asyncapi-3-document-resolved", "arazzo-document-schema"],
  create: (request) => {
    const settings = settingsOf(request)
    const rule = portRule(
      { name: "document-schema", formats: [aas2, aas3, arazzo1_0], reword: schemaError },
      request,
      checkDocument,
    )
    return settings.typeTree ? { ...rule, families: [] } : rule
  },
}

// ---------------------------------------------------------------------------------------------------------------
// payload-schema
// ---------------------------------------------------------------------------------------------------------------

/** An own member of an object or array. */
const memberOf = (value: unknown, key: Segment): { readonly value: unknown } | undefined =>
  isObjectLike(value) && Object.hasOwn(value, key) ? { value: Reflect.get(value, key) } : undefined

/** The members of an object or the items of an array (JSONPath's `[*]`), with their keys. */
const membersOf = (value: unknown): [Segment, unknown][] => {
  if (Array.isArray(value)) return value.map((item: unknown, i) => [i, item])
  return isObjectLike(value) ? Object.keys(value).map((key) => [key, Reflect.get(value, key)]) : []
}

/** `@.schemaFormat === void 0` (a null member's `schemaFormat` cannot be read: no match). */
const defaultFormat = (value: unknown): boolean =>
  value !== null && value !== undefined && Reflect.get(Object(value), "schemaFormat") === undefined

/** A place of the resolved tree: its value and path. */
interface Hit {
  readonly value: unknown
  readonly path: JsonPath
}

/** `.payload` of each owner (a member that exists). */
const payloads = (owners: readonly Hit[]): Hit[] =>
  owners.flatMap((owner) => {
    const payload = memberOf(owner.value, "payload")
    return payload === undefined ? [] : [{ value: payload.value, path: [...owner.path, "payload"] }]
  })

/** `$.components.<name>[?(@.schemaFormat === void 0)]`. */
const componentOwners = (tree: unknown, name: string): Hit[] => {
  const container = memberOf(memberOf(tree, "components")?.value, name)
  if (container === undefined) return []
  return membersOf(container.value)
    .filter(([, value]) => defaultFormat(value))
    .map(([key, value]) => ({ value, path: ["components", name, key] }))
}

/** `$.channels[*][publish,subscribe][?(@property === 'message' && @.schemaFormat === void 0)]`. */
const messageOwners = (tree: unknown): Hit[] =>
  membersOf(memberOf(tree, "channels")?.value).flatMap(([channel, value]) =>
    ["publish", "subscribe"].flatMap((name) => {
      const operation = memberOf(value, name)
      const message = isObject(operation?.value) ? memberOf(operation.value, "message") : undefined
      return message === undefined || !defaultFormat(message.value)
        ? []
        : [{ value: message.value, path: ["channels", channel, name, "message"] }]
    }),
  )

/** `asyncApiPayloadValidation` on each payload Spectral's `given` reaches in the resolved tree. */
const checkPayloads: Check = (checks, resolved, formats) => {
  const tree = resolved.tree
  const owners = [
    ...componentOwners(tree, "messageTraits"),
    ...componentOwners(tree, "messages"),
    ...messageOwners(tree),
  ]
  return payloads(owners).flatMap((payload) => checks.payload(payload.value, formats, payload.path) ?? [])
}

/** `payload-schema`: each message's payload is a valid AsyncAPI Schema Object (2.x). */
export const payloadSchemaPort: NativeRuleImplementation = {
  profiles: ["native"],
  families: ["asyncapi"],
  defaults: {},
  pins: {},
  replaces: ["asyncapi-payload"],
  create: (request) => portRule({ name: "payload-schema", formats: [aas2], reword: oneClause }, request, checkPayloads),
}
