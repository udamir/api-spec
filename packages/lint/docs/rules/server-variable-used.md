# server-variable-used

Every variable a server defines appears in its URL.

| | |
| --- | --- |
| Category | design |
| API types | OpenAPI, AsyncAPI |
| Versions | `oas3_0`, `oas3_1`, `oas3_2`, `async2`, `async3` |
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
servers: [{ url: 'https://api.example.com', variables: { port: { default: '443' } } }]
```

Messages:

- Server variable "port" is not used in server "https://api.example.com"

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths: {}
servers: [{ url: 'https://api.example.com:{port}', variables: { port: { default: '443' } } }]
```

