# server-url-not-example

No server URL points to a domain reserved for examples.

| | |
| --- | --- |
| Category | design |
| API types | OpenAPI |
| Versions | `oas3_0`, `oas3_1`, `oas3_2` |
| Presets | `aspec:all` |
| Default severity | warn |

## Options

None.

## Examples

### Reported (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths: {}
servers: [{ url: 'https://api.example.com/v1' }]
```

Messages:

- Server URL "https://api.example.com/v1" points to an example domain

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths: {}
servers: [{ url: 'https://api.petstore.io/v1' }]
```

