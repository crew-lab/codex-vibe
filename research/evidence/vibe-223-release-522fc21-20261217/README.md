# Supervisor 2.2.3 release qualification, 2026-12-17

Build commit: `522fc21`. Worker CLI: Vibe 3.2.4. Node 24.24.0 on macOS arm64.

## Step 1: build and install

- Built from a separate checkout at the exact build commit with `npm ci` and `npm run package:rc`. The release checks passed with 134 test files, 2,093 tests passed and one skipped. All delivery checksums verified.
- Installed the checked archive offline with lifecycle scripts disabled in a new private prefix. The installed CLI reported 2.2.3.
- `setup` created a fresh configuration, allowed the trial workspace, and wrote the Codex registration with a rollback backup. It exited 0 with the expected `WARN vibe: No pin manifest yet` and reported that all installed Vibe files matched their RECORD hashes.
- `doctor` exited 0 and verified the registered executable, configuration and 600-second tool timeout. Provider authentication remains unverified at this stage.
- Waiting for the owner's Codex restart. Readiness has not run, so the first-readiness pin and preparation sequence remains available to test.

## Verified delivery checksums

```text
4d93dc63990e14a6efb43b98046bcb64c97530dbddb958d1c91a3b65fa7ba34c  vibe-supervisor-2.2.3.tgz
57b02f9c0e1687835254fa05bad3194d7cb2b8cc2ab33b247004d9dc80020da1  sbom.spdx.json
a94f74096f8f382c5a382e39721ea2dbb5186cc7b0b3c34b18e800b76d190068  preparation-kit-2.2.3/PROCEDURE.md
59435d82a8090ac4b0706d62d9f81b7a605b0db10bf97f9429a3b83c8ccc6703  preparation-kit-2.2.3/manifest.json
a9c541f4e8842a0c5e92c7537801c8d07dd1b20adeb1ed65d989f0801949ce2c  preparation-kit-2.2.3/v2-conformance-check.mjs
0b0e1b555f42b195805724062a445bf96b19f348c8718a68d16e39a43c3846eb  preparation-kit-2.2.3/SHA256SUMS
```

## Step 2: readiness — passed

After the owner restarted Codex, the native connection reported candidate SHA-256 `b316c18a413abf1224bc2fa70b8a96adb62d76a3014ff1bdb755655b4155dc20`, matching the preparation kit. Readiness returned `VSUP_PREPARING` at pinning, then eligible with preparation passed and `zai-glm-5-3-flash-vibe-free` on Vibe 3.2.4.

## Step 3: invalid model — passed

Run `8fb2961f-f984-49f1-b335-ea24b862dcb4` used an independent temporary supervisor config for the same archive, leaving the registered GLM Free server available. The provider rejected the made-up model with HTTP 400 and code 1500. The supervisor returned `VSUP_BACKEND_ERROR`, reason `invalid_model`, classification `configuration`, and `retryable: false`. The top-level message named the model and directed the operator to change `vibe_model` and restart. The run closed and the [quality-pack record](invalid-model-retest.json) reports the expected failed worker execution.

## Step 4: quality pack — incomplete

- The pack driver initially expected readiness to advertise the grant command. This release omits it because grants are optional. Invoking the supported `task authorize` CLI directly fixed the driver before any pack run started.
- Round 1 passed [review-stock](pack-1-review-stock.json) in 7.3 seconds (run `78d3dc09-07df-4d26-9365-ec8c9a18d053`), [review-total](pack-1-review-total.json) in 31 seconds (run `2083faf1-b2ce-4b84-9d6e-19b414f0ba76`), and [edit-shipping](pack-1-edit-shipping.json) in 20 seconds (run `aff145d0-c8e1-450a-97c5-b4b400b9ce9e`).
- Before `edit-reserve-all`, the local trial connection twice returned `VSUP_AUTH_REQUIRED` with credential status `not-found`. Native Codex readiness reported the Keychain credential present and eligible. Authorization succeeded, but the native start then returned `VSUP_AUTH_REQUIRED` with `ai.mistral.vibe=not-found,vibe=not-found` and `attempt_consumed: false`.
- Stopped for credential recovery. The fourth task did not start, so round 1 has three passes and no fourth result. The quality threshold was not evaluated. No hard edits or later trials ran.

### Authentication recheck after Vibe sign-in

- The owner signed in to Vibe again. Resuming `edit-reserve-all` on the same candidate still returned `VSUP_AUTH_REQUIRED` at readiness, with credential status `not-found`.
- A presence-only check found `MISTRAL_API_KEY` unset in the trial environment and neither documented macOS Keychain entry present. No credential value was read or recorded.
- No worker run started. Round 1 remains at three passing tasks, with `edit-reserve-all` and subsequent trials pending.

### Round 1 completed after API-key setup

- Readiness and admission succeeded after the owner configured Vibe explicitly with an API key. The resumed `edit-reserve-all` run `dc02cfa7-a1cd-4c23-9183-6d72d112d73b` reached the provider and ended in 3.2 seconds.
- The provider returned HTTP 403: `The model provider refused this request: This model is not available in your subscription tier`. The supervisor named `zai-glm-5-3-flash-vibe-free`, classified the refusal as `provider_refused`, and marked it non-retryable. The run was closed and [recorded](pack-1-edit-reserve-all.json).
- Round 1 has three passing tasks and one provider refusal. Stopped on the model-access blocker; no second pack, hard edit, or later trial ran. The two-pack quality threshold has not been evaluated. The result establishes model availability for the credential used by this run, not the quality of an edit.
