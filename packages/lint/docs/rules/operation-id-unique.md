# operation-id-unique

Every operationId is unique in the document.

| | |
| --- | --- |
| Category | spec |
| API types | OpenAPI, AsyncAPI |
| Versions | `async2`, `oas2`, `oas3_0`, `oas3_1`, `oas3_2` |
| Presets | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| Default severity | error |

## Options

None.

## Examples

### Reported (AsyncAPI)

```yaml
asyncapi: 2.6.0
info: { title: t, version: '1' }
channels:
  users:
    publish: { operationId: onUser }
  orders:
    subscribe: { operationId: onUser }
```

Messages:

- Operation ID "onUser" is not unique; also used in channel "users"

### Passes (AsyncAPI)

```yaml
asyncapi: 2.6.0
info: { title: t, version: '1' }
channels:
  users:
    publish: { operationId: onUser }
  orders:
    subscribe: { operationId: onOrder }
```

### Reported (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets:
    get: { operationId: pets, responses: {} }
    post: { operationId: pets, responses: {} }
```

Messages:

- Operation ID "pets" is also used by "GET /pets"

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets:
    get: { operationId: listPets, responses: {} }
    post: { operationId: addPet, responses: {} }
```

