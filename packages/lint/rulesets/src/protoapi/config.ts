// The lint section of `buf.yaml` (buf v1.75.0 semantics) as rule selection: `use` minus `except` over rule IDs and
// the categories of the config version (buf's defaults when `use` is absent), `ignore_only` with categories expanded,
// and the rule options.

import { AspecLintError } from "@api-spec/lint-core"
import { BUF_LINT_CATEGORIES, BUF_LINT_RULES, type BufConfigVersion } from "@api-spec/lint-functions"

/**
 * The lint section of a module's `buf.yaml`, as `@api-spec/lint-adapters` reads it (its `BufLintConfig`, the same shape):
 * members are set only when written, except `allowCommentIgnores`.
 */
export interface BufLintConfig {
  readonly version: BufConfigVersion
  readonly use?: readonly string[]
  readonly except?: readonly string[]
  /** Paths (files or directories) relative to the module root. */
  readonly ignore?: readonly string[]
  /** Rule or category → paths relative to the module root. */
  readonly ignoreOnly?: Readonly<Record<string, readonly string[]>>
  /** Applied by the adapters when they read comment directives; the ruleset does not use it. */
  readonly allowCommentIgnores: boolean
  readonly enumZeroValueSuffix?: string
  readonly rpcAllowSameRequestResponse?: boolean
  readonly rpcAllowGoogleProtobufEmptyRequests?: boolean
  readonly rpcAllowGoogleProtobufEmptyResponses?: boolean
  readonly serviceSuffix?: string
}

/** The config without a `buf.yaml`: version v1, its defaults. */
export const DEFAULT_BUF_CONFIG: BufLintConfig = { version: "v1", allowCommentIgnores: false }

/** The categories `use` selects when absent: `DEFAULT` up to v1, `STANDARD` in v2. */
const defaultUse = (version: BufConfigVersion): readonly string[] => [version === "v2" ? "STANDARD" : "DEFAULT"]

/** Rule IDs of the version named by `id` (a rule ID or a category of the version). */
const expand = (id: string, version: BufConfigVersion): string[] => {
  const isCategory = BUF_LINT_CATEGORIES[version].includes(id)
  if (!isCategory && !Object.hasOwn(BUF_LINT_RULES, id)) {
    throw new AspecLintError("ruleset-invalid", `buf.yaml lint: "${id}" is not a known rule or category`)
  }
  return Object.values(BUF_LINT_RULES)
    .filter((spec) => {
      const inVersion = spec.versions[version]
      return inVersion !== undefined && (spec.id === id || (isCategory && inVersion.categories.includes(id)))
    })
    .map((spec) => spec.id)
}

const expandAll = (ids: readonly string[], version: BufConfigVersion): Set<string> =>
  new Set(ids.flatMap((id) => expand(id, version)))

/** The rule IDs the config enables (buf's `use` minus `except`). */
export const selectedRules = (config: BufLintConfig): Set<string> => {
  const use = expandAll(config.use ?? defaultUse(config.version), config.version)
  const except = expandAll(config.except ?? [], config.version)
  return new Set([...use].filter((id) => !except.has(id)))
}

/** `ignore_only` by rule ID, categories expanded. */
export const ignoreOnlyByRule = (config: BufLintConfig): ReadonlyMap<string, readonly string[]> => {
  const out = new Map<string, string[]>()
  for (const [key, paths] of Object.entries(config.ignoreOnly ?? {})) {
    for (const id of expand(key, config.version)) out.set(id, [...(out.get(id) ?? []), ...paths])
  }
  return out
}

const OPTION_KEYS = [
  "enumZeroValueSuffix",
  "serviceSuffix",
  "rpcAllowSameRequestResponse",
  "rpcAllowGoogleProtobufEmptyRequests",
  "rpcAllowGoogleProtobufEmptyResponses",
] as const

/** The rule options the config sets (`BufLintOptions` of @api-spec/lint-functions), plus the files to lint when given. */
export const bufOptions = (
  config: BufLintConfig,
  files: readonly string[] | undefined,
): Readonly<Record<string, unknown>> => {
  const out: Record<string, unknown> = {}
  for (const key of OPTION_KEYS) if (config[key] !== undefined) out[key] = config[key]
  if (files !== undefined) out["files"] = [...files]
  return out
}
