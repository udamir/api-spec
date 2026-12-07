// Whether a YAML or JSON ruleset is a vacuum ruleset: its `extends` names one of vacuum's own built-in sets
// (`vacuum:oas`, `vacuum:owasp`, `asyncapi-recommended`, ...), which Spectral does not have. Such a file given as a
// ruleset is read by the vacuum front end; a vacuum ruleset that extends only `spectral:*` names is a Spectral ruleset
// unless `fast-lint.yaml` imports it with `dialect: vacuum` (D-58: vacuum rulesets are not discovered).

const VACUUM_ONLY = /^(?:vacuum:|asyncapi-recommended$|arazzo-recommended$|json-schema-recommended$)/

const names = (value: unknown): unknown[] =>
  [value].flat().map((item: unknown): unknown => (Array.isArray(item) ? item[0] : item))

/** True for ruleset data whose `extends` names a vacuum-only built-in set. */
export const isVacuumRuleset = (data: unknown): boolean =>
  typeof data === "object" &&
  data !== null &&
  names(Reflect.get(data, "extends")).some((name) => typeof name === "string" && VACUUM_ONLY.test(name))
