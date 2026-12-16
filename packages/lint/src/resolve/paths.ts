// POSIX path functions with node:path's results, without importing it, so the resolver runs in browsers (the
// `@api-spec/lint/embed` entry). The working directory is Node's `process.cwd()` when there is a `process`, else `/`.

/** The working directory relative paths resolve against. */
export const workingDirectory = (): string => {
  const host: unknown = Reflect.get(globalThis, "process")
  const cwd: unknown = typeof host === "object" && host !== null ? Reflect.get(host, "cwd") : undefined
  return typeof cwd === "function" ? String(Reflect.apply(cwd, host, [])) : "/"
}

/** `path.posix.resolve(path)`: an absolute path without `.`/`..` segments or a trailing slash. */
export const resolvePath = (path: string): string => {
  const segments: string[] = []
  const absolute = path.startsWith("/") ? path : `${workingDirectory()}/${path}`
  for (const segment of absolute.split("/")) {
    if (segment === "" || segment === ".") continue
    if (segment === "..") segments.pop()
    else segments.push(segment)
  }
  return `/${segments.join("/")}`
}

/** `path.posix.dirname` of a resolved path. */
export const parentOf = (resolved: string): string => {
  const slash = resolved.lastIndexOf("/")
  return slash <= 0 ? "/" : resolved.slice(0, slash)
}

/** `path.posix.join(directory, name)` for a resolved directory and a plain file name. */
export const childOf = (directory: string, name: string): string =>
  directory === "/" ? `/${name}` : `${directory}/${name}`
