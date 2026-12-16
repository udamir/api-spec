# server-url-no-trailing-slash

No server URL ends with a slash.

| | |
| --- | --- |
| Category | design |
| API types | OpenAPI |
| Versions | `oas3_0`, `oas3_1`, `oas3_2` |
| Presets | `aspec:recommended`, `aspec:all` |
| Default severity | warn |

## Options

None.

## Examples

### Reported (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths: {}
servers: [{ url: 'https://api.example.org/v1/' }]
```

Messages:

- Server URL "https://api.example.org/v1/" ends with "/"

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths: {}
servers: [{ url: 'https://api.example.org/v1' }]
```

