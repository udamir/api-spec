# oneof-name-snake

Oneof names are lower_snake_case.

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
  oneof Kind {
    string dog = 1;
    string cat = 2;
  }
}
```

Messages:

- Oneof "Kind" is not lower_snake_case

### Passes (protobuf)

```protobuf
syntax = "proto3";

package pets.v1;

message Pet {
  oneof kind {
    string dog = 1;
    string cat = 2;
  }
}
```

