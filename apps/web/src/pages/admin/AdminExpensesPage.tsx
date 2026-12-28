import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_LABELS,
  EXPENSE_PAYMENT_METHODS,
  EXPENSE_PAYMENT_METHOD_LABELS,
  LABOUR_TASK_LABELS,
  LABOUR_TASK_TYPES,
  MAINTENANCE_COMPONENT_LABELS,
  MAINTENANCE_COMPONENT_TYPES,
  calculateDepreciationPerHourCents,
  formatCad,
  type ExpenseCategory,
  type ExpensePaymentMethod,
  type LabourTaskType,
  type MaintenanceComponentType,
} from '@cv3dp/core';
import {
  api,
  type AdminExpense,
  type AdminLabourLog,
  type AdminMaintenanceLog,
  type AdminOrderListItem,
  type AdminPrinterInfo,
} from '../../api/client.ts';
import { downloadCsv, downloadXlsx } from '../../utils/spreadsheets.ts';

type PageTab = 'expenses' | 'maintenance' | 'labour';

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function dollarsToCents(raw: string): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100);
}

export function AdminExpensesPage() {
  const [tab, setTab] = useState<PageTab>('expenses');
  const [expenses, setExpenses] = useState<AdminExpense[]>([]);
  const [expSummary, setExpSummary] = useState<{
    totalWithTaxCents: number;
    byCategory: Record<string, number>;
  }>({ totalWithTaxCents: 0, byCategory: {} });
  const [maintenance, setMaintenance] = useState<AdminMaintenanceLog[]>([]);
  const [labour, setLabour] = useState<AdminLabourLog[]>([]);
  const [labourSummary, setLabourSummary] = useState<{
    businessMinutes: number;
    businessCostCents: number;
    personalMinutes: number;
  }>({ businessMinutes: 0, businessCostCents: 0, personalMinutes: 0 });
  const [printers, setPrinters] = useState<AdminPrinterInfo[]>([]);
  const [orders, setOrders] = useState<AdminOrderListItem[]>([]);
  const [defaultRateCents, setDefaultRateCents] = useState(3000);

  const [categoryFilter, setCategoryFilter] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Expense form
  const [expDate, setExpDate] = useState(todayIso());
  const [expCategory, setExpCategory] = useState<ExpenseCategory>('filament_purchase');
  const [expVendor, setExpVendor] = useState('');
  const [expDesc, setExpDesc] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expTax, setExpTax] = useState('0');
  const [expPrinter, setExpPrinter] = useState('');
  const [expMethod, setExpMethod] = useState<ExpensePaymentMethod>('card');
  const [expReceipt, setExpReceipt] = useState('');
  const [savingExp, setSavingExp] = useState(false);

  // Maintenance form
  const [maintPrinter, setMaintPrinter] = useState('');
  const [maintDate, setMaintDate] = useState(todayIso());
  const [maintComponent, setMaintComponent] = useState<MaintenanceComponentType>('nozzle');
  const [maintTitle, setMaintTitle] = useState('');
  const [maintCost, setMaintCost] = useState('');
  const [maintHours, setMaintHours] = useState('');
  const [maintRecordExp, setMaintRecordExp] = useState(true);
  const [maintVendor, setMaintVendor] = useState('');
  const [maintNotes, setMaintNotes] = useState('');
  const [savingMaint, setSavingMaint] = useState(false);

  // Labour form & live stopwatch timer
  const [labDate, setLabDate] = useState(todayIso());
  const [labTask, setLabTask] = useState<LabourTaskType>('slicing');
  const [labOrder, setLabOrder] = useState('');
  const [labMinutes, setLabMinutes] = useState('30');
  const [labRate, setLabRate] = useState('30.00');
  const [labPersonal, setLabPersonal] = useState(false);
  const [labNotes, setLabNotes] = useState('');
  const [savingLab, setSavingLab] = useState(false);
  const [timerStartedAt, setTimerStartedAt] = useState<number | null>(null);
  const [timerElapsedSec, setTimerElapsedSec] = useState(0);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (timerStartedAt !== null) {
      timerRef.current = window.setInterval(() => {
        setTimerElapsedSec(Math.floor((Date.now() - timerStartedAt) / 1000));
      }, 500);
    } else if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    return () => {
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
    };
  }, [timerStartedAt]);

  const loadAll = useCallback(async (activeCat = categoryFilter) => {
    try {
      setError(null);
      const [expRes, maintRes, labRes, prRes, ordRes, setRes] = await Promise.all([
        api.listExpenses(activeCat ? { category: activeCat } : undefined),
        api.listMaintenance(),
        api.listLabour(),
        api.getPrinters(),
        api.listOrders(),
        api.getSettings(),
      ]);
      setExpenses(expRes.expenses);
      setExpSummary({
        totalWithTaxCents: expRes.summary.totalWithTaxCents,
        byCategory: expRes.summary.byCategory,
      });
      setMaintenance(maintRes.logs);
      setLabour(labRes.logs);
      setLabourSummary({
        businessMinutes: labRes.summary.businessMinutes,
        businessCostCents: labRes.summary.businessCostCents,
        personalMinutes: labRes.summary.personalMinutes,
      });
      setPrinters(prRes.printers);
      if (prRes.printers.length > 0 && !maintPrinter) {
        setMaintPrinter(String(prRes.printers[0]!.id));
      }
      setOrders(ordRes.orders);
      const rateCents = setRes.settings.finance?.labourHourlyRateCents ?? 3000;
      setDefaultRateCents(rateCents);
      setLabRate((rateCents / 100).toFixed(2));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load expenses and labour.');
    } finally {
      setLoading(false);
    }
  }, [categoryFilter, maintPrinter]);

  useEffect(() => {
    void loadAll(categoryFilter);
  }, [categoryFilter]);

  async function handleAddExpense(e: FormEvent) {
    e.preventDefault();
    if (!expDesc.trim()) return;
    setSavingExp(true);
    setNotice(null);
    setError(null);
    try {
      await api.createExpense({
        expenseDate: expDate,
        category: expCategory,
        vendor: expVendor.trim(),
        description: expDesc.trim(),
        amountCents: dollarsToCents(expAmount),
        taxCents: dollarsToCents(expTax),
        paymentMethod: expMethod,
        printerId: expPrinter ? Number(expPrinter) : null,
        receiptReference: expReceipt.trim(),
      });
      setExpVendor('');
      setExpDesc('');
      setExpAmount('');
      setExpTax('0');
      setExpReceipt('');
      setNotice('Expense saved to bookkeeping ledger.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save expense.');
    } finally {
      setSavingExp(false);
    }
  }

  async function handleDeleteExpense(id: number) {
    setError(null);
    try {
      await api.deleteExpense(id);
      setNotice('Expense removed.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete expense.');
    }
  }

  async function handleAddMaintenance(e: FormEvent) {
    e.preventDefault();
    if (!maintPrinter || !maintTitle.trim()) return;
    setSavingMaint(true);
    setNotice(null);
    setError(null);
    try {
      const res = await api.createMaintenance({
        printerId: Number(maintPrinter),
        performedAt: maintDate,
        componentType: maintComponent,
        title: maintTitle.trim(),
        costCents: dollarsToCents(maintCost),
        printerHoursAtService: maintHours.trim() ? Number(maintHours) : null,
        recordExpense: maintRecordExp,
        vendor: maintVendor.trim(),
        notes: maintNotes.trim(),
      });
      setMaintTitle('');
      setMaintCost('');
      setMaintHours('');
      setMaintVendor('');
      setMaintNotes('');
      setNotice(
        res.expenseId
          ? 'Maintenance logged and linked automatically in the Expenses ledger (no duplicate entry).'
          : 'Maintenance logged.',
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to log maintenance.');
    } finally {
      setSavingMaint(false);
    }
  }

  function handleToggleTimer() {
    if (timerStartedAt === null) {
      setTimerElapsedSec(0);
      setTimerStartedAt(Date.now());
    } else {
      const mins = Math.max(1, Math.round((Date.now() - timerStartedAt) / 60_000));
      setLabMinutes(String(mins));
      setTimerStartedAt(null);
      setNotice(`Timer stopped — populated ${mins} min. Save to log.`);
    }
  }

  async function handleAddLabour(e: FormEvent) {
    e.preventDefault();
    const mins = Number(labMinutes);
    if (!Number.isFinite(mins) || mins <= 0) return;
    setSavingLab(true);
    setNotice(null);
    setError(null);
    try {
      const rateCents = labRate.trim() ? dollarsToCents(labRate) : defaultRateCents;
      await api.createLabour({
        workDate: labDate,
        taskType: labTask,
        quoteId: labOrder ? Number(labOrder) : null,
        minutes: mins,
        hourlyRateCents: rateCents,
        isPersonal: labPersonal,
        notes: labNotes.trim(),
      });
      setLabNotes('');
      setLabOrder('');
      setNotice(
        labPersonal
          ? 'Personal labour logged (excluded from business profit).'
          : 'Hands-on business labour logged.',
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to log labour.');
    } finally {
      setSavingLab(false);
    }
  }

  const exportExpenseRows = () =>
    expenses.map((e) => ({
      date: e.expenseDate,
      category: e.categoryLabel,
      vendor: e.vendor,
      description: e.description,
      amount_cad: Number((e.amountCents / 100).toFixed(2)),
      tax_cad: Number((e.taxCents / 100).toFixed(2)),
      total_cad: Number((e.totalCents / 100).toFixed(2)),
      method: e.paymentMethodLabel,
      printer: e.printerName ?? '',
      receipt: e.receiptReference,
    }));

  const expHeaders = ['date', 'category', 'vendor', 'description', 'amount_cad', 'tax_cad', 'total_cad', 'method', 'printer', 'receipt'];

  return (
    <div className="stack-lg">
      <div className="row-between" style={{ flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1>Expenses &amp; Labour</h1>
          <p className="small muted">Track operating costs, printer maintenance, depreciation rates, and hands-on time (owner-only).</p>
        </div>
        <div className="row" style={{ gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => downloadCsv('cv3dp-expenses.csv', expHeaders, exportExpenseRows())}
          >
            Export CSV
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void downloadXlsx('cv3dp-expenses.xlsx', expHeaders, exportExpenseRows())}
          >
            Export Excel
          </button>
        </div>
      </div>

      {error && <div className="callout callout-danger small">{error}</div>}
      {notice && <div className="callout callout-ok small">{notice}</div>}

      <div className="grid-4">
        <div className="panel kpi-card">
          <span className="xsmall muted">Total Expenses</span>
          <div className="stat-value" style={{ fontSize: 'clamp(1.2rem, 2vw, 1.55rem)' }}>
            {formatCad(expSummary.totalWithTaxCents)}
          </div>
          <span className="xsmall soft">{expenses.length} entries</span>
        </div>
        <div className="panel kpi-card">
          <span className="xsmall muted">Filament Stock</span>
          <div className="stat-value" style={{ fontSize: 'clamp(1.2rem, 2vw, 1.55rem)' }}>
            {formatCad(expSummary.byCategory.filament_purchase ?? 0)}
          </div>
          <span className="xsmall soft">Cash purchases</span>
        </div>
        <div className="panel kpi-card">
          <span className="xsmall muted">Maintenance Parts</span>
          <div className="stat-value" style={{ fontSize: 'clamp(1.2rem, 2vw, 1.55rem)' }}>
            {formatCad(expSummary.byCategory.maintenance_parts ?? 0)}
          </div>
          <span className="xsmall soft">{maintenance.length} service logs</span>
        </div>
        <div className="panel kpi-card">
          <span className="xsmall muted">Business Labour</span>
          <div className="stat-value" style={{ fontSize: 'clamp(1.2rem, 2vw, 1.55rem)' }}>
            {formatCad(labourSummary.businessCostCents)}
          </div>
          <span className="xsmall soft mono">
            {labourSummary.businessMinutes} min ({labourSummary.personalMinutes}m personal)
          </span>
        </div>
      </div>

      <div className="row" style={{ gap: '8px', flexWrap: 'wrap' }}>
        <button
          id="tab-expenses"
          type="button"
          className={`btn btn-sm ${tab === 'expenses' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setTab('expenses')}
        >
          Expenses ({expenses.length})
        </button>
        <button
          id="tab-maintenance"
          type="button"
          className={`btn btn-sm ${tab === 'maintenance' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setTab('maintenance')}
        >
          Maintenance ({maintenance.length})
        </button>
        <button
          id="tab-labour"
          type="button"
          className={`btn btn-sm ${tab === 'labour' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setTab('labour')}
        >
          Hands-On Labour ({labour.length})
        </button>
      </div>

      {loading && <p className="small muted">Loading ledger...</p>}

      {tab === 'expenses' && (
        <div className="stack">
          <form className="panel stack" onSubmit={handleAddExpense}>
            <h2>+ Add Expense</h2>
            <div className="grid-3">
              <div className="field">
                <label htmlFor="exp-date">Date</label>
                <input id="exp-date" className="input" type="date" value={expDate} onChange={(e) => setExpDate(e.target.value)} required />
              </div>
              <div className="field">
                <label htmlFor="exp-category">Category</label>
                <select id="exp-category" className="select" value={expCategory} onChange={(e) => setExpCategory(e.target.value as ExpenseCategory)}>
                  {EXPENSE_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>{EXPENSE_CATEGORY_LABELS[cat]}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="exp-method">Payment Method</label>
                <select id="exp-method" className="select" value={expMethod} onChange={(e) => setExpMethod(e.target.value as ExpensePaymentMethod)}>
                  {EXPENSE_PAYMENT_METHODS.map((m) => (
                    <option key={m} value={m}>{EXPENSE_PAYMENT_METHOD_LABELS[m]}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="exp-vendor">Vendor (optional)</label>
                <input id="exp-vendor" className="input" placeholder="e.g. Bambu Lab Store Canada" value={expVendor} onChange={(e) => setExpVendor(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="exp-desc">Description</label>
                <input id="exp-desc" className="input" placeholder="e.g. PLA Basic Jade White 1kg spool" value={expDesc} onChange={(e) => setExpDesc(e.target.value)} required />
              </div>
            </div>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="exp-amount">Amount (CAD)</label>
                <input id="exp-amount" className="input mono" type="number" step="0.01" min="0" placeholder="22.99" value={expAmount} onChange={(e) => setExpAmount(e.target.value)} required />
              </div>
              <div className="field">
                <label htmlFor="exp-tax">Tax Paid (CAD)</label>
                <input id="exp-tax" className="input mono" type="number" step="0.01" min="0" value={expTax} onChange={(e) => setExpTax(e.target.value)} />
              </div>
            </div>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="exp-printer">Printer (optional)</label>
                <select id="exp-printer" className="select" value={expPrinter} onChange={(e) => setExpPrinter(e.target.value)}>
                  <option value="">General studio</option>
                  {printers.map((p) => (
                    <option key={p.id} value={String(p.id)}>{p.name}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="exp-receipt">Receipt Ref #</label>
                <input id="exp-receipt" className="input" placeholder="Invoice / order #" value={expReceipt} onChange={(e) => setExpReceipt(e.target.value)} />
              </div>
            </div>
            <div>
              <button id="exp-save-btn" type="submit" className="btn btn-primary btn-sm" disabled={savingExp}>
                {savingExp ? 'Saving...' : 'Save Expense'}
              </button>
            </div>
          </form>

          <div className="panel stack">
            <div className="row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>
              <h2>Expense Ledger</h2>
              <select className="select" style={{ width: 'auto', minWidth: '170px' }} value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
                <option value="">All categories</option>
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{EXPENSE_CATEGORY_LABELS[c]}</option>
                ))}
              </select>
            </div>
            {expenses.length === 0 ? (
              <p className="small muted">No expenses logged yet.</p>
            ) : (
              <div className="stack-sm">
                {expenses.map((e) => (
                  <div key={e.id} className="workbench-plate" style={{ padding: '12px', gap: '6px' }}>
                    <div className="row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>
                      <div>
                        <strong className="small">{e.description}</strong>
                        <div className="xsmall soft mono">
                          {e.expenseDate} · {e.categoryLabel}
                          {e.vendor ? ` · ${e.vendor}` : ''}
                          {e.printerName ? ` · ${e.printerName}` : ''}
                        </div>
                      </div>
                      <div className="row" style={{ gap: '8px', alignItems: 'center' }}>
                        <strong className="small mono">{formatCad(e.totalCents)}</strong>
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void handleDeleteExpense(e.id)}>
                          Delete
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'maintenance' && (
        <div className="stack">
          <form className="panel stack" onSubmit={handleAddMaintenance}>
            <h2>+ Log Printer Maintenance</h2>
            <div className="grid-3">
              <div className="field">
                <label htmlFor="maint-printer">Printer</label>
                <select id="maint-printer" className="select" value={maintPrinter} onChange={(e) => setMaintPrinter(e.target.value)}>
                  {printers.map((p) => (
                    <option key={p.id} value={String(p.id)}>{p.name}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="maint-date">Date</label>
                <input id="maint-date" className="input" type="date" value={maintDate} onChange={(e) => setMaintDate(e.target.value)} required />
              </div>
              <div className="field">
                <label htmlFor="maint-component">Component</label>
                <select id="maint-component" className="select" value={maintComponent} onChange={(e) => setMaintComponent(e.target.value as MaintenanceComponentType)}>
                  {MAINTENANCE_COMPONENT_TYPES.map((ct) => (
                    <option key={ct} value={ct}>{MAINTENANCE_COMPONENT_LABELS[ct]}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid-3">
              <div className="field">
                <label htmlFor="maint-title">Work Performed</label>
                <input id="maint-title" className="input" placeholder="e.g. Replaced 0.4mm hardened nozzle" value={maintTitle} onChange={(e) => setMaintTitle(e.target.value)} required />
              </div>
              <div className="field">
                <label htmlFor="maint-cost">Part Cost (CAD)</label>
                <input id="maint-cost" className="input mono" type="number" step="0.01" min="0" placeholder="19.99" value={maintCost} onChange={(e) => setMaintCost(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="maint-hours">Printer Hours (optional)</label>
                <input id="maint-hours" className="input mono" type="number" step="0.1" min="0" placeholder="Auto" value={maintHours} onChange={(e) => setMaintHours(e.target.value)} />
              </div>
            </div>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="maint-vendor">Vendor (optional)</label>
                <input id="maint-vendor" className="input" value={maintVendor} onChange={(e) => setMaintVendor(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="maint-notes">Notes (optional)</label>
                <input id="maint-notes" className="input" value={maintNotes} onChange={(e) => setMaintNotes(e.target.value)} />
              </div>
            </div>
            <label className="checkbox-row" style={{ minHeight: 'auto', padding: 0 }}>
              <input id="maint-record-expense" type="checkbox" checked={maintRecordExp} onChange={(e) => setMaintRecordExp(e.target.checked)} />
              <span className="small">Also add to Expenses ledger automatically (prevents double-entry)</span>
            </label>
            <div>
              <button id="maint-save-btn" type="submit" className="btn btn-primary btn-sm" disabled={savingMaint}>
                {savingMaint ? 'Saving...' : 'Save Maintenance Log'}
              </button>
            </div>
          </form>

          <div className="panel stack">
            <h2>Depreciation Rates &amp; Service History</h2>
            <div className="finance-grid">
              {printers.map((p) => {
                const dep = calculateDepreciationPerHourCents(p.purchaseCostCents, p.residualValueCents, p.usefulHours);
                return (
                  <div key={p.id} className="threshold-card">
                    <strong className="small">{p.name}</strong>
                    <div className="xsmall mono muted">
                      {formatCad(dep)}/hr ({formatCad(p.purchaseCostCents)} − {formatCad(p.residualValueCents)} ÷ {p.usefulHours} h)
                    </div>
                  </div>
                );
              })}
            </div>
            {maintenance.length === 0 ? (
              <p className="small muted">No maintenance logs recorded yet.</p>
            ) : (
              <div className="stack-sm">
                {maintenance.map((m) => (
                  <div key={m.id} className="workbench-plate" style={{ padding: '12px', gap: '4px' }}>
                    <div className="row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>
                      <div>
                        <strong className="small">{m.title}</strong>
                        <div className="xsmall soft mono">
                          {m.performedAt} · {m.printerName} · {m.componentLabel}
                          {m.printerHoursAtService !== null ? ` · ${m.printerHoursAtService} h` : ''}
                        </div>
                      </div>
                      <div className="row" style={{ gap: '8px' }}>
                        <strong className="small mono">{formatCad(m.costCents)}</strong>
                        {m.expenseId && <span className="badge badge-ok">In Expenses</span>}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'labour' && (
        <div className="stack">
          <form className="panel stack" onSubmit={handleAddLabour}>
            <div className="row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>
              <h2>+ Log Hands-On Labour</h2>
              <button id="labour-timer-btn" type="button" className={`btn btn-sm ${timerStartedAt !== null ? 'btn-danger' : 'btn-secondary'}`} onClick={handleToggleTimer}>
                {timerStartedAt !== null
                  ? `Stop Timer (${Math.floor(timerElapsedSec / 60)}:${String(timerElapsedSec % 60).padStart(2, '0')})`
                  : 'Start Live Timer'}
              </button>
            </div>
            <div className="grid-3">
              <div className="field">
                <label htmlFor="lab-date">Work Date</label>
                <input id="lab-date" className="input" type="date" value={labDate} onChange={(e) => setLabDate(e.target.value)} required />
              </div>
              <div className="field">
                <label htmlFor="lab-task">Task</label>
                <select id="lab-task" className="select" value={labTask} onChange={(e) => setLabTask(e.target.value as LabourTaskType)}>
                  {LABOUR_TASK_TYPES.map((t) => (
                    <option key={t} value={t}>{LABOUR_TASK_LABELS[t]}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="lab-order">Order (optional)</label>
                <select id="lab-order" className="select" value={labOrder} onChange={(e) => setLabOrder(e.target.value)}>
                  <option value="">General studio work</option>
                  {orders.map((o) => (
                    <option key={o.id} value={String(o.id)}>{o.quoteNumber} · {o.customerName}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid-3">
              <div className="field">
                <label htmlFor="lab-minutes">Minutes</label>
                <input id="lab-minutes" className="input mono" type="number" step="1" min="1" value={labMinutes} onChange={(e) => setLabMinutes(e.target.value)} required />
              </div>
              <div className="field">
                <label htmlFor="lab-rate">Hourly Rate (CAD)</label>
                <input id="lab-rate" className="input mono" type="number" step="0.5" min="0" value={labRate} onChange={(e) => setLabRate(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="lab-notes">Notes (optional)</label>
                <input id="lab-notes" className="input" placeholder="e.g. Support removal & sanding" value={labNotes} onChange={(e) => setLabNotes(e.target.value)} />
              </div>
            </div>
            <label className="checkbox-row" style={{ minHeight: 'auto', padding: 0 }}>
              <input id="lab-personal" type="checkbox" checked={labPersonal} onChange={(e) => setLabPersonal(e.target.checked)} />
              <span className="small">Personal project (excluded from business profit)</span>
            </label>
            <div>
              <button id="lab-save-btn" type="submit" className="btn btn-primary btn-sm" disabled={savingLab}>
                {savingLab ? 'Saving...' : 'Save Labour Log'}
              </button>
            </div>
          </form>

          <div className="panel stack">
            <h2>Labour History</h2>
            {labour.length === 0 ? (
              <p className="small muted">No hands-on labour logged yet.</p>
            ) : (
              <div className="stack-sm">
                {labour.map((l) => (
                  <div key={l.id} className="workbench-plate" style={{ padding: '12px', gap: '4px' }}>
                    <div className="row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>
                      <div>
                        <strong className="small">{l.taskLabel}</strong>
                        <div className="xsmall soft mono">
                          {l.workDate} · {l.minutes} min
                          {l.quoteNumber ? ` · ${l.quoteNumber}` : ''}
                          {l.notes ? ` · ${l.notes}` : ''}
                        </div>
                      </div>
                      <div className="row" style={{ gap: '8px' }}>
                        <span className={`badge ${l.isPersonal ? 'badge-warn' : 'badge-ok'}`}>
                          {l.isPersonal ? 'Personal' : formatCad(l.costCents)}
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
