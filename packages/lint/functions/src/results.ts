// Joining results of several validations; a part can be a promise (an asynchronous function's results).

import type { FunctionResult } from "@api-spec/lint-core"

export type Results = FunctionResult[] | Promise<FunctionResult[]>

/** The concatenated results; a promise only when one of the parts is one. */
export const collect = (parts: readonly Results[]): Results => {
  const lists: FunctionResult[][] = []
  for (const part of parts) if (Array.isArray(part)) lists.push(part)
  if (lists.length === parts.length) return lists.flat()
  return Promise.all(parts.map(async (part) => part)).then((all) => all.flat())
}

/** Maps results, now or once they are available. */
export const mapResults = (results: Results, map: (list: FunctionResult[]) => FunctionResult[]): Results =>
  Array.isArray(results) ? map(results) : results.then(map)
