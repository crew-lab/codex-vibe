# Native Codex CLI trial on Vibe 3.1.5

Both disposable projects loaded the same patched supervisor 2.2.2 candidate, `fd829827139b6e12306b39c9ec4b1d767c5819104bda53799cc49c1d3c33f0e8`, with Vibe 3.1.5 and `mistral-medium-3.5`. Doctor passed the Codex registration, Node, CLI and config checks and confirmed the 600-second tool timeout in both projects.

| Skill and agent revision | Task | Result | Run ID |
| --- | --- | --- | --- |
| `719e21c` | [review-stock](719e21c/review-stock.json) | 4/4 | `8f6b4de2-5f5b-4dea-a6b0-3aaf99544320` |
| `719e21c` | [edit-shipping](719e21c/edit-shipping.json) | Contract passed, 14/14 tests | `008631e5-cc07-4faf-9c23-7ca067f76372` |
| `3c95a61` | [review-stock](3c95a61/review-stock.json) | 4/4 | `f642ffb8-3f70-40b9-8cd0-63a00e1927a6` |
| `3c95a61` | [edit-shipping](3c95a61/edit-shipping.json) | Contract passed, 14/14 tests | `f3501f73-3d2c-47ba-a528-422b73d1c642` |

All four runs ended with `end_turn` and closed. Review readiness worked with the noninteractive approval policy set to `never`, but Codex blocked the review start before dispatch because that tool requires approval. The successful runs used Codex automatic approval review. Both reviews read exactly the three named files. Both edits were accepted and their changed worktrees were retained.

The baseline coordinator read the checked-out skill and agent definition and called native MCP directly. In the release project the named reviewer was spawned and called native MCP. An earlier ephemeral session could not spawn the reviewer because there was no stored parent rollout. It made no hosted call. A stored session resolved that blocker. The initial baseline established native tool calls with the baseline instructions. The November 30 follow-up spawned the baseline reviewer in a stored session for each task:

| Task | Result | Run ID |
| --- | --- | --- |
| [review-stock](719e21c-named/review-stock.json) | 4/4, three approved reads | `da68ccdb-a9d6-4687-b69e-28974b8312f5` |
| [edit-shipping](719e21c-named/edit-shipping.json) | Contract passed, 14/14 tests, seven approved tool calls | `2debb9d2-257e-4862-952b-fb9436d60e38` |

Both ended with `end_turn` and closed. The edit was accepted. Interactive desktop prompts remain unverified.
