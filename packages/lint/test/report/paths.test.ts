import { posix } from "node:path"

import { describe, expect, it } from "vite-plus/test"

import { formatterRequire } from "./oracle.ts"
import { parsePath, posixExtname, relativePath, stoplightExtname } from "../../src/report/paths.ts"

const stoplight = formatterRequire("@stoplight/path") as {
  relative: (from: string, to: string) => string
  extname: (path: string) => string
}

const PATHS = [
  "",
  ".",
  "..",
  "./",
  "./a",
  ".\\a",
  "../a/b.yaml",
  "a/./b/../c.json",
  "a//b",
  "/",
  "//",
  "/a/b/c.yaml",
  "/a/b/../../../x.yaml",
  "/a/b/",
  "\\a\\b.yaml",
  "C:\\work\\api.yaml",
  "c:/work/api.yaml",
  "/C:/work/api.yaml",
  "C:",
  "C:work",
  "1:/x",
  "file:///tmp/a.json",
  "FILE:///C:/tmp/a.json",
  "file:/tmp/a.json",
  "file://host/a.json",
  "file:abc",
  "file:",
  "http://example.com",
  "http://example.com/",
  "https://example.com/a/b.yaml",
  "HTTPS://Example.COM/A.yaml",
  "http:///a",
  "http://a\\b",
  "https://user@host:8080/p?q=1#f",
  "httpx://a/b",
  "a.yaml",
  ".hidden",
  "a.b.c",
  "a.",
  "...",
  "dir.yaml/",
  "/x/..",
]

const BASES = [
  "",
  "/",
  "/a",
  "/a/b",
  "/a/b/c",
  "C:\\work",
  "c:/other",
  "https://example.com/a",
  "relative/base",
  "file:///a",
]

describe("relativePath", () => {
  it("matches @stoplight/path relative", () => {
    for (const from of BASES)
      for (const to of PATHS) expect(relativePath(from, to), `${from} → ${to}`).toBe(stoplight.relative(from, to))
  })
})

describe("extensions", () => {
  it("stoplightExtname matches @stoplight/path extname", () => {
    for (const path of PATHS) expect(stoplightExtname(path), path).toBe(stoplight.extname(path))
  })

  it("posixExtname matches Node's path.posix.extname", () => {
    for (const path of [...PATHS, "a/b.c/", "a/.b", "a/..b", "a/b..", "///", "a.b//", ".a.b"])
      expect(posixExtname(path), path).toBe(posix.extname(path))
  })
})

describe("parsePath", () => {
  it("reads roots, drives and origins", () => {
    expect(parsePath("https://h/x")).toEqual({
      root: "https://h/",
      origin: "h",
      absolute: true,
      drive: null,
      path: ["x"],
    })
    expect(parsePath("http://")).toEqual({ root: "http://", origin: null, absolute: true, drive: null, path: [] })
    expect(parsePath("file:///c:/x")).toEqual({ root: "c:/", origin: null, absolute: true, drive: "c:", path: ["x"] })
    expect(parsePath("./a")).toEqual({ root: "", origin: null, absolute: false, drive: null, path: ["a"] })
  })
})
