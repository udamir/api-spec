// Deprecation over a major (design chapter 16 §16.4.8, rule 5): a public member is deprecated in a minor release
// (`@deprecated` in its type comment, naming the replacement and the version that removes it) and removed no earlier
// than the next major. At run time a deprecated use gives one warning per process and subject (the rule that uses it):
// a Node `DeprecationWarning` with a stable code, so `--no-deprecation` silences it and `--throw-deprecation` turns it
// into an error; without `process` (a browser) nothing is printed. The policy and the procedure are in
// `docs/api-review.md` ("Deprecation").

/** A deprecated API member. */
export interface Deprecation {
  /** Stable warning code, `ASPEC_LINT_DEP<nnnn>`, never reused. */
  readonly code: string
  /** What is deprecated, what replaces it and the major that removes it. */
  readonly message: string
}

const warned = new Set<string>()

type EmitWarning = (message: string, options: { readonly type: string; readonly code: string }) => void

const emitWarning = (): EmitWarning | undefined => {
  const host: unknown = Reflect.get(globalThis, "process")
  const emit: unknown = typeof host === "object" && host !== null ? Reflect.get(host, "emitWarning") : undefined
  if (typeof emit !== "function") return undefined
  return (message, options) => {
    Reflect.apply(emit, host, [message, options])
  }
}

/**
 * Warns once per process about a deprecated use. `subject` names the user's code that uses it (a rule id, a rule
 * module, a configuration file); each subject is warned once.
 */
export const deprecate = (deprecation: Deprecation, subject?: string): void => {
  const key = `${deprecation.code} ${subject ?? ""}`
  if (warned.has(key)) return
  warned.add(key)
  const text = subject === undefined ? deprecation.message : `${subject}: ${deprecation.message}`
  emitWarning()?.(text, { type: "DeprecationWarning", code: deprecation.code })
}

/** Forgets the warnings given (tests). */
export const resetDeprecations = (): void => warned.clear()

/**
 * The deprecated fields of a rule definition, by field name (none today). A deprecated field keeps working until the
 * major that removes it; `defineRule` warns once per rule that uses it.
 */
export const RULE_FIELD_DEPRECATIONS: ReadonlyMap<string, Deprecation> = new Map()

/** Warns about every deprecated field the rule `id` uses. */
export const warnDeprecatedFields = (
  rule: object & { readonly id: string },
  deprecations: ReadonlyMap<string, Deprecation> = RULE_FIELD_DEPRECATIONS,
): void => {
  for (const [field, deprecation] of deprecations) if (field in rule) deprecate(deprecation, `rule "${rule.id}"`)
}
