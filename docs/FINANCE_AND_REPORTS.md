# Operating Costs, Profitability & Bookkeeping Reports (Stage 6)

All financial tools live strictly behind owner authentication (`/admin/expenses`, `/admin/reports`, `/admin/orders`, and `/admin/settings`). Internal costs, margins, labour rates, and tax-threshold alerts are **never** exposed on public pages or `/api/public/config`.

## Core Accounting Rules (Zero Double-Counting)

1. **Completed Revenue vs Deposits Held (Liability)**
   - **Completed Revenue** counts only orders in `status = 'completed'` inside the selected reporting period.
   - **Deposits Held** tracks net cash paid on active, non-completed orders separately as a liability so advance e-Transfer deposits do not inflate earned revenue.
2. **Actual Cash Profit vs Economic Profit**
   - **Actual Cash Profit** = `Net Cash Collected − Total Recorded Expenses` (filament purchases, maintenance parts, equipment, utilities, packaging, payment fees, etc.).
   - **Economic Profit** = `Completed Revenue − Filament Consumed (Full Retail Replacement) − Actual Failed-Print Waste − Electricity − Maintenance − Payment Fees − Other Operating Expenses − Printer Depreciation − Hands-On Business Labour`.
3. **Sale Price vs Full Retail Replacement Filament Cost**
   - Each spool tracks **both** actual purchase cost (`purchase_cost_cad_cents`) and full retail replacement cost (`retail_replacement_cad_cents`).
   - If you buy filament on sale (e.g., \$18 vs \$26 retail), economic profit still reserves the full \$26 replacement cost so your pricing stays sustainable when sale stock runs out.
   - Active inventory valuation displays both **Actual Purchase Cost Value** and **Full Retail Replacement Value**.
4. **No Double-Counting of Failed Prints**
   - The configurable **15% failed-print contingency** is included **only** in *estimated* job costs.
   - *Realized* profitability sets `contingencyCents = 0` and uses **actual** failed-print waste from `spool_adjustments` (`method = 'failed_print'`).
5. **Maintenance Linked Once to Expenses**
   - Logging a printer service with **Also add to Expenses ledger** checked atomically inserts a single linked `maintenance_parts` expense row so you never have to double-enter receipts.
6. **Personal Printing Isolated**
   - Personal prints (`method = 'personal_print'`) and personal labour (`is_personal = 1`) record **\$0 business revenue** and are excluded from business COGS and economic profit.

## BC PST & Federal GST Threshold Watch (Informational Only)

- Tracks **trailing 12-month completed business revenue** against configurable thresholds:
  - **BC PST Small Seller:** Warning at **\$8,000**, threshold at **\$10,000**.
  - **Federal GST Small Supplier:** Warning at **\$25,000**, threshold at **\$30,000**.
- **Disclaimer:** These trackers are informational estimates only — always confirm provincial BC PST and federal GST registration obligations with an accountant, the BC Ministry of Finance, or the CRA.

## Bookkeeping Exports (`\$0` Client-Side Generation)

- **`/admin/expenses`:** Export filtered expenses as `.csv` or `.xlsx`.
- **`/admin/reports`:** Export **Revenue CSV**, **Expenses CSV**, or a **multi-sheet Excel Bookkeeping Workbook (`.xlsx`)** containing:
  1. `Summary`
  2. `Completed Orders`
  3. `Payments`
  4. `Expenses`
  5. `Labour`
  6. `Inventory Value`
