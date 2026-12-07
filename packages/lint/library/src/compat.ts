// `compat` (D-54): the vendor profile of catalog rules, and the reporters' dialect on the command line. The modes are
// listed here (the catalog of `@api-spec/lint-rulesets` is loaded on first use, never at startup); a test keeps the list
// equal to the catalog's `COMPAT_MODES`.

import { AspecLintError } from "@api-spec/lint-core"
import type { CompatMode } from "@api-spec/lint-rulesets"

/** `auto` keeps each rule's profile as its configuration chose; the others override it (design 14 §14.3). */
export const COMPAT_MODES: readonly CompatMode[] = ["auto", "spectral", "redocly", "vacuum", "native"]

export const isCompatMode = (value: unknown): value is CompatMode => COMPAT_MODES.some((mode) => mode === value)

/** Throws `AspecLintError("unsupported-input")` for a `compat` option that is not a mode. */
export const checkCompat = (value: unknown): void => {
  if (value !== undefined && !isCompatMode(value))
    throw new AspecLintError(
      "unsupported-input",
      `Unknown compat mode ${JSON.stringify(value)} (${COMPAT_MODES.join(", ")})`,
    )
}
