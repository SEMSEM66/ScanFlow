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

### D2 - Round 1 Multi-Worker Plan & Model Allocation (2026-11-29, @coordinator)
- **What:** Partition Round 1 implementation into 7 parallel, strictly disjoint feature branches based on `swarm/integration @ 5c307d8`, assigning build workers to lightweight quota models and review/coordination to high-capability models.
- **Alternatives:**
  1. Monolithic sequential implementation on one branch.
  2. Running all workers on flagship models (rapid quota exhaustion).
- **Why:** Maximizes development velocity while respecting API quota limits; clean module boundaries eliminate Git merge collisions.
- **How to undo:** Revert any individual feature branch merge using `git revert -m 1 <sha>` on `swarm/integration`.

### D3 - Round 1 Entitlement Boundaries (2026-11-29, @coordinator)
- **What:** Classify new Round 1 features into Free and Pro tiers:
  - **Free (`FREE_FEATURES`):**
    - Non-destructive and export-burned Redaction (`'redaction'` in `src/imaging/annotations.ts`).
    - Mail-size target presets (`≤ 2 MB`, `≤ 5 MB`, `≤ 10 MB`) and page-range export in `ExportModal`.
    - Custom pre-export filename editing.
    - Expanded page formats (A5, A3, Legal).
  - **Pro (`PRO_FEATURES`):**
    - DACH Structured Invoice Field Extraction (IBAN, amounts, due dates, invoice numbers) gated under existing `ocr_search` entitlement.
- **Alternatives:**
  1. Gate Redaction and Mail-size presets behind Pro paywall.
  2. Make Invoice parsing free.
- **Why:** Privacy redaction and core export scaling are non-negotiable data privacy and usability rights under Definition of Done #3. Gating them would contradict ScanFlow's privacy promise. Conversely, structured invoice parsing is an advanced automated utility naturally attached to Pro OCR capabilities.
- **How to undo:** Move feature keys between `FREE_FEATURES` and `PRO_FEATURES` in `src/entitlements/index.ts`.