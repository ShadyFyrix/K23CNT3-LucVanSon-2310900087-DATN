---
name: ExamGuard AI — Academic Monograph Design System
description: Kỷ Yếu Học Thuật — Light Archival Paper & Deep Academic Claret Rail architecture for university proctoring, face KYC, and blind grading.
colors:
  primary: "#8c1d35"
  primary-deep: "#681326"
  primary-dark-mode: "#c8284b"
  rail-bg: "#2b141c"
  rail-active: "#3d1d28"
  rail-ink: "#faf7f2"
  neutral-bg: "#f7f6f2"
  surface-folio: "#ffffff"
  surface-stone: "#ece9e1"
  ink-primary: "#18181b"
  ink-secondary: "#44444a"
  ink-muted: "#6c6c75"
  hairline-rule: "#dedad0"
  hairline-strong: "#c8c2b4"
  nocturne-bg: "#111316"
  nocturne-folio: "#181c22"
  nocturne-rail: "#1a0e13"
  status-safe: "#15803d"
  status-warn: "#b45309"
  status-danger: "#b91c1c"
typography:
  display:
    fontFamily: "Be Vietnam Pro, ui-sans-serif, system-ui, -apple-system, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "Be Vietnam Pro, ui-sans-serif, system-ui, -apple-system, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 700
    lineHeight: 1.35
    letterSpacing: "-0.015em"
  title:
    fontFamily: "Be Vietnam Pro, ui-sans-serif, system-ui, -apple-system, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 700
    lineHeight: 1.4
  body:
    fontFamily: "Be Vietnam Pro, ui-sans-serif, system-ui, -apple-system, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.55
  label:
    fontFamily: "JetBrains Mono, ui-monospace, SFMono-Regular, monospace"
    fontSize: "0.6875rem"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "0.06em"
rounded:
  sm: "4px"
  md: "8px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
  xl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.surface-folio}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
  button-primary-hover:
    backgroundColor: "{colors.primary-deep}"
  button-secondary:
    backgroundColor: "{colors.surface-folio}"
    textColor: "{colors.ink-primary}"
    rounded: "{rounded.md}"
    padding: "8px 14px"
  card-folio:
    backgroundColor: "{colors.surface-folio}"
    textColor: "{colors.ink-primary}"
    rounded: "{rounded.md}"
    padding: "16px"
  input-field:
    backgroundColor: "{colors.neutral-bg}"
    textColor: "{colors.ink-primary}"
    rounded: "{rounded.md}"
    padding: "8px 12px"
  status-cell:
    backgroundColor: "{colors.surface-stone}"
    textColor: "{colors.status-safe}"
    rounded: "{rounded.pill}"
    padding: "2px 8px"
  rail-nav-active:
    backgroundColor: "{colors.rail-active}"
    textColor: "{colors.rail-ink}"
    rounded: "{rounded.md}"
    padding: "8px 12px"
---

# Design System: ExamGuard AI — Academic Monograph

## Overview

**Creative North Star: "Kỷ Yếu Học Thuật (Academic Monograph)"**

ExamGuard AI translates university examination administration, computer-lab proctoring, and blind grading into an archival editorial workspace inspired by university registrars and examination folios. By pairing warm archival paper surfaces with a committed deep Academic Claret navigation rail, the interface establishes immediate institutional authority while keeping proctoring rooms, student face verification badges, and grading ledgers calm and glare-free under fluorescent lab lighting.

A strict Light-Mode-first discipline serves active daylight exam rooms, paired with a single-click Nocturne Monograph Dark Mode that preserves accessible contrast for evening monitoring shifts. Typography relies exclusively on Be Vietnam Pro for crisp Vietnamese diacritic legibility and JetBrains Mono for aligned candidate codes, exam countdowns, and blind grading identifiers.

**Key Characteristics:**
- Light Archival Paper default paired with a committed deep Claret navigation spine and Nocturne Dark Mode parity.
- Crisp hairline rules and top-ruled folio cards replacing soft ambient shadows, glass blur, or neon gradients.
- One reversed-plate Claret primary action per viewport so proctors and candidates recognize critical controls at a glance.
- Tabular JetBrains Mono figures across timers, room counts, seat matrices, and blind grading tables.

## Colors

The palette pairs one restrained Academic Claret brand voice against warm stone neutrals so high-stakes exam states (face verification, tab switches, violations, and lockdown timers) read immediately without visual fatigue.

### Primary
- **Academic Claret** (`#8c1d35` in Light Mode / `#c8284b` in Dark Mode): Anchors the single primary CTA button per screen, top folio accent rules, active tab pills, and active focus states.
- **Claret Deep Hover** (`#681326` in Light Mode / `#a61c3a` in Dark Mode): Used exclusively on primary button hover states and active multi-room toggles, maintaining ≥4.5:1 contrast with white ink in both modes.

