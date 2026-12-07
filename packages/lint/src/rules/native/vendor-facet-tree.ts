// The vendor-facet restriction (`vendor-facet.ts`) for the tree ports of native rules (design chapter 16 §16.8.3, stage
// T1): every visitor and `finalize` of a port gets a context whose reports outside `x-webhooks` are dropped.

import type { ExampleValidator } from "@api-spec/jv/examples"
import type {
  ExamplesOptions,
  JsonPath,
  Options,
  PathTree,
  Profile,
  Report,
  RuleContext,
  RuleDefinition,
  Visitor,
} from "../../core/index.ts"

const FACET = "x-webhooks"
const NO_PATH: JsonPath = []

/** A tree-rule context whose reports outside `x-webhooks` are dropped (`base`: the visited node's path). */
class Below implements RuleContext {
  readonly #context: RuleContext
  readonly #base: () => JsonPath

  constructor(context: RuleContext, base: () => JsonPath) {
    this.#context = context
    this.#base = base
  }

  get options(): Options {
    return this.#context.options
  }

  get state(): unknown {
    return this.#context.state
  }

  set state(state: unknown) {
    this.#context.state = state
  }

  get profile(): Profile {
    return this.#context.profile
  }

  report(report: Report): void {
    const at = report.at ?? this.#base()
    if ((at.length > 0 ? at[0] : report.path?.[0]) === FACET) this.#context.report(report)
  }

  message(id: string, args?: Readonly<Record<string, unknown>>): string {
    return this.#context.message(id, args)
  }

  sourceDocument(url: string): unknown {
    return this.#context.sourceDocument(url)
  }

  examples(options: ExamplesOptions): ExampleValidator {
    return this.#context.examples(options)
  }
}

const below =
  (visit: Visitor): Visitor =>
  (node, ctx) =>
    visit(node, new Below(ctx, () => node.path))

const isChildKey = (key: string): key is `/${string}` => key.startsWith("/")

/** A path tree whose visitors report only below `x-webhooks`. */
const treeBelow = (tree: PathTree): PathTree => {
  const children: Record<`/${string}`, PathTree> = {}
  for (const key of Object.keys(tree)) {
    const child = isChildKey(key) ? tree[key] : undefined
    if (isChildKey(key) && child !== undefined) children[key] = treeBelow(child)
  }
  return { ...tree, ...children, ...(tree.visit === undefined ? {} : { visit: below(tree.visit) }) }
}

type Kinds = NonNullable<RuleDefinition["kinds"]>

const isList = (kinds: Kinds): kinds is readonly string[] => Array.isArray(kinds)

/** A tree-rule port whose reports outside `x-webhooks` are dropped. */
export const portBelow = (def: RuleDefinition): RuleDefinition => {
  const { kinds, paths, visit, ref } = def
  return {
    ...def,
    ...(visit === undefined ? {} : { visit: below(visit) }),
    ...(ref === undefined ? {} : { ref: below(ref) }),
    ...(kinds === undefined || isList(kinds)
      ? {}
      : { kinds: Object.fromEntries(Object.entries<Visitor>(kinds).map(([kind, item]) => [kind, below(item)])) }),
    ...(paths === undefined
      ? {}
      : {
          paths: Object.fromEntries(
            Object.entries(paths).flatMap(([family, tree]) => (tree === undefined ? [] : [[family, treeBelow(tree)]])),
          ),
        }),
    ...(def.finalize === undefined
      ? {}
      : { finalize: (ctx: RuleContext) => def.finalize?.(new Below(ctx, () => NO_PATH)) }),
  }
}
