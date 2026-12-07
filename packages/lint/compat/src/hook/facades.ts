// The facade modules the hook serves for `@stoplight/spectral-*` and `@stoplight/types`. Their members live in one
// registry on `globalThis` (as Spectral's bundler registers its built-in modules), filled by the module instance that
// installs the hook; the module source the hook generates only reads from it, so it works in the loader thread of
// `module.register` as well and always gives the installer's own functions and formats.

export const FACADE_SCHEME = "fast-lint-compat:"

const REGISTRY = Symbol.for("@api-spec/lint-compat.facades")

type Members = Readonly<Record<string, unknown>>

const isRegistry = (value: unknown): value is Record<string, Members> => typeof value === "object" && value !== null

const registry = (): Record<string, Members> => {
  const existing: unknown = Reflect.get(globalThis, REGISTRY)
  if (isRegistry(existing)) return existing
  const created: Record<string, Members> = {}
  Reflect.set(globalThis, REGISTRY, created)
  return created
}

/** Registers the members of each facade module (`{ "@stoplight/spectral-core": { … } }`). */
export const registerFacades = (modules: Readonly<Record<string, Members>>): void => {
  Object.assign(registry(), modules)
}

/** The export names of each registered facade. */
export const facadeNames = (): Record<string, string[]> =>
  Object.fromEntries(Object.entries(registry()).map(([specifier, members]) => [specifier, Object.keys(members)]))

/** The ES module source of a facade: every member as a named export, the members object as the default export. */
export const facadeSource = (specifier: string, names: readonly string[]): string => {
  const access = `globalThis[Symbol.for(${JSON.stringify(REGISTRY.description)})][${JSON.stringify(specifier)}]`
  const members = names.filter((name) => name !== "default")
  return [
    `const members = ${access};`,
    ...members.map((name, i) => `const m${i} = members[${JSON.stringify(name)}];`),
    `export { ${members.map((name, i) => `m${i} as ${JSON.stringify(name)}`).join(", ")} };`,
    "export default members;",
  ].join("\n")
}
