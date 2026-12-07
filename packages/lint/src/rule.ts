// `@api-spec/lint/rule`: the tree-rule API (design chapter 16 §16.4.8), frozen from 1.0 (semver: removing or changing a
// member needs a major version): `defineRule`, the rule definition, the node view, the rule context and the report
// contract. The result types reports become are those of `@api-spec/lint`.

export { defineRule } from "./core/index.ts"
export type {
  ExamplesOptions,
  Family,
  FileLocation,
  Follow,
  JsonPath,
  Messages,
  NodeFilter,
  NodeView,
  Options,
  ParentView,
  PathNode,
  PathTree,
  Position,
  Profile,
  Range,
  RefView,
  Report,
  ReportPlace,
  RuleContext,
  RuleDefinition,
  RuleLocations,
  Scope,
  Segment,
  Severity,
  Suggestion,
  Visitor,
} from "./core/index.ts"
