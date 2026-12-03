## startup (2026-12-03; n = measured runs, after one unmeasured warm-up run)

| case | input | wall, median (min–max) | CPU, median | max RSS, median | results | exit | failures |
|---|---|---|---|---|---|---|---|
| fast-lint --no-cache | trivial.yaml | 84 ms (84 ms–86 ms, n=10) | 90 ms | 69 MB | 5 | 0 |  |
| fast-lint warm caches | trivial.yaml | 58 ms (57 ms–61 ms, n=10) | 50 ms | 58 MB | 5 | 0 |  |
| spectral | trivial.yaml | 264 ms (262 ms–272 ms, n=10) | 310 ms | 129 MB | 5 | 0 |  |
| speclint-poc | trivial.yaml | 208 ms (205 ms–221 ms, n=10) | 290 ms | 136 MB | 5 | 0 |  |
| vacuum same rules | trivial.yaml | 69 ms (65 ms–72 ms, n=10) | 70 ms | 47 MB | 4 | 0 |  |
| vacuum recommended | trivial.yaml | 66 ms (64 ms–73 ms, n=10) | 60 ms | 46 MB | 0 | 0 |  |
| redocly recommended | trivial.yaml | 95 ms (94 ms–106 ms, n=10) | 100 ms | 77 MB | 2 | 0 |  |
| fast-lint proto --no-cache | trivial proto module | 85 ms (84 ms–91 ms, n=10) | 80 ms | 72 MB | 0 | 0 |  |
| buf | trivial proto module | 64 ms (63 ms–68 ms, n=10) | 60 ms | 51 MB | 0 | 0 |  |
| protolint | trivial proto module | 7 ms (6 ms–7 ms, n=10) | 0 ms | 17 MB | 0 | 0 |  |

## per-file (2026-12-03; n = measured runs, after one unmeasured warm-up run)

