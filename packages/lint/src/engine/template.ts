// Message templates: `{name}` placeholders, where `name` is a letter or `_` followed by letters, digits and `_`. Each
// placeholder with a value is replaced by it, in one pass (a value is never read as a template); a placeholder without
// a value, and any other text in braces, stays as written. A value is written as `String` writes it, an object or array
// as JSON.

const PLACEHOLDER = /\{([A-Za-z_]\w*)\}/g

const textOf = (value: unknown): string =>
  typeof value === "object" && value !== null ? JSON.stringify(value) : String(value)

/** The template with the given values in place of their placeholders. */
export const fillTemplate = (template: string, values: Readonly<Record<string, unknown>> | undefined): string =>
  values === undefined || !template.includes("{")
    ? template
    : template.replace(PLACEHOLDER, (text, name: string) =>
        Object.hasOwn(values, name) && values[name] !== undefined ? textOf(values[name]) : text,
      )
