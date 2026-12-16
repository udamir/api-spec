// The shape of every GraphQL rule: one check of the whole schema, run once per document at its root.

import type { Options, RuleContext } from "../../../core/index.ts"
import type { NativeRuleBody } from "../../catalog/types.ts"
import { schemaOf, type SchemaView } from "./schema.ts"

/** A check of a schema: reads the schema view and reports through the rule's context. */
export type SchemaCheck<O extends Options> = (schema: SchemaView, ctx: RuleContext<undefined, O>) => void

/** The path targets of a rule that checks the schema of a GraphQL document once, at the document's root. */
export const onSchema = <O extends Options>(check: SchemaCheck<O>): Pick<NativeRuleBody<undefined, O>, "paths"> => ({
  paths: {
    graphapi: {
      visit(node, ctx) {
        const schema = schemaOf(node.value, ctx)
        if (schema !== undefined) check(schema, ctx)
      },
    },
  },
})
