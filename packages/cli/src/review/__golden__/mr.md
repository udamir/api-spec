## aspec MR report

**Breaking: 0 endpoints added, 1 removed, 1 changed (0 deprecated).** Validation: passed (E 0, N 0, W 1, I 0).

### Migration `SHOP-3`: `Rename getOrder to fetchOrder, drop order cancelling, relax the summary rule`

- `api/orders/getOrder.yaml`: `rename file to api/orders/fetchOrder.yaml`
- `api/orders/cancelOrder.yaml`: `delete`
- `api/orders/listOrders.yaml`: `remove /responses/400/x-aspec-response`
- `aspec.yaml`: `add /lint`

### API diff

#### 3. Policy and provenance

- lint: `aspec.yaml` `/lint` added `{"severities":{"OA-011":"off"}}` (approval required)
- marker: `api/orders/listOrders.yaml` `/responses/400/x-aspec-response` removed `BadRequest` (approval required)

#### 4. Models

None.

#### 5. Copy groups and response groups

##### Response group `BadRequest`

- Removed (1): `listOrders` `/responses/400`

#### 6. Endpoints

##### `DELETE /orders/{orderId}` (`cancelOrder`): removed, **breaking**

##### `GET /orders/{orderId}` (`fetchOrder`): changed, **breaking**

- `operationId`: changed from `getOrder` to `fetchOrder` (**breaking**)
- Revisions: `v1.3` (`SHOP-3`)

- No API change, only version and reference updates: `listOrders`
- Revisions: `listOrders` `v1.3` (`SHOP-3`)

##### Document

- Files: `openapi.yaml`

#### 7. Renames and moves

- operation `getOrder` → `fetchOrder` (`api/orders/getOrder.yaml` → `api/orders/fetchOrder.yaml`): generated clients change a name or path.

#### 8. Decisions

- `SHOP-3` `c0ffee000001` (K1) `api/orders/listOrders.yaml` `/responses/400/description`: took the target's value (no API change); the target's change came from `SHOP-2`; note `Kept the wording of the target`

### Changelog entry

- **breaking**: `DELETE /orders/{orderId}` (`cancelOrder`) removed
- **breaking**: `GET /orders/{orderId}` (`fetchOrder`) changed, now `v1.3`
  - `operationId`: changed from `getOrder` to `fetchOrder` (**breaking**)
- Removed: `DELETE /orders/{orderId}`
- Endpoint revisions without an API change: `listOrders v1.3`
- Resolution: `SHOP-3` `c0ffee000001` (K1) `api/orders/listOrders.yaml` `/responses/400/description`: took the target's value (no API change); the target's change came from `SHOP-2`; note `Kept the wording of the target`

### Validation

- Status: passed, exit 0
- Findings: E 0, N 0, W 1, I 0
- Full report: [full report](.aspec/mr/check.md)
