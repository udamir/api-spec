# parameter-in-required

Parameters passed to an operation have an "in".

| | |
| --- | --- |
| Category | spec |
| API types | Arazzo |
| Versions | `arazzo1` |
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
workflows:
  - workflowId: buy
    steps: [{ stepId: find, operationId: findPet, parameters: [{ name: status, value: available }] }]
```

Messages:

- Parameter "status" has no "in", which an operation step needs

### Passes (Arazzo)

```yaml
arazzo: 1.0.1
info: { title: Pets, version: '1' }
sourceDescriptions: [{ name: api, url: api.yaml }]
workflows:
  - workflowId: buy
    steps:
      - { stepId: find, operationId: findPet, parameters: [{ name: status, in: query, value: available }] }
      - { stepId: pay, workflowId: pay, parameters: [{ name: amount, value: 1 }] }
  - { workflowId: pay, steps: [{ stepId: a, operationId: x }] }
```

