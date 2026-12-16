# import-not-public

No import is public.

| | |
| --- | --- |
| Category | design |
| API types | protobuf |
| Versions | `protoapi` |
| Presets | `aspec:all` |
| Default severity | warn |

## Options

None.

## Examples

### Reported (protobuf)

```protobuf
syntax = "proto3";

package pets.v1;

import public "google/protobuf/timestamp.proto";

message Pet {}
```

Messages:

- Import "google/protobuf/timestamp.proto" is public

### Passes (protobuf)

```protobuf
syntax = "proto3";

package pets.v1;

import "google/protobuf/timestamp.proto";

message Pet {
  google.protobuf.Timestamp born = 1;
}
```

