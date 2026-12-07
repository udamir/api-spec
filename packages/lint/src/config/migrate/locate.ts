// Where an `extends` entry or a custom function of a YAML/JSON ruleset is (spectral-ruleset-migrator
// `Tree#resolveModule`, `isBasicRuleset`): a built-in ruleset, a file relative to the ruleset, an npm package, or a
// remote ruleset, which is refused unless its host is allowed (DECISIONS D-06) and is never JavaScript.

import { isBuiltin } from "node:module"
import { basename, dirname, extname, isAbsolute, join } from "node:path"
import { AspecLintError, presetName, type Ruleset } from "../../core/index.ts"
import { CompiledInput } from "../definition/ruleset.ts"
import type { LoaderIO } from "../io.ts"

/** A ruleset file: YAML/JSON (`basic`, migrated) or a JavaScript module. */
export interface ExtensionTarget {
  readonly file: string
  readonly basic: boolean
}

export interface Locator {
  extension(name: string, from: string): Promise<CompiledInput | ExtensionTarget>
  /** The module of custom function `name`: its file, the specifier the ruleset implies, the function's name. */
  functionModule(
    from: string,
    directory: string,
    name: string,
  ): { readonly file: string; readonly specifier: string; readonly name: string }
}

export interface LocatorOptions {
  readonly io: LoaderIO
  /** The built-in rulesets by `extends` name (`spectral:oas`), loaded on first use. */
  readonly builtins: () => Promise<Readonly<Record<string, Ruleset>>>
  /** Hosts remote rulesets may be read from; `true` allows every host. Default: none. */
  readonly allowRemote: boolean | readonly string[]
}

const BUILTIN_NAME = /^(?:spectral|aspec|fast-lint):/
const BASIC = /\.(json|ya?ml)$/i
const CONTENT_TYPE = /^(?:application|text)\/(?:yaml|json)(?:;|$)/i
const PACKAGE_FRAGMENT = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/

export const isUrl = (value: string): boolean => /^https?:\/\//i.test(value)

/** validate-npm-package-name for every fragment of a specifier (a scope joins its name), as the migrator checks. */
export const isPackageImport = (specifier: string): boolean => {
  const fragments = specifier.split("/")
  if (specifier.startsWith("@") && fragments.length >= 2) fragments.splice(0, 2, `${fragments[0]}/${fragments[1]}`)
  return fragments.every(
    (fragment) => fragment.length <= 214 && PACKAGE_FRAGMENT.test(fragment) && !isBuiltin(fragment),
  )
}

const urlPath = (url: string): string => {
  const parsed = new URL(url)
  return parsed.pathname
}

const hostAllowed = (url: string, allowRemote: boolean | readonly string[]): boolean =>
  allowRemote === true || (Array.isArray(allowRemote) && allowRemote.includes(new URL(url).host))

/** Throws unless remote rulesets may be read from the host of `url`. */
export const checkRemote = (url: string, allowRemote: boolean | readonly string[]): void => {
  if (!hostAllowed(url, allowRemote))
    throw new AspecLintError(
      "ruleset-invalid",
      `Remote ruleset ${url} is not read: its host is not allowed (allowRemote)`,
    )
}

/** spectral-ruleset-migrator `resolveModule` for a ruleset entry. */
const resolveRuleset = (name: string, from: string, io: LoaderIO): string => {
  if (isUrl(name) || isAbsolute(name)) return name
  if (isUrl(from)) return new URL(name, from).href
  if (isPackageImport(name)) return io.resolvePackage(name, dirname(from)) ?? join(dirname(from), name)
  return join(dirname(from), name)
}

const remoteIsBasic = async (url: string, io: LoaderIO): Promise<boolean> => {
  if (BASIC.test(extname(urlPath(url)))) return true
  try {
    const { contentType } = await io.fetchText(url)
    return contentType !== null && CONTENT_TYPE.test(contentType)
  } catch {
    return false
  }
}

const builtinNamed = async (written: string, options: LocatorOptions): Promise<CompiledInput> => {
  const name = presetName(written)
  const builtins = await options.builtins()
  const ruleset = Object.hasOwn(builtins, name) ? builtins[name] : undefined
  if (ruleset === undefined) throw new AspecLintError("ruleset-not-found", `Unknown built-in ruleset "${name}"`)
  return new CompiledInput(ruleset, name)
}

export const createLocator = (options: LocatorOptions): Locator => ({
  async extension(name, from) {
    if (BUILTIN_NAME.test(name)) return builtinNamed(name, options)
    const file = resolveRuleset(name, from, options.io)
    if (!isUrl(file)) return { file, basic: BASIC.test(extname(file)) }
    checkRemote(file, options.allowRemote)
    if (!(await remoteIsBasic(file, options.io)))
      throw new AspecLintError("ruleset-invalid", `Remote ruleset ${file} is JavaScript: remote code is never run`)
    return { file, basic: true }
  },
  functionModule(from, directory, name) {
    const relativeFile = join("./", directory, `./${name}.js`)
    if (isUrl(from))
      throw new AspecLintError("ruleset-invalid", `Function ${name} of remote ruleset ${from} is not run: remote code`)
    return {
      file: join(dirname(from), relativeFile),
      specifier: `./${relativeFile}`,
      name: basename(relativeFile, ".js"),
    }
  },
})
