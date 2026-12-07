// JavaScript operator semantics over JSON values, without eval: what nimma's generated filter code and expr-eval do
// natively. Property reads see own members only, plus `length`, string indexes and `constructor.name`.

import { hasOwn, isObjectLike } from "@api-spec/lint-core"

/** `ToPrimitive` for JSON values: containers become their string form, as `String()` does. */
export const toPrimitive = (value: unknown): unknown => {
  if (!isObjectLike(value)) return value
  return Array.isArray(value) ? value.join() : "[object Object]"
}

const looseFromSameType = (a: unknown, b: unknown): boolean | undefined => {
  if (a == null || b == null) return a == null && b == null
  if (typeof a === typeof b) return a === b
  return undefined
}

/** JavaScript `==` (abstract equality) for JSON values. */
export const looseEquals = (a: unknown, b: unknown): boolean => {
  const same = looseFromSameType(a, b)
  if (same !== undefined) return same
  if (isObjectLike(a) || isObjectLike(b)) return looseEquals(toPrimitive(a), toPrimitive(b))
  return Number(a) === Number(b)
}

/** JavaScript `<` (abstract relational comparison) for JSON values. */
export const lessThan = (a: unknown, b: unknown): boolean => {
  const pa = toPrimitive(a)
  const pb = toPrimitive(b)
  if (typeof pa === "string" && typeof pb === "string") return pa < pb
  return Number(pa) < Number(pb)
}

const lessOrEqual = (a: unknown, b: unknown): boolean => {
  const pa = toPrimitive(a)
  const pb = toPrimitive(b)
  if (typeof pa === "string" && typeof pb === "string") return pa <= pb
  return Number(pa) <= Number(pb)
}

/** JavaScript `+`. */
export const plus = (a: unknown, b: unknown): unknown => {
  const pa = toPrimitive(a)
  const pb = toPrimitive(b)
  if (typeof pa === "string" || typeof pb === "string") return String(pa) + String(pb)
  return Number(pa) + Number(pb)
}

const num = (value: unknown): number => Number(toPrimitive(value))

/** Binary operators with JavaScript semantics; `&&`, `||`, `??` and the conditional are evaluated lazily elsewhere. */
export const BINARY: Readonly<Record<string, (a: unknown, b: unknown) => unknown>> = {
  "==": looseEquals,
  "!=": (a, b) => !looseEquals(a, b),
  "===": (a, b) => a === b,
  "!==": (a, b) => a !== b,
  "<": lessThan,
  ">": (a, b) => lessThan(b, a),
  "<=": lessOrEqual,
  ">=": (a, b) => lessOrEqual(b, a),
  "+": plus,
  "-": (a, b) => num(a) - num(b),
  "*": (a, b) => num(a) * num(b),
  "/": (a, b) => num(a) / num(b),
  "%": (a, b) => num(a) % num(b),
  "**": (a, b) => num(a) ** num(b),
  "|": (a, b) => num(a) | num(b),
  "&": (a, b) => num(a) & num(b),
  "^": (a, b) => num(a) ^ num(b),
  "<<": (a, b) => num(a) << num(b),
  ">>": (a, b) => num(a) >> num(b),
  ">>>": (a, b) => num(a) >>> num(b),
}

/** Unary operators with JavaScript semantics. */
export const UNARY: Readonly<Record<string, (a: unknown) => unknown>> = {
  "!": (a) => !a,
  "-": (a) => -num(a),
  "+": (a) => num(a),
  "~": (a) => ~num(a),
  void: () => undefined,
}

const typeName = (value: object): string | undefined => {
  if (Array.isArray(value)) return "Array"
  return Object.getPrototypeOf(value) === null ? undefined : "Object"
}

const PRIMITIVE_NAMES: Readonly<Record<string, string>> = { string: "String", number: "Number", boolean: "Boolean" }

/** `value.constructor` as a pseudo object that only has `name`, or `undefined` for null-prototype objects. */
const constructorOf = (value: unknown): unknown => {
  const name = isObjectLike(value) ? typeName(value) : PRIMITIVE_NAMES[typeof value]
  return name === undefined ? undefined : { name }
}

const stringMember = (value: string, key: string): unknown => {
  if (key === "length") return value.length
  return /^(?:0|[1-9]\d*)$/.test(key) ? value[Number(key)] : undefined
}

/** Property read with JSON semantics. Throws a TypeError on `null` and `undefined`, as JavaScript does. */
export const member = (object: unknown, key: unknown): unknown => {
  if (object == null) throw new TypeError(`Cannot read properties of ${String(object)} (reading '${String(key)}')`)
  const name = String(key)
  if (isObjectLike(object) && hasOwn(object, name)) {
    const value: unknown = Reflect.get(object, name)
    return value
  }
  if (name === "constructor") return constructorOf(object)
  return typeof object === "string" ? stringMember(object, name) : undefined
}

const STRING_METHODS = new Set([
  "at",
  "charAt",
  "charCodeAt",
  "codePointAt",
  "concat",
  "endsWith",
  "includes",
  "indexOf",
  "lastIndexOf",
  "match",
  "normalize",
  "padEnd",
  "padStart",
  "repeat",
  "replace",
  "replaceAll",
  "search",
  "slice",
  "split",
  "startsWith",
  "substr",
  "substring",
  "toLowerCase",
  "toString",
  "toUpperCase",
  "trim",
  "trimEnd",
  "trimStart",
  "valueOf",
])
const ARRAY_METHODS = new Set([
  "at",
  "concat",
  "flat",
  "includes",
  "indexOf",
  "join",
  "lastIndexOf",
  "slice",
  "toString",
])
const REGEXP_METHODS = new Set(["exec", "test", "toString"])
const NUMBER_METHODS = new Set(["toFixed", "toPrecision", "toString", "valueOf"])
const BOOLEAN_METHODS = new Set(["toString", "valueOf"])

const methodTable = (object: unknown): readonly [object, ReadonlySet<string>] | undefined => {
  if (typeof object === "string") return [String.prototype, STRING_METHODS]
  if (typeof object === "number") return [Number.prototype, NUMBER_METHODS]
  if (typeof object === "boolean") return [Boolean.prototype, BOOLEAN_METHODS]
  if (Array.isArray(object)) return [Array.prototype, ARRAY_METHODS]
  if (object instanceof RegExp) return [RegExp.prototype, REGEXP_METHODS]
  return undefined
}

/** Calls a non-mutating built-in method of a string, number, boolean, array or regular expression. */
export const callMethod = (object: unknown, name: string, args: readonly unknown[]): unknown => {
  if (isObjectLike(object) && hasOwn(object, name)) throw new TypeError(`${name} is not a function`)
  const table = methodTable(object)
  if (table === undefined || !table[1].has(name)) throw new TypeError(`${name} is not an allowed method`)
  const fn: unknown = Reflect.get(table[0], name)
  /* v8 ignore next -- every allowed name is a built-in method of the prototype */
  if (typeof fn !== "function") throw new TypeError(`${name} is not a function`)
  const result: unknown = Reflect.apply(fn, object, args)
  return result
}
