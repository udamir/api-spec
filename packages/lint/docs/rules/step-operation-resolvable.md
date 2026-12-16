# step-operation-resolvable

The operation of every step exists in its source description.

| | |
| --- | --- |
| Category | refs |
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
sourceDescriptions: [{ name: pets, url: pets.yaml }, { name: stores, url: stores.yaml }]
workflows: [{ workflowId: buy, steps: [{ stepId: a, operationId: findPet }] }]
```

Messages:

- Operation "findPet" does not name its source description, which several source descriptions need

### Passes (Arazzo)

```yaml
arazzo: 1.0.1
info: { title: Pets, version: '1' }
sourceDescriptions: [{ name: pets, url: pets.yaml }, { name: stores, url: stores.yaml }]
workflows: [{ workflowId: buy, steps: [{ stepId: a, operationId: $sourceDescriptions.pets.findPet }] }]
```