| case | input | wall, median (min–max) | CPU, median | max RSS, median | results | exit | failures |
|---|---|---|---|---|---|---|---|
| aas-v2.6.0-streetlights-mqtt.yml fast-lint | aas-v2.6.0-streetlights-mqtt.yml | 100 ms (99 ms–101 ms, n=5) | 110 ms | 76 MB | 7 | 0 |  |
| aas-v2.6.0-streetlights-mqtt.yml spectral | aas-v2.6.0-streetlights-mqtt.yml | 314 ms (310 ms–315 ms, n=5) | 380 ms | 148 MB | 7 | 0 |  |
| aas-v2.6.0-streetlights-mqtt.yml speclint-poc | aas-v2.6.0-streetlights-mqtt.yml | 229 ms (229 ms–231 ms, n=5) | 330 ms | 144 MB | 7 | 0 |  |
| aas-v2.6.0-streetlights-mqtt.yml fast-lint recommended | aas-v2.6.0-streetlights-mqtt.yml | 99 ms (98 ms–101 ms, n=5) | 100 ms | 76 MB | 7 | 0 |  |
| aas-v2.6.0-streetlights-mqtt.yml spectral recommended | aas-v2.6.0-streetlights-mqtt.yml | 311 ms (308 ms–322 ms, n=5) | 370 ms | 148 MB | 7 | 0 |  |
| aas-v2.6.0-streetlights-mqtt.yml redocly | aas-v2.6.0-streetlights-mqtt.yml | 98 ms (98 ms–101 ms, n=5) | 110 ms | 78 MB | 0 | 0 |  |
| oas-box_com.json fast-lint | oas-box_com.json | 264 ms (263 ms–266 ms, n=5) | 450 ms | 116 MB | 97 | 1 |  |
| oas-box_com.json spectral | oas-box_com.json | 1.63 s (1.62 s–1.63 s, n=5) | 2.20 s | 407 MB | 97 | 1 |  |
| oas-box_com.json speclint-poc | oas-box_com.json | 311 ms (308 ms–314 ms, n=5) | 550 ms | 196 MB | 97 | 0 |  |
| oas-box_com.json fast-lint recommended | oas-box_com.json | 264 ms (263 ms–265 ms, n=5) | 450 ms | 117 MB | 29 | 1 |  |
| oas-box_com.json spectral recommended | oas-box_com.json | 1.62 s (1.60 s–1.62 s, n=5) | 2.19 s | 408 MB | 29 | 1 |  |
| oas-box_com.json redocly | oas-box_com.json | 228 ms (225 ms–229 ms, n=5) | 350 ms | 147 MB | 293 | 1 |  |
| oas-box_com.json vacuum same rules | oas-box_com.json | 201 ms (193 ms–204 ms, n=5) | 510 ms | 251 MB | 217 | 1 |  |
| oas-box_com.json vacuum | oas-box_com.json | 212 ms (208 ms–213 ms, n=5) | 560 ms | 275 MB | 2,854 | 1 |  |
| oas-stripe_com.yaml fast-lint | oas-stripe_com.yaml | 441 ms (439 ms–442 ms, n=5) | 670 ms | 225 MB | 830 | 0 |  |
| oas-stripe_com.yaml spectral | oas-stripe_com.yaml | 2.94 s (2.92 s–3.03 s, n=5) | 3.27 s | 335 MB | 830 | 0 |  |
| oas-stripe_com.yaml speclint-poc | oas-stripe_com.yaml | 446 ms (446 ms–452 ms, n=5) | 760 ms | 278 MB | 830 | 0 |  |
| oas-stripe_com.yaml fast-lint recommended | oas-stripe_com.yaml | 437 ms (437 ms–445 ms, n=5) | 670 ms | 224 MB | 452 | 0 |  |
| oas-stripe_com.yaml spectral recommended | oas-stripe_com.yaml | 2.87 s (2.85 s–2.94 s, n=5) | 3.19 s | 333 MB | 452 | 0 |  |
| oas-stripe_com.yaml redocly | oas-stripe_com.yaml | 318 ms (311 ms–326 ms, n=5) | 530 ms | 230 MB | 1,534 | 1 |  |
| oas-stripe_com.yaml vacuum same rules | oas-stripe_com.yaml | 468 ms (464 ms–470 ms, n=5) | 1.07 s | 574 MB | 1,300 | 1 |  |
| oas-stripe_com.yaml vacuum | oas-stripe_com.yaml | 530 ms (522 ms–541 ms, n=5) | 1.21 s | 654 MB | 14,615 | 1 |  |
| oas-github_com_api_github_com.json fast-lint | oas-github_com_api_github_com.json | 858 ms (850 ms–861 ms, n=5) | 1.22 s | 236 MB | 687 | 1 |  |
| oas-github_com_api_github_com.json spectral | oas-github_com_api_github_com.json | 11.39 s (11.37 s–11.40 s, n=5) | 13.97 s | 1984 MB | 687 | 1 |  |
| oas-github_com_api_github_com.json speclint-poc | oas-github_com_api_github_com.json | 619 ms (612 ms–625 ms, n=5) | 1.03 s | 311 MB | 687 | 0 |  |
| oas-github_com_api_github_com.json fast-lint recommended | oas-github_com_api_github_com.json | 852 ms (849 ms–859 ms, n=5) | 1.23 s | 235 MB | 634 | 1 |  |
| oas-github_com_api_github_com.json spectral recommended | oas-github_com_api_github_com.json | 11.43 s (11.34 s–11.81 s, n=5) | 14.03 s | 1985 MB | 634 | 1 |  |
| oas-github_com_api_github_com.json redocly | oas-github_com_api_github_com.json | 961 ms (951 ms–997 ms, n=5) | 1.45 s | 522 MB | 2,335 | 1 |  |
| oas-github_com_api_github_com.json vacuum same rules | oas-github_com_api_github_com.json | 1.54 s (1.52 s–1.57 s, n=5) | 3.69 s | 1831 MB | 573 | 0 |  |
| oas-github_com_api_github_com.json vacuum | oas-github_com_api_github_com.json | 1.70 s (1.68 s–1.71 s, n=5) | 4.02 s | 2016 MB | 33,224 | 1 |  |

