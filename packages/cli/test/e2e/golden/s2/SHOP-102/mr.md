## aspec MR report

**Non-breaking: 1 endpoint added, 0 removed, 0 changed (0 deprecated).** Validation: passed (E 0, N 0, W 0, I 0).

### Migration `SHOP-102`: `Stock movement history`

- `api/stock/history/getStockHistory.yaml`: `new`
- `types/StockMovementKind.yaml`: `new`

### API diff

#### 3. Policy and provenance

None.

#### 4. Models

| Model | Version | Move | Endpoints |
| --- | --- | --- | --- |
| `types/StockMovementKind.yaml` | `v1.0` | new | 1 |

##### `types/StockMovementKind.yaml`

- Recorded by `SHOP-102` (`v1.0`): `new`
- Reaches 1: `getStockHistory`

#### 5. Copy groups and response groups

None.

#### 6. Endpoints

##### `GET /api/v1/stock/{sku}/history` (`getStockHistory`): added, non-breaking

- Revisions: `v1.0` (`SHOP-102`)

##### Document

- Files: `openapi.yaml`

#### 7. Renames and moves

None.

#### 8. Decisions

None.

### Changelog entry

- non-breaking: `GET /api/v1/stock/{sku}/history` (`getStockHistory`) added, now `v1.0`
- Added: `GET /api/v1/stock/{sku}/history`
- Model `types/StockMovementKind.yaml`: `v1.0` (new)

### Validation

- Status: passed, exit 0
- Findings: E 0, N 0, W 0, I 0
- Full report: [full report](check.md)
