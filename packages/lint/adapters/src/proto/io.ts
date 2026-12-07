// File access of the proto loaders: injectable, with a Node implementation and an in-memory one for tests and hosts.

import { readdir, readFile } from "node:fs/promises"
import { dirname, isAbsolute, join, normalize, relative, sep } from "node:path"
import { codePointCompare } from "@api-spec/lint-core"

export interface DirEntry {
  readonly name: string
  readonly directory: boolean
}

/** What the proto loaders read. Both methods reject for a path that does not exist. */
export interface ProtoIO {
  readFile(path: string): Promise<string>
  readDir(path: string): Promise<readonly DirEntry[]>
}

/** The file system. */
export const nodeProtoIO: ProtoIO = {
  readFile: (path) => readFile(path, "utf8"),
  readDir: async (path) =>
    (await readdir(path, { withFileTypes: true })).map((entry) => ({
      name: entry.name,
      directory: entry.isDirectory(),
    })),
}

/** Files in memory (path → text); directories are implied by the paths. */
export const memoryProtoIO = (files: Readonly<Record<string, string>>): ProtoIO => {
  const texts = new Map(Object.entries(files).map(([path, text]) => [normalize(path), text]))
  return {
    readFile: async (path) => {
      const text = texts.get(normalize(path))
      if (text === undefined) throw new Error(`ENOENT: ${path}`)
      return text
    },
    readDir: async (path) => {
      const dir = normalize(path)
      const entries = new Map<string, boolean>()
      for (const file of texts.keys()) {
        const rest = relative(dir, file)
        if (rest.startsWith("..") || rest === "" || rest === file) continue
        const [name = "", ...more] = rest.split(sep)
        entries.set(name, more.length > 0 || entries.get(name) === true)
      }
      if (entries.size === 0) throw new Error(`ENOENT: ${path}`)
      return [...entries].map(([name, directory]) => ({ name, directory }))
    },
  }
}

/** The text of a file, or `undefined` when it cannot be read. */
export const tryReadFile = async (io: ProtoIO, path: string): Promise<string | undefined> => {
  try {
    return await io.readFile(path)
  } catch {
    return undefined
  }
}

/** True when `path` is a directory. */
export const isDirectory = async (io: ProtoIO, path: string): Promise<boolean> => {
  try {
    await io.readDir(path)
    return true
  } catch {
    return false
  }
}

/** Every `.proto` file under `dir`, sorted; hidden directories and `node_modules` are skipped. */
export const listProtoFiles = async (io: ProtoIO, dir: string): Promise<string[]> => {
  const out: string[] = []
  const entries = [...(await io.readDir(dir))].sort((a, b) => codePointCompare(a.name, b.name))
  for (const entry of entries) {
    const path = join(dir, entry.name)
    if (entry.directory && !entry.name.startsWith(".") && entry.name !== "node_modules")
      out.push(...(await listProtoFiles(io, path)))
    else if (!entry.directory && entry.name.endsWith(".proto")) out.push(path)
  }
  return out
}

/** `dir` and its ancestors, nearest first. */
export const ancestors = (dir: string): string[] => {
  const out = [dir]
  for (let current = dir, parent = dirname(dir); parent !== current; current = parent, parent = dirname(parent))
    out.push(parent)
  return out
}

/** True when `path` is `dir` or inside it. */
export const isInside = (path: string, dir: string): boolean => {
  const rest = relative(dir, path)
  return rest === "" || (!rest.startsWith("..") && !isAbsolute(rest))
}

/** `path` relative to `dir` with `/` separators. */
export const relativePosix = (dir: string, path: string): string => relative(dir, path).split(sep).join("/")
