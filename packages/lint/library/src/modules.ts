// The module files a ruleset's code loads (review R-05 (b)): while a ruleset file is loaded, every module Node loads in
// this thread is recorded (a JavaScript or TypeScript ruleset, its custom functions, the helpers and npm packages they
// import), so the result cache's ruleset fingerprint covers code the loader does not list in `LoadedRuleset.files`.

import { registerHooks } from "node:module"
import { fileURLToPath } from "node:url"

const windows = new Set<Set<string>>()
let installed = false

/** The file of a loaded module's URL; undefined for built-in modules, facades and other schemes. */
export const moduleFile = (url: string): string | undefined =>
  url.startsWith("file:") ? fileURLToPath(url.replace(/[?#].*$/, "")) : undefined

const record = (url: string): void => {
  const file = moduleFile(url)
  if (file !== undefined) for (const window of windows) window.add(file)
}

const install = (): void => {
  if (installed) return
  installed = true
  registerHooks({
    load: (url, context, next) => {
      record(url)
      return next(url, context)
    },
  })
}

/**
 * Runs `task` and returns its value with the files of every module loaded meanwhile. Concurrent tasks each see the
 * modules of the others too (more files in a fingerprint only invalidate more often); a module loaded before the task
 * started is not seen (Node loads it once per thread).
 */
export const recordModules = async <T>(task: () => Promise<T>): Promise<{ value: T; modules: readonly string[] }> => {
  install()
  const window = new Set<string>()
  windows.add(window)
  try {
    const value = await task()
    return { value, modules: [...window] }
  } finally {
    windows.delete(window)
  }
}
