// Format detection: the API type (family) and version of a document from the version member at its root, read by the
// version pattern each specification gives it.
//
// - OpenAPI 2.0: `swagger` is the string `2.0`.
// - OpenAPI 3.x: `openapi` is a string `3.<minor>.<patch>`, with an optional pre-release suffix (`-rc1`).
// - AsyncAPI 2.x and 3.x: `asyncapi` is a string `<major>.<minor>.<patch>`, with an optional pre-release suffix.
// - Arazzo 1.x: `arazzo` is a string `1.<minor>.<patch>`, with an optional pre-release suffix.
// - ProtoAPI and GraphAPI (the documents of `.proto` modules and GraphQL schemas): `protoapi` is a string
//   `0.<minor>[.<patch>]`, `graphapi` a string `<major>.<minor>[.<patch>]`.
//
// Each format is a predicate on the document data with a display name (`Format`); the family and version of a format
// are kept beside it, so a set of detected formats tells the family and the most specific version.

import { getProp, isPlainObject, type Format, type FormatFamily } from "../core/index.ts"

/** The family and version a format stands for (`null` version: every version of the family). */
interface FormatFacts {
  readonly family: FormatFamily
  readonly version: string | null
}

const FACTS = new WeakMap<Format, FormatFacts>()

const define = (displayName: string, test: (data: unknown) => boolean, facts: FormatFacts): Format => {
  const format = Object.assign((data: unknown) => test(data), { displayName })
  FACTS.set(format, facts)
  return format
}

/** The string at a root member of a plain-object document; undefined for anything else. */
const rootString = (data: unknown, member: string): string | undefined => {
  if (!isPlainObject(data)) return undefined
  const value = getProp(data, member)
  return typeof value === "string" ? value : undefined
}

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/

/** Major and minor of a `<major>.<minor>.<patch>` version string at a root member; undefined when it is not one. */
const semverAt = (data: unknown, member: string): readonly [number, number] | undefined => {
  const match = SEMVER.exec(rootString(data, member) ?? "")
  return match === null ? undefined : [Number(match[1]), Number(match[2])]
}

/** A format of one major version of a family, and optionally one minor. */
const versioned = (member: string, major: number, minor?: number) => (data: unknown) => {
  const version = semverAt(data, member)
  return version !== undefined && version[0] === major && (minor === undefined || version[1] === minor)
}

export const oas2: Format = define("OpenAPI 2.0", (data) => rootString(data, "swagger") === "2.0", {
  family: "openapi",
  version: "2.0",
})
export const oas3: Format = define("OpenAPI 3.x", versioned("openapi", 3), { family: "openapi", version: "3" })

const oas3Minor = (minor: number): Format =>
  define(`OpenAPI 3.${minor}`, versioned("openapi", 3, minor), { family: "openapi", version: `3.${minor}` })

export const oas3_0: Format = oas3Minor(0)
export const oas3_1: Format = oas3Minor(1)
export const oas3_2: Format = oas3Minor(2)

export const aas2: Format = define("AsyncAPI 2.x", versioned("asyncapi", 2), {
  family: "asyncapi",
  version: "2",
})
export const aas3: Format = define("AsyncAPI 3.x", versioned("asyncapi", 3), {
  family: "asyncapi",
  version: "3",
})

const asyncMinor = (major: number, minor: number): Format =>
  define(`AsyncAPI ${major}.${minor}`, versioned("asyncapi", major, minor), {
    family: "asyncapi",
    version: `${major}.${minor}`,
  })

export const aas2_0: Format = asyncMinor(2, 0)
export const aas2_1: Format = asyncMinor(2, 1)
export const aas2_2: Format = asyncMinor(2, 2)
export const aas2_3: Format = asyncMinor(2, 3)
export const aas2_4: Format = asyncMinor(2, 4)
export const aas2_5: Format = asyncMinor(2, 5)
export const aas2_6: Format = asyncMinor(2, 6)
export const aas3_0: Format = asyncMinor(3, 0)
export const aas3_1: Format = asyncMinor(3, 1)

export const arazzo1: Format = define("Arazzo 1.x", versioned("arazzo", 1), { family: "arazzo", version: "1" })
export const arazzo1_0: Format = define("Arazzo 1.0", versioned("arazzo", 1, 0), {
  family: "arazzo",
  version: "1.0",
})
export const arazzo1_1: Format = define("Arazzo 1.1", versioned("arazzo", 1, 1), {
  family: "arazzo",
  version: "1.1",
})

export const protoapi: Format = define(
  "ProtoAPI",
  (data) => /^0\.\d+(?:\.\d+)?$/.test(rootString(data, "protoapi") ?? ""),
  {
    family: "protoapi",
    version: "0",
  },
)
export const graphapi: Format = define(
  "GraphAPI",
  (data) => /^\d+\.\d+(?:\.\d+)?$/.test(rootString(data, "graphapi") ?? ""),
  { family: "graphapi", version: "1.0" },
)

/** Every format, each family's major formats before its minor ones. */
export const ALL_FORMATS: readonly Format[] = [
  oas2,
  oas3,
  oas3_0,
  oas3_1,
  oas3_2,
  aas2,
  aas2_0,
  aas2_1,
  aas2_2,
  aas2_3,
  aas2_4,
  aas2_5,
  aas2_6,
  aas3,
  aas3_0,
  aas3_1,
  arazzo1,
  arazzo1_0,
  arazzo1_1,
  protoapi,
  graphapi,
]

/** The formats among `formats` that a document matches, in the order given; empty when none does. */
export const detectFormats = (
  data: unknown,
  formats: Iterable<Format> = ALL_FORMATS,
  source: string | null = null,
): ReadonlySet<Format> => {
  const found = new Set<Format>()
  for (const format of formats) if (format(data, source)) found.add(format)
  return found
}

/** The root members the formats read. */
const VERSION_MEMBERS = ["swagger", "openapi", "asyncapi", "arazzo", "protoapi", "graphapi"] as const

/**
 * True when the formats of a document can be detected on its data as written: its root is an object without `$ref`
 * and no version member is an object (a `$ref` object there is read only once references are resolved). The formats
 * of a ruleset are formats of this module, which read only those members.
 */
export const detectableAsWritten = (data: unknown, _formats?: Iterable<Format>): boolean => {
  if (!isPlainObject(data) || Object.hasOwn(data, "$ref")) return false
  return VERSION_MEMBERS.every((member) => typeof getProp(data, member) !== "object" || getProp(data, member) === null)
}

/** The family of detected formats: the first family any of them has, else `unknown`. */
export const familyOf = (formats: Iterable<Format>): FormatFamily => {
  for (const format of formats) {
    const facts = FACTS.get(format)
    if (facts !== undefined) return facts.family
  }
  return "unknown"
}

/**
 * The most specific version of detected formats of the family `familyOf` gives: a minor version (`3.1`, `2.6`) when a
 * minor format matched, else the major (`3`, `2`); null when none of them has a version.
 */
export const versionOf = (formats: Iterable<Format>): string | null => {
  const list = [...formats]
  const family = familyOf(list)
  let version: string | null = null
  for (const format of list) {
    const facts = FACTS.get(format)
    if (facts?.family !== family || facts.version === null) continue
    if (version === null || facts.version.length > version.length) version = facts.version
  }
  return version
}
