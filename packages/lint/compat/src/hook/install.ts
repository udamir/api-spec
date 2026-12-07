// Installs the module hook once per process: `module.registerHooks` (synchronous, in this thread; Node ≥ 22.15),
// else `module.register` with `async-hooks.ts` in the loader thread, which receives the facade names and every scope
// added later through a message port.

import * as nodeModule from "node:module"
import { MessageChannel, type MessagePort } from "node:worker_threads"
import { facadeNames, registerFacades } from "./facades.ts"
import { loadHook, resolveHook, type HookState, type Loaded, type Resolved, type ResolveContext } from "./hooks.ts"

type Members = Readonly<Record<string, unknown>>

interface Installation {
  readonly state: HookState
  readonly port: MessagePort | undefined
}

let installation: Installation | undefined

type RegisterHooks = (hooks: {
  resolve: (specifier: string, context: ResolveContext, next: (s: string, c?: ResolveContext) => Resolved) => Resolved
  load: (url: string, context: unknown, next: (u: string, c?: unknown) => Loaded) => Loaded
}) => void

type Register = (specifier: string, parentURL: string, options: { data: unknown; transferList: unknown[] }) => void

/**
 * The URL of the module `module.register` runs in the loader thread: `async-hooks.ts` next to this module from source,
 * `async-hooks.mjs` next to the chunk built (`@api-spec/lint` bundles it as an entry of its own).
 */
export const asyncHooksURL = (url: string = import.meta.url): string =>
  new URL(url.endsWith(".ts") ? "./async-hooks.ts" : "./async-hooks.mjs", url).href

const synchronous = (registerHooks: RegisterHooks, state: HookState): Installation => {
  registerHooks({
    resolve: (specifier, context, next) => resolveHook(specifier, context, next, state),
    load: (url, context, next) => loadHook(url, context, next, state),
  })
  return { state, port: undefined }
}

const threaded = (register: Register, state: HookState): Installation => {
  const { port1, port2 } = new MessageChannel()
  port1.unref()
  register(asyncHooksURL(), import.meta.url, { data: { names: state.names, port: port2 }, transferList: [port2] })
  return { state, port: port1 }
}

/** Options of `installSpectralHooks`. */
export interface InstallOptions {
  /** `register` forces `module.register` even where `module.registerHooks` exists (tests). */
  readonly api?: "registerHooks" | "register"
}

/** Registers the facades' members and installs the hook; later calls only add facades. */
export const installSpectralHooks = (
  facades: Readonly<Record<string, Members>>,
  options: InstallOptions = {},
): void => {
  registerFacades(facades)
  if (installation !== undefined) return
  const state: HookState = { scopes: new Set(), names: facadeNames() }
  const registerHooks: unknown = Reflect.get(nodeModule, "registerHooks")
  const register: unknown = Reflect.get(nodeModule, "register")
  if (typeof registerHooks === "function" && options.api !== "register")
    installation = synchronous((hooks) => {
      Reflect.apply(registerHooks, nodeModule, [hooks])
    }, state)
  else if (typeof register === "function")
    installation = threaded((...args) => {
      Reflect.apply(register, nodeModule, args)
    }, state)
  else throw new Error("This Node.js version has no module hooks")
}

/** Makes `directory` (a ruleset's package) a scope of the hook: its own modules are resolved and transformed. */
export const addHookScope = (directory: string): void => {
  if (installation === undefined) throw new Error("installSpectralHooks() first")
  const scope = /[\\/]$/.test(directory) ? directory : `${directory}/`
  if (installation.state.scopes.has(scope)) return
  installation.state.scopes.add(scope)
  installation.port?.postMessage(scope)
}
