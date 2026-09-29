# POC corpus licences

The public contracts of DD Appendix D are not committed. `npx tsx test/corpus/fetch.ts` downloads them into `test/corpus/cache/` (ignored by git) and stores the upstream licence text next to each file as `cache/<id>.LICENSE.txt`. Tests read only the cache and skip corpus cases when it is empty, so the suite runs offline once the corpus has been fetched.

| Id | Contract | Upstream | Declared licence |
| --- | --- | --- | --- |
| petstore-3.1 | Petstore, 3.1 variant | readmeio/oas-examples (`3.1/yaml/petstore.yaml`) | MIT |
| train-travel | Train Travel API | bump-sh-examples/train-travel-api (`openapi.yaml` pinned to commit `ff649fc`, the last 3.1.0 revision; `main` is OpenAPI 3.2 since 2026-09-25) | CC-BY-NC-SA-4.0 |
| github-rest-3.1 | GitHub REST API description, 3.1 | github/rest-api-description (`descriptions-next/api.github.com/api.github.com.yaml`) | MIT |
| stripe | Stripe OpenAPI (3.0, used with `--upgrade`) | stripe/openapi (`openapi/spec3.yaml`) | MIT |
| kubernetes-apps-v1 | Kubernetes OpenAPI v3, group `apps/v1` (3.0, used with `--upgrade`) | kubernetes/kubernetes (`api/openapi-spec/v3/apis__apps__v1_openapi.json`) | Apache-2.0 |
| asana | Asana OpenAPI (3.0) | Asana/openapi (`defs/asana_oas.yaml`) | No licence file published in the repository; fetched for local testing only |

The licences are recorded for provenance only; the contracts are used as test inputs and never redistributed by this repository. The two internal contracts and the synthetic scale tree of Appendix D are not part of this fetch (the synthetic generator is Track D's part of POC-H3).
