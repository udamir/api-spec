// A `fast-lint.yaml` that only imports one vendor file (what `fast-lint migrate` writes by default): the vendor file
// loaded as its own tool's configuration, unchanged, under the native file's name. Merging one layer over nothing
// would be the identity but for the layer machinery's catalog view of user rules named like catalog rules (their
// versions, their formats), so the vendor file is not merged at all and lints exactly as when it is given itself.

import type { Ruleset } from "../../core/index.ts"
import type { LoadedRuleset } from "../definition/compile.ts"

const inners = new WeakMap<LoadedRuleset, LoadedRuleset>()

/** The vendor configuration a sole-import `fast-lint.yaml` stands for (`config print` shows its layers). */
export const importedInner = (loaded: LoadedRuleset): LoadedRuleset | undefined => inners.get(loaded)

/** The `fast-lint.yaml` `source` that imports only `inner`, with its own ignore files. */
export const importedRuleset = (
  source: string,
  inner: LoadedRuleset,
  ignoreFiles: readonly string[] | undefined,
): LoadedRuleset => {
  const loaded: LoadedRuleset = {
    source,
    files: [source, ...inner.files.filter((file) => file !== source)],
    hasOverrides: inner.hasOverrides,
    ruleset: inner.ruleset,
    forSource: (document: string | null, referenced?: readonly string[]): Ruleset =>
      inner.forSource(document, referenced),
    ...(inner.notes === undefined ? {} : { notes: inner.notes }),
    ...(inner.explicitRules === undefined ? {} : { explicitRules: inner.explicitRules.bind(inner) }),
    ...(inner.forProto === undefined ? {} : { forProto: inner.forProto.bind(inner) }),
    ...(ignoreFiles === undefined ? {} : { ignoreFiles }),
  }
  inners.set(loaded, inner)
  return loaded
}
