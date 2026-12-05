// The rule inventory of graphql-eslint (stage TG, design 16 §16.6.7): every rule of the pinned plugin with its
// category, scope decision, presets, options (JSON Schema and preset settings) and, for the schema rules in scope,
// the class on the tree engine (L node-local, C context, X collector, S source facts), what the rule needs and the
// GraphAPI kinds it maps onto. Writes `graphql-parity/rules.json` and the table between the inventory markers of
// `graphql-parity/README.md`.
//
//   node scripts/convert/graphql-eslint-inventory.ts

import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { encodeOptions, IN_SCOPE, outOfScope, PARITY, plugin, VERSIONS } from "./graphql-eslint-shared.ts"
import { formatJson } from "./rulesets-shared-oracle.ts"

type RuleClass = "L" | "C" | "X" | "S"

interface Mapping {
  readonly class: RuleClass
  /** What the rule reads besides the node it visits. */
  readonly needs: string
  /** The GraphAPI kinds (design 16 §16.6.7) the rule visits. */
  readonly kinds: string
  readonly note?: string
}

const DEFS = "gql:Object, gql:Interface, gql:Union, gql:Scalar, gql:InputObject, gql:Enum"
const EXT = "extension nodes are separate AST nodes in graphql-eslint, merged by gqlapi (source facts)"

/** The planned mapping of the 33 rules in scope (classes as design 16 §16.6.7). */
const MAPPING: Record<string, Mapping> = {
  alphabetize: {
    class: "L",
    needs: "member order as written; definition order (source facts) for `definitions`",
    kinds:
      "gql:Object, gql:Interface, gql:InputObject (fields), gql:Enum (values), gql:Field/gql:Operation/gql:Directive args, directive usages, gql:Document (definitions)",
    note: "options name AST kinds (`fields`, `arguments`), translated at load; `groups` ordering",
  },
  "description-style": {
    class: "S",
    needs: "description style (block or inline) per node",
    kinds: "every described node",
  },
  "input-name": {
    class: "L",
    needs: "root type by name (`Mutation`, `Query`), argument type name",
    kinds: "gql:Operation (mutation, query), gql:Argument",
  },
  "known-argument-names": {
    class: "X",
    needs: "directive definitions vs directive usages' arguments",
    kinds: "directive usages, gql:Directive",
  },
  "known-directives": {
    class: "X",
    needs: "directive definitions and locations vs usages",
    kinds: "directive usages, gql:Directive",
    note: "`ignoreClientDirectives` applies to operations only",
  },
  "known-type-names": {
    class: "X",
    needs: "type definitions vs type references (gqlapi must keep unknown references)",
    kinds: "every type usage, components",
  },
  "lone-schema-definition": {
    class: "S",
    needs: "duplicate `schema` definitions",
    kinds: "gql:Document",
  },
  "naming-convention": {
    class: "L",
    needs: "names; parent type name for `[parent.name.value=…]` selectors",
    kinds: `${DEFS}, gql:Field, gql:Operation, gql:Argument, gql:InputField, gql:EnumValue, gql:Directive`,
    note: "kind keys and the certified selector subset compiled to kinds + `when`; other esquery selectors rejected",
  },
  "no-hashtag-description": {
    class: "S",
    needs: "`#` comments directly before definitions and members",
    kinds: "gql:Document",
  },
  "no-root-type": {
    class: "L",
    needs: "root type names from the schema",
    kinds: "gql:Document (root types)",
    note: "reports each `type`/`extend type` of the root (source facts)",
  },
  "no-scalar-result-type-on-mutation": {
    class: "C",
    needs: "kind of the referenced result type",
    kinds: "gql:Operation (mutation)",
  },
  "no-typename-prefix": {
    class: "L",
    needs: "parent type name",
    kinds: "gql:Object, gql:Interface (fields)",
    note: EXT,
  },
  "no-unreachable-types": {
    class: "X",
    needs: "reachability from the root types and directive definitions (graphql-eslint `getReachableTypes`)",
    kinds: DEFS,
    note: "≈ unused components",
  },
  "possible-type-extension": {
    class: "S",
    needs: "extensions and the kinds of their targets",
    kinds: "gql:Document",
  },
  "provided-required-arguments": {
    class: "X",
    needs: "required arguments of directive definitions vs usages",
    kinds: "directive usages, gql:Directive",
  },
  "relay-arguments": {
    class: "C",
    needs: "argument types (scalar check through the referenced type)",
    kinds: "gql:Field, gql:Operation returning `…Connection`",
  },
  "relay-connection-types": {
    class: "C",
    needs: "`edges`/`pageInfo` field types",
    kinds: "gql:Object (and other kinds named `…Connection`)",
  },
  "relay-edge-types": {
    class: "C",
    needs: "the edge types reached from connections, `Node` interface, list item types",
    kinds: "gql:Object",
  },
  "relay-page-info": {
    class: "C",
    needs: "the `PageInfo` type and its field types; reports a missing `PageInfo` at the document start",
    kinds: "gql:Document, gql:Object",
  },
  "require-deprecation-date": {
    class: "L",
    needs: "`@deprecated` arguments; the current date (`can be removed` after the date)",
    kinds: "deprecated elements (directive usages)",
    note: "results depend on the day of the run",
  },
  "require-deprecation-reason": {
    class: "L",
    needs: "`@deprecated(reason:)` usage",
    kinds: "deprecated elements (directive usages)",
  },
  "require-description": {
    class: "L",
    needs: "descriptions; root type names for `rootField`",
    kinds: `${DEFS}, gql:Field, gql:Operation, gql:InputField, gql:Argument, gql:EnumValue, gql:Directive`,
    note: "kind options and `ignoredSelectors` (esquery) translated at load",
  },
  "require-field-of-type-query-in-mutation-result": {
    class: "C",
    needs: "fields of the referenced mutation result type",
    kinds: "gql:Operation (mutation)",
  },
  "require-nullable-fields-with-oneof": {
    class: "L",
    needs: "`@oneOf` usage, field nullability",
    kinds: "gql:Object, gql:InputObject",
  },
  "require-nullable-result-in-root": {
    class: "L",
    needs: "root type names, result nullability, the referenced type's name",
    kinds: "gql:Operation (query, mutation)",
  },
  "require-type-pattern-with-oneof": {
    class: "L",
    needs: "`@oneOf` usage, field names",
    kinds: "gql:Object",
  },
  "strict-id-in-types": {
    class: "L",
    needs: "root type names, field types",
    kinds: "gql:Object",
    note: "visits definitions only (not extensions)",
  },
  "unique-directive-names": {
    class: "S",
    needs: "duplicate directive definitions",
    kinds: "gql:Document",
  },
  "unique-directive-names-per-location": {
    class: "X",
    needs: "`repeatable` of the directive definition vs usages at one location",
    kinds: "directive usages",
  },
  "unique-enum-value-names": {
    class: "X",
    needs: "case-insensitive duplicates among the values of one definition or extension",
    kinds: "gql:Enum",
    note: EXT,
  },
  "unique-field-definition-names": {
    class: "S",
    needs: "duplicate fields (lost by gqlapi's maps)",
    kinds: "gql:Document",
  },
  "unique-operation-types": {
    class: "S",
    needs: "duplicate root operation types in `schema`/`extend schema`",
    kinds: "gql:Document",
  },
  "unique-type-names": {
    class: "S",
    needs: "duplicate type definitions",
    kinds: "gql:Document",
  },
}

