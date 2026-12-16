### aspec check: failed

9 findings: E 6, N 1, W 2, I 0. Exit 1 (findings).

- **E** RV\-016 `api/orders/archive/archiveOrder.yaml`: Only the order of the members differs from the tree the migration produces. Fix (conditional): Record the edit \(aspec migration capture\) or drop it \(aspec migration apply \-\-discard\).
  - pointer `/requestBody/content/application~1json/schema`
  - actual `["$id","description","type","required","properties"]`
  - expected `["description","type","required","properties","$id"]`
  - run `aspec migration capture`
- **E** SC\-010 `api/orders/archive/archiveOrder.yaml` line 20: The schema declares $id. Fix (manual): Remove the keyword in the migration; reference files instead.
  - pointer `/requestBody/content/application~1json/schema/$id`
  - endpoint `archiveOrder`
  - actual `https://shop.example.com/schemas/archive-request`
- **W** OA\-012 `api/orders/archive/archiveOrder.yaml` line 30: The assembled document breaks the OpenAPI rule operation\-response\-success. Fix (manual): Correct the node in the migration.
  - pointer `/responses`
  - endpoint `archiveOrder`
  - actual:

    ~~~
    {
      "engineRule": "operation-response-success",
      "message": "Operation \"POST /api/v1/orders/{orderId}/archive\" defines no 2xx or 3xx response",
      "pointer": "/paths/~1api~1v1~1orders~1{orderId}~1archive/post/responses"
    }
    ~~~

- **W** OA\-011 `api/products/deleteProduct.yaml` line 2: The assembled document breaks the OpenAPI rule operation\-summary. Fix (manual): Correct the node in the migration.
  - pointer ``
  - endpoint `deleteProduct`
  - actual:

    ~~~
    {
      "engineRule": "operation-summary",
      "message": "Operation \"DELETE /api/v1/products/{sku}\" has no \"summary\"",
      "pointer": "/paths/~1api~1v1~1products~1{sku}/delete"
    }
    ~~~

- **N** TR\-016 `openapi.yaml` line 2: The root index of openapi.yaml differs from the endpoint files. Fix (safe): Re\-apply the migration \(aspec migration apply\).
  - pointer ``
  - actual `{}`
  - expected:

    ~~~
    {
      "paths": {
        "/api/v1/orders/{orderId}/archive": {
          "post": {
            "$ref": "api/orders/archive/archiveOrder.yaml"
          }
        }
      }
    }
    ~~~

- **E** RV\-016 `openapi.yaml`: The file differs from the tree the migration produces. Fix (conditional): Record the edit \(aspec migration capture\) or drop it \(aspec migration apply \-\-discard\).
  - pointer `/paths/~1api~1v1~1orders~1{orderId}~1archive`
  - expected `{"post":{"$ref":"api/orders/archive/archiveOrder.yaml"}}`
  - run `aspec migration capture`
- **E** RV\-014 `types/OrderSnapshot.yaml` line 2: A file in types/ is not an enum or a simple type. Fix (manual): Move the file to the folder of its kind in the migration \(a root rename\).
  - pointer ``
- **E** RV\-016 `types/OrderSnapshot.yaml`: The file differs from the tree the migration produces. Fix (conditional): Record the edit \(aspec migration capture\) or drop it \(aspec migration apply \-\-discard\).
  - pointer `/migrations/v1.0/file`
  - expected `types/OrderSnapshot.yaml`
  - run `aspec migration capture`
- **E** RV\-015 `types/OrderSnapshot.yaml` line 4: The reference goes against the direction api, schemas, types. Fix (manual): Move the schema down a layer, or inline it.
  - pointer `/v1.0/$ref`
