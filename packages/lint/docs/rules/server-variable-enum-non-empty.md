# server-variable-enum-non-empty

A server variable's enum lists at least one value.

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
servers: [{ url: 'https://{env}.example.com', variables: { env: { default: dev, enum: [] } } }]
```

Messages:

- Server variable "env" has an empty "enum"

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths: {}
servers: [{ url: 'https://{env}.example.com', variables: { env: { default: dev, enum: [dev] } } }]
```

