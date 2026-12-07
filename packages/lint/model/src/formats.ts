// Spectral 6.17.1 formats (@stoplight/spectral-formats 1.9.0, Apache-2.0) with identical detection semantics, plus
// ProtoAPI. Every format is a predicate with Spectral's `displayName`; families and versions are kept in a side table.

import type { Format, FormatFamily } from "@api-spec/lint-core"

type Predicate = (document: unknown) => boolean

interface FormatInfo {
  readonly family: FormatFamily
  readonly version: string | null
}

const INFO = new WeakMap<Format, FormatInfo>()

const define = (displayName: string, test: Predicate, info: FormatInfo): Format => {
  const format = Object.assign((document: unknown): boolean => test(document), { displayName })
  INFO.set(format, info)
  return format
}

/** `@stoplight/json` `isPlainObject`: also accepts objects of another realm whose constructor is `Object`. */
export const isSpectralPlainObject = (value: unknown): value is Readonly<Record<string, unknown>> => {
  if (typeof value !== "object" || value === null) return false
  const proto: unknown = Object.getPrototypeOf(value)
  if (proto === null || proto === Object.prototype) return true
  const ctor: unknown = Reflect.get(value, "constructor")
  return (
    typeof ctor === "function" && Function.prototype.toString.call(Object) === Function.prototype.toString.call(ctor)
  )
}

/** `key in document` and `String(document[key])`, as Spectral reads version members (inherited members included). */
const memberText = (document: unknown, key: string): string | undefined => {
  if (!isSpectralPlainObject(document) || !(key in document)) return undefined
  return String(document[key])
}

// OpenAPI -------------------------------------------------------------------------------------------------------

const majorIs =
  (key: string, major: number): Predicate =>
  (document) => {
    const text = memberText(document, key)
    return text !== undefined && Number.parseInt(text) === major
  }

const isOas2 = majorIs("swagger", 2)
const isOas3 = majorIs("openapi", 3)

const minorOf =
  (base: Predicate, key: string, pattern: RegExp): Predicate =>
  (document) =>
    base(document) && pattern.test(String(memberText(document, key)))

export const oas2: Format = define("OpenAPI 2.0 (Swagger)", isOas2, { family: "openapi", version: "2.0" })
export const oas3: Format = define("OpenAPI 3.x", isOas3, { family: "openapi", version: "3" })
export const oas3_0: Format = define("OpenAPI 3.0.x", minorOf(isOas3, "openapi", /^3\.0(?:\.[0-9]*)?$/), {
  family: "openapi",
  version: "3.0",
})
export const oas3_1: Format = define("OpenAPI 3.1.x", minorOf(isOas3, "openapi", /^3\.1(?:\.[0-9]*)?$/), {
  family: "openapi",
  version: "3.1",
})
export const oas3_2: Format = define("OpenAPI 3.2.x", minorOf(isOas3, "openapi", /^3\.2(?:\.[0-9]*)?$/), {
  family: "openapi",
  version: "3.2",
})

// AsyncAPI ------------------------------------------------------------------------------------------------------

const matches =
  (key: string, pattern: RegExp): Predicate =>
  (document) => {
    const text = memberText(document, key)
    return text !== undefined && pattern.test(text)
  }

const isAas2 = matches("asyncapi", /^2\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/)
const isAas3 = matches("asyncapi", /^3\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/)

const asyncMinor = (major: 2 | 3, minor: number): Format =>
  define(
    `AsyncAPI ${major}.${minor}.x`,
    minorOf(major === 2 ? isAas2 : isAas3, "asyncapi", new RegExp(`^${major}\\.${minor}(?:\\.[0-9]*)?$`)),
    { family: "asyncapi", version: `${major}.${minor}` },
  )

export const aas2: Format = define("AsyncAPI 2.x", isAas2, { family: "asyncapi", version: "2" })
export const aas3: Format = define("AsyncAPI 3.x", isAas3, { family: "asyncapi", version: "3" })
/** Spectral's backward-compatible aliases of `aas2`. */
export const asyncApi2: Format = aas2
export const asyncapi2: Format = aas2
export const aas2_0: Format = asyncMinor(2, 0)
export const aas2_1: Format = asyncMinor(2, 1)
export const aas2_2: Format = asyncMinor(2, 2)
export const aas2_3: Format = asyncMinor(2, 3)
export const aas2_4: Format = asyncMinor(2, 4)
export const aas2_5: Format = asyncMinor(2, 5)
export const aas2_6: Format = asyncMinor(2, 6)
export const aas3_0: Format = asyncMinor(3, 0)
export const aas3_1: Format = asyncMinor(3, 1)

