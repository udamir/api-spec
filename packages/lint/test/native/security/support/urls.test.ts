import { describe, expect, it } from "vite-plus/test"
import { hostOf, isLocalHost, isUnencryptedUrl, schemeOf } from "../../../../src/native/security/support/urls.ts"

describe("security URLs", () => {
  it("reads the scheme of absolute URLs only", () => {
    expect(schemeOf("HTTPS://a.example.com")).toBe("https")
    expect(schemeOf("git+ssh://a")).toBe("git+ssh")
    expect(schemeOf("/relative/path")).toBeUndefined()
    expect(schemeOf("{scheme}://a")).toBeUndefined()
  })

  it("tells unencrypted URLs", () => {
    expect(isUnencryptedUrl("http://a")).toBe(true)
    expect(isUnencryptedUrl("ws://a")).toBe(true)
    expect(isUnencryptedUrl("https://a")).toBe(false)
    expect(isUnencryptedUrl("wss://a")).toBe(false)
    expect(isUnencryptedUrl("//a.example.com")).toBe(false)
  })

  it("reads the host of URLs and host:port values", () => {
    expect(hostOf("http://user:pw@API.example.com:8080/v1?q#f")).toBe("api.example.com")
    expect(hostOf("mqtt://[::1]:1883")).toBe("[::1]")
    expect(hostOf("localhost:1883")).toBe("localhost")
    expect(hostOf("broker.example.com")).toBe("broker.example.com")
    expect(hostOf("/path")).toBe("")
  })

  it("tells the local machine", () => {
    for (const text of ["http://localhost", "127.0.0.1:80", "ws://[::1]/x", "LOCALHOST"])
      expect(isLocalHost(text), text).toBe(true)
    for (const text of ["http://localhost.example.com", "127.0.0.2", "", "http://[::2]"])
      expect(isLocalHost(text), text).toBe(false)
  })
})
