import { resolve } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { accessError, createPolicy } from "../../src/resolve/policy.ts"

describe("createPolicy", () => {
  it("confines files to the entry's directory by default", () => {
    expect(createPolicy("/repo/api/openapi.yaml", {}).root).toBe("/repo/api")
    expect(createPolicy("api/openapi.yaml", {}).root).toBe(resolve("api"))
  })

  it("allows no file without a file entry or an explicit root", () => {
    expect(createPolicy(null, {}).root).toBeNull()
    expect(createPolicy("https://example.com/openapi.yaml", {}).root).toBeNull()
  })

  it("takes the root and the allowed hosts from the options", () => {
    const policy = createPolicy(null, { root: "/repo/", allowRemote: ["API.Example.com"] })
    expect(policy.root).toBe("/repo")
    expect([...policy.hosts]).toEqual(["api.example.com"])
  })
})

describe("accessError", () => {
  const policy = createPolicy("/repo/api/openapi.yaml", { root: "/repo", allowRemote: ["example.com", "local:8443"] })

  it("reads files inside the root", () => {
    expect(accessError("/repo/api/schemas/pet.yaml", policy)).toBeUndefined()
    expect(accessError("/repo", policy)).toBeUndefined()
    expect(accessError("/repo/a/../b.yaml", policy)).toBeUndefined()
  })

  it("refuses files outside the root", () => {
    expect(accessError("/etc/passwd", policy)).toBe("File reference '/etc/passwd' is outside the root '/repo'")
    expect(accessError("/repository/x.yaml", policy)).toBe(
      "File reference '/repository/x.yaml' is outside the root '/repo'",
    )
    expect(accessError("/repo/../etc/passwd", policy)).toMatch(/outside the root/)
  })

  it("allows everything under the root directory /", () => {
    expect(accessError("/etc/passwd", createPolicy(null, { root: "/" }))).toBeUndefined()
  })

  it("refuses files when there is no root", () => {
    expect(accessError("/x.yaml", createPolicy(null, {}))).toBe(
      "File reference '/x.yaml' is not allowed: the document has no root directory",
    )
  })

  it("fetches remote documents from allowed hosts only", () => {
    expect(accessError("https://example.com/a.yaml", policy)).toBeUndefined()
    expect(accessError("http://EXAMPLE.com/a.yaml", policy)).toBeUndefined()
    expect(accessError("https://local:8443/a.yaml", policy)).toBeUndefined()
    expect(accessError("https://local:9000/a.yaml", policy)).toBe(
      "Remote reference 'https://local:9000/a.yaml' is not allowed: its host is not in the allowed remote hosts",
    )
    expect(accessError("http://169.254.169.254/latest", policy)).toMatch(/not allowed/)
    expect(accessError("https://", policy)).toMatch(/not allowed/)
  })

  it("refuses other schemes", () => {
    expect(accessError("file:///etc/passwd", policy)).toBe(
      "Reference 'file:///etc/passwd' uses an unsupported scheme 'file:'",
    )
    expect(accessError("data:text/plain,x", policy)).toMatch(/unsupported scheme 'data:'/)
  })
})