const PRESETS = ["schema-recommended", "schema-all", "schema-relay"] as const

const presetsOf = (id: string): Record<string, unknown> =>
  Object.fromEntries(
    PRESETS.flatMap((preset) => {
      const setting = plugin.configs[`flat/${preset}`]?.rules?.[`@graphql-eslint/${id}`]
      return setting === undefined ? [] : [[preset, encodeOptions(setting)]]
    }),
  )

const inventory = Object.keys(plugin.rules)
  .sort()
  .map((id) => {
    const meta = plugin.rules[id]?.meta ?? {}
    const docs = meta.docs ?? {}
    return {
      id,
      category: [docs.category ?? []].flat(),
      inScope: IN_SCOPE.includes(id),
      ...(outOfScope(id) === undefined ? {} : { excluded: outOfScope(id) }),
      ...(docs.graphQLJSRuleName === undefined ? {} : { graphqlJs: docs.graphQLJSRuleName }),
      requiresSchema: docs.requiresSchema === true,
      requiresSiblings: docs.requiresSiblings === true,
      presets: presetsOf(id),
      ...(MAPPING[id] === undefined ? {} : { mapping: MAPPING[id] }),
      messages: meta.messages ?? {},
      options: meta.schema ?? [],
    }
  })

const missing = IN_SCOPE.filter((id) => MAPPING[id] === undefined)
if (missing.length > 0) throw new Error(`no mapping for ${missing.join(", ")}`)

writeFileSync(join(PARITY, "rules.json"), `${formatJson({ versions: VERSIONS, presets: PRESETS, rules: inventory })}\n`)

const optionNames = (schema: unknown): string => {
  const item: unknown = Array.isArray(schema) ? schema[0] : (schema as { items?: unknown } | undefined)?.items
  const first: unknown = Array.isArray(item) ? item[0] : item
  const props = (first as { properties?: Record<string, unknown> } | undefined)?.properties
  return props === undefined
    ? "–"
    : Object.keys(props)
        .map((k) => `\`${k}\``)
        .join(", ")
}

const presetCell = (presets: Record<string, unknown>): string =>
  Object.keys(presets)
    .map((p) => p.replace("schema-", ""))
    .join(", ") || "–"

const rows = inventory
  .filter((rule) => rule.inScope)
  .map((rule) => {
    const m = MAPPING[rule.id] as Mapping
    const source = rule.graphqlJs === undefined ? "plugin" : "graphql-js"
    const cells = [
      `\`${rule.id}\``,
      source,
      m.class,
      presetCell(rule.presets),
      optionNames(rule.options),
      m.needs,
      m.kinds,
      m.note ?? "",
    ]
    return `| ${cells.join(" | ")} |`
  })

const excluded = inventory.filter((rule) => !rule.inScope).map((rule) => `\`${rule.id}\``)
const table = [
  "| Rule | Source | Class | Presets | Options | Needs | GraphAPI kinds | Notes |",
  "|---|---|---|---|---|---|---|---|",
  ...rows,
  "",
  `Out of scope (${excluded.length}): ${excluded.join(", ")} — operation/document rules, and \`no-unused-fields\`, which needs the operation documents.`,
].join("\n")

const readme = join(PARITY, "README.md")
const text = readFileSync(readme, "utf8")
const updated = text.replace(
  /(<!-- inventory:start -->\n)[\s\S]*?(<!-- inventory:end -->)/,
  (_, start: string, end: string) => `${start}${table}\n${end}`,
)
writeFileSync(readme, updated)
console.log(`${inventory.length} rules, ${rows.length} in scope, ${excluded.length} out of scope`)
