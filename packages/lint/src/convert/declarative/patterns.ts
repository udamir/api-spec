// Regular expressions of other tools' rules as declarative rules read them: a `/source/flags` text keeps its flags; a
// bare source is compiled with the `u` flag there, so a source that compiles only without it is written as
// `/source/` (no flags). A text that compiles neither way does not convert.

const FLAGS = /^[a-z]*$/

const compiles = (source: string, flags: string): boolean => {
  try {
    RegExp(source, flags)
    return true
  } catch {
    return false
  }
}

/** The text of a regular expression for a declarative rule; undefined for one that does not compile. */
export const nativePattern = (text: string): string | undefined => {
  const last = text.lastIndexOf("/")
  const flags = text.slice(last + 1)
  if (text.startsWith("/") && last > 1 && FLAGS.test(flags))
    return compiles(text.slice(1, last), flags) ? text : undefined
  if (compiles(text, "u")) return text
  return compiles(text, "") ? `/${text}/` : undefined
}
