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
