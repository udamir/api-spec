# component-used

Every reusable component is used.

| | |
| --- | --- |
| Category | refs |
| API types | OpenAPI, AsyncAPI, Arazzo |
| Versions | `arazzo1`, `oas2`, `oas3_0`, `oas3_1`, `oas3_2`, `async2`, `async3` |
| Presets | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| Default severity | error |

## Options

None.

## Examples

### Reported (Arazzo)

```yaml
arazzo: 1.0.1
info: { title: Pets, version: '1' }
sourceDescriptions: [{ name: api, url: api.yaml }]
workflows: [{ workflowId: buy, steps: [{ stepId: a, operationId: x }] }]
components:
  parameters: { page: { name: page, in: query, value: 1 } }
```

Messages:

- Component "#/components/parameters/page" is not used

### Passes (Arazzo)

```yaml
arazzo: 1.0.1
info: { title: Pets, version: '1' }
sourceDescriptions: [{ name: api, url: api.yaml }]
workflows:
  - workflowId: buy
    inputs: { $ref: '#/components/inputs/paging' }
    steps: [{ stepId: a, operationId: x, parameters: [{ reference: $components.parameters.page }] }]
components:
  inputs: { paging: { type: object } }
  parameters: { page: { name: page, in: query, value: 1 } }
```

### Reported (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets:
    get:
      responses:
        '200':
          description: ok
          content: { application/json: { schema: { $ref: '#/components/schemas/Pet' } } }
components:
  schemas:
    Pet: { type: object }
    Toy: { type: object }
```

Messages:

- Component "#/components/schemas/Toy" is not used

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets:
    get:
      responses:
        '200':
          description: ok
          content: { application/json: { schema: { $ref: '#/components/schemas/Pet' } } }
components:
  schemas:
    Pet: { type: object }
```