// JSON Schema ---------------------------------------------------------------------------------------------------

const KNOWN_TYPES: readonly unknown[] = ["array", "boolean", "integer", "null", "number", "object", "string"]
const COMPOUND_KEYWORDS = ["allOf", "oneOf", "anyOf", "not", "if"]
const SCHEMA_DRAFT_REGEX =
  /^https?:\/\/json-schema.org\/(?:draft-0([467])|draft\/(20(?:19-09|20-12)))\/(?:hyper-)?schema#?$/

const schemaUri = (document: unknown): string | undefined => {
  if (!isSpectralPlainObject(document) || !("$schema" in document)) return undefined
  const value = document["$schema"]
  return typeof value === "string" && value.includes("//json-schema.org/") ? value : undefined
}

const isJsonSchema: Predicate = (document) => schemaUri(document) !== undefined

const hasValidType = (document: Readonly<Record<string, unknown>>): boolean => {
  if (!("type" in document)) return false
  const type = document["type"]
  if (typeof type === "string") return KNOWN_TYPES.includes(type)
  return Array.isArray(type) && type.every((item: unknown) => KNOWN_TYPES.includes(item))
}

const hasCompound = (document: Readonly<Record<string, unknown>>): boolean =>
  COMPOUND_KEYWORDS.some((key) => key in document && typeof document[key] === "object" && document[key] !== null)

const isJsonSchemaLoose: Predicate = (document) =>
  isSpectralPlainObject(document) &&
  (isJsonSchema(document) || hasValidType(document) || Array.isArray(document["enum"]) || hasCompound(document))

/** Spectral's `extractDraftVersion`: `draft4`, `draft6`, `draft7`, `draft2019-09`, `draft2020-12` or null. */
export const extractDraftVersion = ($schema: string): string | null => {
  const match = SCHEMA_DRAFT_REGEX.exec($schema)
  return match === null ? null : `draft${String(match[1] ?? match[2])}`
}

/** Spectral's `detectDialect`: the draft of a JSON Schema document's `$schema`, or null. */
export const detectDialect = (document: unknown): string | null => {
  const uri = schemaUri(document)
  return uri === undefined ? null : extractDraftVersion(uri)
}

const draft = (name: string, displayName: string): Format =>
  define(displayName, (document) => detectDialect(document) === name, { family: "json-schema", version: name })

export const jsonSchema: Format = define("JSON Schema", isJsonSchema, { family: "json-schema", version: null })
export const jsonSchemaLoose: Format = define("JSON Schema (loose)", isJsonSchemaLoose, {
  family: "json-schema",
  version: null,
})
export const jsonSchemaDraft4: Format = draft("draft4", "JSON Schema Draft 4")
export const jsonSchemaDraft6: Format = draft("draft6", "JSON Schema Draft 6")
export const jsonSchemaDraft7: Format = draft("draft7", "JSON Schema Draft 7")
export const jsonSchemaDraft2019_09: Format = draft("draft2019-09", "JSON Schema Draft 2019-09")
export const jsonSchemaDraft2020_12: Format = draft("draft2020-12", "JSON Schema Draft 2020-12")

// Arazzo and ProtoAPI -------------------------------------------------------------------------------------------

export const arazzo1_0: Format = define("Arazzo 1.0.x", matches("arazzo", /^1\.0(?:\.[0-9]*)?$/), {
  family: "arazzo",
  version: "1.0",
})

// Not Spectral formats (spectral-formats 1.9.0 has Arazzo 1.0 only): Arazzo 1.1, and Arazzo 1.x for the catalog's
// `arazzo1` version, which Redocly's `arazzo1` and `arazzo1_1` sections share (`getMajorSpecVersion`).

/** Arazzo 1.1.x: a plain object whose `arazzo` member is `1.1` or starts with `1.1.` (Redocly's `detectSpec`). */
export const arazzo1_1: Format = define("Arazzo 1.1.x", matches("arazzo", /^1\.1(?:\.|$)/), {
  family: "arazzo",
  version: "1.1",
})

/** Arazzo 1.x: an `arazzo` member `1.0` or `1.1`, or one that starts with `1.0.` or `1.1.` (Redocly's `detectSpec`). */
export const arazzo1: Format = define("Arazzo 1.x", matches("arazzo", /^1\.[01](?:\.|$)/), {
  family: "arazzo",
  version: "1",
})

/** ProtoAPI 0.x: a plain object whose `protoapi` member is a string `0.<minor>[.<patch>]`. */
export const protoapi: Format = define(
  "ProtoAPI 0.x",
  (document) => {
    const version = isSpectralPlainObject(document) ? document["protoapi"] : undefined
    return typeof version === "string" && /^0\.\d+(\.\d+)?$/.test(version)
  },
  { family: "protoapi", version: "0" },
)

