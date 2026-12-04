// `document-schema`'s type-tree variant (design 14 §14.2 variants, chapter 15): the document's structure checked
// against Redocly's type tree of its version, as Redocly's `struct` checks it (Redocly CLI 2.87.0, MIT, see NOTICE).
// The Redocly profile reproduces `struct` (Redocly's types, messages and places, `x-webhooks` typed in OpenAPI 3.0);
// the native profile runs the type tree with `validator: type-tree` (fast-lint's messages, no `x-webhooks`, D-57)
// and checks that every schema `pattern` is a regular expression (chapter 15's pattern-syntax facet, option
// `patternSyntax`) and reports each `$ref` that loops without reaching a value (`document-schema-loops.ts`); the
// official JSON Schemas (`validator: json-schema`, the native default) are Spectral's implementation, which the
// catalog runs beside this rule (`SPECTRAL_VARIANTS`).

import { FastLintError, isPlainObject, type JsonPath, type ModelNode, type NativeRuleContext } from "@fast-lint/core"
import { nativeRule, type NativeRuleImplementation, type NativeRuleRequest } from "./implementation.ts"
import { NATIVE_MESSAGES, REDOCLY_MESSAGES } from "./document-schema-messages.ts"
import { resolveTreeRef } from "./document-schema-refs.ts"
import { checkNode, type StructContext } from "./document-schema-struct.ts"
import { treeOf, versionOf, type TreeVersion } from "./document-schema-trees.ts"
import { walkDocument } from "./document-schema-walk.ts"
import { checkPatterns } from "./document-schema-patterns.ts"
import { loopMessage, refLoops } from "./document-schema-loops.ts"
import { dataOf } from "./sites.ts"
import { REDOCLY_DOCS } from "./values.ts"

const NAME = "document-schema"
const FAMILIES = ["openapi", "asyncapi", "arazzo"] as const

interface Settings {
  readonly redocly: boolean
  readonly typeTree: boolean
  readonly patternSyntax: boolean
}

const DEFAULTS: Readonly<Record<string, unknown>> = { validator: "json-schema", patternSyntax: true }

const invalid = (message: string): FastLintError =>
  new FastLintError("ruleset-invalid", `"${NAME}" options: ${message}`)

/** The settings of a request: Redocly's profile is `struct`; the native one follows the options. */
const settingsOf = (request: NativeRuleRequest): Settings => {
  if (request.profile === "redocly") return { redocly: true, typeTree: true, patternSyntax: false }
  const options = { ...DEFAULTS, ...request.options }
  for (const key of Object.keys(options))
    if (key !== "validator" && key !== "patternSyntax") throw invalid(`"${key}" is not an option`)
  if (options["validator"] !== "json-schema" && options["validator"] !== "type-tree")
    throw invalid(`"validator" must be "json-schema" or "type-tree"`)
  if (typeof options["patternSyntax"] !== "boolean") throw invalid(`"patternSyntax" must be a boolean`)
  return { redocly: false, typeTree: options["validator"] === "type-tree", patternSyntax: options["patternSyntax"] }
}

const isRef = (value: unknown): value is Readonly<Record<string, unknown>> =>
  isPlainObject(value) && typeof value["$ref"] === "string"

/** The structure of the document by its version's type tree. */
const checkTree = (document: ModelNode, version: TreeVersion, settings: Settings, context: NativeRuleContext): void => {
  const root = dataOf(context)
  const types = treeOf(version, settings.redocly)
  const struct: Omit<StructContext, "report"> = {
    resolve: (value) => (isRef(value) ? resolveTreeRef(root, value)?.node : value),
    booleanSchemas: version === "oas3_1" || version === "oas3_2",
    messages: settings.redocly ? REDOCLY_MESSAGES : NATIVE_MESSAGES,
  }
  walkDocument(root, types.Root, (visit) => {
    const from = differs(visit.rawPath, visit.path) ? { from: { at: document, path: visit.rawPath } } : {}
    checkNode(visit, {
      ...struct,
      report: (problem) =>
        context.report({
          message: problem.message,
          at: document,
          path: [...visit.path, ...problem.path],
          ...(problem.onKey ? { onKey: true } : {}),
          ...(problem.suggest === undefined || problem.suggest.length === 0 ? {} : { suggest: problem.suggest }),
          ...from,
        }),
    })
  })
}

const differs = (left: JsonPath, right: JsonPath): boolean =>
  left.length !== right.length || left.some((segment, i) => String(segment) !== String(right[i]))

const create = (request: NativeRuleRequest) => {
  const settings = settingsOf(request)
  return nativeRule<null>({
    name: NAME,
    on: ["Api"],
    families: FAMILIES,
    documentationUrl: `${REDOCLY_DOCS}/common/struct`,
    options: request.profile === "redocly" ? {} : { ...DEFAULTS, ...request.options },
    create: () => null,
    check: (node, context) => {
      const version = versionOf(dataOf(context))
      if (version === undefined) return
      if (settings.typeTree) checkTree(node, version, settings, context)
      if (!settings.redocly)
        for (const loop of refLoops(dataOf(context)))
          context.report({ message: loopMessage(loop.ref), at: node, path: loop.path })
    },
    // every node of the model is known once the crawl is done
    finalize: (_state, context) => {
      if (settings.patternSyntax && versionOf(dataOf(context)) !== undefined) checkPatterns(context)
    },
  })
}

export const documentSchema: NativeRuleImplementation = {
  profiles: ["native", "redocly"],
  families: FAMILIES,
  defaults: DEFAULTS,
  pins: {
    spectral: { validator: "json-schema" },
    redocly: { validator: "type-tree" },
    vacuum: { patternSyntax: true },
  },
  create,
}
