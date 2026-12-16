# parameter-body-single

An operation has at most one body parameter.

| | |
| --- | --- |
| Category | spec |
| API types | OpenAPI |
| Versions | `oas2` |
| Presets | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| Default severity | error |

## Options

None.

## Examples

### Reported (OpenAPI)

```yaml
swagger: '2.0'
info: { title: t, version: '1' }
paths:
  /pets:
    post:
      parameters: [{ name: a, in: body, schema: {} }, { name: b, in: body, schema: {} }]
      responses: { '200': { description: ok } }
```

Messages:

- Operation "POST /pets" has more than one body parameter

### Passes (OpenAPI)

```yaml
swagger: '2.0'
info: { title: t, version: '1' }
paths:
  /pets:
    post:
      parameters: [{ name: a, in: body, schema: {} }]
      responses: { '200': { description: ok } }
```

