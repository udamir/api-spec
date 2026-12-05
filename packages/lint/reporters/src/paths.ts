// Path helpers of @stoplight/path 1.3.2 (`relative`, `extname`), which Spectral's formatters use, and Node's POSIX
// `extname`, which node-sarif-builder uses. Pure string functions: no `node:path`, no `process.cwd()`.

interface ParsedPath {
  /** The formatted root: `""` (relative), `/`, `c:/`, `https://origin/`. */
  readonly root: string
  readonly origin: string | null
  readonly absolute: boolean
  readonly drive: string | null
  path: string[]
}

interface Root {
  readonly drive: string | null
  readonly rest: string
}

const SEPARATOR = /[/\\]/

const isSeparator = (char: string | undefined): boolean => char === "/" || char === "\\"

const startsWithInsensitive = (text: string, prefix: string): boolean =>
  text.slice(0, prefix.length).toLowerCase() === prefix

const segments = (text: string): string[] => text.split(SEPARATOR)

const remoteProtocol = (text: string): string | undefined =>
  startsWithInsensitive(text, "http://") ? "http" : startsWithInsensitive(text, "https://") ? "https" : undefined

/** `http://origin/path` and `https://…`: the origin runs to the first separator. */
const parseRemote = (text: string): ParsedPath | undefined => {
  const protocol = remoteProtocol(text)
  if (protocol === undefined) return undefined
  const rest = text.slice(protocol.length + 3)
  const match = SEPARATOR.exec(rest)
  const end = match === null ? rest.length : match.index
  const origin = end === 0 ? null : rest.slice(0, end)
  const root = `${protocol}://${origin === null ? "" : `${origin}/`}`
  return { root, origin, absolute: true, drive: null, path: match === null ? [] : segments(rest.slice(end + 1)) }
}

/** A root: an optional separator, a drive letter, `:` and a separator, or a bare separator. */
const parseRoot = (text: string): Root | undefined => {
  const offset = isSeparator(text[0]) ? 1 : 0
  const drive = text.slice(offset, offset + 2)
  if (/^[A-Za-z]:$/.test(drive) && isSeparator(text[offset + 2]))
    return { drive: drive.toLowerCase(), rest: text.slice(offset + 3) }
  return offset === 1 ? { drive: null, rest: text.slice(1) } : undefined
}

const absolutePath = (root: Root): ParsedPath => ({
  root: `${root.drive ?? ""}/`,
  origin: null,
  absolute: true,
  drive: root.drive,
  path: segments(root.rest),
})

const fileUrlPrefix = (text: string): number =>
  startsWithInsensitive(text, "file://") ? 7 : startsWithInsensitive(text, "file:") ? 5 : 0

/** `file://` or `file:` followed by a root. */
const parseFileUrl = (text: string): ParsedPath | undefined => {
  const prefix = fileUrlPrefix(text)
  const root = prefix === 0 ? undefined : parseRoot(text.slice(prefix))
  return root === undefined ? undefined : absolutePath(root)
}

/** @stoplight/path's PEG grammar: remote URL, file URL, absolute path, relative path (in that order). */
export const parsePath = (text: string): ParsedPath => {
  const parsed = parseRemote(text) ?? parseFileUrl(text)
  if (parsed !== undefined) return parsed
  const root = parseRoot(text)
  if (root !== undefined) return absolutePath(root)
  const rest = text[0] === "." && isSeparator(text[1]) ? text.slice(2) : text
  return { root: "", origin: null, absolute: false, drive: null, path: segments(rest) }
}

/** Drops empty and `.` segments and folds `..` (above an absolute root it is dropped). */
const normalizeParsed = (parsed: ParsedPath): ParsedPath => {
  const out: string[] = []
  for (const segment of parsed.path) {
    if (segment === "" || segment === ".") continue
    if (segment === ".." && out.length > 0 && out.at(-1) !== "..") out.pop()
    else if (segment !== ".." || !parsed.absolute) out.push(segment)
  }
  parsed.path = out
  return parsed
}

const formatPath = (parsed: ParsedPath): string => {
  const text = parsed.root + parsed.path.join("/")
  return text === "" ? "." : text
}

/** @stoplight/path `relative(from, to)`: `to` unchanged (normalised) unless both are absolute on the same root. */
export const relativePath = (from: string, to: string): string => {
  const target = normalizeParsed(parsePath(to))
  if (!target.absolute) return formatPath(target)
  const base = normalizeParsed(parsePath(from))
  if (target.origin !== base.origin || !base.absolute || base.drive !== target.drive) return formatPath(target)
  const common = Math.min(base.path.length, target.path.length)
  let shared = 0
  while (shared < common && base.path[shared] === target.path[shared]) shared++
  const up = base.path.slice(shared).map(() => "..")
  return formatPath({
    root: "",
    origin: null,
    absolute: false,
    drive: null,
    path: [...up, ...target.path.slice(shared)],
  })
}

/** The extension of a file name: from its last dot, `""` without one, for a dot file and for `..`. */
const extensionOf = (name: string): string => {
  const dot = name.lastIndexOf(".")
  return dot > 0 && name !== ".." ? name.slice(dot) : ""
}

/** @stoplight/path `extname`: the extension of the last normalised segment. */
export const stoplightExtname = (text: string): string =>
  extensionOf(normalizeParsed(parsePath(text)).path.at(-1) ?? "")

/** Node's `path.posix.extname`. */
export const posixExtname = (path: string): string => {
  const trimmed = path.replace(/\/+$/, "")
  return extensionOf(trimmed.slice(trimmed.lastIndexOf("/") + 1))
}
