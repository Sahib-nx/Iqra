# Iqra — Project Design System (`DESIGN.md`)

> **Status:** Approved Mandatory Design Reference (Phase 0 Baseline)  
> **Direction:** **Maktabah** (Warm Archival Folio — Direction A) + **Clean Bilingual UI Typography** (Direction B)  
> **Default Urdu Reading Style:** **Nastaliq** (`Noto Nastaliq Urdu`), with user-selectable **Naskh** (`Noto Naskh Arabic`) alternative  
> **Date:** 2026-12-30

---

## 1. Authority & Precedence

This document is the **single mandatory design reference** for all Iqra phases. Precedence order:

1. `Iqra_Product_and_Engineering_Specification_v1.docx` (product, Islamic-integrity, privacy, performance rules)
2. `AGENTS.md` (engineering & workflow rules)
3. **`DESIGN.md`** (this file — visual language, tokens, typography, layout, motion, states, RTL, accessibility)
4. `.agents/skills/ui-ux-pro-max/` (reference tool only — **never** override `DESIGN.md` with generic skill output)

### Explicit Overrides of Generic UI/UX Pro Max Output
The following default suggestions from `.agents/skills/ui-ux-pro-max/` are **rejected and forbidden** in Iqra:
- Marketing patterns (`Hero + Testimonials + CTA`, carousels, sticky sales CTAs)
- Generic SaaS/amber palettes (`#D97706`, `#FFFBEB`, `#0F172A`)
- Purple gradients, neon accents, excessive glassmorphism, blur overlays, or decorative blobs
- Unnecessary stacked cards inside cards, heavy drop shadows, or template-like KPI dashboards
- Emoji characters used as UI icons (use restrained thin-stroke vector icons only)
- RPG/decorative display fonts (`Cinzel`, overly ornate script for UI controls)
- Streak counters, leaderboards, public feeds, or guilt-based religious gamification
- Web-only interaction patterns (`hover`-only affordances, `cursor-pointer` assumptions)

---

## 2. Visual Identity Principles

- **Reading is the center.** AI, voice, notes, and collaboration quietly assist the passage; they never dominate or obscure the book.
- **Editorial restraint.** Use whitespace, typography, and `1 dp` hairline rules instead of boxes, shadows, and decorative fills.
- **Timeless Islamic scholarship aesthetic.** Warm archival paper, deep cypress-emerald ink, aged brass marginalia rules, zero kitsch or clichés.
- **Truth & provenance visibly separated.** Quoted source text, verified references, AI explanations, disputed/uncertain claims, and personal reflections must look distinct at a glance without loud colors.
- **Native-feeling Android UX.** Crisp touch feedback, `>= 48 dp` tap targets, predictable Android Back behavior, safe-area awareness, and instantaneous navigation transitions (`< 300 ms` to interactive shell).

---

## 3. Color Palette & Semantic Tokens

All foreground/background pairings below were **mathematically verified** against WCAG 2.1 contrast thresholds (`>= 4.5:1` for normal text; `>= 4.87:1` achieved across all text tokens). Components **must** reference semantic tokens, never raw hex strings.

### Light Theme (Default Warm Folio)

| Token | Hex | Purpose | Verified Contrast |
| :--- | :--- | :--- | :--- |
| `bg.canvas` | `#F6F2E9` | App background, warm archival paper | — |
| `bg.surface` | `#FCF9F3` | Primary reading sheets, bars, modals | — |
| `bg.subtle` | `#ECE5D6` | Tonal chips, soft dividers, inactive inputs | — |
| `bg.elevated` | `#FFFFFF` | Focus popovers / bottom sheets (minimal use) | — |
| `border.hairline` | `#DED5C3` | Primary `1 dp` rule & section dividers | — |
| `border.strong` | `#C3B79E` | Focused inputs, outline buttons | — |
| `text.primary` | `#1E2420` | Body copy, headings, active labels | `14.15:1` on canvas / `15.04:1` on surface |
| `text.secondary` | `#4E564F` | Supporting text, subtitles, author lines | `6.79:1` on canvas |
| `text.muted` | `#5D645B` | Captions, locators, metadata, timestamps | `5.46:1` on canvas / `4.87:1` on subtle |
| `accent.primary` | `#1D5A47` | Deep cypress-emerald (primary CTA, active tab, links) | `7.21:1` on canvas / `6.81:1` on soft |
| `accent.soft` | `#E1EFEA` | Active tab indicator tint, quiet selected state | — |
| `accent.onPrimary` | `#FFFFFF` | Text/icon on `accent.primary` | `8.06:1` on primary |
| `accent.highlight` | `#7B5B22` | Aged brass (citation rules, bookmarks, verified markers) | `5.59:1` on canvas |
| `status.warning` | `#7E510E` | Unverified/disputed note, quota notice | `6.12:1` on canvas |
| `status.error` | `#9B2C2C` | Errors, failed sync, invalid key | `6.74:1` on canvas |
| `status.offline` | `#545B53` | Local-only / offline reading indicator | `6.27:1` on canvas |

