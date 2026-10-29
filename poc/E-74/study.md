# E-74 study kit: reviewers on migrations vs tree diffs

This kit runs the manual reviewer study of E-74 (Migrations design §13): reviewers judge the same MRs from a migration plus its generated preview, and from the tree diff of the same change. `npx vitest run poc/E-74` generates `poc/E-74/kit/`:

| Path | Content |
| --- | --- |
| `kit/mrs/MR-x-migration.yaml` | The migration the MR adds (`migrations/pending/…`), as the author wrote it |
| `kit/mrs/MR-x-preview.md` | The change report CI posts for it (track G `renderMarkdown`): endpoints with classification and causing change IDs, model diff, change list with reach |
| `kit/mrs/MR-x-tree-entity.diff` | The same change as a tree-edit MR: unified diff of the entity tree (EMD §13 flow) |
| `kit/answer-key.md`, `kit/answer-key.json` | Per MR the affected endpoints, status, classification and what changes (for the study lead only) |

The MRs are the six bench tasks of E-52 TC-03 (`poc/bench/tasks.ts`, labels MR-A to MR-F); both views describe exactly the same API change (E-73 TC-01 to TC-07 check that the migration and the tree edit give equal resolved endpoints).

Note for the study lead: the generated previews currently list, for some MRs, endpoints as "changed / annotation" with no change (only the derived revision stamp reaches them; see the E-74 notes in `poc/results/E-74.json`). They are not in the answer key. Decide before the study whether to run it with the previews as generated (measuring the effect of that noise) or after track G removes it, and record the choice.

## Question

For every MR: **"Which endpoints does this change affect, and how? Is it breaking for clients?"**

## Participants and assignment

3 to 5 reviewers; the same people may take part in E-52 TC-03 only if at least a week lies between the sessions (the MRs are the same). Each reviewer sees every MR once, alternating views, counterbalanced:

| Reviewer | MR-A | MR-B | MR-C | MR-D | MR-E | MR-F |
| --- | --- | --- | --- | --- | --- | --- |
| R1 | migration | tree | migration | tree | migration | tree |
| R2 | tree | migration | tree | migration | tree | migration |
| R3 | migration | tree | migration | tree | migration | tree |
| R4 | tree | migration | tree | migration | tree | migration |
| R5 | migration | tree | migration | tree | migration | tree |

R3 and R4 take the MRs in reverse order. "migration" means the migration file and the preview together, as the MR shows them; "tree" means the diff only (reviewers may run `aspec review` on a checkout if they would in real work: record it).

## Procedure

1. Hand out one MR at a time; start the clock when it is opened, stop it when the answer is handed in.
2. The reviewer lists the affected endpoints (method and path), how each changes, and breaking or not.
3. After all six MRs, ask: which view was easier to judge, and why (free text), and how much they trusted the preview's endpoint list (1 to 5).

## Scoring sheet (one row per reviewer and MR)

| Reviewer | MR | View (migration / tree) | Used aspec review (y/n) | Minutes | Endpoints in key | Endpoints named | Correct | Missed | Extra | "How" correct | Breaking correct |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
|  |  |  |  |  |  |  |  |  |  |  |  |

Definitions as in E-52: correct, missed, extra against the answer key; "how" correct per key endpoint; breaking correct when the reviewer's judgement matches the key's class (`breaking` vs anything else).

## Results to record

| Test case | Measure |
| --- | --- |
| TC-E74-01 | Recall, precision, "how" accuracy and breaking accuracy from migration plus preview |
| TC-E74-02 | The same from tree diffs |
| TC-E74-03 | Median and total minutes per MR, per view |
| TC-E74-04 | Kill criterion |

## Kill criterion

**Reviewers do measurably worse with migrations than with tree edits** (Migrations design §13). Agree the threshold before the study (proposal: recall or "how" accuracy lower by more than 10 percentage points, or median time higher by more than 50 %, for the migration view). Record `KILL-CRITERION: met` or `not met` with the numbers in the E-74 notes.

What to watch: MR-C (seven operations, three of which only keep the new field out of other views) tests whether the operation list or the preview's endpoint table carries the answer; MR-D (a JSON Patch) tests whether a low-level change is as readable as the tree diff; MR-B and MR-E (one operation reaching six and three endpoints) test whether reviewers rely on the preview's reach.
