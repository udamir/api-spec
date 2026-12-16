# parameter-unique

A parameters list holds each parameter, by name and location, once.

| | |
| --- | --- |
| Category | spec |
| API types | OpenAPI |
| Versions | `oas2`, `oas3_0`, `oas3_1`, `oas3_2` |
| Presets | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| Default severity | error |

## Options

None.

## Examples

### Reported (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets:
    get:
      parameters: [{ name: q, in: query }, { name: q, in: query }]
      responses: {}
```

Messages:

- Parameter "q" in "query" is not unique

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets:
    get:
      parameters: [{ name: q, in: query }, { name: q, in: header }]
      responses: {}
```

