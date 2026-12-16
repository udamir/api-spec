# server-variable-default-allowed

The default of a server variable is one of its enum values.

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
servers: [{ url: 'https://{env}.example.com', variables: { env: { default: dev, enum: [prod] } } }]
```

Messages:

- Default "dev" of server variable "env" is not in its "enum"

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths: {}
servers: [{ url: 'https://{env}.example.com', variables: { env: { default: dev, enum: [dev, prod] } } }]
```

