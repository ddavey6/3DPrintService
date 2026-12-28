import { useCallback, useEffect, useState } from 'react';
import { formatCad, type ReportPeriod } from '@cv3dp/core';
import { Link } from 'react-router-dom';
import { api, type AdminReportSummaryResponse } from '../../api/client.ts';
import { downloadCsv, downloadMultiSheetXlsx } from '../../utils/spreadsheets.ts';

const PERIOD_OPTIONS: Array<[ReportPeriod, string]> = [
  ['daily', 'Daily'],
  ['weekly', 'Weekly'],
  ['monthly', 'Monthly'],
  ['annual', 'Annual'],
  ['all_time', 'All Time'],
  ['custom', 'Custom'],
];

export function AdminReportsPage() {
  const [period, setPeriod] = useState<ReportPeriod>('monthly');
  const [customStart, setCustomStart] = useState(() => `${new Date().toISOString().slice(0, 7)}-01`);
  const [customEnd, setCustomEnd] = useState(() => new Date().toISOString().slice(0, 10));
  const [report, setReport] = useState<AdminReportSummaryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getFinancialReport({
        period,
        startDate: period === 'custom' ? customStart : undefined,
        endDate: period === 'custom' ? customEnd : undefined,
      });
      setReport(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load financial report.');
    } finally {
      setLoading(false);
    }
  }, [period, customStart, customEnd]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  async function handleExportWorkbook() {
    if (!report) return;
    setNotice(null);
    const revRows = report.bookkeeping.orders.map((o) => ({
      quote_number: String(o.quoteNumber ?? ''),
      customer: String(o.customerName ?? ''),
      status: String(o.status ?? ''),
      completed_at: String(o.completedAt ?? ''),
      total_cad: Number(((Number(o.totalCents ?? 0)) / 100).toFixed(2)),
      net_paid_cad: Number(((Number(o.netPaidCents ?? 0)) / 100).toFixed(2)),
      rush: o.isRush ? 'Yes' : 'No',
    }));
    const payRows = report.bookkeeping.payments.map((p) => ({
      received_at: String(p.receivedAt ?? ''),
      order: String(p.quoteNumber ?? ''),
      customer: String(p.customerName ?? ''),
      type: String(p.entryType ?? ''),
      method: String(p.method ?? ''),
      amount_cad: Number(((Number(p.amountCents ?? 0)) / 100).toFixed(2)),
      reference: String(p.referenceCode ?? ''),
    }));
    const expRows = report.bookkeeping.expenses.map((e) => ({
      date: e.expenseDate,
      category: e.categoryLabel,
      vendor: e.vendor,
      description: e.description,
      amount_cad: Number((e.amountCents / 100).toFixed(2)),
      tax_cad: Number((e.taxCents / 100).toFixed(2)),
      total_cad: Number((e.totalCents / 100).toFixed(2)),
      method: e.paymentMethodLabel,
      receipt: e.receiptReference,
    }));
    const labRows = report.bookkeeping.labour.map((l) => ({
      date: String(l.workDate ?? ''),
      task: String(l.taskLabel ?? ''),
      order: String(l.quoteNumber ?? ''),
      minutes: Number(l.minutes ?? 0),
      rate_cad_hr: Number(((Number(l.hourlyRateCents ?? 0)) / 100).toFixed(2)),
      cost_cad: Number(((Number(l.costCents ?? 0)) / 100).toFixed(2)),
      personal: l.isPersonal ? 'Yes' : 'No',
    }));
    const invRows = report.bookkeeping.inventory.map((i) => ({
      spool_code: String(i.spoolCode ?? ''),
      material: String(i.materialCode ?? ''),
      colour: String(i.colourName ?? ''),
      location: String(i.location ?? ''),
      remaining_g: Number(i.remainingG ?? 0),
      reserved_g: Number(i.reservedG ?? 0),
      purchase_val_cad: Number(((Number(i.purchaseValueCents ?? 0)) / 100).toFixed(2)),
      retail_val_cad: Number(((Number(i.retailValueCents ?? 0)) / 100).toFixed(2)),
    }));
    await downloadMultiSheetXlsx(`cv3dp-bookkeeping-${report.dateRange.startDate}-to-${report.dateRange.endDate}.xlsx`, [
      {
        name: 'Summary',
        headers: ['metric', 'value'],
        rows: [
          { metric: 'Period', value: report.dateRange.label },
          { metric: 'Completed Revenue (CAD)', value: Number((report.revenueAndDeposits.completedOrderRevenueCents / 100).toFixed(2)) },
          { metric: 'Deposits Held Liability (CAD)', value: Number((report.revenueAndDeposits.depositsHeldCents / 100).toFixed(2)) },
          { metric: 'Net Cash Collected (CAD)', value: Number((report.revenueAndDeposits.netCashCollectedCents / 100).toFixed(2)) },
          { metric: 'Recorded Expenses (CAD)', value: Number((report.realizedSummary.totalRecordedExpensesCents / 100).toFixed(2)) },
          { metric: 'Actual Cash Profit (CAD)', value: Number((report.realizedSummary.actualCashProfitCents / 100).toFixed(2)) },
          { metric: 'Economic Profit (CAD)', value: Number((report.realizedSummary.economicProfitCents / 100).toFixed(2)) },
          { metric: 'Trailing 12m Revenue (CAD)', value: Number((report.taxThresholds.trailing12MonthRevenueCents / 100).toFixed(2)) },
        ],
      },
      { name: 'Completed Orders', headers: ['quote_number', 'customer', 'status', 'completed_at', 'total_cad', 'net_paid_cad', 'rush'], rows: revRows },
      { name: 'Payments', headers: ['received_at', 'order', 'customer', 'type', 'method', 'amount_cad', 'reference'], rows: payRows },
      { name: 'Expenses', headers: ['date', 'category', 'vendor', 'description', 'amount_cad', 'tax_cad', 'total_cad', 'method', 'receipt'], rows: expRows },
      { name: 'Labour', headers: ['date', 'task', 'order', 'minutes', 'rate_cad_hr', 'cost_cad', 'personal'], rows: labRows },
      { name: 'Inventory Value', headers: ['spool_code', 'material', 'colour', 'location', 'remaining_g', 'reserved_g', 'purchase_val_cad', 'retail_val_cad'], rows: invRows },
    ]);
    setNotice('Exported multi-sheet Excel bookkeeping workbook.');
  }

  function handleExportRevenueCsv() {
    if (!report) return;
    downloadCsv(
      `cv3dp-revenue-${report.dateRange.startDate}.csv`,
      ['quote_number', 'customer', 'completed_at', 'total_cad', 'net_paid_cad', 'rush'],
      report.bookkeeping.orders.map((o) => ({
        quote_number: String(o.quoteNumber ?? ''),
        customer: String(o.customerName ?? ''),
        completed_at: String(o.completedAt ?? ''),
        total_cad: Number(((Number(o.totalCents ?? 0)) / 100).toFixed(2)),
        net_paid_cad: Number(((Number(o.netPaidCents ?? 0)) / 100).toFixed(2)),
        rush: o.isRush ? 'Yes' : 'No',
      })),
    );
    setNotice('Exported completed orders CSV.');
  }

  function handleExportExpensesCsv() {
    if (!report) return;
    downloadCsv(
      `cv3dp-expenses-${report.dateRange.startDate}.csv`,
      ['date', 'category', 'vendor', 'description', 'amount_cad', 'tax_cad', 'total_cad', 'method', 'receipt'],
      report.bookkeeping.expenses.map((e) => ({
        date: e.expenseDate,
        category: e.categoryLabel,
        vendor: e.vendor,
        description: e.description,
        amount_cad: Number((e.amountCents / 100).toFixed(2)),
        tax_cad: Number((e.taxCents / 100).toFixed(2)),
        total_cad: Number((e.totalCents / 100).toFixed(2)),
        method: e.paymentMethodLabel,
        receipt: e.receiptReference,
      })),
    );
    setNotice('Exported expenses CSV.');
  }

  const maxMatRev = Math.max(
    1,
    ...(report?.revenueByMaterial.map((m) => m.revenueCents) ?? [1]),
  );

  return (
    <div className="stack-lg">
      <div className="row-between" style={{ flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1>Reports &amp; Tax</h1>
          <p className="small muted">Owner-only profitability, cash vs economic earnings, printer utilization, and BC PST / GST threshold tracking.</p>
        </div>
        <div className="row" style={{ gap: '8px', flexWrap: 'wrap' }}>
          <button id="export-revenue-csv-btn" type="button" className="btn btn-secondary btn-sm" disabled={!report} onClick={handleExportRevenueCsv}>
            Revenue CSV
          </button>
          <button id="export-expenses-csv-btn" type="button" className="btn btn-secondary btn-sm" disabled={!report} onClick={handleExportExpensesCsv}>
            Expenses CSV
          </button>
          <button id="export-bookkeeping-xlsx-btn" type="button" className="btn btn-primary btn-sm" disabled={!report} onClick={() => void handleExportWorkbook()}>
            Export Bookkeeping (.xlsx)
          </button>
        </div>
      </div>

      <div className="panel stack-sm">
        <div className="row" style={{ gap: '6px', flexWrap: 'wrap' }}>
          {PERIOD_OPTIONS.map(([key, label]) => (
            <button
              key={key}
              id={`report-period-${key}`}
              type="button"
              className={`btn btn-sm ${period === key ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setPeriod(key)}
            >
              {label}
            </button>
          ))}
        </div>
        {period === 'custom' && (
          <div className="row" style={{ gap: '8px', flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <div className="field" style={{ maxWidth: '180px' }}>
              <label htmlFor="report-start-date">From</label>
              <input id="report-start-date" className="input" type="date" value={customStart} onChange={(e) => setCustomStart(e.target.value)} />
            </div>
            <div className="field" style={{ maxWidth: '180px' }}>
              <label htmlFor="report-end-date">To</label>
              <input id="report-end-date" className="input" type="date" value={customEnd} onChange={(e) => setCustomEnd(e.target.value)} />
            </div>
          </div>
        )}
        {report && (
          <div className="xsmall soft mono">
            Showing: <strong>{report.dateRange.label}</strong> ({report.dateRange.startDate} to {report.dateRange.endDate})
          </div>
        )}
      </div>

      {error && <div className="callout callout-danger small">{error}</div>}
      {notice && <div className="callout callout-ok small">{notice}</div>}
      {loading && !report && <p className="small muted">Calculating report...</p>}

      {report && (
        <>
          <div className="grid-4">
            <div className="panel kpi-card">
              <span className="xsmall muted">Completed Revenue</span>
              <div className="stat-value" style={{ fontSize: 'clamp(1.2rem, 2vw, 1.55rem)' }}>
                {formatCad(report.revenueAndDeposits.completedOrderRevenueCents)}
              </div>
              <span className="xsmall soft">
                {report.revenueAndDeposits.completedOrderCount} completed order{report.revenueAndDeposits.completedOrderCount === 1 ? '' : 's'}
              </span>
            </div>
            <div className="panel kpi-card">
              <span className="xsmall muted">Deposits Held (Liability)</span>
              <div className="stat-value" style={{ fontSize: 'clamp(1.2rem, 2vw, 1.55rem)' }}>
                {formatCad(report.revenueAndDeposits.depositsHeldCents)}
              </div>
              <span className="xsmall soft">
                {report.revenueAndDeposits.depositsHeldOrderCount} active · not yet revenue
              </span>
            </div>
            <div className="panel kpi-card">
              <span className="xsmall muted">Actual Cash Profit</span>
              <div className="stat-value" style={{ fontSize: 'clamp(1.2rem, 2vw, 1.55rem)' }}>
                {formatCad(report.realizedSummary.actualCashProfitCents)}
              </div>
              <span className="xsmall soft mono">
                Margin {report.realizedSummary.cashMarginPercent}% · {formatCad(report.revenueAndDeposits.refundsCents)} refunds
              </span>
            </div>
            <div className="panel kpi-card">
              <span className="xsmall muted">Economic Profit</span>
              <div className="stat-value" style={{ fontSize: 'clamp(1.2rem, 2vw, 1.55rem)' }}>
                {formatCad(report.realizedSummary.economicProfitCents)}
              </div>
              <span className="xsmall soft mono">
                After labour &amp; depreciation ({report.realizedSummary.economicMarginPercent}%)
              </span>
            </div>
          </div>

          <section id="tax-thresholds-card" className="panel stack">
            <div className="row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>
              <h2>BC PST &amp; Federal GST Registration Watch</h2>
              <span className="xsmall mono soft">
                Trailing 12m completed revenue: <strong>{formatCad(report.taxThresholds.trailing12MonthRevenueCents)}</strong>
              </span>
            </div>
            <div className="finance-grid">
              {[report.taxThresholds.bcPst, report.taxThresholds.craGst].map((t) => (
                <div key={t.label} className={`threshold-card ${t.status === 'ok' ? '' : t.status}`}>
                  <div className="row-between" style={{ gap: '8px', flexWrap: 'wrap' }}>
                    <strong className="small">{t.label}</strong>
                    <span className={`badge ${t.status === 'exceeded' ? 'badge-danger' : t.status === 'warning' ? 'badge-warn' : 'badge-ok'}`}>
                      {t.status === 'exceeded' ? 'Threshold Reached' : t.status === 'warning' ? 'Approaching' : 'Below Threshold'}
                    </span>
                  </div>
                  <div className="report-bar-track">
                    <div className={`report-bar-fill ${t.status}`} style={{ width: `${Math.min(100, t.percentOfThreshold)}%` }} />
                  </div>
                  <div className="xsmall mono">
                    {formatCad(t.trailingRevenueCents)} / {formatCad(t.thresholdCents)} ({t.percentOfThreshold}%) · {formatCad(t.remainingUntilThresholdCents)} remaining
                  </div>
                  <p className="xsmall muted">{t.guidance}</p>
                </div>
              ))}
            </div>
            <p className="xsmall soft">{report.taxThresholds.disclaimer}</p>
          </section>

          <section id="profit-comparison-card" className="panel stack">
            <div className="row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>
              <h2>Realized vs Estimated Costs (No Double-Counting)</h2>
              <Link to="/admin/expenses" className="small">Log Expense / Labour →</Link>
            </div>
            <div className="finance-grid">
              <div className="workbench-plate" style={{ gap: '4px' }}>
                <strong className="small">Realized Period Breakdown</strong>
                <div className="profit-row"><span>Completed Order Revenue</span><strong className="mono">{formatCad(report.realizedSummary.completedOrderRevenueCents)}</strong></div>
                <div className="profit-row"><span>Filament Consumed (Actual Purchase)</span><span className="mono">{formatCad(report.realizedSummary.actualPurchaseMaterialCostCents)}</span></div>
                <div className="profit-row"><span>Filament Consumed (Retail Replacement)</span><span className="mono">−{formatCad(report.realizedSummary.retailReplacementMaterialCostCents)}</span></div>
                <div className="profit-row"><span>Actual Failed-Print Waste (0% contingency)</span><span className="mono">−{formatCad(report.realizedSummary.actualFailedPrintCostCents)}</span></div>
                <div className="profit-row"><span>Electricity ({report.financeSettings.electricityRateCentsPerKwh}¢/kWh)</span><span className="mono">−{formatCad(report.realizedSummary.electricityCostCents)}</span></div>
                <div className="profit-row"><span>Maintenance &amp; Parts</span><span className="mono">−{formatCad(report.realizedSummary.maintenanceExpensesCents)}</span></div>
                <div className="profit-row"><span>Payment Fees &amp; Other Operating</span><span className="mono">−{formatCad(report.realizedSummary.paymentFeesCents + report.realizedSummary.otherOperatingExpensesCents)}</span></div>
                <div className="profit-row"><span>Operating Profit (before labour/dep.)</span><strong className="mono">{formatCad(report.realizedSummary.operatingProfitBeforeLabourCents)}</strong></div>
                <div className="profit-row"><span>Printer Depreciation</span><span className="mono">−{formatCad(report.realizedSummary.depreciationCostCents)}</span></div>
                <div className="profit-row"><span>Hands-On Business Labour ({report.realizedSummary.labourMinutes} min)</span><span className="mono">−{formatCad(report.realizedSummary.labourCostCents)}</span></div>
                <div className="profit-row total"><span>Economic Profit</span><span className="mono">{formatCad(report.realizedSummary.economicProfitCents)}</span></div>
              </div>

              <div className="stack-sm">
                <div className="workbench-plate" style={{ gap: '4px' }}>
                  <strong className="small">Estimated Cost Reference ({report.estimatedSummary.failedPrintContingencyPercent}% Contingency)</strong>
                  <div className="profit-row"><span>Est. Material (Retail Replacement)</span><span className="mono">{formatCad(report.estimatedSummary.materialRetailCostCents)}</span></div>
                  <div className="profit-row"><span>Est. {report.estimatedSummary.failedPrintContingencyPercent}% Failure Contingency (Est. only)</span><span className="mono">{formatCad(report.estimatedSummary.failedPrintContingencyCents)}</span></div>
                  <div className="profit-row"><span>Est. Electricity + Depreciation</span><span className="mono">{formatCad(report.estimatedSummary.electricityCostCents + report.estimatedSummary.depreciationCostCents)}</span></div>
                  <div className="profit-row total"><span>Est. Economic Profit</span><span className="mono">{formatCad(report.estimatedSummary.estimatedEconomicProfitCents)}</span></div>
                  <div className="xsmall soft" style={{ marginTop: '6px' }}>
                    The {report.estimatedSummary.failedPrintContingencyPercent}% contingency is shown strictly for estimates and is excluded from realized profit so failed prints are never double-counted.
                  </div>
                </div>

                <div className="workbench-plate" style={{ gap: '4px' }}>
                  <strong className="small">Unit Economics &amp; Cash Flow</strong>
                  <div className="profit-row"><span>Net Cash Collected (incl. deposits)</span><span className="mono">{formatCad(report.revenueAndDeposits.netCashCollectedCents)}</span></div>
                  <div className="profit-row"><span>Outstanding Balances Due</span><span className="mono">{formatCad(report.revenueAndDeposits.outstandingBalancesCents)}</span></div>
                  <div className="profit-row"><span>Profit per Machine Hour</span><span className="mono">{report.realizedSummary.profitPerMachineHourCents !== null ? formatCad(report.realizedSummary.profitPerMachineHourCents) : '—'}</span></div>
                  <div className="profit-row"><span>Profit per Labour Hour</span><span className="mono">{report.realizedSummary.profitPerLabourHourCents !== null ? formatCad(report.realizedSummary.profitPerLabourHourCents) : '—'}</span></div>
                </div>

                <div className="workbench-plate" style={{ gap: '4px' }}>
                  <strong className="small">Personal Printing (Excluded from Revenue)</strong>
                  <div className="profit-row"><span>Business Revenue</span><span className="mono">{formatCad(0)}</span></div>
                  <div className="profit-row"><span>Personal Prints / Filament Used</span><span className="mono">{report.personalPrinting.printCount} prints · {report.personalPrinting.gramsUsed} g</span></div>
                  <div className="profit-row"><span>Est. Filament Value / Labour</span><span className="mono">{formatCad(report.personalPrinting.estimatedRetailCostCents)} · {report.personalPrinting.labourMinutes} min</span></div>
                </div>
              </div>
            </div>
          </section>

          <div className="finance-grid">
            <section className="panel stack-sm">
              <h2>Revenue by Material</h2>
              {report.revenueByMaterial.length === 0 ? (
                <p className="small muted">No completed orders in this period.</p>
              ) : (
                <div className="stack-sm">
                  {report.revenueByMaterial.map((m) => (
                    <div key={m.materialCode} className="stack-xs">
                      <div className="row-between xsmall">
                        <strong>{m.materialCode.replace(/_/g, ' ')}</strong>
                        <span className="mono">{formatCad(m.revenueCents)} ({m.orderCount} · {m.grams} g)</span>
                      </div>
                      <div className="report-bar-track">
                        <div className="report-bar-fill" style={{ width: `${Math.max(4, Math.round((m.revenueCents / maxMatRev) * 100))}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="panel stack-sm">
              <h2>Order Types &amp; Inventory Valuation</h2>
              <div className="workbench-plate" style={{ gap: '4px' }}>
                <div className="profit-row"><span>Standard Orders ({report.revenueByOrderType.standard.count})</span><span className="mono">{formatCad(report.revenueByOrderType.standard.revenueCents)}</span></div>
                <div className="profit-row"><span>Rush Orders ({report.revenueByOrderType.rush.count})</span><span className="mono">{formatCad(report.revenueByOrderType.rush.revenueCents)}</span></div>
                <div className="profit-row"><span>Special-Order Filament ({report.revenueByOrderType.specialOrder.count})</span><span className="mono">{formatCad(report.revenueByOrderType.specialOrder.revenueCents)}</span></div>
                <div className="profit-row"><span>Custom CAD Design ({report.revenueByOrderType.customCad.count})</span><span className="mono">{formatCad(report.revenueByOrderType.customCad.revenueCents)}</span></div>
              </div>
              <div className="workbench-plate" style={{ gap: '4px' }}>
                <strong className="small">Active Filament Inventory Value ({report.inventoryValuation.activeSpoolCount} spools)</strong>
                <div className="profit-row"><span>Physical / Available</span><span className="mono">{report.inventoryValuation.totalPhysicalGrams} g / {report.inventoryValuation.totalAvailableGrams} g</span></div>
                <div className="profit-row"><span>Actual Purchase Cost Value</span><span className="mono">{formatCad(report.inventoryValuation.purchaseCostValueCents)}</span></div>
                <div className="profit-row"><span>Full Retail Replacement Value</span><strong className="mono">{formatCad(report.inventoryValuation.retailReplacementValueCents)}</strong></div>
              </div>
            </section>
          </div>

          <section className="panel stack-sm">
            <h2>Printer Utilization, Failures &amp; Profitability</h2>
            <div className="table-scroll">
              <table className="finance-table">
                <thead>
                  <tr>
                    <th>Printer</th>
                    <th className="num">Orders</th>
                    <th className="num">Revenue</th>
                    <th className="num">Hrs (Period / Total)</th>
                    <th className="num">Fail Rate</th>
                    <th className="num">Elec. + Dep.</th>
                    <th className="num">Maint.</th>
                    <th className="num">Est. Profit</th>
                  </tr>
                </thead>
                <tbody>
                  {report.revenueByPrinter.map((p) => (
                    <tr key={p.printerId}>
                      <td><strong>{p.printerName}</strong></td>
                      <td className="num mono">{p.orderCount}</td>
                      <td className="num mono">{formatCad(p.revenueCents)}</td>
                      <td className="num mono">{p.periodBusinessHours} h / {p.totalOperatingHours} h</td>
                      <td className="num mono">{p.failureRatePercent}% ({p.periodFailedCount}/{p.periodJobCount})</td>
                      <td className="num mono">{formatCad(p.electricityCostCents + p.depreciationCostCents)}</td>
                      <td className="num mono">{formatCad(p.maintenanceCostCents)}</td>
                      <td className="num mono"><strong>{formatCad(p.estimatedProfitCents)}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
