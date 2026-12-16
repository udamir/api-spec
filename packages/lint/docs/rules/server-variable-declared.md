# server-variable-declared

Every variable a server URL uses is defined in the server's variables.

| | |
| --- | --- |
| Category | spec |
| API types | OpenAPI, AsyncAPI |
| Versions | `oas3_0`, `oas3_1`, `oas3_2`, `async2`, `async3` |
| Presets | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| Default severity | error |

## Options

None.

## Examples

### Reported (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths: {}
servers: [{ url: 'https://{host}/v1' }]
```

Messages:

- Server variable "host" is not defined in server "https://{host}/v1"

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths: {}
servers: [{ url: 'https://{host}/v1', variables: { host: { default: api.example.com } } }]
```

