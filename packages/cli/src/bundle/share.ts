import { extractSharedViews, type ViewOrigin } from '../init/plan/views.ts';
import { HTTP_METHODS } from '../oas/index.ts';
import {
  childPointer,
  formatPointer,
  getObject,
  isJsonObject,
  objectFromEntries,
  type JsonObject,
} from '../util/index.ts';

function operationSites(doc: JsonObject) {
  return ['paths', 'webhooks'].flatMap((kind) =>
    Object.entries(getObject(doc, kind) ?? {}).flatMap(([path, item]) =>
      !isJsonObject(item)
        ? []
        : HTTP_METHODS.flatMap((method) => {
            const content = getObject(item, method);
            const operationId = formatPointer([kind, path, method]);
            return content === undefined ? [] : [{ operationId, content }];
          }),
    ),
  );
}

function withOperations(doc: JsonObject, operations: ReadonlyMap<string, JsonObject>): JsonObject {
  const updatePaths = (kind: string, paths: JsonObject) =>
    objectFromEntries(
      Object.entries(paths).map(([path, item]) => [
        path,
        isJsonObject(item)
          ? objectFromEntries(
              Object.entries(item).map(([method, value]) => [
                method,
                operations.get(formatPointer([kind, path, method])) ?? value,
              ]),
            )
          : item,
      ]),
    );
  return objectFromEntries(
    Object.entries(doc).map(([kind, value]) => [
      kind,
      (kind === 'paths' || kind === 'webhooks') && isJsonObject(value) ? updatePaths(kind, value) : value,
    ]),
  );
}

function originPointer(origin: ViewOrigin, known: ReadonlyMap<string, string>): string {
  if ('operationId' in origin) return origin.operationId + origin.pointer;
  return (known.get(origin.component) ?? childPointer('/components/schemas', origin.component)) + origin.pointer;
}

/** Reuse exact definitions after projection normalization, while retaining every existing component name. */
export function shareBundleSchemas(document: JsonObject) {
  const components = getObject(document, 'components') ?? {};
  const models = getObject(components, 'schemas') ?? {};
  const shared = extractSharedViews(models, operationSites(document), { exactOnly: true });
  const extracted = new Map<string, string>();
  for (const [name, origin] of shared.origins) extracted.set(name, originPointer(origin, extracted));
  const rewritten = withOperations(
    document,
    new Map(shared.endpoints.map(({ operationId, content }) => [operationId, content])),
  );
  return {
    extracted,
    document:
      Object.keys(shared.schemas).length === 0
        ? rewritten
        : { ...rewritten, components: { ...components, schemas: shared.schemas } },
  };
}
