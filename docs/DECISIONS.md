# Decision Log

Every ambiguity resolved by the Decision Rule (`docs/SWARM_CHARTER.md` section 2.2) is recorded here. Newest at the bottom.

## Format
### D<n> - <title> (<date>, <author>)
- **What:** the decision.
- **Alternatives:** options considered.
- **Why:** reasoning against the Decision Rule (allowed by guardrails, most private/offline, smallest and reversible, closest to existing patterns, best for users).
- **How to undo:** exact steps.

## Log

### D1 - Retain `cross-spawn@7.0.6` in `package-lock.json` (2026-11-29, @integrator)
- **What:** When regenerating `package-lock.json` to resolve the missing `typescript@5.9.3` dependency for `npm ci` (Defect D1), keep transitive dependency `cross-spawn` at `7.0.6` rather than bumping to `7.1.1`.
- **Alternatives:**
  1. Allow `npm install` to upgrade `cross-spawn` to `7.1.1`.
  2. Add an explicit override in `package.json`.
- **Why:** `cross-spawn@7.1.1` quotes `"npx"` on Windows `cmd.exe`, corrupting `%~dp0` inside `npx.cmd` and breaking `npm run lint` (`expo lint`). Retaining `7.0.6` maintains green gates on Windows host OS while allowing clean `npm ci`.
- **How to undo:** Run `npm install cross-spawn@7.1.1 --package-lock-only` if upstream fixes Windows `%~dp0` command quoting.