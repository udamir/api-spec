### aspec check: failed

9 findings: E 6, N 1, W 2, I 0. Exit 1 (findings).

- **E** RV\-016 `api/orders/archive/archiveOrder.yaml`: The file differs from the tree the migration produces. Fix (conditional): Record the edit \(aspec migration capture\) or drop it \(aspec migration apply \-\-discard\).
  - pointer `/requestBody/content/application~1json/schema`
  - actual:

    ~~~
    {
      "$id": "https://shop.example.com/schemas/archive-request",
      "description": "Why the order is archived",
      "type": "object",
      "required": [
        "reason"
      ],
      "properties": {
        "reason": {
          "type": "string",
          "maxLength": 200
        }
      }
    }
    ~~~

  - expected:

    ~~~
    {
      "description": "Why the order is archived",
      "type": "object",
      "required": [
        "reason"
      ],
      "properties": {
        "reason": {
          "type": "string",
          "maxLength": 200
        }
      },
      "$id": "https://shop.example.com/schemas/archive-request"
    }
    ~~~

  - run `aspec migration capture`
- **E** SC\-010 `api/orders/archive/archiveOrder.yaml` line 20: The schema declares $id. Fix (manual): Remove the keyword in the migration; reference files instead.
  - pointer `/requestBody/content/application~1json/schema/$id`
  - endpoint `archiveOrder`
  - actual `https://shop.example.com/schemas/archive-request`
- **W** OA\-012 `api/orders/archive/archiveOrder.yaml` line 30: The assembled document breaks the OpenAPI rule operation\-2xx\-response. Fix (manual): Correct the node in the migration.
  - pointer `/responses`
  - endpoint `archiveOrder`
  - actual:

    ~~~
    {
      "engineRule": "operation-2xx-response",
      "message": "Operation must have at least one `2XX` response.",
      "pointer": "/paths/~1api~1v1~1orders~1{orderId}~1archive/post/responses"
    }
    ~~~

- **W** OA\-011 `api/products/deleteProduct.yaml` line 2: The assembled document breaks the OpenAPI rule operation\-summary. Fix (manual): Correct the node in the migration.
  - pointer `/summary`
  - endpoint `deleteProduct`
  - actual:

    ~~~
    {
      "engineRule": "operation-summary",
      "message": "Operation object should contain `summary` field.",
      "pointer": "/paths/~1api~1v1~1products~1{sku}/delete/summary"
    }
    ~~~

- **N** TR\-016 `openapi.yaml` line 2: The root index of openapi.yaml differs from the endpoint files. Fix (safe): Re\-apply the migration \(aspec migration apply\).
  - pointer ``
  - actual:

    ~~~
    {
      "paths": {
        "/api/v1/customers": {
          "get": {
            "$ref": "api/customers/listCustomers.yaml"
          },
          "post": {
            "$ref": "api/customers/createCustomer.yaml"
          }
        },
        "/api/v1/customers/{customerId}": {
          "get": {
            "$ref": "api/customers/getCustomer.yaml"
          },
          "put": {
            "$ref": "api/customers/updateCustomer.yaml"
          },
          "delete": {
            "$ref": "api/customers/deleteCustomer.yaml"
          }
        },
        "/api/v1/orders": {
          "get": {
            "$ref": "api/orders/listOrders.yaml"
          },
          "post": {
            "$ref": "api/orders/createOrder.yaml"
          }
        },
        "/api/v1/orders/{orderId}": {
          "get": {
            "$ref": "api/orders/getOrder.yaml"
          },
          "patch": {
            "$ref": "api/orders/updateOrder.yaml"
          }
        },
        "/api/v1/orders/{orderId}/cancel": {
          "post": {
            "$ref": "api/orders/cancel/cancelOrder.yaml"
          }
        },
        "/api/v1/orders/{orderId}/payments": {
          "get": {
            "$ref": "api/orders/payments/listOrderPayments.yaml"
          },
          "post": {
            "$ref": "api/orders/payments/createOrderPayment.yaml"
          }
        },
        "/api/v1/products": {
          "get": {
            "$ref": "api/products/listProducts.yaml"
          },
          "post": {
            "$ref": "api/products/createProduct.yaml"
          }
        },
        "/api/v1/products/{sku}": {
          "get": {
            "$ref": "api/products/getProduct.yaml"
          },
          "put": {
            "$ref": "api/products/updateProduct.yaml"
          },
          "delete": {
            "$ref": "api/products/deleteProduct.yaml"
          }
        },
        "/api/v1/stock": {
          "get": {
            "$ref": "api/stock/listStockLevels.yaml"
          }
        },
        "/api/v1/stock/{sku}": {
          "get": {
            "$ref": "api/stock/getStockLevel.yaml"
          }
        },
        "/api/v1/stock/{sku}/adjustments": {
          "post": {
            "$ref": "api/stock/adjustments/adjustStock.yaml"
          }
        }
      }
    }
    ~~~

  - expected:

    ~~~
    {
      "paths": {
        "/api/v1/customers": {
          "get": {
            "$ref": "api/customers/listCustomers.yaml"
          },
          "post": {
            "$ref": "api/customers/createCustomer.yaml"
          }
        },
        "/api/v1/customers/{customerId}": {
          "delete": {
            "$ref": "api/customers/deleteCustomer.yaml"
          },
          "get": {
            "$ref": "api/customers/getCustomer.yaml"
          },
          "put": {
            "$ref": "api/customers/updateCustomer.yaml"
          }
        },
        "/api/v1/orders": {
          "get": {
            "$ref": "api/orders/listOrders.yaml"
          },
          "post": {
            "$ref": "api/orders/createOrder.yaml"
          }
        },
        "/api/v1/orders/{orderId}": {
          "get": {
            "$ref": "api/orders/getOrder.yaml"
          },
          "patch": {
            "$ref": "api/orders/updateOrder.yaml"
          }
        },
        "/api/v1/orders/{orderId}/archive": {
          "post": {
            "$ref": "api/orders/archive/archiveOrder.yaml"
          }
        },
        "/api/v1/orders/{orderId}/cancel": {
          "post": {
            "$ref": "api/orders/cancel/cancelOrder.yaml"
          }
        },
        "/api/v1/orders/{orderId}/payments": {
          "get": {
            "$ref": "api/orders/payments/listOrderPayments.yaml"
          },
          "post": {
            "$ref": "api/orders/payments/createOrderPayment.yaml"
          }
        },
        "/api/v1/products": {
          "get": {
            "$ref": "api/products/listProducts.yaml"
          },
          "post": {
            "$ref": "api/products/createProduct.yaml"
          }
        },
        "/api/v1/products/{sku}": {
          "delete": {
            "$ref": "api/products/deleteProduct.yaml"
          },
          "get": {
            "$ref": "api/products/getProduct.yaml"
          },
          "put": {
            "$ref": "api/products/updateProduct.yaml"
          }
        },
        "/api/v1/stock": {
          "get": {
            "$ref": "api/stock/listStockLevels.yaml"
          }
        },
        "/api/v1/stock/{sku}": {
          "get": {
            "$ref": "api/stock/getStockLevel.yaml"
          }
        },
        "/api/v1/stock/{sku}/adjustments": {
          "post": {
            "$ref": "api/stock/adjustments/adjustStock.yaml"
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