## corpus (2026-12-03; n = measured runs, after one unmeasured warm-up run)

| case | input | wall, median (min–max) | CPU, median | max RSS, median | results | exit | failures |
|---|---|---|---|---|---|---|---|
| fast-lint w1 --no-cache | corpus (81) | 3.50 s (3.40 s–3.72 s, n=5) | 4.97 s | 493 MB | 13,553 | 1 |  |
| fast-lint auto --no-cache | corpus (81) | 1.28 s (1.26 s–1.31 s, n=5) | 9.67 s | 1419 MB | 13,553 | 1 |  |
| fast-lint w1 warm | corpus (81) | 149 ms (147 ms–177 ms, n=5) | 170 ms | 204 MB | 13,553 | 1 |  |
| fast-lint auto warm | corpus (81) | 152 ms (146 ms–178 ms, n=5) | 170 ms | 208 MB | 13,553 | 1 |  |
| spectral | corpus (81) | 34.97 s (34.48 s–35.67 s, n=5) | 42.23 s | 3162 MB | 13,565 | 1 |  |
| speclint-poc | corpus (81), one process per document | 21.86 s (21.55 s–22.64 s, n=5) | 32.90 s | 312 MB | 13,549 | 0 |  |
| fast-lint OpenAPI w1 --no-cache | OpenAPI subset (62) | 3.58 s (3.40 s–3.64 s, n=5) | 5.10 s | 500 MB | 13,393 | 1 |  |
| spectral OpenAPI | OpenAPI subset (62) | 34.21 s (33.31 s–34.97 s, n=5) | 42.26 s | 3257 MB | 13,407 | 1 |  |
| vacuum same rules OpenAPI | OpenAPI subset (62) | 17.59 s (17.31 s–17.71 s, n=5) | 54.04 s | 2304 MB | 13,025 / 13,024 / 13,023 | 2 | /Users/damiryusipov/devProjects/jsProjects/github/fast-lint-bench/node_modules/.bin/vacuum lint -r … exit 2 : /Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/corpus/cache/oas-pandascore_co.yaml: rule oas3-valid-schema-example timed out after 5s; increase --timeout to allow more time / |
| fast-lint recommended w1 --no-cache | corpus (81) | 3.58 s (3.37 s–3.65 s, n=5) | 4.99 s | 608 MB | 8,983 | 1 |  |
| fast-lint recommended auto --no-cache | corpus (81) | 1.30 s (1.25 s–1.36 s, n=5) | 9.77 s | 1459 MB | 8,983 | 1 |  |
| spectral recommended | corpus (81) | 34.71 s (34.00 s–36.01 s, n=5) | 41.75 s | 3176 MB | 8,995 | 1 |  |
| vacuum recommended | corpus without AsyncAPI 2.x (72) | 17.55 s (17.37 s–17.76 s, n=5) | 54.12 s | 3154 MB | 154,597 / 154,596 / 154,595 | 2 | /Users/damiryusipov/devProjects/jsProjects/github/fast-lint-bench/node_modules/.bin/vacuum lint --format … exit 2 : /Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/corpus/cache/oas-pandascore_co.yaml: rule oas3-valid-schema-example timed out after 5s; increase --timeout to allow more  |
| redocly recommended | corpus (81) | 4.16 s (4.07 s–4.25 s, n=5) | 5.44 s | 809 MB | 15,755 | 1 |  |

## stripe-split (2026-12-03; n = measured runs, after one unmeasured warm-up run)