/** GraphAPI 1.0 (gqlapi 0.6 documents): a plain object whose `graphapi` member is a string. */
export const graphapi: Format = define(
  "GraphAPI 1.x",
  (document) => isSpectralPlainObject(document) && typeof document["graphapi"] === "string",
  { family: "graphapi", version: "1.0" },
)

/** Every known format, most specific last within a family (Spectral's export order, then ProtoAPI and GraphAPI). */
export const ALL_FORMATS: readonly Format[] = [
  oas2,
  oas3,
  oas3_0,
  oas3_1,
  oas3_2,
  aas2,
  aas3,
  aas2_0,
  aas2_1,
  aas2_2,
  aas2_3,
  aas2_4,
  aas2_5,
  aas2_6,
  aas3_0,
  aas3_1,
  jsonSchema,
  jsonSchemaLoose,
  jsonSchemaDraft4,
  jsonSchemaDraft6,
  jsonSchemaDraft7,
  jsonSchemaDraft2019_09,
  jsonSchemaDraft2020_12,
  arazzo1_0,
  protoapi,
  graphapi,
]

/** The formats of `formats` (default: every known format) that match the document, in the order given. */
export const detectFormats = (
  data: unknown,
  formats: Iterable<Format> = ALL_FORMATS,
  source: string | null = null,
): ReadonlySet<Format> => {
  const found = new Set<Format>()
  for (const format of formats) if (format(data, source)) found.add(format)
  return found
}

/** The root members the formats of this module read (`key in document`, then the member's value). */
const FORMAT_MEMBERS = [
  "swagger",
  "openapi",
  "asyncapi",
  "arazzo",
  "protoapi",
  "graphapi",
  "$schema",
  "type",
  "enum",
  ...COMPOUND_KEYWORDS,
] as const

/** An object a dereference may replace: one with a `$ref` member (own or inherited, of any type: conservative). */
const mayBeReplaced = (value: unknown): boolean => typeof value === "object" && value !== null && "$ref" in value

/**
 * True when a dereference may change what a format reads of a member: the member is a `$ref` object, or an array
 * holding one at any depth of arrays (`String` of an array joins its items, `type` tests every item).
 */
const memberChanges = (member: unknown): boolean => {
  const stack: unknown[] = [member]
  while (stack.length > 0) {
    const value = stack.pop()
    if (mayBeReplaced(value)) return true
    if (Array.isArray(value)) for (const item of value) stack.push(item)
  }
  return false
}

/**
 * True when `formats` detected on the document as written (the bundle's entry) give the formats Spectral detects on
 * the resolved tree: every format is one of this module's (each reads root members only, never below them), the root
 * is no `$ref` object, and no member a format reads is (or, through arrays, holds) a `$ref` object. The dereference
 * keeps every other object's members and their types, so the predicates see the same values. False for a ruleset's
 * own format functions, which may read anything.
 */
export const detectableAsWritten = (data: unknown, formats: Iterable<Format>): boolean => {
  for (const format of formats) if (!INFO.has(format)) return false
  if (mayBeReplaced(data)) return false
  if (typeof data !== "object" || data === null) return true
  for (const key of FORMAT_MEMBERS) if (key in data && memberChanges(Reflect.get(data, key))) return false
  return true
}

const FAMILY_ORDER: readonly FormatFamily[] = ["protoapi", "graphapi", "openapi", "asyncapi", "arazzo", "json-schema"]

/**
 * The API family of detected formats: ProtoAPI, GraphAPI, OpenAPI, AsyncAPI, Arazzo, JSON Schema in that priority,
 * else `unknown`.
 */
export const familyOf = (formats: Iterable<Format>): FormatFamily => {
  const families = new Set<FormatFamily>()
  for (const format of formats) {
    const info = INFO.get(format)
    if (info !== undefined) families.add(info.family)
  }
  return FAMILY_ORDER.find((family) => families.has(family)) ?? "unknown"
}

/**
 * The most specific known version among the formats of `familyOf(formats)`: `"2.0"`, `"3.1"`, `"2.6"`, ... for a
 * minor-version format, the major (`"3"`) when only the major format matched, null when the family has no version.
 */
export const versionOf = (formats: Iterable<Format>): string | null => {
  const list = [...formats]
  const family = familyOf(list)
  let best: string | null = null
  for (const format of list) {
    const info = INFO.get(format)
    if (info?.family !== family || info.version === null) continue
    if (best === null || info.version.length > best.length) best = info.version
  }
  return best
}