### Dark Theme (Low-Glare Study Night)

| Token | Hex | Purpose | Verified Contrast |
| :--- | :--- | :--- | :--- |
| `bg.canvas` | `#121614` | App background, deep charcoal-slate | — |
| `bg.surface` | `#191F1C` | Bars, sheets, reader surface | — |
| `bg.subtle` | `#212A25` | Tonal chips, inactive pills | — |
| `bg.elevated` | `#26302B` | Focus popovers / bottom sheets | — |
| `border.hairline` | `#2F3B34` | Primary `1 dp` rules | — |
| `border.strong` | `#425249` | Focused inputs, outline buttons | — |
| `text.primary` | `#ECE7DC` | Warm ink off-white (never harsh `#FFFFFF`) | `14.80:1` on canvas / `13.58:1` on surface |
| `text.secondary` | `#C1C4BA` | Supporting text, subtitles | `10.32:1` on canvas |
| `text.muted` | `#969E95` | Captions, locators, metadata | `6.62:1` on canvas / `5.36:1` on subtle |
| `accent.primary` | `#6AB89B` | Luminous muted emerald | `7.77:1` on canvas / `5.60:1` on soft |
| `accent.soft` | `#1D352C` | Active tab indicator tint | — |
| `accent.onPrimary` | `#0F1713` | Text/icon on `accent.primary` | `7.76:1` on primary |
| `accent.highlight` | `#D1AE6E` | Muted brass marginalia / bookmark | `8.68:1` on canvas |
| `status.warning` | `#DFB262` | Unverified/disputed note, quota notice | `9.28:1` on canvas |
| `status.error` | `#E07B7B` | Errors, failed sync, invalid key | `6.33:1` on canvas |
| `status.offline` | `#8E9890` | Local-only / offline reading indicator | `6.12:1` on canvas |

### Reader Paper Option (Optional in Reader Settings)
- `reader.sepia.bg`: `#EFE6D2`
- `reader.sepia.text`: `#2B251B` (`12.23:1` contrast)

---

## 4. Typography System (Bilingual & Script-Aware)

Verified against Google Fonts metadata and `@expo-google-fonts/*` packages. **Load only the needed static weights** via `expo-font` to protect startup speed and binary size.

| Role | English / Latin | Arabic | Urdu |
| :--- | :--- | :--- | :--- |
| **UI Labels, Tabs, Buttons, Metadata** | `Source Sans 3` (`400`, `600`) | `IBM Plex Sans Arabic` (`400`, `500`, `600`) | `IBM Plex Sans Arabic` (`400`, `500`, `600`) — clean Naskh UI, never Nastaliq in tight buttons/chips |
| **Editorial Headings & Book Prose** | `Literata` (`400`, `600`, `400i`) | `Amiri` (`400`, `700`) | **`Noto Nastaliq Urdu` (`400`, `700`) default**; user-selectable **`Noto Naskh Arabic` (`400`, `700`)** alternative |
| **Qur'anic / Vocalized Quotations** | — | `Amiri Quran` (`400`) or `Scheherazade New` (`400`, `700`) for heavy diacritics | — |
| **Page Numbers / Progress / Counters** | `Source Sans 3` with `fontVariant: ['tabular-nums']` | Same or locale numerals per user setting | Same |

### Type Scale & Line-Height Rules
| Token | Size (`sp`) | Latin Line Height | Arabic (`1.25×`–`1.4×`) | Urdu Nastaliq (`1.85×`–`2.0×`) | Urdu Naskh (`1.35×`–`1.45×`) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `display` | `28` | `36` | `40` | `52` | `40` |
| `title` | `22` | `30` | `34` | `42` | `32` |
| `heading` | `17` | `24` | `28` | `34` | `26` |
| `body` (UI / cards) | `15` | `24` | `28` | `30` (prefer Naskh in tight UI) | `24` |
| `readerBody` (default, user-scalable) | `17` | `28` | `32` | `36` | `28` |
| `bodySmall` | `13` | `20` | `24` | — (use Naskh) | `22` |
| `label` | `13` | `18` | `22` | — (use Naskh) | `20` |
| `caption` | `12` | `16` | `20` | — (use Naskh) | `18` |

