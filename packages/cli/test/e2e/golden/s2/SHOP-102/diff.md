## API diff

Base `origin/master` (`<sha:merge:SHOP-101>`) → head `prepared`: complete.

### 1. Verdict

**Non-breaking: 1 endpoint added, 0 removed, 0 changed (0 deprecated).**

- Highest class: non-breaking
- Approval required: no

### 2. Migrations

- Recorded-change verification (RV-016): passed.
- `SHOP-102`: `Stock movement history`

### 3. Policy and provenance

None.

### 4. Models

| Model | Version | Move | Endpoints |
| --- | --- | --- | --- |
| `types/StockMovementKind.yaml` | `v1.0` | new | 1 |

#### `types/StockMovementKind.yaml`

- Recorded by `SHOP-102` (`v1.0`): `new`
- Reaches 1: `getStockHistory`

### 5. Copy groups and response groups

None.

### 6. Endpoints

#### `GET /api/v1/stock/{sku}/history` (`getStockHistory`): added, non-breaking

- Revisions: `v1.0` (`SHOP-102`)

#### Document

- Files: `openapi.yaml`

### 7. Renames and moves

None.

### 8. Decisions

None.

### 9. Unclassified

None.
