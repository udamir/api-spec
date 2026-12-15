// Type tests of `@api-spec/lint/rule` (design chapter 16 §16.4.8): what `defineRule` infers and what it must keep
// rejecting. Compiled against the packed package with the lowest and the current supported TypeScript.

import { expectTypeOf } from "expect-type"
import {
  defineRule,
  type Family,
  type Follow,
  type JsonPath,
  type NodeView,
  type Report,
  type RuleContext,
  type RuleDefinition,
  type ExamplesOptions,
  type FileLocation,
  type RuleLocations,
  type Severity,
} from "@api-spec/lint/rule"

// options are inferred from `options.defaults`, the state from `create`
const counter = defineRule({
  id: "operation-count",
  severity: "warn",
  kinds: ["Operation"],
  options: { defaults: { max: 10 } },
  create: () => ({ count: 0 }),
  visit(_node, ctx) {
    expectTypeOf(ctx.options.max).toEqualTypeOf<number>()
    expectTypeOf(ctx.state).toEqualTypeOf<{ count: number }>()
    ctx.state.count += 1
  },
  finalize(ctx) {
    if (ctx.state.count > ctx.options.max) ctx.report({ message: ctx.message("many", { count: ctx.state.count }) })
  },
  messages: { many: { native: "{count} operations" } },
})
expectTypeOf(counter).toEqualTypeOf<RuleDefinition<{ count: number }, { max: number }>>()

// a rule without `create` has no state
defineRule({
  id: "no-state",
  severity: "error",
  kinds: ["Operation"],
  visit(_node, ctx) {
    expectTypeOf(ctx.state).toEqualTypeOf<undefined>()
  },
})

// a visitor per kind gets the node view and the context
defineRule({
  id: "per-kind",
  severity: "info",
  kinds: {
    "oas:Operation": (node, ctx) => {
      expectTypeOf(node).toEqualTypeOf<NodeView>()
      expectTypeOf(ctx).toEqualTypeOf<RuleContext<undefined, Readonly<Record<string, unknown>>>>()
    },
  },
})

// path trees per family, `follow` and the node view's members
defineRule({
  id: "paths",
  severity: "hint",
  follow: "resolved",
  paths: {
    openapi: {
      "/paths": {
        "/*": {
          visit(node, ctx) {
            expectTypeOf(node.path).toEqualTypeOf<JsonPath>()
            expectTypeOf(node.writtenPath).toEqualTypeOf<JsonPath>()
            expectTypeOf(node.family).toEqualTypeOf<Family>()
            expectTypeOf(node.followed).toEqualTypeOf<boolean>()
            expectTypeOf(node.ref()?.written).toEqualTypeOf<string | undefined>()
            expectTypeOf(node.parent("Operation")?.kind).toEqualTypeOf<string | undefined>()
            const report: Report = { message: "here", path: ["get"], onKey: true, from: "site", severity: "error" }
            ctx.report(report)
          },
        },
      },
    },
  },
})

// open string sets: families and kinds of registered providers are accepted
const families: readonly Family[] = ["openapi", "overlay"]
expectTypeOf(families).toEqualTypeOf<readonly Family[]>()
expectTypeOf<Follow>().toEqualTypeOf<"written" | "resolved">()
expectTypeOf<Severity>().toEqualTypeOf<"error" | "warn" | "info" | "hint">()

// the context members a rule may call: `examples` is always provided (no optional call needed)
defineRule({
  id: "examples",
  severity: "warn",
  kinds: ["Schema"],
  locations: { keys: true, related: true, missingMember: "member" } satisfies RuleLocations,
  visit(node, ctx) {
    const options: ExamplesOptions = { semantics: "native", closed: true, refSiblings: "apply", allErrors: true }
    const validator = ctx.examples(options)
    expectTypeOf(validator.validateSite).toBeFunction()
    const location: FileLocation = { source: null, path: node.path }
    ctx.report({ message: "m", onKey: true, from: "site", related: [{ location }] })
    // @ts-expect-error adapter facts are internal in 1.0 (built-in rules only)
    void ctx.adapterFacts
    // @ts-expect-error the bundle's facts are internal
    void ctx.bundle
  },
})

// what must stay rejected
defineRule({
  id: "bad-severity",
  // @ts-expect-error an unknown severity
  severity: "fatal",
})
defineRule({
  id: "bad-follow",
  severity: "warn",
  // @ts-expect-error an unknown follow mode
  follow: "deep",
})
defineRule({
  id: "bad-option",
  severity: "warn",
  options: { defaults: { max: 1 } },
  visit(_node, ctx) {
    // @ts-expect-error an option the defaults do not declare
    void ctx.options.min
  },
})
defineRule({
  id: "read-only-view",
  severity: "warn",
  visit(node) {
    // @ts-expect-error the node view is read-only
    node.value = 1
  },
})
defineRule({
  id: "bad-report",
  severity: "warn",
  visit(_node, ctx) {
    // @ts-expect-error a report needs a message
    ctx.report({ path: [] })
  },
})
// @ts-expect-error a rule needs an id
defineRule({ severity: "warn" })
// @ts-expect-error result types are not part of the rule API (they are `@api-spec/lint`'s)
import type { LintResult } from "@api-spec/lint/rule"
// @ts-expect-error the IR is internal
import type { TreeRule } from "@api-spec/lint/rule"
export type Unused = [LintResult, TreeRule]
