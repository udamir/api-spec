// A rule function whose implementation is loaded on its first call (the document schemas are large; loading them
// at import would slow every start, design P7). The first call returns a promise, later calls are synchronous.

import type { FunctionOutput, RuleFunction } from "@api-spec/lint-core"

/**
 * `stub` gives the name and the options validator (built without the schemas); `load` builds the real function once.
 * A failed load is retried on the next call.
 */
export const lazyFunction = (stub: RuleFunction, load: () => Promise<RuleFunction>): RuleFunction => {
  let loaded: RuleFunction | undefined
  let loading: Promise<RuleFunction> | undefined
  const start = (): Promise<RuleFunction> => {
    loading ??= load().then(
      (fn) => (loaded = fn),
      (error: unknown) => {
        loading = undefined
        throw error
      },
    )
    return loading
  }
  const lazy: RuleFunction = (input, options, context) => {
    if (loaded !== undefined) return loaded(input, options, context)
    return start().then((fn): FunctionOutput | Promise<FunctionOutput> => fn(input, options, context))
  }
  Object.defineProperty(lazy, "name", { value: stub.name })
  if (stub.validator !== undefined) lazy.validator = stub.validator
  return lazy
}
