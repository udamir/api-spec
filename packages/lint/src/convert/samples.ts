// The built-in sample corpus of the verifier (design chapter 16 §16.7.5): small documents of every API type and version
// a converted rule can run on, with the members rules usually check (info, servers, tags, operations, parameters,
// bodies, responses, schemas, security; channels and messages; workflows), for a conversion given no documents and
// whose configuration names no `apis`. The verifier's mutations make the converted rules fire on them.

type Json = Readonly<Record<string, unknown>>

const INFO: Json = {
  title: "Sample API",
  version: "1.0.0",
  description: "A sample API.",
  contact: { name: "Team", email: "team@example.com", url: "https://example.com" },
  license: { name: "MIT", url: "https://opensource.org/licenses/MIT" },
}

const PET: Json = {
  type: "object",
  description: "A pet.",
  required: ["id", "name"],
  properties: {
    id: { type: "integer", format: "int64", description: "The id." },
    name: { type: "string", description: "The name.", example: "Rex" },
    tags: { type: "array", items: { type: "string" }, description: "The tags." },
  },
}

const operation = (id: string, extra: Json): Json => ({
  operationId: id,
  summary: `The ${id} operation.`,
  description: `Runs ${id}.`,
  tags: ["pets"],
  ...extra,
})

const oas3Paths = (ref: string): Json => ({
  "/pets": {
    get: operation("listPets", {
      parameters: [
        { name: "limit", in: "query", description: "How many.", required: false, schema: { type: "integer" } },
      ],
      responses: {
        "200": {
          description: "The pets.",
          content: { "application/json": { schema: { type: "array", items: { $ref: ref } } } },
        },
        default: { description: "An error.", content: { "application/json": { schema: { type: "object" } } } },
      },
    }),
    post: operation("createPet", {
      requestBody: { required: true, content: { "application/json": { schema: { $ref: ref } } } },
      responses: { "201": { description: "Created." }, "400": { description: "Invalid." } },
      security: [{ apiKey: [] }],
    }),
  },
  "/pets/{petId}": {
    parameters: [{ name: "petId", in: "path", required: true, description: "The id.", schema: { type: "string" } }],
    get: operation("showPet", {
      responses: { "200": { description: "The pet.", content: { "application/json": { schema: { $ref: ref } } } } },
    }),
    delete: operation("deletePet", { deprecated: true, responses: { "204": { description: "Deleted." } } }),
  },
})

const oas3 = (version: string): Json => ({
  openapi: version,
  info: INFO,
  servers: [{ url: "https://api.example.com/v1", description: "Production." }],
  tags: [{ name: "pets", description: "Pets." }],
  security: [{ apiKey: [] }],
  paths: oas3Paths("#/components/schemas/Pet"),
  components: {
    schemas: { Pet: PET, Error: { type: "object", properties: { message: { type: "string" } } } },
    securitySchemes: { apiKey: { type: "apiKey", in: "header", name: "X-API-Key", description: "The key." } },
  },
})

const oas2: Json = {
  swagger: "2.0",
  info: INFO,
  host: "api.example.com",
  basePath: "/v1",
  schemes: ["https"],
  consumes: ["application/json"],
  produces: ["application/json"],
  tags: [{ name: "pets", description: "Pets." }],
  paths: {
    "/pets": {
      get: operation("listPets", {
        parameters: [{ name: "limit", in: "query", type: "integer", description: "How many.", required: false }],
        responses: {
          "200": { description: "The pets.", schema: { type: "array", items: { $ref: "#/definitions/Pet" } } },
        },
      }),
      post: operation("createPet", {
        parameters: [{ name: "pet", in: "body", required: true, schema: { $ref: "#/definitions/Pet" } }],
        responses: { "201": { description: "Created." } },
      }),
    },
  },
  definitions: { Pet: PET },
  securityDefinitions: { apiKey: { type: "apiKey", in: "header", name: "X-API-Key", description: "The key." } },
}

const MESSAGE: Json = {
  name: "petAdded",
  title: "Pet added",
  summary: "A pet was added.",
  contentType: "application/json",
  payload: PET,
}

const asyncapi2: Json = {
  asyncapi: "2.6.0",
  id: "urn:example:pets",
  info: INFO,
  servers: { production: { url: "broker.example.com", protocol: "kafka", description: "Production." } },
  defaultContentType: "application/json",
  tags: [{ name: "pets", description: "Pets." }],
  channels: {
    "pets.added": {
      description: "Pets added.",
      subscribe: {
        operationId: "onPetAdded",
        summary: "A pet was added.",
        tags: [{ name: "pets" }],
        message: { $ref: "#/components/messages/petAdded" },
      },
    },
  },
  components: { messages: { petAdded: MESSAGE }, schemas: { Pet: PET } },
}

const asyncapi3: Json = {
  asyncapi: "3.0.0",
  info: { ...INFO, tags: [{ name: "pets", description: "Pets." }] },
  servers: { production: { host: "broker.example.com", protocol: "kafka", description: "Production." } },
  defaultContentType: "application/json",
  channels: {
    petsAdded: {
      address: "pets.added",
      description: "Pets added.",
      messages: { petAdded: { $ref: "#/components/messages/petAdded" } },
    },
  },
  operations: {
    onPetAdded: {
      action: "receive",
      summary: "A pet was added.",
      channel: { $ref: "#/channels/petsAdded" },
      messages: [{ $ref: "#/channels/petsAdded/messages/petAdded" }],
    },
  },
  components: { messages: { petAdded: MESSAGE }, schemas: { Pet: PET } },
}

const arazzo: Json = {
  arazzo: "1.0.1",
  info: { title: "Sample workflows", version: "1.0.0", summary: "Workflows.", description: "Sample workflows." },
  sourceDescriptions: [{ name: "pets", url: "https://example.com/openapi.yaml", type: "openapi" }],
  workflows: [
    {
      workflowId: "addPet",
      summary: "Adds a pet.",
      description: "Adds a pet and reads it back.",
      inputs: { type: "object", properties: { name: { type: "string" } } },
      steps: [
        {
          stepId: "create",
          description: "Creates the pet.",
          operationId: "createPet",
          successCriteria: [{ condition: "$statusCode == 201" }],
          outputs: { id: "$response.body#/id" },
        },
        {
          stepId: "read",
          description: "Reads the pet.",
          operationId: "showPet",
          parameters: [{ name: "petId", in: "path", value: "$steps.create.outputs.id" }],
          successCriteria: [{ condition: "$statusCode == 200" }],
        },
      ],
      outputs: { id: "$steps.create.outputs.id" },
    },
  ],
}

/** The samples by file name. */
export const SAMPLES: Readonly<Record<string, Json>> = {
  "openapi-2.0.json": oas2,
  "openapi-3.0.json": oas3("3.0.3"),
  "openapi-3.1.json": oas3("3.1.0"),
  "asyncapi-2.6.json": asyncapi2,
  "asyncapi-3.0.json": asyncapi3,
  "arazzo-1.0.json": arazzo,
}
