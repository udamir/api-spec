// Checked readers for the catalog data: each takes a JSON value and the path it was read at, and returns the typed
// value or throws `AspecLintError("internal")` naming the path (the data is generated, so a failure is a build error).

import { AspecLintError, getProp, isObject, type JsonObject } from "@api-spec/lint-core"

export type Reader<T> = (value: unknown, path: string) => T

export const fail = (path: string, expected: string): AspecLintError =>
  new AspecLintError("internal", `Invalid catalog data at ${path}: expected ${expected}`)

export const object: Reader<JsonObject> = (value, path) => {
  if (!isObject(value)) throw fail(path, "an object")
  return value
}

export const string: Reader<string> = (value, path) => {
  if (typeof value !== "string") throw fail(path, "a string")
  return value
}

export const boolean: Reader<boolean> = (value, path) => {
  if (typeof value !== "boolean") throw fail(path, "a boolean")
  return value
}

/** A reader of one of `values`. */
export const literal =
  <T extends string>(values: readonly T[]): Reader<T> =>
  (value, path) => {
    const found = values.find((item) => item === value)
    if (found === undefined) throw fail(path, `one of ${values.join(", ")}`)
    return found
  }

/** A reader of `T | null`. */
export const nullable =
  <T>(read: Reader<T>): Reader<T | null> =>
  (value, path) =>
    value === null ? null : read(value, path)

/** A reader of a list of `T`. */
export const list =
  <T>(read: Reader<T>): Reader<T[]> =>
  (value, path) => {
    if (!Array.isArray(value)) throw fail(path, "a list")
    return value.map((item: unknown, index) => read(item, `${path}/${index}`))
  }

/** The members of an object read at a path. */
export interface Fields {
  /** Member `key` through `read`. */
  get<T>(key: string, read: Reader<T>): T
  /** Member `key` through `read`, or `fallback` when the member is absent. */
  opt<T, F>(key: string, read: Reader<T>, fallback: F): T | F
}

/** The members of the object `value` (throws when it is not one). */
export const fields = (value: unknown, path: string): Fields => {
  const data = object(value, path)
  return {
    get: (key, read) => read(getProp(data, key), `${path}/${key}`),
    opt: (key, read, fallback) => {
      const item = getProp(data, key)
      return item === undefined ? fallback : read(item, `${path}/${key}`)
    },
  }
}

/** A reader of an object whose members all go through `read` (keys checked by `key`). */
export const record =
  <K extends string, T>(key: Reader<K>, read: Reader<T>): Reader<Partial<Record<K, T>>> =>
  (value, path) => {
    const out: Partial<Record<K, T>> = {}
    for (const [name, item] of Object.entries(object(value, path)))
      out[key(name, `${path}/${name}`)] = read(item, `${path}/${name}`)
    return out
  }
