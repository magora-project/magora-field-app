---
schema_version: 1
meta:
  client: "magora-portal"
  lane: "Field notes, live: the place is the hero, one verb per screen, three depths (Notice/Understand/Steward), spectrogram motif"
  source: moodboard
color:
  primary:    { light: "#494E3A", dark: "#9CC4A6" }
  secondary:  { light: "#2E3226", dark: "#2E3226" }
  background: { light: "#F3EFE4", dark: "#14160F" }
  surface:    { light: "#FFFDF7", dark: "#1D2017" }
  text:       { light: "#111111", dark: "#E9E6D6" }
  accent:     { light: "#E0502A", dark: "#F07A52" }
  muted:      { light: "#D1D1A7", dark: "#262A1F" }
  brand:      { light: "#3F7350", dark: "#9CC4A6" }
  link:       { light: "#24503A", dark: "#9CC4A6" }
  live:       { light: "#3F7350", dark: "#9CC4A6" }
  door_button: { light: "#000000", dark: "#000000" }
  caliche:    { light: "#D9CFB6", dark: "#D9CFB6" }
  error:      { light: "#C0392B", dark: "#FB7A6A" }
  poster_sand:  { light: "#D1D1A7", dark: "#D1D1A7" }
  poster_olive: { light: "#494E3A", dark: "#494E3A" }
  poster_black: { light: "#000000", dark: "#000000" }
  poster_sage:  { light: "#838F63", dark: "#838F63" }
  poster_wine:  { light: "#4E1623", dark: "#4E1623" }
typography:
  font_display: { family: "Prodiga", source: custom }
  font_sans:    { family: "Epilogue", source: google }
  font_mono:    { family: "DM Mono", source: google }
  type_scale:   { base_px: 16, ratio: 1.25 }
variance:
  design_variance: 6
  motion_intensity: 4
---

# DESIGN.md — magora-portal

Distilled from `moodboard.md` (Phase 4 sign-off: David, 2026-11-06). **v4 tokens (2026-11-21)** follow the
v3 brand mockups (https://claude.ai/artifact/3DETVQXnHNokvDXitVDrqj, Brand section), which take Noah's
lockup and the org site's type and palette (`~/Desktop/Magora-Brand-One-Pager.pdf`). The v3 contract is
kept as `DESIGN.v3.md`. Contrast figures are WCAG 2.x, computed 2026-11-21.

## Rationale

**v4 brand (David, 2026-11-20 and 2026-11-21).** The app takes the org site's desert palette and Noah's
mandala lockup. This retires both the portal's teal and the v3 warm card greens. **It is a portal rebrand
and ships only through its own Specced change.**

Decisions on record:
- Cream `#F3EFE4` is the reading ground, with sand as a tint. Confirmed against the site 2026-11-21.
- App icon: **A, the green mandala on cream** (2026-11-21).
- Prodiga licence: confirmed (2026-11-21).

- **background = cream `#F3EFE4`**: the light lockup's wordmark colour. Ink on it is 16.44:1 and ink-2 `#55594A` is 6.27:1. Dark: `#14160F`, with text `#E9E6D6` at 14.55:1.
- **muted = site sand `#D1D1A7`**: section and chip tint, never the reading ground. Ink on it is 12.04:1. Dark: `#262A1F` (text 11.69:1).
- **surface**: light `#FFFDF7`; dark `#1D2017` (text 13.18:1).
- **primary = site olive `#494E3A`**: buttons in rooms. Cream text on it is 7.51:1, and its edge against cream is 7.51:1. Dark: pale green `#9CC4A6` with ink `#111111` text (9.77:1).
- **secondary = chrome `#2E3226`** (olive-black): tab bar and portal nav. Tab labels on it use `#C9CBA6` (7.86:1). It is the same in both themes, because the chrome is already dark (text on it 10.47:1).
- **brand = logo green `#3F7350`**: the mark, pins and icons. White text on it is 5.56:1; on cream it is 4.84:1. Dark: `#9CC4A6`.
- **live** (custom role) = logo green `#3F7350` on light grounds, pale green `#9CC4A6` on dark (6.79:1 on chrome, 9.43:1 on the dark background). It covers live, selected, the recording ring and the loud end of the spectrogram.
- **link** (custom role) = deep logo green `#24503A`, 8.00:1 on cream; dark `#9CC4A6`.
- **door_button** (custom role) = black `#000000` with sand text (13.39:1): the primary button on a door (poster) screen. On a black poster ground it inverts to sand with black text. Door buttons carry no green.
- **accent = vermilion `#E0502A`** (kept, approved 2026-11-06): the "now" dot only. It is a graphic, never text: 3.42:1 on cream passes the 3:1 non-text rule and fails 4.5:1 for text. Dark `#F07A52` (6.61:1).
- **error = PRD alert**, unchanged: 4.73:1 on cream; dark 7.03:1.
- **caliche** (custom role): map land, unchanged from v3. The v3 brand pass did not touch the map. dark = light, pending a dark map pass.
- **poster_*** (custom roles): the poster layer is kept and moved onto the site palette. The roles were renamed from v3 to match the inks: cream→**sand** `#D1D1A7`, green→**olive** `#494E3A`, black `#000000`, olive→**sage** `#838F63` (texture only, 2.20:1 on sand), brick→**wine** `#4E1623` (Listen and emphasis; cream on it 12.49:1, sand 9.15:1). They are the same in both themes because poster art is fixed.
- **Fonts:**
  - **Prodiga** (headings, always uppercase, one weight) is `source: custom`. It is self-hosted from the file on the live site (`design/fonts/prodiga-regular.ttf`). The licence is confirmed (2026-11-21), but no licence string is embedded in the file, so record where the licence lives before the portal ships it.
  - **Epilogue** (body, nav, buttons) and **DM Mono** are Google Fonts. Artifacts embed them as base64 because the CSP blocks font CDNs.
- **Documented drop (no v1 slot):** Newsreader Italic, the place's own voice, is kept from v3. It lives in the moodboard and the mockups load it.
- **Retired:**
  - Big Shoulders Display, Jost and DM Sans.
  - The v3 greens: `#3E6B2C`, `#22361A`, `#B5CF8E`, `#DCE6C8`, `#2E4F22`.
  - The v2 inks: `#F0CF8A`, `#7A7840`, `#8B3326`.
- **type_scale**: default `{16, 1.25}`; the moodboard states no scale.
- spacing, radius and motion are omitted: the moodboard commits to no system, so consumer defaults apply.

**Open before the portal rebrand ships:**
- Noah's assets are reported in but have not been located yet: the vector logo master, and the poster cards and Listen badge recoloured to the v4 inks. The mockups still use the by-eye redraw `brand/mandala.py`.
- The dark values are derived, not taken from a brand source, and are pending a real dark-mode pass.
- The 400px render is unverified.

## What this is NOT

Not a stats dashboard with a hero full of numbers. Not the streak, leaderboard and badge loop. Not a
stock "nature app" with teal gradients and a studio bird on white.

## Voice ties

- Place before person: "you are not the star but the place is the star" (SQ:62).
- Context over labels: "Merlin doesn't give you ecological context" (SQ:64). Never name Merlin on screen (VOICE §6).
- Unfolding: "it just keeps unfolding… the wormhole is deep" (SQ:84). This is where the three depths come from.
