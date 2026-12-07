// Cell versions and the formats of `@api-spec/lint-model` they correspond to: a format names the versions it detects,
// a set of versions the formats an IR rule restricted to them runs on.

import type { Format } from "@api-spec/lint-core"
import {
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
  oas2,
  oas3,
  oas3_0,
  oas3_1,
  oas3_2,
  graphapi,
  protoapi,
} from "@api-spec/lint-model"
import type { Family, Version } from "./types.ts"

/** Every version, in catalog order. */
export const VERSIONS: readonly Version[] = [
  "oas2",
  "oas3_0",
  "oas3_1",
  "oas3_2",
  "async2",
  "async3",
  "arazzo1",
  "proto",
  "graphapi",
]

/** The versions of each family (`any`: every API version). */
export const FAMILY_VERSIONS: Readonly<Record<Family, readonly Version[]>> = {
  oas: ["oas2", "oas3_0", "oas3_1", "oas3_2"],
  aas: ["async2", "async3"],
  arazzo: ["arazzo1"],
  proto: ["proto"],
  graphapi: ["graphapi"],
  any: ["oas2", "oas3_0", "oas3_1", "oas3_2", "async2", "async3", "arazzo1"],
}

const OAS3: readonly Version[] = ["oas3_0", "oas3_1", "oas3_2"]

/** The versions each format detects (AsyncAPI 2.x minor formats are the `async2` section, as Redocly's). */
const FORMAT_VERSIONS = new Map<Format, readonly Version[]>([
  [oas2, ["oas2"]],
  [oas3, OAS3],
  [oas3_0, ["oas3_0"]],
  [oas3_1, ["oas3_1"]],
  [oas3_2, ["oas3_2"]],
  ...[aas2, aas2_0, aas2_1, aas2_2, aas2_3, aas2_4, aas2_5, aas2_6].map((format): [Format, readonly Version[]] => [
    format,
    ["async2"],
  ]),
  ...[aas3, aas3_0, aas3_1].map((format): [Format, readonly Version[]] => [format, ["async3"]]),
  [arazzo1, ["arazzo1"]],
  [arazzo1_0, ["arazzo1"]],
  [arazzo1_1, ["arazzo1"]],
  [protoapi, ["proto"]],
  [graphapi, ["graphapi"]],
])

/** The format an IR rule runs on for one version. */
const VERSION_FORMAT: Readonly<Record<Version, Format>> = {
  oas2,
  oas3_0,
  oas3_1,
  oas3_2,
  async2: aas2,
  async3: aas3,
  // Arazzo 1.0 and 1.1: Redocly's `arazzo1` and `arazzo1_1` sections share one major version
  arazzo1,
  proto: protoapi,
  graphapi,
}

/** `versions` in catalog order, each once. */
export const orderVersions = (versions: Iterable<Version>): Version[] => {
  const set = new Set(versions)
  return VERSIONS.filter((version) => set.has(version))
}

/** The versions formats detect (formats outside the catalog detect none). */
export const formatVersions = (formats: readonly Format[]): Version[] =>
  orderVersions(formats.flatMap((format) => FORMAT_VERSIONS.get(format) ?? []))

/** The formats of a set of versions: `oas3` when it holds every OpenAPI 3 version (so later 3.x runs too). */
export const versionFormats = (versions: readonly Version[]): Format[] => {
  const all3 = OAS3.every((version) => versions.includes(version))
  return orderVersions(versions).flatMap((version) => {
    if (!all3 || !OAS3.includes(version)) return [VERSION_FORMAT[version]]
    return version === "oas3_0" ? [oas3] : []
  })
}

/**
 * `formats` restricted to `versions`: formats whose versions all lie in `versions` stay (the same array when every
 * format stays), a format that detects more is replaced by the formats of the versions it shares.
 */
export const restrictFormats = (formats: readonly Format[], versions: readonly Version[]): readonly Format[] => {
  const kept = formats.flatMap((format) => {
    const own = FORMAT_VERSIONS.get(format) ?? []
    if (own.every((version) => versions.includes(version))) return [format]
    return versionFormats(own.filter((version) => versions.includes(version)))
  })
  const unique = [...new Set(kept)]
  return unique.length === formats.length && unique.every((format, i) => format === formats[i]) ? formats : unique
}

/** The formats of the minor versions a family format detects (the model's kind tree follows the detected minor). */
const MINOR_FORMATS = new Map<Format, readonly Format[]>([
  [oas3, [oas3_0, oas3_1, oas3_2]],
  [aas2, [aas2_0, aas2_1, aas2_2, aas2_3, aas2_4, aas2_5, aas2_6]],
  [aas3, [aas3_0, aas3_1]],
  [arazzo1, [arazzo1_0, arazzo1_1]],
])

/**
 * The formats a compiled ruleset detects: its rules' formats, each family format followed by its minor formats. A
 * document's detected formats decide the model's kind tree (`@api-spec/lint-model`), so an OpenAPI 3.0 document detected
 * only as `oas3` would get the newest 3.x tree; with `oas3_0` it gets the 3.0 tree.
 */
export const detectionFormats = (formats: Iterable<Format>): Format[] => [
  ...new Set([...formats].flatMap((format) => [format, ...(MINOR_FORMATS.get(format) ?? [])])),
]
