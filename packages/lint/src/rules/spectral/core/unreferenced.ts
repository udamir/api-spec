// Spectral's `unreferencedReusableObject`: members of a reusable-object map that no reference in the document's
// dependency graph reaches.

import type { FunctionContext, FunctionResult } from "../../../core/index.ts"
import { checked, defineFunction } from "../define/define.ts"
import { decodePointer, pointerToPath } from "../pointer.ts"
import { OPTION_SCHEMAS } from "./option-schemas.ts"

type Graph = NonNullable<FunctionContext["documentInventory"]["graph"]>

/** The decoded graph nodes, computed once per graph (Spectral sorts the graph on every call). */
const nodes = new WeakMap<Graph, ReadonlySet<string>>()

const decodedNodes = (graph: Graph): ReadonlySet<string> => {
  let set = nodes.get(graph)
  if (set === undefined) {
    set = new Set(graph.overallOrder().map(decodePointer))
    nodes.set(graph, set)
  }
  return set
}

/** spectral-runtime's `safePointerToPath` (the location is a `#` fragment, so the text always has a `#`). */
const safePointerToPath = (ref: string): string[] => pointerToPath(ref.slice(ref.indexOf("#")))

/** The orphan results for the members of `data`, the map at `location` (a `#` pointer) of the document. */
export const orphans = (data: object, location: string, context: FunctionContext): FunctionResult[] => {
  const graph = context.documentInventory.graph
  if (graph === null) throw new Error("unreferencedReusableObject requires dependency graph")
  const source = context.document.source ?? ""
  const referenced = decodedNodes(graph)
  return Object.keys(data)
    .map((name) => `${source}${location}/${name}`)
    .filter((pointer) => !referenced.has(pointer))
    .map((pointer) => ({
      message: "Potential orphaned reusable object has been detected",
      path: safePointerToPath(pointer),
    }))
}

export const unreferencedReusableObject = defineFunction(
  {
    name: "unreferencedReusableObject",
    input: checked<object>({ type: "object" }),
    options: checked<{ readonly reusableObjectsLocation: string }>(OPTION_SCHEMAS.unreferencedReusableObject),
  },
  (input, options, context) => orphans(input, options.reusableObjectsLocation, context),
)
