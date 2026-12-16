// Small walks over JSON data shared by the bundle and its source map.

import { getProp, isObject } from "../core/index.ts"

/** An object with a string `$ref` member: a reference. */
export const isRef = (value: unknown): value is object => isObject(value) && typeof getProp(value, "$ref") === "string"
