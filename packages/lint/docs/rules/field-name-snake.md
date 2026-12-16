# field-name-snake

Field names are lower_snake_case.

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

message Pet {
  string petName = 1;
}
```

Messages:

- Field "Pet.petName" is not lower_snake_case

### Passes (protobuf)

```protobuf
syntax = "proto3";

package pets.v1;

message Pet {
  string pet_name = 1;
}
```

