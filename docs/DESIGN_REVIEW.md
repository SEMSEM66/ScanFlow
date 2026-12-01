# Design Review

The `/design` mockups are a baseline, not a ceiling (`docs/SWARM_CHARTER.md` section 3). Findings are listed per screen, light and dark mode.

## Template
### <Screen>
- **Finding:** what looks or feels off
- **Mode:** light / dark / both
- **Proposal:** concrete change (use `src/theme` tokens)
- **Status:** open / done (commit)

## Findings

### Theme Tokens & Global Primitives (`src/theme/tokens.ts`, `Button`, `Chip`, `DocumentCard`)
- **Finding:** Several live text/control pairs failed WCAG 2.1 AA (`>= 4.5:1`): light `textMuted` (`#8E8E93`, 2.66–3.10:1), light `danger` (`#FF3B30`, 3.09–3.55:1), dark primary button text (`#FFFFFF` on `#2B7FFF`, 3.76:1), and hardcoded `#F5A623` Favorites chip (1.77:1).
- **Mode:** both
- **Proposal:** Preserved `#FBF9F5` warm ivory and `#0066FF` light primary identity; calibrated `textMuted` (`#636366` light >= 5.5:1, `#9496A1` dark >= 5.0:1), `danger`/`dangerText` (`#D70015` light / `#FF453A` dark), `favorite`/`favoriteText`, `onPrimary`, `overlayScrim`, and `darkColors.primary` (`#1C70E8`); replaced hardcoded hex literals across UI primitives and expanded `__tests__/contrast.test.ts` (19 tests).
- **Status:** done (`swarm/r1-design-ui @ 300a785`, integrated in `abd1af4`; `verified by tests`, visual inspection `UNVERIFIED (needs iPhone)`)

### Document Detail (`app/document/[id].tsx`, `DocumentBottomBar`) & Crop (`app/crop.tsx`)
- **Finding:** `processingOverlay` hardcoded `rgba(255,255,255,0.75)` (blinding white veil in Dark Mode), `DocumentBottomBar` clipped labels on 320–375 pt widths, `app/crop.tsx` format pills were below 44 pt height, and `quickActionRow` duplicated `"Weitere Seiten hinzufügen"`.
- **Mode:** both
- **Proposal:** Replaced processing overlay with dark-safe `rgba(0,0,0,0.45)` / `overlayScrim`, removed duplicate quick action, upgraded format pills to scrollable `minHeight: 44` (`maxFontSizeMultiplier={1.3}`), and ensured `>= 44 pt` hit targets via `minHeight` + `hitSlop`.
- **Status:** done (`swarm/r1-design-ui @ 300a785` & `swarm/r1-edge-formats @ 77985cd`, integrated in `abd1af4`)

### Library (`app/(tabs)/(library)/index.tsx`), Settings (`app/(tabs)/(settings)/index.tsx`) & Modals
- **Finding:** `settings/index.tsx` `styles.divided` lacked `borderTopColor` in Dark Mode; `TrashModal` and `PaywallModal` flashed blank states before initial load; Library `batchBar` used hardcoded `bottom: 92` ignoring `useSafeAreaInsets().bottom`; `tools/index.tsx` showed a stale "coming soon" teaser for already-shipped features; German copy had `"der PIN"` (instead of feminine `"die PIN"`), `"1 Seiten"`, and `"unwiderruflich löschen"` contradicting 30-day Trash.
- **Mode:** both
- **Proposal:** Added semantic border color, initial-open loading states, `insets.bottom`-aware `batchBar`, empty/filter-reset/error retry states (`libraryEmptyState.ts`), feminine `"die PIN"`, DIN 5008 spacing (`100 %`), typographic `…`, singular `*One` i18n keys, and accurate 30-day Trash wording.
- **Status:** done (`swarm/r1-design-ui @ 300a785`, integrated in `abd1af4`)