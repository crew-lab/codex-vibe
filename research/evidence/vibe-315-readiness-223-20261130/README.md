# 2.2.3 readiness on Vibe 3.1.5

Tested source commit `1c33a50` plus the local Vibe compatibility patch, on a standalone MCP connection with disposable state. Candidate SHA-256 was `dc2f99f01d55b45991db0d51fe9cfcb4f4155ea9f1a159cde663a722372d4919`.

| Trial | Observed |
| --- | --- |
| Valid pin, no receipt | `VSUP_PREPARING`, then preparation passed and workspace eligible |
| Fresh state with no pin or receipt | `VSUP_PREPARING`, then automatic pin and preparation passed |
| Pin removed with its receipt retained | Readiness stayed blocked with `VSUP_VIBE_VERSION_UNSUPPORTED` and `VSUP_INVALID_STATE`. Explicit `pin-manifest` restored eligibility on the same connection. |
| macOS Keychain presence | With `MISTRAL_API_KEY` removed from the supervisor process environment, readiness reported `present` from `keychain` and remained eligible. |

The [readiness transitions](readiness.json) include the interim preparation state while `VSUP_PREPARING` was active. All nine focused credential readiness tests passed with local loopback access, including simulated missing and restored Keychain entries in the same server. The live Keychain item was left in place, so live removal and restoration remain open. No hosted run was started on this build.
