// Realistic values of every string format, as they appear in API examples: `valid` ones pass the format and
// `invalid` ones are near misses (a typo, a missing part, a value out of range) that fail it.

export interface FormatSamples {
  readonly valid: readonly string[]
  readonly invalid: readonly string[]
}

export const SAMPLES: Readonly<Record<string, FormatSamples>> = {
  date: {
    valid: ["2024-02-29", "2023-12-31", "1999-01-01", "2021-06-15", "2000-02-29"],
    invalid: ["2023-02-29", "2023-13-01", "2023-6-15", "15/06/2023", "2023-06-31"],
  },
  time: {
    valid: ["12:30:00Z", "23:59:60Z", "08:15:30.123+02:00", "00:00:00-0500", "17:45:00"],
    invalid: ["24:00:00Z", "12:60:00Z", "12:30", "12:30:00.Z", "noon"],
  },
  "date-time": {
    valid: ["2024-02-29T12:30:00Z", "2023-12-31T23:59:60Z", "2021-06-15T08:15:30.123+02:00", "2020-01-01 00:00:00z"],
    invalid: ["2023-02-29T12:30:00Z", "2021-06-15", "2021-06-15T25:00:00Z", "2021-06-15T08:15", "yesterday"],
  },
  duration: {
    valid: ["P1Y2M3DT4H5M6S", "PT30M", "P2W", "P90D", "PT1H"],
    invalid: ["P", "PT", "P1H", "PT1.5S", "1 hour"],
  },
  uri: {
    valid: [
      "https://api.example.com/v1/users/42?expand=orders#top",
      "urn:isbn:0451450523",
      "mailto:support@example.com",
      "http://[2001:db8::1]:8080/status",
      "file:///etc/hosts",
    ],
    invalid: [
      "/v1/users/42",
      "https://api.example.com/search?q=a b",
      "example.com",
      "https://api.example.com/%zz",
      "http://[2001:db8::1/status",
    ],
  },
  "uri-reference": {
    valid: ["https://api.example.com/v1/users", "/v1/users/42?expand=orders", "../schemas/pet.json#/Pet", "#/components/x", "//cdn.example.com/a.js"],
    invalid: ["/v1/users/{id}", "https://api.example.com/a b", "#a#b", "/x/%2", "http://[::1/a"],
  },
  "uri-template": {
    valid: ["https://api.example.com/v1/users/{id}", "/search{?q,page,size}", "{/path*}", "/files/{name:10}", "/v1/items"],
    invalid: ["/users/{id", "/users/{user-id}", "/search{?q,}", "/a b/{c}", "/users/{id:0}"],
  },
  url: {
    valid: ["https://api.example.com/v1/users/42?expand=orders", "http://example.org", "ftp://files.example.net:2121/pub/file.txt", "https://user:pass@example.com/path", "http://8.8.8.8/dns"],
    invalid: ["https://localhost:8080/api", "http://192.168.1.10/admin", "mailto:support@example.com", "https://api.example.com/a b", "example.com/path"],
  },
  email: {
    valid: ["jane.doe@example.com", "support+tag@mail.example.org", "a@b.co", "first_last@sub.domain-name.io", "x1@example.travel"],
    invalid: ["jane.doe@example", "jane..doe@example.com", "@example.com", "jane doe@example.com", "jane@-example.com"],
  },
  hostname: {
    valid: ["api.example.com", "localhost", "my-service.internal.", "xn--bcher-kva.ch", "a1.b2.c3"],
    invalid: ["-api.example.com", "api..example.com", "api_example.com", "api.example-.com", "exa mple.com"],
  },
  ipv4: {
    valid: ["192.168.1.10", "10.0.0.1", "255.255.255.255", "8.8.8.8", "172.16.254.3"],
    invalid: ["256.1.1.1", "192.168.1", "192.168.1.10.5", "1.2.3.x", "192.168.01"],
  },
  ipv6: {
    valid: ["2001:db8::1", "::1", "fe80::a00:27ff:fe4e:66a1", "::ffff:192.0.2.128", "2001:0db8:85a3:0000:0000:8a2e:0370:7334"],
    invalid: ["2001:db8::1::2", "fe80::1%eth0", "12345::1", "2001:db8:::1", "::ffff:192.0.2.256"],
  },
  regex: {
    valid: ["^[a-z0-9-]+$", "^\\d{3}-\\d{4}$", "^(GET|POST|PUT)$", "[A-Z]{2}\\d+", "^.+@.+$"],
    invalid: ["^[a-z+$", "(abc", "a\\Z", "*abc", "^(?<n>a$"],
  },
  uuid: {
    valid: ["123e4567-e89b-12d3-a456-426614174000", "550E8400-E29B-41D4-A716-446655440000", "urn:uuid:6ba7b810-9dad-11d1-80b4-00c04fd430c8"],
    invalid: ["123e4567-e89b-12d3-a456-42661417400", "123e4567e89b12d3a456426614174000", "123e4567-e89b-12d3-a456-42661417400g", "not-a-uuid"],
  },
  "json-pointer": {
    valid: ["/components/schemas/Pet", "", "/paths/~1users~1{id}/get", "/a~0b/0", "/"],
    invalid: ["components/schemas", "/a~2b", "#/components", "/a~", "/x/~b"],
  },
  "json-pointer-uri-fragment": {
    valid: ["#/components/schemas/Pet", "#", "#/paths/~1users~1%7Bid%7D/get", "#/a~0b/0"],
    invalid: ["#/paths/{id}", "/components", "#/a~2", "#/a b", "#/%zz"],
  },
  "relative-json-pointer": {
    valid: ["0", "1/name", "2#", "0/items/0", "10/a~1b"],
    invalid: ["01", "-1/a", "#", "1#/a", "a/b"],
  },
  byte: {
    valid: ["SGVsbG8sIFdvcmxkIQ==", "U3dhZ2dlciByb2Nrcw==", "YWJj", "dGVzdA==", "QVBJIGtleQ=="],
    invalid: ["SGVsbG8sIFdvcmxkIQ=", "U3dhZ2dlciByb2Nrcw", "abc!", "dGVz dA==", "QVBJ@a2V5"],
  },
}
