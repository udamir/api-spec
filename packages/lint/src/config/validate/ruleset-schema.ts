// spectral-core's ruleset schema (meta/ruleset.schema.json with js-extensions.json): the errors Ajv reports for a
// JavaScript ruleset definition (functions and formats are values), in Ajv's order.

import { checkArrayishGiven, checkFormats, checkRule, checkUrl } from "./rule-schema.ts"
import {
  checkAdditional,
  checkSeverity,
  checkString,
  child,
  isObjectType,
  keysOf,
  report,
  typeError,
  type Check,
} from "./report.ts"

const ALIAS_NAME = /^[A-Za-z][A-Za-z0-9_-]*$/
const GLOBS = "must be an non-empty array of glob patterns"
const MODES: ReadonlySet<unknown> = new Set(["off", "recommended", "all"])

const checkRules = (check: Check, value: unknown, path: string): void => {
  if (!isObjectType(value)) {
    typeError(check, path, "object")
    return
  }
  for (const name of keysOf(value)) checkRule(check, Reflect.get(value, name), child(path, name))
}

const checkParserOptions = (check: Check, value: unknown, path: string): void => {
  if (!isObjectType(value)) {
    typeError(check, path, "object")
    return
  }
  checkAdditional(check, value, path, { known: new Set(["duplicateKeys", "incompatibleValues"]), extensions: false })
  for (const name of ["duplicateKeys", "incompatibleValues"]) {
    const severity: unknown = Reflect.get(value, name)
    if (severity !== undefined) checkSeverity(check, severity, child(path, name))
  }
}

const KEPT_IN_EXTENSIONS: ReadonlySet<string> = new Set(["errorMessage", "x-spectral-runtime"])

/**
 * An extended ruleset (`$ref: ruleset.schema#` with errorMessage "must be a valid ruleset"): ajv-errors replaces the
 * plain keyword errors of the subtree with one error at the extension; errorMessage and runtime errors stay.
 */
const checkExtendedRuleset = (check: Check, ruleset: object, path: string): void => {
  const nested: Check = { root: check.root, errors: [] }
  checkRuleset(nested, ruleset, path)
  const kept = nested.errors.filter((error) => KEPT_IN_EXTENSIONS.has(error.keyword))
  check.errors.push(...kept)
  if (kept.length < nested.errors.length) report(check, path, "errorMessage", "must be a valid ruleset")
}

/** One item of `extends`: a ruleset, or a tuple of a ruleset and a mode. */
const checkExtension = (check: Check, item: unknown, path: string): void => {
  if (isObjectType(item)) checkExtendedRuleset(check, item, path)
  else if (Array.isArray(item) && isObjectType(item[0])) {
    checkExtendedRuleset(check, item[0], child(path, 0))
    if (!MODES.has(item[1]))
      report(check, child(path, 1), "errorMessage", 'allowed types are "off", "recommended" and "all"')
  } else report(check, path, "errorMessage", "must be a valid ruleset")
}

/** extensions#extends (JavaScript): a ruleset or an array of extensions. */
const checkExtends = (check: Check, value: unknown, path: string): void => {
  if (isObjectType(value)) checkExtendedRuleset(check, value, path)
  else if (Array.isArray(value))
    value.forEach((item: unknown, index) => {
      checkExtension(check, item, child(path, index))
    })
  else report(check, path, "errorMessage", "must be a valid ruleset")
}

const checkFunctions = (check: Check, _value: unknown, path: string): void => {
  report(check, path, "not", "must NOT be valid")
}

/** An override scoped to JSON Pointers (`files: ["a.yaml#/paths"]`): only severities. */
const checkPointerOverride = (check: Check, item: object, path: string): void => {
  const rules: unknown = Reflect.get(item, "rules")
  if (rules === undefined) report(check, path, "errorMessage", "must contain rules when JSON Pointers are defined")
  else if (!isObjectType(rules)) typeError(check, child(path, "rules"), "object")
  else
    for (const name of keysOf(rules)) checkSeverity(check, Reflect.get(rules, name), child(child(path, "rules"), name))
  if (keysOf(item).some((key) => key !== "files" && key !== "rules"))
    report(
      check,
      path,
      "errorMessage",
      "must not override any other property than rules when JSON Pointers are defined",
    )
}

