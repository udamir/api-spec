// spectral-ruleset-migrator's own check of a YAML or JSON ruleset (validation/schema.ts) before it is migrated: any
// violation is `Invalid ruleset provided`.

import { isObject } from "@api-spec/lint-core"

const MODES: ReadonlySet<unknown> = new Set(["all", "recommended", "off"])

const isStringArray = (value: unknown): boolean =>
  Array.isArray(value) && value.every((item) => typeof item === "string")

const isExtension = (item: unknown): boolean =>
  typeof item === "string" ||
  (Array.isArray(item) && item.length >= 2 && typeof item[0] === "string" && MODES.has(item[1]))

const validExtends = (value: unknown): boolean =>
  typeof value === "string" || (Array.isArray(value) && value.every(isExtension))

const validExcept = (value: unknown): boolean =>
  isObject(value) && Object.values(value).every((patterns) => isStringArray(patterns))

const MEMBERS: Readonly<Record<string, (value: unknown) => boolean>> = {
  aliases: isObject,
  except: validExcept,
  extends: validExtends,
  formats: isStringArray,
  functions: isStringArray,
  functionsDir: (value) => typeof value === "string",
  rules: (value) => isObject(value) && (value["formats"] === undefined || isStringArray(value["formats"])),
}

/** True when the migrator accepts the ruleset data. */
export const isMigratable = (data: unknown): data is Readonly<Record<string, unknown>> =>
  isObject(data) && Object.entries(MEMBERS).every(([name, valid]) => data[name] === undefined || valid(data[name]))
