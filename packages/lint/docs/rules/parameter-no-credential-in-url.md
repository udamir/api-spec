# parameter-no-credential-in-url

No query or path parameter carries a credential.

| | |
| --- | --- |
| Category | security |
| Pack | security |
| API types | OpenAPI |
| Versions | `oas2`, `oas3_0`, `oas3_1`, `oas3_2` |
| Presets | `aspec:security` |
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
      parameters: [{ name: access_token, in: query, schema: { type: string } }]
      responses: { '200': { description: ok } }
```

Messages:

- Parameter "access_token" in "query" looks like a credential

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets:
    get:
      parameters: [{ name: pageToken, in: query, schema: { type: string } }]
      responses: { '200': { description: ok } }
```

