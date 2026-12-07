// Accessors for definition values that validation has already checked: an object's members, an array's items.
// Values of another shape read as empty, so the callers have no branch for what cannot happen.

import { isObject } from "@api-spec/lint-core"

/** The members of an object (`{}` for anything else). */
export const members = (value: unknown): Readonly<Record<string, unknown>> => (isObject(value) ? value : {})

/** The items of an array (`[]` for anything else). */
export const items = (value: unknown): readonly unknown[] => (Array.isArray(value) ? (value as readonly unknown[]) : [])