### Neutral
- **Deep Claret Rail** (`#2b141c` Light / `#1a0e13` Dark, active plate `#3d1d28`, text `#faf7f2`): Permanent left navigation spine across the application and left institutional folio on authentication screens.
- **Archival Paper** (`#f7f6f2` Light / `#111316` Dark): Main scroll canvas background keeping white card folios crisp without stark glare.
- **Folio White** (`#ffffff` Light / `#181c22` Dark): Elevated card grounds, data tables, command bar, and active input containers.
- **Warm Stone Control** (`#ece9e1` Light / `#202630` Dark): Segmented tab tracks, demo account quick-fill chips, and secondary recessed wells.
- **Graphite & Muted Ink** (`#18181b` primary ink, `#44444a` body secondary, `#6c6c75` captions in Light; `#f4f3ef`, `#cbd0d8`, `#98a0ab` in Dark): Readable hierarchy for Vietnamese copy and ledger rows.
- **Archival Hairlines** (`#dedad0` resting / `#c8c2b4` hovered): Crisp divider lines separating surfaces without heavy drop shadows.
- **Semantic Status Accents** (`#15803d` verified emerald, `#b45309` warning amber, `#b91c1c` violation vermilion): Fixed solely to live status cells, top folio rules on semantic KPIs, and time-budget urgency states.

### Named Rules
**The One-Plate Claret Rule.** Keep Academic Claret to one solid reversed primary action button per viewport; demote row-level actions and secondary tools to neutral folio or subtle tinted plates so primary workflow gravity stays unmistakable.

**The Hairline Boundary Rule.** Separate nested surfaces with hairline borders (`#dedad0`) or tonal stepping between Archival Paper and Folio White rather than thick colored side borders or glowing shadows.

## Typography

**Display Font:** `Be Vietnam Pro` (with `ui-sans-serif, system-ui, -apple-system, sans-serif`)
**Body Font:** `Be Vietnam Pro` (with `ui-sans-serif, system-ui, -apple-system, sans-serif`)
**Label/Mono Font:** `JetBrains Mono` (with `ui-monospace, SFMono-Regular, monospace`)

**Character:** Geometric clarity tuned for Vietnamese tonal marks pairs directly with crisp monospaced numerals for candidate codes, countdown clocks, and proctor telemetry.

### Hierarchy
- **Display** (`700`, `24px`, `1.25` line-height, `-0.02em` tracking): Page headers (`Tổng quan khảo thí`, `Rà soát điểm thi`) and institutional split title on Login.
- **Headline** (`700`, `18px`, `1.35` line-height, `-0.015em` tracking): Spotlight session titles and card section headings (`Sơ đồ bàn thi trực tiếp`, `Bảng Điểm Rọc Phách Ẩn Danh`).
- **Title** (`700`, `14px`, `1.4` line-height): Table headers, modal headings, and card titles.
- **Body** (`400`, `14px`, `1.55` line-height): Descriptions, exam instructions, question stems, and form labels.
- **Label / Telemetry** (`600`, `11px` uppercase `0.06em` tracking or `JetBrains Mono` `tabular-nums`): KPI overlines, room/seat IDs (`LAB01`, `PC-01`), blind grading codes, and countdown clocks.

### Named Rules
**The Tabular Ledger Rule.** Every score, timer, seat count, and percentage renders in `JetBrains Mono` with `font-variant-numeric: tabular-nums` so numbers align vertically across multi-column tables and ticking clocks never jitter layout.

**The Diacritic Breathing Rule.** Avoid ultra-tight heading leading (`line-height < 1.2`) on `Be Vietnam Pro` strings carrying stacked Vietnamese diacritics (`ấ`, `ệ`, `ữ`).

## Layout

The authenticated shell anchors on a collapsible left navigation rail (`240px` expanded, `64px` collapsed) paired with a sticky `52px` archival top command bar (`⌘K` global search trigger, cluster status cell, light/dark toggle, notifications) and a maximum readable content frame across `1440px` desktops collapsing cleanly into a drawer-backed mobile bar at `390px`.

Dashboards use 4-column top-ruled KPI grids (`2` columns on tablet/mobile) above asymmetric `8/4` workstreams (sessions ledger + anomaly distribution chart), while `LiveProctor` switches cleanly to a 5-column telemetry strip above a `75/25` room-view and live incident feed split. Spacing follows consistent `4px` / `8px` / `16px` / `24px` increments with generous padding inside archival cards (`16px`–`24px`) so dense proctor tables remain calm under load.

## Elevation & Depth

Surfaces remain **flat by default**, relying on crisp `1px` hairlines (`#dedad0`) and subtle tonal contrast between Archival Paper (`#f7f6f2`), Folio White (`#ffffff`), and Warm Stone (`#ece9e1`). Ambient shadows are minimal structural whispers (`0 1px 2px rgba(24, 24, 27, 0.05)` in Light Mode, `0 2px 6px rgba(0, 0, 0, 0.35)` in Dark Mode) reserved strictly for overlays, modals, and popover dropdowns.

