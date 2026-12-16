// Message templates of declarative rules: each `{{placeholder}}` with a native placeholder of the same meaning becomes it (`{name}`),
// any other is removed (the message is simplified) and reported.

/** A template with only native placeholders, and the placeholders it lost. */
export interface ConvertedMessage {
  readonly message: string
  readonly dropped: readonly string[]
}

const PLACEHOLDER = /\{\{\s*([^{}]*?)\s*\}\}/g

/** Converts a template with `placeholders` (a tool's name → the native placeholder). */
export const convertMessage = (template: string, placeholders: Readonly<Record<string, string>>): ConvertedMessage => {
  const dropped: string[] = []
  const message = template
    .replace(PLACEHOLDER, (_text, name: string) => {
      const native = Object.hasOwn(placeholders, name) ? placeholders[name] : undefined
      if (native !== undefined) return native
      dropped.push(name)
      return ""
    })
    .replace(/\s{2,}/g, " ")
    .trim()
  return { message, dropped }
}
