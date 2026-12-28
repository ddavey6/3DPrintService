# Design System — Pacific Studio

**Introduced:** 2026-12-27 (UI redesign following Stage 3)  
**Implementation:** Vanilla CSS in `apps/web/src/styles/` (`tokens.css`, `base.css`, `components.css`) + zero-dependency SVG icons in `apps/web/src/components/Icons.tsx`. No Tailwind in the React app.

## Design Principles

- **Light-first by default:** First-time visitors always land in light mode (`data-theme="light"` in `apps/web/index.html`, overriding OS dark-mode auto-switching). Users can explicitly toggle to deep coastal slate dark mode via `#theme-toggle-btn`, persisted in `localStorage` (`cv3dp_theme`).
- **Soft elevation over heavy borders:** Whisper-soft translucent borders (`rgba(15, 36, 56, 0.08)`) paired with layered soft shadows replace harsh dark outlines and boxy nested walls.
- **Coastal Comox Valley palette:** Friendly, crisp, trustworthy local workshop tone.
- **iPhone-first ergonomics:** Minimum 44–46px touch targets, frosted-glass bottom admin navigation with icons, wrapping workbench buttons on narrow 390px viewports, and 16px input font sizes (prevents iOS Safari auto-zoom).

## Colour Tokens (Light Mode Default)

| Token | Value | Purpose |
|---|---|---|
| `--color-bg` | `#f7fafc` | Crisp sunlit coastal mist canvas |
| `--color-bg-tint` | `#eaf6f8` | Soft alternating footer / band tint |
| `--color-surface` | `#ffffff` | Elevated cards, inputs, modals |
| `--color-surface-subtle` | `#eff6fa` | Soft tinted wells, table headers, workbench backdrop |
| `--color-ink` | `#0f2438` | Deep Pacific navy-slate primary text |
| `--color-ink-muted` | `#475d73` | Secondary body text |
| `--color-ink-soft` | `#6b8094` | Captions, hints, labels |
| `--color-accent` | `#0d8a82` | Ocean Teal primary action & highlights |
| `--color-accent-gradient` | `135deg #0e9990 → #0a7b8a` | Primary CTA buttons, brand mark, active tracker step |
| `--color-sky` | `#0284c7` | Comox Sky secondary accent & info callouts |
| `--color-copper` | `#ea6337` | Warm Cedar Coral for rush/low-stock highlights |
| `--color-emerald` | `#10b981` | Stock OK / completed step confirmation |

Dark mode (`[data-theme='dark']`) uses deep coastal slate (`#0d1821` / `#13222e` / `#1b2f3f`) with bright `#2dd4bf` teal, `#38bdf8` sky, and `#fb923c` coral accents.

## Typography

Loaded via Google Fonts in `apps/web/index.html`:

- **Display / Headings (`--font-display`):** `Outfit` (500–800) with crisp tight tracking (`-0.025em` on `h1`).
- **Body / UI (`--font-sans`):** `Plus Jakarta Sans` (400–700), `line-height: 1.6`.
- **Prices, codes & dimensions (`--font-mono`):** `JetBrains Mono` (400–600) with `tabular-nums`.

## Radii & Shadows

- `--radius-xs: 8px`, `--radius-sm: 12px` (inputs, nav pills), `--radius-md: 18px` (cards), `--radius-lg: 24px` (modals, auth card), `--radius-xl: 28px` (hero band, CTA band), `--radius-pill: 999px` (primary/secondary buttons, badges, filter chips, tracker steps).
- `--shadow-xs` / `--shadow-sm` / `--shadow-md` / `--shadow-lg` + `--shadow-accent` for ocean-teal CTA lift.

## Brand & Visual Assets

- `apps/web/public/hero-studio.webp` (1200×900 WebP, ~91 KB): sunlit editorial studio photo of colourful 3D-printed geometric decor, clips, and filament spools.
- `BrandMark` (`apps/web/src/components/Icons.tsx`): isometric 3D layered-cube emblem on the ocean-teal gradient badge.
