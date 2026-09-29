/**
 * POC corpus (DD Appendix D): public contracts fetched by `test/corpus/fetch.ts` into `test/corpus/cache/`.
 * The cache is not committed (see `.gitignore`); once fetched, everything here works offline.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const CORPUS_DIR = dirname(fileURLToPath(import.meta.url));
export const CACHE_DIR = join(CORPUS_DIR, 'cache');

export interface CorpusEntry {
  id: string;
  title: string;
  /** Dialect of the upstream file; 3.0 inputs need `split --upgrade`. */
  version: '3.0' | '3.1';
  url: string;
  licenseUrl: string;
  license: string;
  why: string;
  /** Cached file name inside `cache/`. */
  file: string;
}

export const CORPUS: CorpusEntry[] = [
  {
    id: 'petstore-3.1', title: 'Petstore (3.1 variant, ReadMe oas-examples)', version: '3.1',
    url: 'https://raw.githubusercontent.com/readmeio/oas-examples/main/3.1/yaml/petstore.yaml',
    licenseUrl: 'https://raw.githubusercontent.com/readmeio/oas-examples/main/LICENSE.md', license: 'MIT',
    why: 'Smallest end-to-end case', file: 'petstore-3.1.yaml',
  },
  {
    id: 'train-travel', title: 'Train Travel API (Bump.sh)', version: '3.1',
    // pinned to the last 3.1.0 revision; `main` moved to OpenAPI 3.2 on 2026-09-25
    url: 'https://raw.githubusercontent.com/bump-sh-examples/train-travel-api/ff649fc378145fc055b5bbf39521271f6e960e93/openapi.yaml',
    licenseUrl: 'https://raw.githubusercontent.com/bump-sh-examples/train-travel-api/main/LICENSE_CC-BY-NC-SA-4.0', license: 'CC-BY-NC-SA-4.0',
    why: 'Modern 3.1 style, webhooks, examples', file: 'train-travel.yaml',
  },
  {
    id: 'github-rest-3.1', title: 'GitHub REST API description (descriptions-next, 3.1)', version: '3.1',
    url: 'https://raw.githubusercontent.com/github/rest-api-description/main/descriptions-next/api.github.com/api.github.com.yaml',
    licenseUrl: 'https://raw.githubusercontent.com/github/rest-api-description/main/LICENSE.md', license: 'MIT',
    why: 'Size, heavy component sharing, path-level parameters, long names', file: 'github-rest-3.1.yaml',
  },
  {
    id: 'stripe', title: 'Stripe OpenAPI spec3', version: '3.0',
    url: 'https://raw.githubusercontent.com/stripe/openapi/master/openapi/spec3.yaml',
    licenseUrl: 'https://raw.githubusercontent.com/stripe/openapi/master/LICENSE', license: 'MIT',
    why: 'Largest copy fan-out, anyOf everywhere, deep nesting, expandable fields', file: 'stripe.yaml',
  },
  {
    id: 'kubernetes-apps-v1', title: 'Kubernetes OpenAPI v3, group apps/v1', version: '3.0',
    url: 'https://raw.githubusercontent.com/kubernetes/kubernetes/master/api/openapi-spec/v3/apis__apps__v1_openapi.json',
    licenseUrl: 'https://raw.githubusercontent.com/kubernetes/kubernetes/master/LICENSE', license: 'Apache-2.0',
    why: 'Recursion, x-kubernetes-* extensions, huge schemas', file: 'kubernetes-apps-v1.json',
  },
  {
    id: 'asana', title: 'Asana OpenAPI', version: '3.0',
    url: 'https://raw.githubusercontent.com/Asana/openapi/master/defs/asana_oas.yaml',
    licenseUrl: 'https://raw.githubusercontent.com/Asana/openapi/master/LICENSE', license: 'none published (no licence file in the repository)',
    why: 'Different generator style, oneOf hierarchies', file: 'asana.yaml',
  },
];

export function cachedPath(e: CorpusEntry): string {
  return join(CACHE_DIR, e.file);
}

/** Entries whose file is in the cache (offline use). */
export function availableCorpus(): CorpusEntry[] {
  return CORPUS.filter((e) => existsSync(cachedPath(e)));
}

export function readCorpus(e: CorpusEntry): string {
  return readFileSync(cachedPath(e), 'utf8');
}
