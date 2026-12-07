// IMPORT_USED as a collector on the walk of the ProtoAPI tree (stage T6): the files, the declarations and what each
// linted file's elements refer to are collected at their kind nodes; the imports are checked after the walk.

import { getObject, getString, type NodeView, type RuleContext, type Visitor } from "../../../core/index.ts"
import { importUsed } from "../imports.ts"
import { refName } from "../model.ts"
import {
  addElement,
  addField,
  addMessage,
  addMethod,
  addOptionNames,
  collectedOf,
  type Collected,
  type Visit,
} from "../references.ts"
import { elementAt } from "./elements.ts"
import { FilesState } from "./files.ts"
import { emit, locator, objectOf, ownFile, port, type BufPort } from "./support.ts"

/** What IMPORT_USED collects in a run. */
class ImportsState extends FilesState {
  /** Fully qualified name of every message, enum and extension → its file. */
  readonly declaredIn = new Map<string, string>()
  /** What each linted file refers to. */
  readonly references = new Map<string, Collected>()
}

type Adder = (visit: Visit) => void

/** Collects what a linted element refers to into its file's references. */
const collect = (node: NodeView, state: ImportsState, adder: Adder): string | undefined => {
  const element = elementAt(node, state)
  if (!element.linted) return undefined
  adder({ value: objectOf(node), at: node, out: collectedOf(state.references, element.file), element: undefined })
  return element.file
}

/** A declaration (message, enum, extension): recorded for every file, collected for linted ones. */
const declaration =
  (adder: Adder): Visitor<ImportsState> =>
  (node, ctx) => {
    ctx.state.declaredIn.set(String(node.key), ownFile(node.value))
    collect(node, ctx.state, adder)
  }

const element =
  (adder: Adder): Visitor<ImportsState> =>
  (node, ctx) =>
    void collect(node, ctx.state, adder)

/** A method's: also its request and response types. */
const method: Visitor<ImportsState> = (node, ctx) => {
  const file = collect(node, ctx.state, addMethod)
  if (file === undefined) return
  const names = collectedOf(ctx.state.references, file).names
  for (const side of ["request", "response"]) {
    const type = refName(getString(getObject(getObject(node.value, side), "schema"), "$ref"))
    if (type !== "") names.add(type)
  }
}

/** A file: recorded, and its options' names collected when it is linted. */
const file: Visitor<ImportsState> = (node, ctx) => {
  const state = ctx.state
  const linted = state.add(node)
  if (linted !== undefined) addOptionNames(linted.options, collectedOf(state.references, linted.name).names)
}

export const IMPORT_USED: BufPort = (ignore) =>
  port({
    kinds: {
      "proto:File": file,
      "proto:Message": declaration(addMessage),
      "proto:Enum": declaration(addElement),
      "proto:Extension": declaration(addField),
      "proto:Field": element(addField),
      "proto:Oneof": element(addElement),
      "proto:EnumValue": element(addElement),
      "proto:Service": element(addElement),
      "proto:Method": method,
    },
    create: (options) => new ImportsState(options),
    finalize(ctx: RuleContext<ImportsState>) {
      const state = ctx.state
      importUsed(
        {
          context: { declaredIn: state.declaredIn, byName: new Map(state.all.map((item) => [item.name, item])) },
          own: state.own,
          // every linted file has its references (its options' names at least)
          references: (name) => collectedOf(state.references, name),
          locate: locator(ctx),
        },
        (item, at, message) => emit(ctx, ignore, item.name, { message, at }),
      )
    },
  })
