// The hooks `module.register` runs in Node's loader thread (Node versions without `module.registerHooks`): the same
// resolve and load as the synchronous hook; scopes arrive through the message port passed to `initialize`.

import type { MessagePort } from "node:worker_threads"
import { loadHook, resolveHook, type HookState, type Loaded, type Resolved, type ResolveContext } from "./hooks.ts"

let state: HookState = { scopes: new Set(), names: {} }

interface Data {
  readonly names: Readonly<Record<string, readonly string[]>>
  readonly port: MessagePort
}

export const initialize = (data: Data): void => {
  state = { scopes: new Set(), names: data.names }
  data.port.on("message", (scope: string) => {
    state.scopes.add(scope)
  })
  data.port.unref()
}

export const resolve = async (
  specifier: string,
  context: ResolveContext,
  next: (specifier: string, context?: ResolveContext) => Promise<Resolved>,
): Promise<Resolved> => {
  let deferred: Promise<Resolved> | undefined
  const result = resolveHook(
    specifier,
    context,
    (s, c) => {
      deferred = next(s, c)
      return { url: "" }
    },
    state,
  )
  return deferred ?? result
}

export const load = async (
  url: string,
  context: unknown,
  next: (url: string, context?: unknown) => Promise<Loaded>,
): Promise<Loaded> => {
  let deferred: Promise<Loaded> | undefined
  const result = loadHook(
    url,
    context,
    (u, c) => {
      deferred = next(u, c)
      return { format: undefined }
    },
    state,
  )
  return deferred ?? result
}
