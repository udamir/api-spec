# enum-value-upper-snake

Enum value names are UPPER_SNAKE_CASE.

| | |
| --- | --- |
| Category | naming |
| API types | protobuf |
| Versions | `protoapi` |
| Presets | `aspec:recommended`, `aspec:all` |
| Default severity | warn |

## Options

None.

## Examples

### Reported (protobuf)

```protobuf
syntax = "proto3";

package pets.v1;

enum PetKind {
  PET_KIND_UNSPECIFIED = 0;
  PetKindDog = 1;
}
```

Messages:

- Enum value "PetKindDog" is not UPPER_SNAKE_CASE

### Passes (protobuf)

```protobuf
syntax = "proto3";

package pets.v1;

enum PetKind {
  PET_KIND_UNSPECIFIED = 0;
  PET_KIND_DOG = 1;
}
```

