// AsyncAPI 2 helpers of spectral-rulesets: `getAllOperations` and `getAllMessages`.

import { isPlainObject, type JsonObject, type Segment } from "../../../core/index.ts"

export interface AsyncOperation {
  readonly path: Segment[]
  readonly operation: JsonObject
}

/** The `subscribe` and `publish` operations of every channel. */
export const getAllOperations = (asyncapi: object): AsyncOperation[] => {
  const channels: unknown = Reflect.get(asyncapi, "channels")
  if (!isPlainObject(channels)) return []
  const out: AsyncOperation[] = []
  for (const [address, channel] of Object.entries(channels)) {
    if (!isPlainObject(channel)) continue
    for (const kind of ["subscribe", "publish"]) {
      const operation = channel[kind]
      if (isPlainObject(operation)) out.push({ path: ["channels", address, kind], operation })
    }
  }
  return out
}

export interface AsyncMessage {
  readonly path: Segment[]
  readonly message: JsonObject
}

/** The message of every operation, or each plain message of its `oneOf`. */
export const getAllMessages = (asyncapi: object): AsyncMessage[] =>
  getAllOperations(asyncapi).flatMap(({ path, operation }): AsyncMessage[] => {
    const message = operation["message"]
    if (!isPlainObject(message)) return []
    const oneOf = message["oneOf"]
    if (!Array.isArray(oneOf)) return [{ path: [...path, "message"], message }]
    return oneOf.flatMap((item: unknown, i): AsyncMessage[] =>
      isPlainObject(item) ? [{ path: [...path, "message", "oneOf", i], message: item }] : [],
    )
  })
