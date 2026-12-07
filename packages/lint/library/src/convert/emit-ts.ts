// The TypeScript module `convert --emit ts` writes (`aspec-lint.rules.ts` beside `aspec-lint.yaml`, which names each of
// its rules with `module:`): one module per converted configuration, so the functions the rules host are imported once
// and the module reads as the ruleset did. It imports only the public entries `@api-spec/lint/rule` (`defineRule`, types)
// and `@api-spec/lint/compat` (`hosted`, `spectralKernel`), and the ruleset's own function modules by relative path.

import { dirname, relative, sep } from "node:path"
import type { Provenance } from "./provenance.ts"

/** A rule of the module: its name, and its declarations given its functions' expressions and its identifier. */
export interface ModuleRule {
  readonly name: string
  readonly source: (expression: (provenance: Provenance) => string, id: string) => string
}

const RESERVED = new Set(
  "break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof let new null return super switch this throw true try typeof var void while with yield await implements interface package private protected public static".split(
    " ",
  ),
)

/** The declarations of a rule besides its own (`typescript.ts`): their names must not meet another rule's. */
const DERIVED = ["Info", "Visit", "Visits", "KeyVisit", "KeyVisits", "Paths"]

/** The names a rule's declarations take. */
const declarationsOf = (id: string): string[] => [id, ...DERIVED.map((suffix) => `${id}${suffix}`)]

/** A rule name as an identifier (`operation-ids-camel` → `operationIdsCamel`), unique among `taken`. */
export const identifierOf = (name: string, taken: Set<string>): string => {
  const words = name.split(/[^A-Za-z0-9_$]+/).filter((word) => word !== "")
  const camel = words.map((word, i) => (i === 0 ? word : word.charAt(0).toUpperCase() + word.slice(1))).join("")
  const base =
    camel === "" || /^\d/.test(camel) || RESERVED.has(camel)
      ? `rule${camel.charAt(0).toUpperCase()}${camel.slice(1)}`
      : camel
  let id = base
  for (let n = 2; declarationsOf(id).some((declared) => taken.has(declared)); n++) id = `${base}${String(n)}`
  for (const declared of declarationsOf(id)) taken.add(declared)
  return id
}

/** A module's import specifier relative to the generated module (`./functions/x.js`). */
export const specifierOf = (from: string, file: string): string => {
  const path = relative(dirname(from), file).split(sep).join("/")
  return path.startsWith(".") ? path : `./${path}`
}

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/

/** The imports of the rules' functions, each module once: the import lines and the expression of each function. */
class Imports {
  readonly lines: string[] = []
  readonly #bindings = new Map<string, string>()
  readonly #module: string

  constructor(module: string) {
    this.#module = module
  }

  /** The expression of a function (core functions have none: `spectralKernel` names them). */
  expression(provenance: Provenance): string {
    if (provenance.kind === "core") return ""
    const specifier = JSON.stringify(specifierOf(this.#module, provenance.file))
    if (provenance.kind === "named") {
      const key = `named ${provenance.file} ${provenance.name}`
      return this.#bind(
        key,
        (id) =>
          `import { ${IDENTIFIER.test(provenance.name) ? provenance.name : JSON.stringify(provenance.name)} as ${id} } from ${specifier}`,
      )
    }
    const module = this.#bind(`commonjs ${provenance.file}`, (id) => `import ${id} from ${specifier}`, "__fnModule")
    const { member } = provenance
    if (member === undefined) return module
    return IDENTIFIER.test(member) ? `${module}.${member}` : `${module}[${JSON.stringify(member)}]`
  }

  #bind(key: string, line: (id: string) => string, prefix = "__fn"): string {
    let id = this.#bindings.get(key)
    if (id === undefined) {
      id = `${prefix}${String(this.#bindings.size)}`
      this.#bindings.set(key, id)
      this.lines.push(line(id))
    }
    return id
  }
}

const HEADER = (sources: string): string =>
  [
    `// aspec lint rules converted from ${sources} by \`aspec lint convert --emit ts\`.`,
    "// Each Spectral rule is a tree rule (`defineRule`): Spectral's core functions run as `spectralKernel`, the ruleset's",
    "// own functions are imported from their modules and run by `hosted`, as Spectral's runner calls them. aspec-lint.yaml",
    "// enables each rule by its name (`module: ./aspec-lint.rules.ts`).",
  ].join("\n")

/** The module text of the rules (`file`: where it is written, for the relative imports). */
export const emitModule = (file: string, sources: string, rules: readonly ModuleRule[]): string => {
  const imports = new Imports(file)
  const taken = new Set<string>()
  const ids: string[] = []
  const bodies = rules.map((rule) => {
    const id = identifierOf(rule.name, taken)
    ids.push(id)
    return rule.source((provenance) => imports.expression(provenance), id)
  })
  const helpers = ["hosted", "spectralKernel"].filter((name) => bodies.some((body) => body.includes(`${name}(`)))
  const head = [
    ...(helpers.length === 0 ? [] : [`import { ${helpers.join(", ")} } from "@api-spec/lint/compat"`]),
    'import { defineRule, type PathTree } from "@api-spec/lint/rule"',
    ...imports.lines,
  ]
  return `${HEADER(sources)}\n\n${head.join("\n")}\n\n${bodies.join("\n\n")}\n\nexport default [${ids.join(", ")}]\n`
}
