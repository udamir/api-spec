// Source description rules: `sourceDescription-type`, `sourceDescriptions-not-empty`, `spec-sourceDescriptions-defined`
// and `spec-step-operationId-resolved` (Redocly CLI 2.87.0 `rules/arazzo`, `lint.ts`
// `collectSourceDescriptionOperationIds`, MIT, see NOTICE). The operations of an OpenAPI source description are read
// from the document the host loaded for its `url` (`NativeRuleContext.sourceDocument`); one it did not load cannot be
// checked, as in Redocly.

import { isPlainObject, type JsonPath } from "../../../core/index.ts"
import { notDefined, quote, quoteList } from "../messages.ts"
import { arazzoRule, entriesOf, itemsOf, member, say, text, type Report, type Visit } from "./support.ts"

export const sourceDescriptionType = arazzoRule({
  name: "sourceDescription-type",
  docs: "arazzo/sourcedescription-type",
  run: ({ redocly, version, report }) => ({
    visitors: {
      SourceDescriptions: ({ node, path }) => {
        const list = itemsOf(node)
        const allowed = version === "arazzo1" ? ["openapi", "arazzo"] : ["openapi", "arazzo", "asyncapi"]
        for (const source of list) {
          if (!isPlainObject(source)) continue
          const type = source["type"]
          if (typeof type === "string" && allowed.includes(type)) continue
          const index = list.indexOf(source)
          report(
            redocly
              ? {
                  message: `The \`type\` property of the \`sourceDescription\` object must be either ${allowed.map((t) => `\`${t}\``).join(" or ")}.`,
                  path: [...path, index],
                }
              : type === undefined
                ? { message: 'Source description has no "type"', path: [...path, index] }
                : {
                    message: `Source description type ${quote(type)} is not ${quoteList(allowed)}`,
                    path: [...path, index, "type"],
                  },
          )
        }
      },
    },
  }),
})

export const sourceDescriptionsNotEmpty = arazzoRule({
  name: "sourceDescriptions-not-empty",
  docs: "arazzo/sourcedescriptions-not-empty",
  run: ({ redocly, report }) => ({
    visitors: {
      SourceDescriptions: ({ node, path }) => {
        if (itemsOf(node).length === 0)
          report({
            message: say(
              redocly,
              "The `sourceDescriptions` list must have at least one entry.",
              'Document has an empty "sourceDescriptions"',
            ),
            path,
          })
      },
    },
  }),
})

/** The name in `$sourceDescriptions.<name>.<reference>` and in `{$sourceDescriptions.<name>.url}#/paths/...`. */
const SOURCE_REFERENCE = /\$sourceDescriptions\.([^.}#]+)/

const STEP_REFERENCE_FIELDS = ["operationPath", "channelPath", "workflowId"] as const

export const specSourceDescriptionsDefined = arazzoRule({
  name: "spec-sourceDescriptions-defined",
  docs: "arazzo/spec-sourcedescriptions-defined",
  run: ({ redocly, report }) => {
    const names = new Set<string>()
    const check = (value: unknown, path: JsonPath): void => {
      if (typeof value !== "string") return
      const name = SOURCE_REFERENCE.exec(value)?.[1]
      if (name === undefined || names.has(name)) return
      report({
        message: say(
          redocly,
          `Source description \`${name}\` is not defined in \`sourceDescriptions\`.`,
          notDefined("Source description", name, '"sourceDescriptions"'),
        ),
        path,
      })
    }
    const action = ({ node, path }: Visit): void => {
      if (member(node, "type") !== "end") check(member(node, "workflowId"), [...path, "workflowId"])
    }
    return {
      visitors: {
        SourceDescriptions: ({ node }) => {
          for (const source of itemsOf(node)) {
            const name = member(source, "name")
            if (typeof name === "string") names.add(name)
          }
        },
        Step: ({ node, path }) => {
          for (const field of STEP_REFERENCE_FIELDS) check(member(node, field), [...path, field])
          itemsOf(member(node, "dependsOn")).forEach((dependency, index) =>
            check(dependency, [...path, "dependsOn", index]),
          )
        },
        SuccessActionObject: action,
        FailureActionObject: action,
      },
    }
  },
})

const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace", "query"]

/** A local `$ref` of the source document followed (other values as they are). */
const deref = (root: unknown, value: unknown, depth = 0): unknown => {
  const ref = member(value, "$ref")
  if (typeof ref !== "string" || !ref.startsWith("#/") || depth > 32) return value
  let target: unknown = root
  for (const segment of ref.slice(2).split("/"))
    target = member(target, decodeURIComponent(segment.replaceAll("~1", "/").replaceAll("~0", "~")))
  return deref(root, target, depth + 1)
}

/** The operation ids of the path items of a map (`paths`, a callback), callbacks included. */
const collectOperations = (root: unknown, pathItems: unknown, ids: Set<string>, seen: Set<unknown>): void => {
  for (const [, raw] of entriesOf(deref(root, pathItems))) {
    const item = deref(root, raw)
    if (seen.has(item)) continue
    seen.add(item)
    const operations = [
      ...METHODS.map((method) => member(item, method)),
      ...entriesOf(member(item, "additionalOperations")).map(([, op]) => op),
    ]
    for (const rawOperation of operations) {
      const operation = deref(root, rawOperation)
      const id = member(operation, "operationId")
      if (typeof id === "string") ids.add(id)
      for (const [, callback] of entriesOf(deref(root, member(operation, "callbacks"))))
        collectOperations(root, callback, ids, seen)
    }
  }
}

/** The operation ids under `paths` of an OpenAPI document (undefined when it is not one). */
const operationIdsOf = (document: unknown): Set<string> | undefined => {
  if (!isPlainObject(document) || (document["openapi"] === undefined && document["swagger"] === undefined))
    return undefined
  const ids = new Set<string>()
  collectOperations(document, document["paths"], ids, new Set())
  return ids
}

interface Resolution {
  readonly redocly: boolean
  readonly sources: Map<string, Set<string> | undefined>
  readonly report: Report
}

const unresolvedQualified = (id: string, path: JsonPath, { redocly, sources, report }: Resolution): void => {
  const [, source = "", ...parts] = id.split(".")
  const operation = parts.join(".")
  if (!sources.has(source))
    report({
      message: say(
        redocly,
        `The source description \`${source}\` is not defined in \`sourceDescriptions\`.`,
        notDefined("Source description", source, '"sourceDescriptions"'),
      ),
      path,
    })
  else if (sources.get(source)?.has(operation) === false)
    report({
      message: say(
        redocly,
        `The operation \`${operation}\` is not defined in the source description \`${source}\`.`,
        notDefined("Operation", operation, `source description ${quote(source)}`),
      ),
      path,
    })
}

const unresolvedPlain = (id: string, path: JsonPath, { redocly, sources, report }: Resolution): void => {
  const holders = [...sources.keys()].filter((name) => sources.get(name)?.has(id) === true)
  if (holders.length > 1) {
    report({
      message: say(
        redocly,
        `The operation \`${id}\` is defined in several source descriptions: ${holders.join(", ")}. Use \`$sourceDescriptions.<name>.${id}\` to pick one.`,
        `Operation ${quote(id)} is defined in several source descriptions: ${quoteList(holders, "and")}`,
      ),
      path,
    })
    return
  }
  if (holders.length === 1 || [...sources.values()].some((ids) => ids === undefined)) return
  // Respect also accepts the short form <sourceDescriptionName>.<operationId>
  const [source = "", ...parts] = id.split(".")
  if (sources.get(source)?.has(parts.join(".")) === true) return
  report({
    message: say(
      redocly,
      `The operation \`${id}\` is not defined in any of the source descriptions.`,
      notDefined("Operation", id, "any source description"),
    ),
    path,
  })
}

export const specStepOperationIdResolved = arazzoRule({
  name: "spec-step-operationId-resolved",
  docs: "arazzo/spec-step-operationid-resolved",
  run: ({ redocly, report, sourceDocument }) => {
    const resolution: Resolution = { redocly, sources: new Map(), report }
    return {
      visitors: {
        SourceDescriptions: ({ node }) => {
          for (const source of itemsOf(node)) {
            const name = member(source, "name")
            if (typeof name !== "string") continue
            const type = member(source, "type")
            const url = member(source, "url")
            const ids = type === "openapi" && typeof url === "string" ? operationIdsOf(sourceDocument(url)) : undefined
            resolution.sources.set(name, type === "arazzo" ? new Set() : ids)
          }
        },
        Step: ({ node, path }) => {
          const id = member(node, "operationId")
          if (typeof id !== "string") return
          const at = [...path, "operationId"]
          if (id.startsWith("$sourceDescriptions.")) unresolvedQualified(id, at, resolution)
          else unresolvedPlain(text(id), at, resolution)
        },
      },
    }
  },
})
