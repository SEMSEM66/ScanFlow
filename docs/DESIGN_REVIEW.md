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

### Settings Decomposition, Search Filters & Document Find/Undo (`app/(tabs)/(settings)/index.tsx`, `app/search.tsx`, `app/document/[id].tsx`)
- **Finding:** `settings/index.tsx` had grown to 1,237 lines, lacked a storage breakdown / last-backup indicator, and `document/[id].tsx` had no in-document Find bar or per-page Undo/Redo controls.
- **Mode:** both
- **Proposal:** Decomposed Settings into 4 semantic-token `SettingsSection*` components (`1,237 -> 481` lines) with `>= 44 pt` OCR language chips and storage breakdown; added compact Find bar + translucent yellow `OcrBox` highlights + `>= 44x44` Undo/Redo buttons in `document/[id].tsx`, and filter chips + clearable recent searches in `app/search.tsx`.
- **Status:** done (`swarm/r2-settings-backup-ux @ 2bf8c88` & `swarm/r2-search-highlight @ f432993`, integrated in `e2bcf26`; on-device UI `UNVERIFIED (needs iPhone)`)

### Round 3 UI Polish: Annotations, Export Chips, Viewer Scrim, Tools & Onboarding (`4796a5e`)
- **Finding:** `SignatureAnnotationModal` stretched landscape/ID-card pages into `260x368`, hid black redaction boxes on dark scans, and had `< 44 pt` `colorDot`/`toolChip` targets; `ExportModal` 4-segment mail `SegmentedControl` clipped on 320–375 pt; `document/[id].tsx` `findBar` said `"Keine Treffer"` when OCR was pending/unavailable; `tools/index.tsx` lacked `36x36` tinted icon tiles; Backup buttons in `SettingsSectionBackup` crowded narrow widths.
- **Mode:** both
- **Proposal:** Split `SignatureAnnotationModal` (`1,134 -> 463` lines) with dynamic natural aspect ratio, `rgba(255,255,255,0.35)` unselected redaction hairline border, and `>= 44 pt` targets (`colorRow` `gap: 12`); converted `ExportModal` mail presets to wrapping `Chip`s; updated `document/[id].tsx` (`0.68` dark scrim, `#FFFFFF` spinner, honest Expo Go/pending `findBar`, centered `quickActionRow`, 1-tap blank/sideways banner); stacked Backup buttons and added `36x36` tinted icon tiles + `CARD_PADDING = 16` in `tools/index.tsx`.
- **Status:** done (`swarm/r3-annotations-export`, `swarm/r3-imaging-viewer`, `swarm/r3-onboarding-settings`, integrated in `4796a5e`; on-device UI `UNVERIFIED (needs iPhone)`)

### Round 4 Contrast, VoiceOver & Power-UI Polish (`dd2440c`)
- **Finding:** Text on `colors.primarySubdued` needed a dedicated WCAG AA token (`primaryText`), Dark `dangerText` needed `#FF5247` on `surfaceSubdued`, `crop.tsx` `bottomBar` clipped on 320 pt without wrapping, `scan.tsx` & `AnnotationCanvas` lacked full VoiceOver labels/actions, and `LibraryScreen` / `PageEditorModal` lacked smart-view chips and multi-step reorder/batch actions.
- **Mode:** both
- **Proposal:** Added semantic `primaryText` (`#0066FF` Light / `#5EA1FF` Dark) and tuned Dark `dangerText` (`#FF5247`) verified in `__tests__/contrast.test.ts`; updated `crop.tsx` (`minHeight: 44` wrapping `bottomBar` + corner labels), `scan.tsx` (VoiceOver shutter/gallery/stack + capture announcements), `AnnotationCanvas` (accessible boxes + `delete` rotor action), 450 ms debounced `findBar` announcements, `LibraryScreen` smart-view chips (`Ohne Ordner`, `Ohne Tags`, `Letzte 30 Tage`), and `PageEditorModal` wrapping batch rotate/filter bar + `"Verschieben nach…"` / `"Duplizieren"`.
- **Status:** done (`swarm/r4-ui-a11y-contrast @ 1abcedb` & `swarm/r4-power-ui @ f8601e2`, integrated in `dd2440c`; on-device UI `UNVERIFIED (needs iPhone)`)