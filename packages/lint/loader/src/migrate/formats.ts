// Format names of YAML and JSON rulesets (spectral-ruleset-migrator transformers/formats.ts): a name is turned into
// the identifier spectral-formats exports (`oas3.1` → `oas3_1`, `json-schema-draft7` → `jsonSchemaDraft7`); here the
// identifiers resolve to `@api-spec/lint-model`'s formats, plus `protoapi`.

import { AspecLintError, type Format } from "@api-spec/lint-core"
import * as model from "@api-spec/lint-model"

const ALIASES: Readonly<Record<string, string>> = {
  "json-schema-2019-09": "json-schema-draft-2019-09",
  "json-schema-2020-12": "json-schema-draft-2020-12",
}

/** spectral-ruleset-migrator `safeFormat`. */
export const safeFormat = (format: string): string =>
  format.replace(/\.|([0-9])-(?=[0-9])/g, "$1_").replace(/-([0-9a-z])/g, (_match, char: string) => char.toUpperCase())

const isFormat = (value: unknown): value is Format =>
  typeof value === "function" && typeof Reflect.get(value, "displayName") === "string"

const EXPORTS: ReadonlyMap<string, Format> = new Map(
  Object.entries(model).flatMap(([name, value]): [string, Format][] => (isFormat(value) ? [[name, value]] : [])),
)

/** The format a ruleset names; throws when spectral-formats (or fast-lint) has no such export. */
export const formatNamed = (name: string): Format => {
  const identifier = safeFormat(ALIASES[name] ?? name)
  const format = EXPORTS.get(identifier)
  if (format === undefined)
    throw new AspecLintError("ruleset-invalid", `'${identifier}' is not exported by @stoplight/spectral-formats`)
  return format
}

/** A `formats` list of names as format functions, without repetitions (the migrator's `Set` of imports). */
export const formatsNamed = (names: unknown): Format[] => {
  if (!Array.isArray(names)) throw new TypeError(`${String(names)} is not an array`)
  return [
    ...new Set(
      names.map((name: unknown) => {
        if (typeof name !== "string") throw new TypeError(`${String(name)} is not a string`)
        return formatNamed(name)
      }),
    ),
  ]
}
