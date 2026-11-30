# Vibe 3.1.5 trial on patched supervisor 2.2.2

The archive was built from release commit `3c95a61` plus the local Vibe compatibility patch. Candidate SHA-256 is `fd829827139b6e12306b39c9ec4b1d767c5819104bda53799cc49c1d3c33f0e8`. Release verification passed 2,013 tests with one skip across 134 files. All archive and kit checksums matched the [checksum manifest](SHA256SUMS). The installed archive passed `prepare check --kit` against Vibe 3.1.5 with no findings. The preparation report SHA-256 is `9c15b789ed4bb7a3916a602e75a1d1ebb0620dad89889d1931c2c2d016eb16d7`.

The hosted trial used `mistral-medium-3.5` on a standalone MCP connection and a disposable quality-pack fixture.

| Task | Independent check | Stop | Seconds | Model calls | Tokens |
| --- | --- | --- | ---: | ---: | ---: |
| [review-stock](records/review-stock.json) | 4/4 | `end_turn` | 44.9 | 2 | 19,593 |
| [review-total](records/review-total.json) | 9/9 | `end_turn` | 21.7 | 4 | 26,850 |
| [edit-shipping](records/edit-shipping.json) | 14/14 | `provider_error` | 255.4 | 4 | 21,396 |
| [edit-reserve-all](records/edit-reserve-all.json) | 17/17 | `end_turn` | 17.6 | 7 | 60,082 |

Each review read its three named files with no extra reads. Both edits passed their contracts and were accepted. The runs were closed and the supervisor retained the edit worktrees with their changes.

The shipping provider stopped producing output for 120 seconds, retried, and failed with `backend_error` after the writes. The supervisor completed the audit and preserved the patch. The coordinator script initially rejected the run because it required `end_turn`. A second assessment superseded that rejection after confirming the contract, patch scope and independent tests had passed. The execution record retains `provider_error`.

This trial predates the December 1 billing change. It establishes hosted quality on the tested archive and leaves billing allocation and native Codex delegation unverified.
