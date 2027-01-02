# Project Requirements — Comox Valley 3D Printing

Summary of core business and technical requirements (derived from the owner's specification).

## Business Context

- **Location:** Courtenay, BC, Canada — serving the Comox Valley.
- **Fulfillment:** Local pickup only (no shipping). Residential pickup address stays private until an order is ready for pickup.
- **Equipment:**
  - Bambu Lab X2D (dual-nozzle, enclosed, 65 °C heated chamber, AMS 2 Pro)
  - Bambu Lab A1 Mini (open frame, 180 × 180 × 180 mm)
  - Bambu Studio slicing; customer-supplied models only (no custom 3D modelling or CAD design)
- **Brand:** Provisional name **Comox Valley 3D Printing** — business name, tagline, contact details, pickup rules, rates, taxes, and policies are configurable from the admin dashboard.
- **Payments:** Interac e-Transfer verified manually by the owner (no paid payment processor initially).

## Core Functional Pillars

1. **Public Storefront (Mobile-First, Light/Dark Mode):**
   - Homepage explaining custom 3D printing, equipment, rates, deposits, local pickup, and guided links to MakerWorld, Printables, and Thingiverse.
   - Materials & Rates catalogue (expanding to live per-spool availability in Stage 2).
   - Instant Estimate Calculator (clearly distinguished as a non-binding estimate).
   - Quote Request form (external URLs in Stage 1; Google Drive `.stl`/`.3mf`/`.obj`/`.step` uploads + Three.js 3D preview in Stage 3).
   - Private unguessable order/quote tracking link (no forced customer accounts).
   - Configurable customer policies (Terms, Privacy, Deposits, BC Cancellations & Refunds, 14-day Pickup, Print Quality, IP Rights, Acceptable Use).
2. **Centralized Pricing Engine (CAD, Integer Cents):**
   - 12 editable material rates per 100 g, machine time ($2/hr default), minimum order ($15 default), finishing ($30/hr), rush surcharge (50%), optional GST (5%) & BC PST (7%) non-compounded toggles, special-order surcharge formulas, deposit minimums (standard 25% or $5, special order 50% or procurement cost, rush 100%), and 15% inventory planning reserve (never charged as a hidden fee).
   - Immutable versioned pricing snapshots on every quote/order so rate updates never alter historic quotes.
3. **Filament Catalogue & Inventory (Stage 2):**
   - Product vs. physical spool separation, CSV/Excel import with preview, quick iPhone remaining adjustments, scale tare calculator, atomic reservations, personal print deduction.
4. **Quote Workbench, Sliced 3MF & OCR (Stage 3):**
   - Private 5 TB Google Drive uploads, lazy-loaded Three.js preview (`.stl`/`.3mf`/`.obj`), browser-side sliced `.gcode.3mf` XML parser, browser-side Tesseract.js screenshot OCR with dark-mode inversion, manual fallback, and owner approval gate.
5. **Orders, Payments & Notifications (Stage 4):**
   - 22-state order state machine, Interac e-Transfer tracking, refunds, pickup scheduling, Brevo free email + `ntfy` free phone push.
6. **Bambu Lab Read-Only Sync (Stage 5 PoC):**
   - Local outbound-only telemetry bridge verified against actual X2D + AMS 2 Pro & A1 Mini firmware before committing to production sync.
7. **Profitability & Reporting (Stage 6):**
   - Electricity, depreciation, maintenance, actual failed-print waste (no double-counting against failure contingency), hands-on labour tracking, GST/PST threshold alerts, CSV/Excel exports.

## Hard Constraints

- **Zero unplanned spending:** No paid plans, paid APIs, paid domains, or uncontrolled usage-based services without explicit owner approval.
- **Strict separation:** Zero shared code, databases, storage, credentials, or bindings with `Davey Family Homeschool`.
- **Security:** HTTPS, server-side price authority, PBKDF2-SHA256 admin auth, HttpOnly cookies, CSRF origin validation, D1 rate limiting, Turnstile bot protection, no SSRF on external URLs, zero secrets in Git.
