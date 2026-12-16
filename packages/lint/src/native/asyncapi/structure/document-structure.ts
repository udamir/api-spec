// `document-structure` for AsyncAPI 2.x and 3.x: the document follows the specification's structure, validated against
// the official JSON Schema of its version (`@asyncapi/specs`, loaded on first use) by `@api-spec/jv`. Each offending
// member is one result: a member the object does not allow, a required member it lacks, a value of the wrong type,
// outside its allowed values, or breaking another constraint of the schema (`findings.ts` keeps, of the alternatives a
// position allows, the one the value is written as).

import { SchemaValidator, type ValidationError } from "@api-spec/jv"
import {
  getObject,
  getPath,
  isPlainObject,
  type JsonPath,
  type NodeView,
  type RuleContext,
} from "../../../core/index.ts"
import { builtinTree, type EngineTree } from "../../../kinds/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote, quoteList, typeMismatch, typeName } from "../../catalog/messages.ts"
import { findingsOf, type Finding } from "./findings.ts"
import { loadSchemas, schemaOf } from "./schemas.ts"
import { resolveUnions } from "./unions.ts"
import { memberName, objectName } from "./subjects.ts"

/** One validator per version schema, knowing its definitions by `$id`: each schema is prepared once per process. */
const validators = new Map<unknown, SchemaValidator>()

/** The validator of a version schema. */
const validatorOf = (schema: unknown): SchemaValidator => {
  let validator = validators.get(schema)
  if (validator === undefined) {
    validator = new SchemaValidator({ schemas: { ...getObject(schema, "definitions") } })
    validators.set(schema, validator)
  }
  return validator
}

/** The errors of a value against a schema of the version's validator (none when valid). */
const validateWith =
  (validator: SchemaValidator) =>
  (schema: unknown, value: unknown): readonly ValidationError[] => {
    const errors = validator.check(schema, value, { allErrors: true })
    return Array.isArray(errors) ? errors : []
  }

/** `string` → `a string`, `["string", "null"]` → `a string or null`. */
const expectedTypes = (types: unknown): string =>
  (Array.isArray(types) ? types : [types])
    .map((type) => {
      const name = String(type)
      if (name === "null") return name
      return /^[aeiou]/.test(name) ? `an ${name}` : `a ${name}`
    })
    .join(" or ")

/** The engine's text of an error with straight double quotes. */
const detail = (message: string): string => message.replaceAll("'", '"')

const invalidMessage = (finding: Extract<Finding, { kind: "invalid" }>, subject: string, value: unknown): string => {
  const { keyword, params, message } = finding.error
  if (keyword === "type") return typeMismatch(subject, typeName(value), expectedTypes(params["type"]))
  if (keyword === "enum") return `${subject} is ${quote(value)}, not ${quoteList([params["allowedValues"]].flat())}`
  if (keyword === "const") return `${subject} is ${quote(value)}, not ${quote(params["allowedValue"])}`
  return `${subject} ${detail(message)}`
}

const report = (ctx: RuleContext, tree: EngineTree, root: unknown, finding: Finding): void => {
  const object = (path: JsonPath): string => objectName(tree, root, path)
  if (finding.kind === "unexpected")
    return ctx.report({
      message: `${object(finding.path.slice(0, -1))} does not allow member ${quote(finding.member)}`,
      at: finding.path,
    })
  if (finding.kind === "missing")
    return ctx.report({
      message: `${object(finding.path)} requires member ${quote(finding.member)}`,
      at: finding.path,
    })
  const subject = memberName(tree, root, finding.path)
  ctx.report({ message: invalidMessage(finding, subject, getPath(root, finding.path)), at: finding.path })
}

const treeOf = (version: string): EngineTree | undefined => {
  const [major, minor] = version.split(".")
  return builtinTree(`asyncapi ${major}.${minor}`) ?? builtinTree(`asyncapi ${major}`)
}

const check = (node: NodeView, ctx: RuleContext): void => {
  const root = node.value
  const version = getPath(root, ["asyncapi"])
  const tree = treeOf(String(version))
  const schema = schemaOf(version)
  if (tree === undefined || schema === undefined) return
  const validate = validateWith(validatorOf(schema))
  const errors = validate(schema, root)
  const definitions = Object.values({ ...getObject(schema, "definitions") }).filter(isPlainObject)
  const seen = new Set<string>()
  for (const finding of findingsOf(resolveUnions(errors, root, definitions, validate))) {
    const key = JSON.stringify([
      finding.kind,
      finding.path,
      finding.kind === "invalid" ? finding.error.keyword : finding.member,
    ])
    if (seen.has(key)) continue
    seen.add(key)
    report(ctx, tree, root, finding)
  }
}

export const documentStructure = defineNativeRule({
  id: "document-structure",
  category: "spec",
  families: ["asyncapi"],
  recommended: true,
  summary: "Every object has the members its specification allows and requires, with the value types it states",
  load: loadSchemas,
  rule: {
    paths: { asyncapi: { visit: check } },
  },
  examples: [
    {
      kind: "invalid",
      document: "asyncapi: 2.6.0\ninfo: { title: t, version: '1', summary: s }\nchannels: {}\n",
      messages: ['Info does not allow member "summary"'],
    },
    {
      kind: "invalid",
      document: "asyncapi: 3.0.0\ninfo: { title: t }\n",
      messages: ['Info requires member "version"'],
    },
    { kind: "valid", document: "asyncapi: 3.0.0\ninfo: { title: t, version: '1' }\n" },
  ],
})
