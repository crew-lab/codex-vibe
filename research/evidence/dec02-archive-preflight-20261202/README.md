# December 2 archive preflight

- **2.2.2 (`45a0a07`).** Release verification passed 2,013 tests with one skip. Archive and kit checksums verified. The installed archive passed `prepare check --kit` on Vibe 3.1.5 with no findings. Its candidate is `31e53626ff85348b6bc0df25504e3817f55224dc5922fca1fa662a65bfa9549b`. This differs from the November candidate `fd829827139b6e12306b39c9ec4b1d767c5819104bda53799cc49c1d3c33f0e8`. The current release archive needs all four hosted pack tasks. [Checksums](2.2.2-SHA256SUMS)
- **2.2.3 (`cd44043`).** Release verification passed 2,077 tests with one skip. The installed archive, candidate `696cb0f6a68c19bfeed55d82a02fd69b85dfe73a42649199527da71bf372685a`, auto-prepared from a valid pin without a receipt and from fresh state without either. A missing pin with its receipt present stayed blocked until an explicit re-pin restored readiness on the same connection. Readiness found the existing Keychain credential with no environment key. Live Keychain removal and restoration remain open. [Checksums](2.2.3-SHA256SUMS) · [Readiness transitions](2.2.3-readiness.json)

## Vibe 3.2.0 and allowance

Both installed archives automatically re-pinned from Vibe 3.1.5 to 3.2.0, passed no-inference preparation, and reached eligible. Each refresh named five added configuration keys.

The interrupted [3.1.5 stock review](records/review-stock-315.json) completed successfully. The [3.2.0 stock review](records/review-stock-320.json) also passed 4/4 with exactly three named file reads and two model calls. The Free subscription showed €0 of €8.50 Vibe & Studio usage immediately before the 3.2.0 review and €0.05 afterward. The organization Usage page showed two requests under Vibe Code for the reported backend model. The observed charge is consistent with the Vibe & Studio allowance for this profile and path. The earlier 3.1.5 run had no visible meter change at the time checked. The Free dashboard exposed no included API meter, and pay-as-you-go remained disabled.

## 2.2.2 hosted pack on Vibe 3.2.0

| Task | Result |
| --- | --- |
| [review-stock](records/review-stock-320.json) | 4/4, `end_turn`, exactly three named reads |
| [review-total](records/review-total-320-timeout.json) | `VSUP_TIMEOUT` at 240 seconds, three named reads and four model calls |
| [edit-shipping](records/edit-shipping-320.json) | Contract passed, 14/14 tests, accepted |
| [edit-reserve-all](records/edit-reserve-all-320.json) | Contract passed, 17/17 tests, accepted |

All four runs closed. The two edit worktrees were retained with their changes. A [separate synthetic .env check](records/synthetic-env-320.json) showed one Vibe policy denial, zero supervisor-handler denials and zero executed file reads.

## Controlled review-total follow-up

The same 2.2.2 archive, Vibe 3.2.0, model alias and 240-second deadline passed 9/9 with exactly three named file reads and `end_turn` after 54.4 seconds. The earlier timeout remains part of the release evidence. [Follow-up record](records/review-total-320-followup.json)

## Hard-edit comparison

The ten sequential `edit-stock-export` runs used the same installed 2.2.2 candidate, Vibe 3.2.0, model alias `mistral-medium-3.5`, revised brief, fixture base and limits. Read-back confirmed the requested thinking value in each run. The reported model was `mistral-vibe-cli-latest`. Underlying model identity is unknown.

| Thinking | Accepted patches | Accepted and ended normally | Median seconds | Median tokens |
| --- | ---: | ---: | ---: | ---: |
| Off | 1/5 | 1/5 | 159.0 | 166,063 |
| High | 4/5 | 4/5 | 85.4 | 107,664 |

| Run | Independent tests | Stop | Seconds | Tokens | Retries |
| --- | --- | --- | ---: | ---: | ---: |
| [Off 1](records/hard-edit-off-1.json) | 16 passed, 3 failed | end_turn | 68.8 | 181,085 | 0 |
| [Off 2](records/hard-edit-off-2.json) | 22 passed | end_turn | 159.0 | 166,063 | 0 |
| [Off 3](records/hard-edit-off-3.json) | 17 passed, 3 failed | end_turn | 33.0 | 86,801 | 0 |
| [Off 4](records/hard-edit-off-4.json) | 16 passed, 3 failed | end_turn | 340.7 | 128,460 | 1 |
| [Off 5](records/hard-edit-off-5.json) | 14 passed, 2 failed | provider_error | 408.6 | 198,330 | 1 |
| [High 1](records/hard-edit-high-1.json) | 20 passed | end_turn | 85.4 | 107,664 | 0 |
| [High 2](records/hard-edit-high-2.json) | 14 passed, 2 failed | end_turn | 114.3 | 174,754 | 0 |
| [High 3](records/hard-edit-high-3.json) | 20 passed | end_turn | 321.3 | 86,120 | 0 |
| [High 4](records/hard-edit-high-4.json) | 21 passed | end_turn | 59.4 | 174,765 | 0 |
| [High 5](records/hard-edit-high-5.json) | 20 passed | end_turn | 74.0 | 87,966 | 0 |

All ten patches passed the supervisor contract. Independent rejections covered worker test execution, CSV generation and exact CLI behavior. The off-5 provider error preserved an audited patch, which still failed its independent tests. Results are descriptive for these batches. Thinking high was confined to a disposable configuration.

## Installed 2.2.3 hosted qualification

With Vibe 3.2.0, installed candidate `696cb0f6a68c19bfeed55d82a02fd69b85dfe73a42649199527da71bf372685a` passed all four standalone pack tasks with `end_turn`: [review-stock 4/4](records/223-review-stock.json), [review-total 9/9](records/223-review-total.json), [edit-shipping 14/14](records/223-edit-shipping.json) and [edit-reserve-all 17/17](records/223-edit-reserve-all.json).

The separate stored Codex CLI session used the named reviewer agent and host automatic approval review. [Native review-stock](records/223-native-review-stock.json) passed 4/4 with three approved reads. [Native edit-shipping](records/223-native-edit-shipping.json) passed 14/14 and its contract, with eleven executed tool calls and zero denials. Both ended normally and closed. The edit was accepted and its dirty worktree retained.

The desktop session still reported supervisor 2.2.1, so interactive desktop approvals were not verified on the trial archive. Live Keychain removal and restoration remain open. No account credentials were changed.
