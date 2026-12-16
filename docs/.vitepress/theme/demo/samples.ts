// The documents the demo offers.

export interface Sample {
  readonly id: string
  readonly label: string
  readonly source: string
  readonly language: "yaml" | "json"
  readonly text: string
}

const OPENAPI = `openapi: 3.1.0
info:
  title: Pet store
  version: 1.0.0
  description: Pets and their owners.
  license:
    name: MIT
    identifier: MIT
servers:
  - url: https://api.example.com/v1
tags:
  - name: pets
    description: Pets in the store.
paths:
  /pets:
    get:
      operationId: listPets
      summary: List pets
      description: Lists the pets in the store, a page at a time.
      tags: [pets]
      parameters:
        - name: limit
          in: query
          description: Pets per page.
          schema:
            type: integer
            format: int32
            minimum: 1
            maximum: 100
      responses:
        "200":
          description: A page of pets.
          content:
            application/json:
              schema:
                type: array
                maxItems: 100
                items:
                  $ref: "#/components/schemas/Pet"
  /pets/{petId}:
    get:
      operationId: getPet
      summary: Get a pet
      tags: [pets]
      parameters:
        - name: id
          in: path
          required: true
          schema:
            type: string
      responses:
        "200":
          description: The pet.
          content:
            application/json:
              schema:
                $ref: "#/components/schemas/Pet"
              example:
                id: 7
                name: Rex
components:
  schemas:
    Pet:
      type: object
      required: [id, name]
      properties:
        id:
          type: string
          maxLength: 64
        name:
          type: string
          maxLength: 100
        tag:
          type: string
          maxLength: 32
`

const ASYNCAPI = `asyncapi: 3.0.0
info:
  title: Order events
  version: 1.0.0
  description: Events of the order service.
  license:
    name: MIT
defaultContentType: application/json
servers:
  production:
    host: broker.example.com
    protocol: kafka
    description: The production broker.
channels:
  orderCreated:
    address: orders.created
    description: Orders as they are created.
    messages:
      orderCreated:
        $ref: "#/components/messages/OrderCreated"
operations:
  publishOrderCreated:
    action: send
    summary: Publish a created order.
    channel:
      $ref: "#/channels/orderCreated"
    messages:
      - $ref: "#/channels/orderCreated/messages/orderCreated"
components:
  messages:
    OrderCreated:
      name: OrderCreated
      title: Order created
      summary: An order was created.
      payload:
        type: object
        required: [orderId]
        properties:
          orderId:
            type: string
          total:
            type: number
            minimum: 0
      examples:
        - payload:
            orderId: 42
            total: 12.5
`

const ARAZZO = `arazzo: 1.0.1
info:
  title: Adopt a pet
  version: 1.0.0
  description: Find a pet and adopt it.
sourceDescriptions:
  - name: petStore
    url: ./openapi.yaml
    type: openapi
workflows:
  - workflowId: adoptPet
    summary: Find a pet and adopt it.
    inputs:
      type: object
      properties:
        petId:
          type: string
    steps:
      - stepId: findPet
        operationId: petStore.getPet
        parameters:
          - name: petId
            in: path
            value: $inputs.petId
        successCriteria:
          - condition: $statusCode == 200
        outputs:
          pet: $response.body
      - stepId: findPet
        operationId: petStore.adoptPet
        successCriteria:
          - condition: $statusCode == 201
`

const OPENAPI_JSON = `{
  "openapi": "3.0.3",
  "info": { "title": "Status", "version": "1.0.0" },
  "paths": {
    "/status": {
      "get": {
        "operationId": "getStatus",
        "responses": {
          "200": {
            "description": "The service status.",
            "content": {
              "application/json": {
                "schema": { "type": "object", "properties": { "status": { "type": "string", "enum": ["up", "down", "up"] } } }
              }
            }
          }
        }
      }
    }
  }
}
`

export const SAMPLES: readonly Sample[] = [
  { id: "openapi", label: "OpenAPI 3.1", source: "openapi.yaml", language: "yaml", text: OPENAPI },
  { id: "asyncapi", label: "AsyncAPI 3", source: "asyncapi.yaml", language: "yaml", text: ASYNCAPI },
  { id: "arazzo", label: "Arazzo 1.0", source: "adopt.arazzo.yaml", language: "yaml", text: ARAZZO },
  { id: "openapi-json", label: "OpenAPI 3.0 (JSON)", source: "status.json", language: "json", text: OPENAPI_JSON },
]

export const PRESETS: readonly string[] = ["aspec:recommended", "aspec:spec", "aspec:all", "aspec:security"]
