// The object tables of the OpenAPI Specification as data: for each object, its fixed fields with the type (or the
// allowed values) of each, and which are required. Written compactly as `name:type` items, `name!` for a required
// field; types `s` string, `b` boolean, `n` number, `i` integer, `o` object, `a` array, `*`
// any value; a list of values separated by `|` is a string with one of those values.

/** The type of a field: a JSON type code, or the strings it may be. */
export type FieldType = "s" | "b" | "n" | "i" | "o" | "a" | "*" | readonly string[]

/** One object of the specification. */
export interface ObjectTable {
  /** How messages name the object (`Info`, `Path item`). */
  readonly name: string
  readonly fields: Readonly<Record<string, FieldType>>
  readonly required: readonly string[]
}

const CODES: ReadonlySet<string> = new Set(["s", "b", "n", "i", "o", "a", "*"])

const isCode = (type: string): type is Exclude<FieldType, readonly string[]> => CODES.has(type)

/** The table of an object from its fields written as `title!:s description:s …`. */
export const table = (name: string, spec: string): ObjectTable => {
  const fields: Record<string, FieldType> = {}
  const required: string[] = []
  for (const item of spec.split(/\s+/).filter((text) => text !== "")) {
    const colon = item.lastIndexOf(":")
    const key = item.slice(0, colon)
    const type = item.slice(colon + 1)
    const field = key.endsWith("!") ? key.slice(0, -1) : key
    if (field !== key) required.push(field)
    fields[field] = isCode(type) ? type : type.split("|")
  }
  return { name, fields, required }
}

/** The table with more fields (`+ name:type`), fields no longer required (`-name`), or both. */
export const extendTable = (base: ObjectTable, spec: string, optional: readonly string[] = []): ObjectTable => {
  const more = table(base.name, spec)
  return {
    name: base.name,
    fields: { ...base.fields, ...more.fields },
    required: [...new Set([...base.required.filter((field) => !optional.includes(field)), ...more.required])],
  }
}

/** The tables of one version, by kind name (`Info` for `oas:Info`). */
export type VersionTables = Readonly<Record<string, ObjectTable>>
