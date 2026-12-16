# Plain Vibe GLM Free probe, 2026-12-16

Handoff revision: `1ee7a52`. This was a standalone provider probe before installing the 2.2.3 candidate.

- Vibe CLI: 3.2.3.
- Route: plain Vibe, one headless prompt in a temporary working directory and `VIBE_HOME`. Authentication used `MISTRAL_API_KEY` supplied from macOS Keychain.
- Configuration: model catalog disabled, active alias and model name `zai-glm-5-3-flash-vibe-free`, with provider `mistral`.
- Provider probe: passed. Vibe exited 0 with outcome `finished` and returned the requested `GLM_PROBE_OK` marker. Its effective configuration named the requested active alias and showed thinking `off`.
- The export showed input and output prices of 0. Available thinking levels and the context window were not captured. The configured alias was observed, but a separate provider-reported model identifier was not captured.
- Temporary-directory cleanup: the first removal failed with permission errors on Vibe's bundled plugin files. Restoring owner write permission in the temporary directory allowed removal, and the directory was confirmed absent.
- The trial sequence stopped at this cleanup failure. No supervisor candidate was installed and no supervised trials ran.

This probe has no supervisor run export, so the quality-pack recorder does not apply.
