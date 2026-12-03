### Merge queue (`rebase --strategy rebase`)

| Ticket | Tag | Written by | Queue cycles | RV-009 | Rebases | Conflicts | Resolutions | Needed a person | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T1 | `SHOP-101` | hand-edited migration + fix | 1 | 0 | 0 | 0 | 0 | no | Non-breaking: 0 endpoints added, 0 removed, 5 changed (0 deprecated). |
| T2 | `SHOP-102` | tree edit (new files) + capture | 1 | 0 | 0 | 0 | 0 | no | Non-breaking: 1 endpoint added, 0 removed, 0 changed (0 deprecated). |
| T3 | `SHOP-103` | tree edit + capture | 2 | 1 | 1 | 0 | 0 | no | Non-breaking: 0 endpoints added, 0 removed, 4 changed (0 deprecated). |
| T4 | `SHOP-104` | tree edit + capture --rename | 3 | 2 | 2 | 1 | 1 | yes (1) | No API change. |
| T5 | `SHOP-105` | hand-edited migration (new: true, from: after RV-006) | 4 | 3 | 3 | 0 | 0 | no | Non-breaking: 1 endpoint added, 0 removed, 1 changed (1 deprecated). |
