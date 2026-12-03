## API diff

Base `origin/master` (`<sha:merge:SHOP-103>`) → head `prepared`: complete.

### 1. Verdict

**No API change.**

- Highest class: none
- Approval required: **yes** (major model version)

### 2. Migrations

- Recorded-change verification (RV-016): passed.
- `SHOP-104`: `Customer comment and warehouse postal code`

### 3. Policy and provenance

None.

### 4. Models

| Model | Version | Move | Endpoints |
| --- | --- | --- | --- |
| `schemas/Warehouse.yaml` | `v1.0` → `v2.0` | **major**, code owner | 0 |

#### `schemas/Warehouse.yaml`

- `postalCode`: added (non-breaking)
- `zip`: removed (request **breaking**, response non-breaking)
- Recorded by `SHOP-104` (`v2.0`): `rename /properties/zip to postalCode`

### 5. Copy groups and response groups

None.

### 6. Endpoints

None.

### 7. Renames and moves

None.

### 8. Decisions

- `SHOP-104` `454ce909bb84` (K1) `schemas/Order.yaml` `/properties/note/description`: took the target's value (no API change); the target's change came from `SHOP-103`

### 9. Unclassified

None.