const checkGlob = (check: Check, file: unknown, path: string): void => {
  if (typeof file !== "string") typeError(check, path, "string")
  else if (file.length === 0) report(check, path, "minLength", "must NOT have fewer than 1 characters")
  else if (!/[^#]/.test(file)) report(check, path, "pattern", 'must match pattern "[^#]"')
}

const checkFiles = (check: Check, files: unknown, path: string): void => {
  if (!Array.isArray(files) || files.length === 0) {
    report(check, path, "errorMessage", GLOBS)
    return
  }
  files.forEach((file: unknown, index) => {
    checkGlob(check, file, child(path, index))
  })
}

type Checker = (check: Check, value: unknown, path: string) => void

/** The members of an override that are a ruleset (`#/properties/...`). */
const OVERRIDE_MEMBERS: readonly (readonly [string, Checker])[] = [
  ["formats", checkFormats],
  ["extends", checkExtends],
  ["rules", checkRules],
  ["parserOptions", checkParserOptions],
  ["aliases", (check, value, path) => checkAliases(check, value, path)],
]

/** An override scoped to files: files, then a partial ruleset with extends or rules. */
const checkFileOverride = (check: Check, item: unknown, path: string): void => {
  if (!isObjectType(item)) {
    report(check, path, "errorMessage", 'must be an override, i.e. { "files": ["v2/**/*.json"], "rules": {} }')
    return
  }
  const files: unknown = Reflect.get(item, "files")
  if (files === undefined) report(check, path, "required", "must have required property 'files'")
  else checkFiles(check, files, child(path, "files"))
  for (const [name, checker] of OVERRIDE_MEMBERS) {
    const value: unknown = Reflect.get(item, name)
    if (value !== undefined) checker(check, value, child(path, name))
  }
  if (Reflect.get(item, "extends") === undefined && Reflect.get(item, "rules") === undefined)
    report(check, path, "required", "must have required property 'extends'")
}

/** The `if` of an override: every file is a non-empty pattern with a JSON Pointer. */
const isPointerOverride = (item: unknown): item is object => {
  if (!isObjectType(item)) return false
  const files: unknown = Reflect.get(item, "files")
  return (
    Array.isArray(files) &&
    files.length > 0 &&
    files.every((file: unknown) => typeof file === "string" && /^[^#]+#/.test(file))
  )
}

const checkOverrides = (check: Check, value: unknown, path: string): void => {
  if (!Array.isArray(value)) {
    typeError(check, path, "array")
    return
  }
  value.forEach((item: unknown, index) => {
    if (isPointerOverride(item)) checkPointerOverride(check, item, child(path, index))
    else checkFileOverride(check, item, child(path, index))
  })
  if (value.length === 0) report(check, path, "errorMessage", "must not be empty")
}

const checkTarget = (check: Check, target: unknown, path: string): void => {
  if (!isObjectType(target)) {
    report(check, path, "errorMessage", "a valid target must contain given and non-empty formats")
    return
  }
  const formats: unknown = Reflect.get(target, "formats")
  if (formats !== undefined) checkFormats(check, formats, child(path, "formats"))
  const given: unknown = Reflect.get(target, "given")
  if (given !== undefined) checkArrayishGiven(check, given, child(path, "given"))
  if (formats === undefined || given === undefined)
    report(check, path, "errorMessage", "a valid target must contain given and non-empty formats")
}

const checkScopedAlias = (check: Check, alias: object, path: string): void => {
  const description: unknown = Reflect.get(alias, "description")
  if (description !== undefined) checkString(check, description, child(path, "description"))
  const targets: unknown = Reflect.get(alias, "targets")
  if (targets === undefined) {
    report(check, path, "errorMessage", "targets must be present and have at least a single alias definition")
    return
  }
  const at = child(path, "targets")
  if (!Array.isArray(targets)) typeError(check, at, "array")
  else if (targets.length === 0)
    report(check, at, "errorMessage", "targets must have at least a single alias definition")
  else
    targets.forEach((target: unknown, index) => {
      checkTarget(check, target, child(at, index))
    })
}

const checkAliases = (check: Check, value: unknown, path: string): void => {
  if (!isObjectType(value)) {
    typeError(check, path, "object")
    return
  }
  for (const name of keysOf(value)) {
    if (!ALIAS_NAME.test(name))
      report(
        check,
        path,
        "errorMessage",
        "to avoid confusion the name must match /^[A-Za-z][A-Za-z0-9_-]*$/ regular expression",
      )
    const alias: unknown = Reflect.get(value, name)
    if (isObjectType(alias)) checkScopedAlias(check, alias, child(path, name))
    else checkArrayishGiven(check, alias, child(path, name))
  }
}

/** The ruleset properties in the schema's order. */
const PROPERTIES: readonly (readonly [string, Checker])[] = [
  ["documentationUrl", checkUrl],
  ["description", checkString],
  ["rules", checkRules],
  ["functions", checkFunctions],
  ["functionsDir", checkFunctions],
  ["formats", checkFormats],
  ["extends", checkExtends],
  ["parserOptions", checkParserOptions],
  ["overrides", checkOverrides],
  ["aliases", checkAliases],
]

const KNOWN = { known: new Set(PROPERTIES.map(([name]) => name)), extensions: true }

/** ruleset.schema for a ruleset object at `path`. */
export function checkRuleset(check: Check, ruleset: object, path: string): void {
  checkAdditional(check, ruleset, path, KNOWN)
  for (const [name, checker] of PROPERTIES) {
    const value: unknown = Reflect.get(ruleset, name)
    if (value !== undefined) checker(check, value, child(path, name))
  }
  if (["extends", "rules", "overrides"].every((name) => Reflect.get(ruleset, name) === undefined))
    report(check, path, "required", "must have required property 'extends'")
}