**Mandatory script rules:**
1. Always set explicit `writingDirection: 'rtl'` on Urdu/Arabic blocks embedded inside English paragraphs (and `'ltr'` on English citations inside Urdu/Arabic prose).
2. Zero negative or positive `letterSpacing` on Arabic or Urdu text (`letterSpacing: 0`), because letter-spacing breaks cursive glyph joining on Android.
3. Never clip Nastaliq text with fixed tight `height` or `overflow: 'hidden'` containers without extra vertical padding.
4. Provide a **Reader Typography toggle**: Urdu script (`Nastaliq` default vs. `Naskh`), font size, line spacing, and paper theme (`Canvas`, `Sepia`, `Dark`).

---

## 5. Spacing, Radii & Elevation

- **Spacing scale (4 dp grid):** `0`, `4` (`xs`), `8` (`sm`), `12` (`md`), `16` (`lg`), `20` (`xl`), `24` (`2xl`), `32` (`3xl`), `40` (`4xl`), `48` (`5xl`).
- **Radii:** `0` (`none`), `6` (`sm` — tags/badges), `10` (`md` — surfaces/buttons/inputs), `14` (`lg` — bottom sheets/reader panels), `999` (`pill` — filter chips/tab indicator).
- **Elevation:** Flat by default. Prefer `1 dp` `border.hairline` over drop shadows. Reserve subtle Android elevation solely for modal bottom sheets, floating selection toolbars, and transient snackbars.
- **Reading measure:** Cap long-form prose at `640–680 dp` (`<= 70 ch`) on tablets so lines never stretch edge-to-edge.

---

## 6. Adaptive Layout & Navigation (Phone & Tablet)

Classify layout **strictly from available window width** (`useWindowDimensions()`), never device model names. Support both portrait and landscape (`orientation: 'default'`).

| Window Class | Width Range | Primary Navigation | Layout Behavior |
| :--- | :--- | :--- | :--- |
| **`compact`** (Phone) | `< 600 dp` | Flat bottom bar (`64 dp` + safe area, top hairline, 5 items) | Single-column scroll; AI Explain & notes open in a **bottom sheet** or focused modal panel. |
| **`medium`** (Small tablet / landscape phone) | `600–839 dp` | Leading side rail (`80 dp`, trailing hairline divider) | Centered measure (`<= 680 dp`); two-column grid only for library shelves. |
| **`expanded`** (Tablet) | `>= 840 dp` | Side rail (`80 dp` compact inside Reader; `220 dp` labeled at `>= 1024 dp` on shell screens) | **Two-pane split** in Reader: Book pane (`60–65%`) + Inspector pane (`35–40%`: Explain / Notes / Room). |

**Five primary destinations** (no more than 5): `Home`, `Library`, `Rooms`, `Knowledge`, `Settings`.

---

## 7. Core Screen Blueprints

1. **Home:** Calm editorial index.
   - Single hairline-separated **Continue Reading** lead block (title, author, chapter/page locator, subtle `3 dp` cypress progress bar — no heavy card box or streak flames).
   - Compact horizontal **Recent Rooms** strip (hidden when empty rather than fake placeholders).
   - Quiet list of **Recent Saved Insights** separated by `1 dp` hairline rules.
   - Zero promotional banners or dashboard metric tiles.
2. **Library:**
   - Clean underline shelf tabs (*All · Seerah · Hadith · Stories of the Prophets · Aqeedah · Fiqh · History · Akhlaq · Physical*).
   - Toggle between **compact index rows** (ideal for large libraries, FlashList v2 ready) and **spacious cover grid** (hairline-framed covers, no drop shadows).
   - Clear **format & storage markers**: `PDF`, `EPUB`, `Physical`, plus quiet *"Local"* vs. *"Synced"* indicator.
   - Primary `+ Add Book` action offers **Import PDF/EPUB** or **Add Physical Book**.
