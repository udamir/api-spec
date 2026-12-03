/** Types of the change classifier (AD §7.1, §16.3). */
import type { ApiContext } from '../report/index.ts';
import type { Json } from '../util/index.ts';

/**
 * What a change does to the API's users (AD §16.3: the five classes of api-smart-diff 2.0.2). `breaking` rejects a
 * call or a reading that worked; `risky` may surprise a client without breaking the contract (an enum value a response
 * can now return, an optional request property dropped); `deprecated` announces a removal; `non-breaking` and
 * `annotation` (documentation) need nothing from clients.
 */
export type ChangeClass = 'breaking' | 'risky' | 'non-breaking' | 'deprecated' | 'annotation';

/**
 * Where a schema is used: data the server reads (`request` bodies, `parameter`s) or data it writes (`response` bodies,
 * response `header`s). A tightening breaks writers of the data, a loosening breaks its readers.
 */
export type Position = 'request' | 'response' | 'parameter' | 'header';

export type ChangeAction = 'add' | 'remove' | 'replace' | 'reorder';

/** One classified change. */
export interface ClassifiedChange {
  readonly class: ChangeClass;
  readonly action: ChangeAction;
  /** The keyword or OpenAPI field the change is about (`maxLength`, `properties`, `parameter`, `operation`) */
  readonly keyword: string;
  /** The row of `CLASSIFICATION_TABLE` that decided the class */
  readonly rule: string;
  /** Identity path of the changed node, relative to the classified root (an operation, a schema, the document) */
  readonly pointer: string;
  /** API context: endpoint, route, direction, status, media type, schema path */
  readonly context: ApiContext;
  readonly before?: Json;
  readonly after?: Json;
}

/** The classified changes of one endpoint (route) between two models. */
export interface EndpointChanges {
  /** Route key (`GET /orders/{}`) */
  readonly route: string;
  /** `operationId` after the change (before it, for a removed endpoint) */
  readonly operationId?: string;
  /** `added`, `removed`, `deprecated` (became deprecated in this change) or `changed` */
  readonly status: 'added' | 'removed' | 'deprecated' | 'changed';
  /** The worst class of its changes */
  readonly class: ChangeClass;
  readonly changes: readonly ClassifiedChange[];
}
