# operation-description

Every operation has a description.

| | |
| --- | --- |
| Category | docs |
| API types | OpenAPI, AsyncAPI |
| Versions | `async2`, `async3`, `oas2`, `oas3_0`, `oas3_1`, `oas3_2` |
| Presets | `aspec:all` |
| Default severity | warn |

## Options

None.

## Examples

### Reported (AsyncAPI)

```yaml
asyncapi: 3.0.0
info: { title: t, version: '1' }
channels:
  users: { address: users }
operations:
  sendUser:
    action: send
    channel: { $ref: '#/channels/users' }
```

Messages:

- Operation "sendUser" has no "description"

### Reported (AsyncAPI)

```yaml
asyncapi: 2.6.0
info: { title: t, version: '1' }
channels:
  users:
    publish: { message: {} }
```

Messages:

- Operation "publish" of channel "users" has no "description"

### Passes (AsyncAPI)

```yaml
asyncapi: 3.0.0
info: { title: t, version: '1' }
channels:
  users: { address: users }
operations:
  sendUser:
    action: send
    description: Sends a user
    channel: { $ref: '#/channels/users' }
```

### Reported (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets:
    get: { description: ' ', responses: {} }
```

Messages:

- Operation "GET /pets" has no "description"

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets:
    get: { description: Lists the pets, responses: {} }
```

