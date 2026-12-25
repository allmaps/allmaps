## Validation before completion

- Check formatting, lint, types and relevant tests for every change. Run the
  affected workspaces’ applicable `lint`, `types`, `check` and `test` scripts.
  Include `check` for Svelte and Astro workspaces that provide it.
- Regenerate and include affected documentation when public APIs change.
- Fix failures introduced by the change. Report unrelated failures separately.
  Never weaken checks or suppress errors simply to pass validation.
- Before a PR, run relevant scoped tests. Reuse passing results while their
  inputs are unchanged. Leave full monorepo validation to CI unless requested.
- Respect restrictions on Vite builds and dev servers. Report any checks
  skipped because of these restrictions.
- Summarize what passed, failed or was skipped and why in the final response.

# UI SDK

Before using UI SDK, follow the `ui-sdk` skill if installed and read
`node_modules/@ui-sdk/svelte/docs/llms.txt` from the workspace that uses it
(currently `packages/ui`). When building a new component, also search
`node_modules/@ui-sdk/svelte/docs/core.md` by heading and read `rendering.md`
in the same directory.