### Named Rules
**The Flat-By-Default Rule.** Cards rest directly on the Archival Paper canvas with hairline ink boundaries and clean `2.5px` horizontal top rules (rendered via flat linear background stripes, never rounded side stripes) rather than stacked floating shadows.

## Shapes

Every interactive surface adheres to a clean `8px` architectural corner radius (`--radius-card: 8px`) linking inputs, navigation plates, primary buttons, modal sheets, and KPI folio cards into one consistent editorial grammar. Semantic state indicators (`Cụm khảo thí · Kết nối`, `0 đang thi`, `Chờ rà soát`) take compact capsule geometry (`999px` pill radius) exclusively for non-navigational status cells.

## Components

### Buttons
- **Shape:** Architectural square-soft (`8px` radius).
- **Primary:** Solid Academic Claret plate (`#8c1d35` Light / `#c8284b` Dark) with crisp `#ffffff` ink, `8px 16px` padding, font-weight `600`.
- **Hover / Focus:** Shifts cleanly to deep Claret hover (`#681326` / `#a61c3a`) in `150ms`; keyboard focus renders a crisp `2px` `--color-focus` ring.
- **Secondary / Subtle:** White folio plate (`border: 1px solid #c8c2b4`) or subtle translucent Claret well (`8%` tint) shifting border toward Academic Claret on hover.

### Chips & Status Cells
- **Style:** Fixed compact horizontal capsule (`999px` radius, `2px 8px` padding, `11px` semi-bold font) with tinted semantic background (`12%` opacity) and crisp semantic text (`#15803d`, `#b45309`, `#b91c1c`).
- **State:** Paired with a `6px` status dot indicator (`bg-current`) for live proctor connectivity and room presence readouts.

### Cards / Containers
- **Corner Style:** Clean `8px` architectural radius (`--radius-card`).
- **Background:** Folio White (`#ffffff` / `#181c22`).
- **Shadow Strategy:** Flat at rest with hairline border (`1px solid #dedad0`); hover intensifies border contrast (`#c8c2b4`).
- **Top Accent Rule:** Semantic KPI and spotlight cards apply a razor-sharp `2.5px` flat top stripe (`linear-gradient(to bottom, ... 2.5px, transparent 2.5px)`).
- **Internal Padding:** `16px` for compact telemetry cards; `20px–24px` for tables and multi-control panels.

### Inputs / Fields
- **Style:** `8px` radius, Archival Paper well (`#f7f6f2`), `1px solid #dedad0`, `8px 12px` padding.
- **Focus:** Smooth `150ms` border transition to Academic Claret with soft `3px` Claret focus halo (`rgba(140, 29, 53, 0.14)`).
- **Error / Disabled:** Inline vermilion (`#b91c1c`) error feedback; `50%` opacity disabled lock during exam submissions.

### Navigation
- Permanent dark Academic Claret rail (`#2b141c`) grouping modules by role (`Tổng quan`, `Khảo thí`, `Đào tạo`, `Hệ thống`). Active item highlights in `#3d1d28` with white ink and subtle inset ring; collapses smoothly to icon-only `64px` mode or mobile slide-over drawer.

### Signature Components
- **Proportional Time-Budget Bar (`.eg-time-budget`):** Full-width slim `4px` progress strip beneath the active exam header reflecting remaining exam duration cleanly (`Academic Claret` >25%, `Amber` ≤25%, `Vermilion` ≤5 minutes) without distracting bounce or pulse animations.
- **Flat State-Coded 2D Seat Matrix:** Unrounded-bloat grid of lab workstations showing `PC-XX`, status tag (`Trống`, `Đang thi`, `KHÓA / HỎNG`), and proctor aisle separators readable at a glance.

## Do's and Don'ts

### Do:
- **Do** enforce one solid reversed Academic Claret primary CTA per viewport and keep secondary table or filter actions neutral (`8px` radius).
- **Do** use `JetBrains Mono` with `tabular-nums` on every score, timer, seat counter, and Vietnamese session code (`CA-...`).
- **Do** keep error and lock states calm and high-contrast (`>= 4.5:1`) in both Light Archival Paper and Nocturne Dark modes.

### Don't:
- **Don't** introduce floating blur glassmorphism cards, neon cyan glows, rainbow gradient headline text, or thick vertical colored stripes along left/right card edges (`craft-floor` bans).
- **Don't** mix raw English backend enum codes (`TAB_SWITCH`, `DEVTOOLS_OPEN`) into charts or tables; always map to Vietnamese labels.
- **Don't** stack duplicate navigation switchers or multiple `rounded-full` button toolbars above 3D proctoring or grading canvases.

*(Non-canonized build observations preserved rather than formalized as rules: Chromium renders a `scrollbar-width: thin` track along the overflowing Claret sidebar edge in light mode, and the `/take-exam` waiting-room empty-state box retains a light-blue fallback outline pending a future cleanup.)*
