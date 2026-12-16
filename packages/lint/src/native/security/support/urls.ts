// URLs as the security rules read them: the scheme (RFC 3986 section 3.1), the host, and the hosts of the local machine.

const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/

/** The scheme of an absolute URL, lower case (schemes are case-insensitive); undefined for a relative reference. */
export const schemeOf = (url: string): string | undefined =>
  SCHEME.test(url) ? url.slice(0, url.indexOf(":")).toLowerCase() : undefined

/** The schemes of transport-encrypted connections an HTTP API or its OAuth endpoints use. */
const ENCRYPTED: ReadonlySet<string> = new Set(["https", "wss"])

/** An absolute URL whose scheme is not encrypted (a relative URL inherits the document's scheme: not reported). */
export const isUnencryptedUrl = (url: string): boolean => {
  const scheme = schemeOf(url)
  return scheme !== undefined && !ENCRYPTED.has(scheme)
}

/**
 * The host of a URL or of a `host[:port]` value, lower case, without user information and port (an IPv6 address keeps
 * its brackets); `""` when there is none.
 */
export const hostOf = (text: string): string => {
  const authority = text
    .replace(/^[A-Za-z][A-Za-z0-9+.-]*:\/\//, "")
    .replace(/[/?#].*$/s, "")
    .replace(/^.*@/, "")
    .toLowerCase()
  return authority.startsWith("[") ? authority.replace(/\].*$/s, "]") : authority.replace(/:.*$/s, "")
}

/** The names of the local machine: its host name and loopback addresses (RFC 6761 section 6.3, RFC 1122, RFC 4291). */
const LOCAL_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"])

/** The URL or `host[:port]` names the local machine. */
export const isLocalHost = (text: string): boolean => LOCAL_HOSTS.has(hostOf(text))