3. **Reader:**
   - Calm, edge-to-edge paper canvas (`Canvas` / `Sepia` / `Dark`); chrome hides smoothly on scroll/tap.
   - Unobtrusive top bar: Back, chapter/title truncation, bookmark toggle (brass filled when saved), typography menu (`Aa`), optional Room indicator.
   - Quiet bottom folio: chapter · page / EPUB progress · tabular numeral locator (`p. 142 / 318`).
   - Selecting text shows a fast local toolbar (**Explain · Highlight · Note · Bookmark**) without waiting for network.
   - Contextual **AI Explain** sheet (phone) / side pane (tablet) displays the selected passage & locator at top, streaming answer below, language toggle (`English` / `Urdu` / `Arabic`), shorter/detail/example/listen controls, and **Save privately / Share to room**.
4. **Provenance Visual Grammar (Mandatory for AI & Learning Notes):**
   Use a crisp `3 dp` leading vertical rule (`borderStartWidth: 3`) + concise uppercase label so users never confuse AI output with scripture or rulings:
   - **Direct Quote / Source Passage:** `accent.highlight` (aged brass) rule + `SOURCE QUOTE`
   - **Verified Reference:** `accent.primary` (emerald) rule + `VERIFIED REF` (with source/grading metadata)
   - **AI Explanation / Context:** `border.strong` neutral rule + `AI EXPLANATION`
   - **Disputed / Unverified:** `status.warning` rule + `DISPUTED` / `UNVERIFIED`
   - **Personal Reflection / Suggested Nasiha:** subtle `bg.subtle` tint + `REFLECTION` (private/shared badge clearly shown before saving)

---

## 8. Interaction, Motion & Feedback Contract

- **Tap feedback:** Visible pressed/selected state under `100 ms` (subtle opacity `0.78–0.85` + native Android ripple on bounded controls).
- **Transitions:** `180–240 ms` calm deceleration (`cubic-bezier(0.22, 1, 0.36, 1)`); zero bouncy springs, zero decorative idle loops.
- **Navigation independence:** Tab and route switches render the cached/shell screen immediately (`< 300 ms`); never await Supabase/AI before transitioning.
- **Reduced Motion:** Respect `AccessibilityInfo.isReduceMotionEnabled()`. Replace translate/slide animations with instant opacity transitions (`<= 100 ms`) or immediate state swaps.
- **No full-screen spinners** for small actions:
  - Content loading → hairline parchment skeletons matching final layout height
  - Button actions → inline spinner inside the button (button disabled)
  - Imports/downloads → determinate progress bar + Cancel + Retry
  - Reversible local saves (bookmark/note) → optimistic instant update + unobtrusive sync label

---

## 9. Loading, Empty, Error & Offline States

- **Loading:** Flat tonal skeleton bars in `bg.subtle` (subtle contrast step, no bright pulsing shimmer).
- **Empty:** Calm, respectful single-sentence explanation + one clear primary action (no cartoon illustrations, no fake sample books pretending to be user data).
- **Error:** Clear `status.error` leading rule, plain-language reason, retained user context/passage, and explicit **Retry** (plus **Switch provider** for eligible AI errors). Never wipe reader state on error.
- **Offline:** Quiet non-blocking indicator (*"Offline — reading locally"* in `status.offline`). Reading, bookmarks, progress, and local notes continue normally; sync status transitions cleanly between *Offline · Syncing · Synced · Sync failed*.

---

## 10. Accessibility & RTL Checklist (Every Phase Gate)

- [ ] Contrast verified `>= 4.5:1` for normal text and `>= 3.0:1` for large text / icons in **both Light and Dark** modes.
- [ ] All interactive targets `>= 48 × 48 dp` with `>= 8 dp` spacing between adjacent controls.
- [ ] Every icon-only button has a clear `accessibilityLabel` and `accessibilityRole`; selected/busy/disabled states exposed via `accessibilityState`.
- [ ] Logical layout properties used everywhere (`paddingStart`/`paddingEnd`, `marginStart`/`marginEnd`, `borderStartWidth`/`borderEndWidth`) — no hardcoded left/right for directional chrome.
- [ ] Arabic and Urdu text uses proper `writingDirection`, zero `letterSpacing`, and generous line-height (`1.85×`+ for Nastaliq).
- [ ] Tested with OS **large font scale** (`1.3×–1.5×`) without overlapping or clipped controls.
- [ ] **Reduced Motion** verified.
- [ ] Verified on both **phone** (`< 600 dp`, portrait & landscape) and **tablet** (`>= 600 dp` / `>= 840 dp`).
- [ ] Zero raw hex codes, zero emoji icons, zero unapproved purple/glass/gradient artifacts in components.
