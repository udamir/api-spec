# server-url-present

The API declares its servers.

| | |
| --- | --- |
| Category | docs |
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
paths:
  /pets: {}
```

Messages:

- API has no "servers"

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets: {}
servers: [{ url: 'https://api.example.org' }]
```