| case | input | wall, median (min–max) | CPU, median | max RSS, median | results | exit | failures |
|---|---|---|---|---|---|---|---|
| fast-lint | Stripe split (747 files) | 474 ms (464 ms–485 ms, n=5) | 820 ms | 233 MB | 830 | 0 |  |
| spectral | Stripe split (747 files) | 1872.40 s (1872.40 s–1872.40 s, n=1) | 1689.51 s | 611 MB | ? | -1 | /Users/damiryusipov/devProjects/jsProjects/github/fast-lint-bench/node_modules/.bin/spectral lint -r … exit -1 SIGTERM: time: command terminated abnormally      1872.40 real      1675.06 user        14.45 sys            640794624  maximum resident set size                    0  average shared memory |
| speclint-poc | Stripe split (747 files) | 36.24 s (36.24 s–36.24 s, n=1) | 70.16 s | 8529 MB | ? | -1 | node --max-old-space-size=8192 /Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/poc/p8-one.ts … exit -1 SIGABRT:  <--- Last few GCs --->  [93527:0xb7f40c000]    35652 ms: Mark-Compact 7971.8 (8254.7) -> 7971.8 (8254.7) MB, pooled: 0.0 MB, 581.40 / 0.00 ms (average mu = 0.284, current m |
| vacuum same rules | Stripe split (747 files) | 5.47 s (5.47 s–5.67 s, n=5) | 6.65 s | 519 MB | ? | 2 | /Users/damiryusipov/devProjects/jsProjects/github/fast-lint-bench/node_modules/.bin/vacuum lint -r … exit 2 : Unable to process spec "/Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/corpus/cache/multi/oas-stripe_com/openapi.yaml": rule openapi-tags timed out after 5s; increase --timeo |
| vacuum recommended | Stripe split (747 files) | 1.55 s (1.16 s–2.41 s, n=5) | 3.27 s | 613 MB | 10,505 / 10,506 / 10,507 / 10,508 | 1 |  |
| redocly recommended | Stripe split (747 files) | 336 ms (320 ms–350 ms, n=5) | 580 ms | 241 MB | 1,534 | 1 |  |

## proto (2026-12-03; n = measured runs, after one unmeasured warm-up run)

| case | input | wall, median (min–max) | CPU, median | max RSS, median | results | exit | failures |
|---|---|---|---|---|---|---|---|
| fast-lint modules | buf lint testdata (63 modules), one process per module | 5.81 s (5.73 s–6.12 s, n=5) | 5.94 s | 114 MB | 718 | 1, 0 |  |
| fast-lint modules one process | buf lint testdata (63 modules), one process | 289 ms (285 ms–291 ms, n=5) | 440 ms | 138 MB | 718 | 1 |  |
| buf modules | buf lint testdata (63 modules), one process per module | 4.28 s (4.14 s–4.44 s, n=5) | 3.89 s | 98 MB | 896 | 100, 0 |  |
| protolint modules | buf lint testdata (63 modules), one process per module | 956 ms (950 ms–1.04 s, n=5) | 970 ms | 30 MB | 2,323 | 1, 0 |  |
| fast-lint googleapis | googleapis (7,466 files) | 9.93 s (9.67 s–10.42 s, n=5) | 12.27 s | 2479 MB | 89,707 | 1 |  |
| buf googleapis | googleapis (7,466 files) | 4.36 s (4.26 s–4.48 s, n=5) | 17.55 s | 4637 MB | 89,529 | 100 |  |
| fast-lint googleapis-nocompute | googleapis without compute.proto v1, v1beta (7,464 files) | 9.24 s (8.89 s–9.57 s, n=5) | 11.44 s | 2121 MB | 77,234 | 1 |  |
| buf googleapis-nocompute | googleapis without compute.proto v1, v1beta (7,464 files) | 3.81 s (3.68 s–3.99 s, n=5) | 15.89 s | 4235 MB | 77,060 | 100 |  |
| protolint googleapis-nocompute | googleapis without compute.proto v1, v1beta (7,464 files) | 34.12 s (34.00 s–34.24 s, n=5) | 99.93 s | 954 MB | 93,826 | 1 |  |
