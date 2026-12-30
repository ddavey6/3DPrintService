import { useCallback, useEffect, useState } from 'react';
import { SPOOL_LOCATION_LABELS, formatCad, type SpoolLocation } from '@cv3dp/core';
import { Link } from 'react-router-dom';
import {
  api,
  type AdminPrinterInfo,
  type AdminSpool,
  type BridgeTokenItem,
  type PrintJobItem,
  type SimulateScenario,
} from '../../api/client.ts';
import { ColourSwatch } from '../../components/ColourSwatch.tsx';

function formatShortTime(iso: string | null): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-CA', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function sourceBadgeLabel(src: string | null): string {
  if (src === 'scale' || src === 'physical_weighing') return 'Kitchen scale (protected)';
  if (src === 'print_deduction') return 'Print deduction';
  if (src === 'ams_sync') return 'AMS est.';
  if (!src) return 'Unlinked';
  return src.replace(/_/g, ' ');
}

function formatTempC(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '—';
  const rounded = Math.round(val * 10) / 10;
  return `${rounded}°C`;
}

const WINDOWS_BRIDGE_COMMANDS: Array<{
  id: string;
  title: string;
  description: string;
  command: string;
}> = [
  {
    id: 'install-autostart',
    title: 'Install & Start Silently on Windows Login',
    description:
      'Runs the bridge invisibly in the background (~30–50 MB RAM, ~0% CPU) every time you sign into Windows. Close any open bridge PowerShell window first.',
    command: [
      '$node = (Get-Command node).Source',
      '$vbsPath = "$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\CV3DP-Bambu-Bridge.vbs"',
      '@"',
      'Set sh = CreateObject("WScript.Shell")',
      'sh.CurrentDirectory = "C:\\cv3dp-bridge"',
      'sh.Run """$node"" bridge.mjs bridge.config.json", 0, False',
      '"@ | Set-Content -Path $vbsPath -Encoding ASCII',
      'Start-Process wscript.exe -ArgumentList "`"$vbsPath`""',
      'Write-Host "Installed & started silently!" -ForegroundColor Green',
    ].join('\n'),
  },
  {
    id: 'check-running',
    title: 'Check if the Bridge Is Running',
    description: 'Shows the background Node process ID and memory usage (in MB). Empty output means it is stopped.',
    command:
      'Get-CimInstance Win32_Process -Filter "Name=\'node.exe\'" | Where-Object CommandLine -like "*bridge.mjs*" | Select-Object ProcessId, @{Name="RAM_MB";Expression={[math]::Round($_.WorkingSetSize/1MB,1)}}',
  },
  {
    id: 'edit-config',
    title: 'Edit Bridge Config (Tokens, IPs, or Production URL)',
    description: 'Opens C:\\cv3dp-bridge\\bridge.config.json in Notepad. Restart the bridge after saving changes.',
    command: 'notepad C:\\cv3dp-bridge\\bridge.config.json',
  },
  {
    id: 'restart-silent',
    title: 'Restart Silent Bridge (After Editing Config)',
    description: 'Stops the existing background bridge and launches a fresh copy with your updated config.',
    command: [
      'Get-CimInstance Win32_Process -Filter "Name=\'node.exe\'" | Where-Object CommandLine -like "*bridge.mjs*" | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }',
      'Start-Process wscript.exe -ArgumentList "`"$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\CV3DP-Bambu-Bridge.vbs`""',
    ].join('\n'),
  },
  {
    id: 'run-visible',
    title: 'Run Bridge in a Visible Window (Troubleshooting)',
    description: 'Shows live connection and spool-sync messages in PowerShell. Press Ctrl+C to stop.',
    command: 'Set-Location C:\\cv3dp-bridge\nnode bridge.mjs bridge.config.json',
  },
  {
    id: 'stop-remove',
    title: 'Stop Bridge & Remove Auto-Start',
    description: 'Stops the background bridge immediately and deletes the Windows Startup shortcut.',
    command: [
      'Remove-Item "$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\CV3DP-Bambu-Bridge.vbs" -ErrorAction SilentlyContinue',
      'Get-CimInstance Win32_Process -Filter "Name=\'node.exe\'" | Where-Object CommandLine -like "*bridge.mjs*" | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }',
    ].join('\n'),
  },
  {
    id: 'update-scripts',
    title: 'Update Bridge Scripts from GitHub (Keeps Your Config)',
    description: 'Refreshes the 3 zero-dependency bridge scripts in C:\\cv3dp-bridge without touching bridge.config.json.',
    command: [
      'Set-Location C:\\cv3dp-bridge',
      '$base = "https://raw.githubusercontent.com/ddavey6/3DPrintService/main/tools/bambu-bridge"',
      'Invoke-WebRequest "$base/mqtt-readonly.mjs" -OutFile mqtt-readonly.mjs',
      'Invoke-WebRequest "$base/poc-probe.mjs" -OutFile poc-probe.mjs',
      'Invoke-WebRequest "$base/bridge.mjs" -OutFile bridge.mjs',
    ].join('\n'),
  },
];

export function AdminPrintersPage() {
  const [printers, setPrinters] = useState<AdminPrinterInfo[]>([]);
  const [tokens, setTokens] = useState<BridgeTokenItem[]>([]);
  const [jobs, setJobs] = useState<PrintJobItem[]>([]);
  const [spools, setSpools] = useState<AdminSpool[]>([]);
  const [jobFilter, setJobFilter] = useState<'all' | 'unreconciled' | 'business' | 'personal' | 'failed'>('all');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Per-printer inline manual edit state
  const [editingPrinterId, setEditingPrinterId] = useState<number | null>(null);
  const [editStatus, setEditStatus] = useState('idle');
  const [editNotes, setEditNotes] = useState('');
  const [editPurchaseDollars, setEditPurchaseDollars] = useState('');
  const [editUsefulHours, setEditUsefulHours] = useState('');
  const [editResidualDollars, setEditResidualDollars] = useState('');
  const [savingPrinter, setSavingPrinter] = useState(false);

  // Untagged slot linking selections keyed by `${printerId}:${location}:${slotIndex}`
  const [slotSpoolPick, setSlotSpoolPick] = useState<Record<string, string>>({});

  // Bridge tokens & PowerShell copy feedback
  const [tokenLabel, setTokenLabel] = useState('');
  const [newPlaintextToken, setNewPlaintextToken] = useState<string | null>(null);
  const [busyToken, setBusyToken] = useState(false);
  const [copiedCmdId, setCopiedCmdId] = useState<string | null>(null);

  // Simulator
  const [simPrinter, setSimPrinter] = useState('X2D');
  const [simBusy, setSimBusy] = useState<string | null>(null);
  const [simResult, setSimResult] = useState<{ ok: boolean; text: string } | null>(null);

  // Manual offline print job form
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualPrinterId, setManualPrinterId] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualClass, setManualClass] = useState<'business' | 'personal' | 'failed'>('personal');
  const [manualSpoolId, setManualSpoolId] = useState('');
  const [manualGrams, setManualGrams] = useState('');
  const [manualMinutes, setManualMinutes] = useState('60');
  const [manualNotes, setManualNotes] = useState('');
  const [savingManual, setSavingManual] = useState(false);

  // Inline print job reconciliation state keyed by job.id
  const [recState, setRecState] = useState<
    Record<number, { classification: 'business' | 'personal' | 'failed'; spoolId: string; grams: string; skip: boolean }>
  >({});
  const [reconcilingJobId, setReconcilingJobId] = useState<number | null>(null);

  const loadAll = useCallback(async (activeFilter = jobFilter) => {
    try {
      setError(null);
      const [pr, tk, jb, sp] = await Promise.all([
        api.getPrinters(),
        api.listBridgeTokens(),
        api.listPrintJobs(activeFilter),
        api.listSpools({ status: 'active' }),
      ]);
      setPrinters(pr.printers);
      setTokens(tk.tokens);
      setJobs(jb.jobs);
      setSpools(sp.spools);
      if (pr.printers.length > 0 && !manualPrinterId) {
        setManualPrinterId(String(pr.printers[0]!.id));
      }
      setRecState((prev) => {
        const next = { ...prev };
        for (const j of jb.jobs) {
          if (!next[j.id]) {
            const defaultClass: 'business' | 'personal' | 'failed' =
              j.jobType === 'failed' || j.gcodeState === 'FAILED'
                ? 'failed'
                : j.jobType === 'personal'
                  ? 'personal'
                  : 'business';
            next[j.id] = {
              classification: defaultClass,
              spoolId: j.spoolId ? String(j.spoolId) : sp.spools[0] ? String(sp.spools[0].id) : '',
              grams: j.estimatedGrams !== null ? String(j.estimatedGrams) : '',
              skip: false,
            };
          }
        }
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load printer sync data.');
    } finally {
      setLoading(false);
    }
  }, [jobFilter, manualPrinterId]);

  useEffect(() => {
    void loadAll(jobFilter);
  }, [jobFilter]);

  const anyHardwareVerified = printers.some((p) => p.syncVerifiedOnHardware);

  async function handleSavePrinter(printerId: number) {
    setSavingPrinter(true);
    setNotice(null);
    setError(null);
    try {
      const payload: {
        availabilityStatus: string;
        notes: string;
        purchaseCostCents?: number;
        usefulHours?: number;
        residualValueCents?: number;
      } = { availabilityStatus: editStatus, notes: editNotes };
      if (editPurchaseDollars.trim()) payload.purchaseCostCents = Math.max(0, Math.round(Number(editPurchaseDollars) * 100));
      if (editUsefulHours.trim()) payload.usefulHours = Math.max(1, Math.round(Number(editUsefulHours)));
      if (editResidualDollars.trim()) payload.residualValueCents = Math.max(0, Math.round(Number(editResidualDollars) * 100));
      await api.updatePrinter(printerId, payload);
      setEditingPrinterId(null);
      setNotice('Printer status, depreciation, and notes saved.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update printer.');
    } finally {
      setSavingPrinter(false);
    }
  }

  async function handleLinkSlot(printerId: number, location: SpoolLocation, amsSlot: number | null) {
    const key = `${printerId}:${location}:${amsSlot ?? 'ext'}`;
    const chosenId = Number(slotSpoolPick[key] || '');
    if (!chosenId) {
      setError('Choose a spool before linking this slot.');
      return;
    }
    setError(null);
    setNotice(null);
    try {
      const res = await api.linkPrinterSlot(printerId, { spoolId: chosenId, location, amsSlot });
      setNotice(`Linked ${res.spoolCode} to ${SPOOL_LOCATION_LABELS[location]}${amsSlot ? ` slot ${amsSlot}` : ''}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to link spool to slot.');
    }
  }

  async function handleCreateToken(e: React.FormEvent) {
    e.preventDefault();
    const label = tokenLabel.trim();
    if (label.length < 2) {
      setError('Enter a descriptive token label (at least 2 characters).');
      return;
    }
    setBusyToken(true);
    setError(null);
    try {
      const res = await api.createBridgeToken(label);
      setNewPlaintextToken(res.plaintextToken);
      setTokenLabel('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create bridge token.');
    } finally {
      setBusyToken(false);
    }
  }

  async function handleRevokeToken(id: number) {
    setError(null);
    try {
      await api.revokeBridgeToken(id);
      setNotice('Bridge token revoked.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke token.');
    }
  }

  async function runSimulation(scenario: SimulateScenario) {
    setSimBusy(scenario);
    setSimResult(null);
    setError(null);
    try {
      const res = await api.simulateBambuSync(simPrinter, scenario);
      await loadAll();
      if (scenario === 'sync_error') {
        setSimResult({ ok: true, text: `[Simulated] ${res.message ?? 'Sync error logged.'}` });
      } else if (res.ignoredStale) {
        setSimResult({ ok: true, text: `Stale reading ignored — ${res.reason ?? 'protected newer data.'}` });
      } else {
        const parts = [
          `[Simulated] ${simPrinter} (${scenario})`,
          `matched ${res.spoolsMatched ?? 0}`,
          `created ${res.spoolsCreated ?? 0}`,
          `updated ${res.spoolsUpdated ?? 0}`,
          `removed ${res.spoolsRemoved ?? 0}`,
          (res.spoolsPreservedHigherReliability ?? 0) > 0
            ? `preserved scale weight on ${res.spoolsPreservedHigherReliability}`
            : null,
          (res.unopenedArchived ?? 0) > 0 ? `auto-archived ${res.unopenedArchived} unopened box(es)` : null,
          res.jobEvent ? `job ${res.jobEvent}` : null,
        ].filter(Boolean);
        const warnText = res.warnings && res.warnings.length > 0 ? ` — ${res.warnings.join(' ')}` : '';
        setSimResult({ ok: true, text: `${parts.join(' · ')}${warnText}` });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Simulation failed.';
      setSimResult({ ok: false, text: msg });
    } finally {
      setSimBusy(null);
    }
  }

  async function handleCreateManualJob(e: React.FormEvent) {
    e.preventDefault();
    const pId = Number(manualPrinterId);
    const dur = Number(manualMinutes);
    const g = manualGrams.trim() ? Number(manualGrams) : undefined;
    if (!pId || !manualName.trim() || !Number.isFinite(dur) || dur <= 0) {
      setError('Select a printer, enter a job name, and enter duration in minutes.');
      return;
    }
    setSavingManual(true);
    setError(null);
    try {
      const res = await api.createManualPrintJob({
        printerId: pId,
        subtaskName: manualName.trim(),
        classification: manualClass,
        spoolId: manualSpoolId ? Number(manualSpoolId) : undefined,
        grams: g,
        durationMinutes: dur,
        notes: manualNotes.trim(),
      });
      setManualName('');
      setManualGrams('');
      setManualNotes('');
      setShowManualForm(false);
      setNotice(
        res.deductionSkippedReason
          ? `Logged offline print job (${res.deductionSkippedReason}).`
          : 'Logged offline print job and updated printer hours.',
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to log print job.');
    } finally {
      setSavingManual(false);
    }
  }

  async function handleReconcileJob(job: PrintJobItem) {
    const form = recState[job.id];
    if (!form) return;
    setReconcilingJobId(job.id);
    setError(null);
    setNotice(null);
    try {
      const gramsVal = form.grams.trim() ? Number(form.grams) : undefined;
      const res = await api.reconcilePrintJob(job.id, {
        classification: form.classification,
        spoolId: form.spoolId ? Number(form.spoolId) : undefined,
        grams: gramsVal,
        skipFilamentDeduction: form.skip,
      });
      setNotice(
        res.deductionSkippedReason
          ? `Reconciled "${job.subtaskName}" (${res.deductionSkippedReason}).`
          : `Reconciled "${job.subtaskName}" as ${res.jobType} (${res.grams} g).`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reconcile print job.');
    } finally {
      setReconcilingJobId(null);
    }
  }

  const unreconciledCount = jobs.filter((j) => !j.filamentReconciled).length;

  return (
    <div className="stack-lg">
      <div className="row-between" style={{ gap: '12px', flexWrap: 'wrap' }}>
        <div>
          <h1>Printers &amp; Sync</h1>
          <p className="small muted">
            Read-only Bambu Lab MQTT monitoring, AMS slot tracking, and print job filament reconciliation.
          </p>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadAll()}>
          Refresh
        </button>
      </div>

      {!anyHardwareVerified ? (
        <div id="hardware-poc-banner" className="callout callout-warn small">
          <strong>PoC Ready — Awaiting First Live Test on Your X2D &amp; A1 Mini.</strong>{' '}
          The read-only MQTT bridge and dashboard are built and tested against simulated payloads. Hardware verification only flips to <em>Verified</em> once real telemetry arrives from your LAN bridge — never from the simulator. Manual inventory and offline print logging always work with printers off.
        </div>
      ) : (
        <div id="hardware-poc-banner" className="callout callout-ok small">
          <strong>Live Hardware Sync Verified.</strong> Real read-only telemetry has been received from your Bambu Lab printer bridge.
        </div>
      )}

      {error && <div className="callout callout-danger small">{error}</div>}
      {notice && <div className="callout callout-ok small">{notice}</div>}
      {loading && <p className="muted small">Loading printers...</p>}

      <div className="grid-2">
        {printers.map((p) => {
          const depPerHr =
            p.usefulHours > 0
              ? Math.round((p.purchaseCostCents - p.residualValueCents) / p.usefulHours)
              : 0;
          const live = p.liveState;
          const trays = live?.trays ?? [];
          const isEditing = editingPrinterId === p.id;

          return (
            <div key={p.id} id={`printer-card-${p.code}`} className="panel stack">
              <div className="row-between" style={{ gap: '8px', flexWrap: 'wrap' }}>
                <div>
                  <h2 style={{ marginBottom: '2px' }}>{p.name}</h2>
                  <div className="xsmall soft mono">
                    {p.code}
                    {p.firmwareVersion ? ` · FW ${p.firmwareVersion}` : ''} ·{' '}
                    {p.syncVerifiedOnHardware ? 'Hardware verified' : 'Simulated / unverified'}
                  </div>
                </div>
                <div className="row" style={{ gap: '6px', flexWrap: 'wrap' }}>
                  <span id={`printer-sync-health-${p.code}`} className={`sync-pill ${p.syncHealth.health}`}>
                    {p.syncHealth.label}
                  </span>
                  <span
                    className={`badge ${
                      p.availabilityStatus === 'error' || p.availabilityStatus === 'offline'
                        ? 'badge-danger'
                        : p.availabilityStatus === 'paused' || p.availabilityStatus === 'maintenance'
                          ? 'badge-warn'
                          : 'badge-accent'
                    }`}
                  >
                    {p.availabilityStatus}
                  </span>
                </div>
              </div>

              {p.lastSyncError && (
                <div className="callout callout-danger xsmall">
                  <strong>Sync error:</strong> {p.lastSyncError}
                </div>
              )}

              <div className="xsmall muted">
                Last sync: <strong>{formatShortTime(p.lastSyncAt)}</strong>
                {p.syncHealth.ageMinutes !== null ? ` (${p.syncHealth.ageMinutes} min ago)` : ''}
                {live?.isSimulated && (
                  <span className="badge badge-warn" style={{ marginLeft: '6px' }}>
                    Simulated
                  </span>
                )}
              </div>

              {live && (
                <div className="stack-sm">
                  <div className="printer-temp-grid">
                    <div className="printer-temp-box">
                      <div className="xsmall soft">Nozzle</div>
                      <div className="small mono" style={{ fontWeight: 700 }}>
                        {formatTempC(live.nozzleTempC)}
                      </div>
                    </div>
                    <div className="printer-temp-box">
                      <div className="xsmall soft">Bed</div>
                      <div className="small mono" style={{ fontWeight: 700 }}>
                        {formatTempC(live.bedTempC)}
                      </div>
                    </div>
                    <div className="printer-temp-box">
                      <div className="xsmall soft">{p.isEnclosed ? 'Chamber' : 'AMS Humidity'}</div>
                      <div className="small mono" style={{ fontWeight: 700 }}>
                        {p.isEnclosed
                          ? formatTempC(live.chamberTempC)
                          : live.amsHumidityLevel !== null
                            ? `${live.amsHumidityLevel}%`
                            : '—'}
                      </div>
                    </div>
                  </div>

                  {p.isEnclosed && (live.amsHumidityLevel !== null || live.amsTempC !== null) && (
                    <div className="xsmall muted mono">
                      AMS 2 Pro: Humidity {live.amsHumidityLevel ?? '—'}% · Temp {formatTempC(live.amsTempC)}
                      {live.amsDryTimeMinutes ? ` · Drying ${live.amsDryTimeMinutes}m left` : ''}
                    </div>
                  )}

                  {live.activeJob && (
                    <div className="workbench-plate" style={{ padding: '10px 12px', gap: '6px' }}>
                      <div className="row-between" style={{ gap: '8px', flexWrap: 'wrap' }}>
                        <strong className="xsmall">{live.activeJob.subtaskName || 'Active print job'}</strong>
                        <span
                          className={`badge ${
                            live.activeJob.gcodeState === 'FAILED'
                              ? 'badge-danger'
                              : live.activeJob.gcodeState === 'PAUSE'
                                ? 'badge-warn'
                                : live.activeJob.gcodeState === 'FINISH'
                                  ? 'badge-ok'
                                  : 'badge-accent'
                          }`}
                        >
                          {live.activeJob.gcodeState}
                        </span>
                      </div>
                      {live.progressPercent !== null && (
                        <>
                          <div className="progress-track">
                            <div
                              className="progress-fill"
                              style={{ width: `${Math.max(0, Math.min(100, live.progressPercent))}%` }}
                            />
                          </div>
                          <div className="xsmall soft mono">
                            {Math.round(live.progressPercent)}% complete
                            {live.remainingMinutes !== null ? ` · ~${live.remainingMinutes} min left` : ''}
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="stack-sm">
                <div className="row-between" style={{ gap: '8px', flexWrap: 'wrap' }}>
                  <strong className="small">AMS Trays &amp; Loaded Spools</strong>
                  <span className="xsmall soft">
                    {live?.isAmsLite
                      ? 'AMS Lite (no % est.)'
                      : live && !live.remainEstimateEnabled
                        ? 'Remaining % estimator OFF'
                        : 'AMS % is est. only'}
                  </span>
                </div>

                {trays.length > 0 ? (
                  <div id={`ams-trays-${p.code}`} className="ams-tray-grid">
                    {trays.map((t) => {
                      const slotKey = `${p.id}:${t.location}:${t.slotIndex ?? 'ext'}`;
                      const slotLabel =
                        t.slotIndex !== null
                          ? `Slot ${t.slotIndex}`
                          : t.location === 'external_spool_holder'
                            ? 'External'
                            : 'Tray';

                      if (t.isEmpty) {
                        return (
                          <div key={slotKey} className="ams-tray-card empty">
                            <div className="xsmall mono" style={{ fontWeight: 700 }}>{slotLabel}</div>
                            <div className="xsmall">Empty slot</div>
                          </div>
                        );
                      }

                      const isProtected =
                        t.measurementDecision === 'preserved_higher_reliability' ||
                        t.linkedMeasurementSource === 'scale' ||
                        t.linkedMeasurementSource === 'physical_weighing';

                      return (
                        <div key={slotKey} className="ams-tray-card">
                          <div className="row-between" style={{ gap: '6px' }}>
                            <div className="row" style={{ gap: '7px', minWidth: 0 }}>
                              <ColourSwatch hex={t.colourHex || '#94A3B8'} size={20} />
                              <span className="xsmall" style={{ fontWeight: 700 }}>
                                {slotLabel}: {t.subBrands || t.trayType || t.materialCode}
                              </span>
                            </div>
                            {t.remainPercent !== null && (
                              <span className="xsmall mono muted">AMS est. {t.remainPercent}%</span>
                            )}
                          </div>

                          {t.remainPercent !== null && (
                            <div className="progress-track" style={{ height: '6px' }}>
                              <div
                                className="progress-fill"
                                style={{ width: `${Math.max(0, Math.min(100, t.remainPercent))}%` }}
                              />
                            </div>
                          )}

                          {t.linkedSpoolId ? (
                            <div className="stack-xs">
                              <div className="xsmall mono">
                                <Link to="/admin/inventory">{t.linkedSpoolCode}</Link> ·{' '}
                                <strong>{t.linkedRemainingG} g</strong>
                                {t.linkedReservedG ? ` (${t.linkedReservedG} g resv.)` : ''}
                              </div>
                              <div className="row" style={{ gap: '4px', flexWrap: 'wrap' }}>
                                <span
                                  className={`badge ${isProtected ? 'badge-ok' : 'badge-accent'}`}
                                  style={{ fontSize: '0.68rem' }}
                                >
                                  {sourceBadgeLabel(t.linkedMeasurementSource)}
                                </span>
                                {!t.rfidUid && (
                                  <span className="badge badge-warn" style={{ fontSize: '0.68rem' }}>
                                    Untagged (linked)
                                  </span>
                                )}
                              </div>
                            </div>
                          ) : (
                            <div className="stack-xs">
                              <div className="xsmall" style={{ color: 'var(--color-warn-ink)' }}>
                                {t.rfidUid ? 'Pending match' : 'Untagged spool — link to inventory:'}
                              </div>
                              <div className="row" style={{ gap: '6px', flexWrap: 'wrap' }}>
                                <select
                                  className="select"
                                  aria-label={`Select spool for ${p.code} ${slotLabel}`}
                                  style={{ flex: '1 1 110px', fontSize: '0.78rem', padding: '5px 8px' }}
                                  value={slotSpoolPick[slotKey] ?? ''}
                                  onChange={(e) =>
                                    setSlotSpoolPick((prev) => ({ ...prev, [slotKey]: e.target.value }))
                                  }
                                >
                                  <option value="">Pick spool...</option>
                                  {spools.map((s) => (
                                    <option key={s.id} value={String(s.id)}>
                                      {s.spoolCode} · {s.colourName} ({s.remainingG} g)
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  onClick={() => void handleLinkSlot(p.id, t.location, t.slotIndex)}
                                >
                                  Link
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : p.loadedSpools.length > 0 ? (
                  <div className="ams-tray-grid">
                    {p.loadedSpools.map((s) => (
                      <div key={s.id} className="ams-tray-card">
                        <div className="row" style={{ gap: '7px' }}>
                          <ColourSwatch hex={s.swatchHex || '#94A3B8'} size={18} />
                          <span className="xsmall" style={{ fontWeight: 700 }}>
                            {s.amsSlot ? `Slot ${s.amsSlot}` : 'External'}: {s.spoolCode}
                          </span>
                        </div>
                        <div className="xsmall muted">
                          {s.materialCode.replace(/_/g, ' ')} — {s.colourName}
                        </div>
                        <div className="xsmall mono">
                          {s.remainingG} g · {s.availableG} g avail
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="xsmall soft">
                    No telemetry received yet. Run the bridge probe on your LAN or test with the simulator below.
                  </p>
                )}
              </div>

              <ul className="spec-list">
                <li>
                  <span className="spec-label">Build volume</span>
                  <span className="spec-value">
                    {p.buildVolumeSingle.x}×{p.buildVolumeSingle.y}×{p.buildVolumeSingle.z} mm
                    {p.buildVolumeDual
                      ? ` (dual ${p.buildVolumeDual.x}×${p.buildVolumeDual.y}×${p.buildVolumeDual.z})`
                      : ''}
                  </span>
                </li>
                <li>
                  <span className="spec-label">AMS / Enclosure</span>
                  <span className="spec-value">
                    {p.amsModel ?? 'External spool'} ·{' '}
                    {p.isEnclosed ? `${p.maxChamberTempC} °C chamber` : 'Open frame'}
                  </span>
                </li>
                <li>
                  <span className="spec-label">Operating hours / Failures</span>
                  <span className="spec-value mono">
                    {p.operatingHours} h · {p.failedPrintCount} failed ({p.totalWastedGrams} g waste)
                  </span>
                </li>
                <li>
                  <span className="spec-label">Est. power / Depreciation</span>
                  <span className="spec-value mono">
                    {p.wattsEstimate} W · {formatCad(depPerHr)}/hr
                  </span>
                </li>
              </ul>

              <div className="xsmall soft">Supported: {p.supportedMaterials.join(', ')}</div>

              {isEditing ? (
                <div className="workbench-plate" style={{ padding: '12px', gap: '8px' }}>
                  <div className="field">
                    <label htmlFor={`printer-status-${p.code}`}>Manual Status</label>
                    <select
                      id={`printer-status-${p.code}`}
                      className="select"
                      value={editStatus}
                      onChange={(e) => setEditStatus(e.target.value)}
                    >
                      <option value="idle">Idle</option>
                      <option value="printing">Printing</option>
                      <option value="paused">Paused</option>
                      <option value="maintenance">Maintenance</option>
                      <option value="offline">Offline</option>
                      <option value="error">Error</option>
                    </select>
                  </div>
                  <div className="grid-3">
                    <div className="field">
                      <label htmlFor={`printer-cost-${p.code}`}>Purchase (CAD)</label>
                      <input
                        id={`printer-cost-${p.code}`}
                        className="input mono"
                        type="number"
                        step="0.01"
                        min="0"
                        value={editPurchaseDollars}
                        onChange={(e) => setEditPurchaseDollars(e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor={`printer-useful-${p.code}`}>Useful Hrs</label>
                      <input
                        id={`printer-useful-${p.code}`}
                        className="input mono"
                        type="number"
                        min="1"
                        value={editUsefulHours}
                        onChange={(e) => setEditUsefulHours(e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor={`printer-residual-${p.code}`}>Residual (CAD)</label>
                      <input
                        id={`printer-residual-${p.code}`}
                        className="input mono"
                        type="number"
                        step="0.01"
                        min="0"
                        value={editResidualDollars}
                        onChange={(e) => setEditResidualDollars(e.target.value)}
                      />
                    </div>
                  </div>
                  <div className="field">
                    <label htmlFor={`printer-notes-${p.code}`}>Workshop Notes</label>
                    <textarea
                      id={`printer-notes-${p.code}`}
                      className="textarea"
                      rows={2}
                      value={editNotes}
                      onChange={(e) => setEditNotes(e.target.value)}
                    />
                  </div>
                  <div className="row" style={{ gap: '8px' }}>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={savingPrinter}
                      onClick={() => void handleSavePrinter(p.id)}
                    >
                      {savingPrinter ? 'Saving...' : 'Save'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setEditingPrinterId(null)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="row-between" style={{ gap: '8px', flexWrap: 'wrap' }}>
                  <span className="xsmall muted">{p.notes}</span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      setEditingPrinterId(p.id);
                      setEditStatus(p.availabilityStatus);
                      setEditNotes(p.notes);
                      setEditPurchaseDollars((p.purchaseCostCents / 100).toFixed(2));
                      setEditUsefulHours(String(p.usefulHours));
                      setEditResidualDollars((p.residualValueCents / 100).toFixed(2));
                    }}
                  >
                    Edit status / notes
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Print Job Reconciliation */}
      <section id="print-jobs-section" className="panel stack">
        <div className="row-between" style={{ gap: '10px', flexWrap: 'wrap' }}>
          <div>
            <h2>Print Jobs &amp; Reconciliation</h2>
            <p className="xsmall muted">
              Classify finished prints as business, personal (no revenue), or failed waste. Linked orders already consumed at completion are automatically protected from double-deduction.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => setShowManualForm((v) => !v)}
          >
            {showManualForm ? 'Close Form' : '+ Log Manual Print'}
          </button>
        </div>

        <div className="row" style={{ gap: '6px', flexWrap: 'wrap' }}>
          {(
            [
              ['all', 'All'],
              ['unreconciled', `Needs Review${unreconciledCount ? ` (${unreconciledCount})` : ''}`],
              ['business', 'Business'],
              ['personal', 'Personal'],
              ['failed', 'Failed'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`btn btn-sm ${jobFilter === key ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setJobFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>

        {showManualForm && (
          <form className="workbench-plate" onSubmit={handleCreateManualJob}>
            <strong className="small">Log Offline / Manual Print</strong>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="manual-job-printer">Printer</label>
                <select
                  id="manual-job-printer"
                  className="select"
                  value={manualPrinterId}
                  onChange={(e) => setManualPrinterId(e.target.value)}
                >
                  {printers.map((p) => (
                    <option key={p.id} value={String(p.id)}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="manual-job-class">Type</label>
                <select
                  id="manual-job-class"
                  className="select"
                  value={manualClass}
                  onChange={(e) => setManualClass(e.target.value as 'business' | 'personal' | 'failed')}
                >
                  <option value="personal">Personal (no revenue)</option>
                  <option value="business">Business order</option>
                  <option value="failed">Failed print (waste)</option>
                </select>
              </div>
            </div>
            <div className="field">
              <label htmlFor="manual-job-name">Print Name</label>
              <input
                id="manual-job-name"
                className="input"
                placeholder="e.g. Gridfinity bin"
                value={manualName}
                onChange={(e) => setManualName(e.target.value)}
                required
              />
            </div>
            <div className="grid-3">
              <div className="field">
                <label htmlFor="manual-job-spool">Spool (optional)</label>
                <select
                  id="manual-job-spool"
                  className="select"
                  value={manualSpoolId}
                  onChange={(e) => setManualSpoolId(e.target.value)}
                >
                  <option value="">None / skip deduction</option>
                  {spools.map((s) => (
                    <option key={s.id} value={String(s.id)}>
                      {s.spoolCode} · {s.colourName} ({s.remainingG} g)
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="manual-job-grams">Grams Used</label>
                <input
                  id="manual-job-grams"
                  className="input"
                  type="number"
                  step="0.1"
                  min="0"
                  placeholder="35"
                  value={manualGrams}
                  onChange={(e) => setManualGrams(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="manual-job-minutes">Minutes</label>
                <input
                  id="manual-job-minutes"
                  className="input"
                  type="number"
                  min="1"
                  value={manualMinutes}
                  onChange={(e) => setManualMinutes(e.target.value)}
                  required
                />
              </div>
            </div>
            <div className="field">
              <label htmlFor="manual-job-notes">Notes (optional)</label>
              <input
                id="manual-job-notes"
                className="input"
                value={manualNotes}
                onChange={(e) => setManualNotes(e.target.value)}
              />
            </div>
            <div>
              <button type="submit" className="btn btn-primary btn-sm" disabled={savingManual}>
                {savingManual ? 'Logging...' : 'Save Print Job'}
              </button>
            </div>
          </form>
        )}

        {jobs.length === 0 ? (
          <p className="small muted">No print jobs recorded yet.</p>
        ) : (
          <div className="stack-sm">
            {jobs.map((job) => {
              const form = recState[job.id] ?? {
                classification: job.gcodeState === 'FAILED' ? 'failed' : 'personal',
                spoolId: spools[0] ? String(spools[0].id) : '',
                grams: job.estimatedGrams !== null ? String(job.estimatedGrams) : '',
                skip: false,
              };
              return (
                <div key={job.id} className="workbench-plate" style={{ padding: '12px', gap: '8px' }}>
                  <div className="row-between" style={{ gap: '8px', flexWrap: 'wrap' }}>
                    <div>
                      <strong className="small">{job.subtaskName || job.externalJobKey}</strong>
                      <div className="xsmall soft mono">
                        {job.printerName} · {job.durationMinutes ?? '—'} min ·{' '}
                        {formatShortTime(job.completedAt ?? job.startedAt)}
                        {job.isSimulated ? ' · [Simulated]' : ''}
                      </div>
                    </div>
                    <div className="row" style={{ gap: '5px', flexWrap: 'wrap' }}>
                      <span
                        className={`badge ${
                          job.gcodeState === 'FAILED' || job.jobType === 'failed'
                            ? 'badge-danger'
                            : job.gcodeState === 'FINISH'
                              ? 'badge-ok'
                              : 'badge-accent'
                        }`}
                      >
                        {job.gcodeState}
                      </span>
                      <span className={`badge ${job.filamentReconciled ? 'badge-ok' : 'badge-warn'}`}>
                        {job.filamentReconciled ? `Reconciled: ${job.jobType}` : 'Needs reconciliation'}
                      </span>
                    </div>
                  </div>

                  {job.filamentReconciled ? (
                    <div className="xsmall muted mono">
                      {job.spoolCode ? `Spool ${job.spoolCode} · ` : ''}
                      {job.jobType === 'failed'
                        ? `${job.wastedGrams ?? 0} g wasted`
                        : `${job.actualGrams ?? 0} g deducted`}
                      {job.deductionSkippedReason ? ` (${job.deductionSkippedReason})` : ''}
                    </div>
                  ) : (
                    <div className="stack-xs">
                      <div className="grid-3">
                        <div className="field">
                          <label htmlFor={`rec-class-${job.id}`}>Classification</label>
                          <select
                            id={`rec-class-${job.id}`}
                            className="select"
                            value={form.classification}
                            onChange={(e) =>
                              setRecState((prev) => ({
                                ...prev,
                                [job.id]: {
                                  ...form,
                                  classification: e.target.value as 'business' | 'personal' | 'failed',
                                },
                              }))
                            }
                          >
                            <option value="personal">Personal (no revenue)</option>
                            <option value="business">Business order</option>
                            <option value="failed">Failed print (waste)</option>
                          </select>
                        </div>
                        <div className="field">
                          <label htmlFor={`rec-spool-${job.id}`}>Spool</label>
                          <select
                            id={`rec-spool-${job.id}`}
                            className="select"
                            value={form.spoolId}
                            onChange={(e) =>
                              setRecState((prev) => ({
                                ...prev,
                                [job.id]: { ...form, spoolId: e.target.value },
                              }))
                            }
                          >
                            <option value="">None</option>
                            {spools.map((s) => (
                              <option key={s.id} value={String(s.id)}>
                                {s.spoolCode} · {s.colourName} ({s.remainingG} g)
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="field">
                          <label htmlFor={`rec-grams-${job.id}`}>Grams</label>
                          <input
                            id={`rec-grams-${job.id}`}
                            className="input"
                            type="number"
                            step="0.1"
                            min="0"
                            value={form.grams}
                            onChange={(e) =>
                              setRecState((prev) => ({
                                ...prev,
                                [job.id]: { ...form, grams: e.target.value },
                              }))
                            }
                          />
                        </div>
                      </div>
                      <div className="row-between" style={{ gap: '8px', flexWrap: 'wrap' }}>
                        <label className="row xsmall muted" style={{ gap: '6px', cursor: 'pointer' }}>
                          <input
                            type="checkbox"
                            checked={form.skip}
                            onChange={(e) =>
                              setRecState((prev) => ({
                                ...prev,
                                [job.id]: { ...form, skip: e.target.checked },
                              }))
                            }
                          />
                          Skip spool deduction (hours/waste only)
                        </label>
                        <button
                          id={`reconcile-job-btn-${job.id}`}
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={reconcilingJobId === job.id}
                          onClick={() => void handleReconcileJob(job)}
                        >
                          {reconcilingJobId === job.id ? 'Saving...' : 'Reconcile Job'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Local Read-Only Bridge Tokens & Safe Simulator */}
      <section id="bridge-sync-section" className="panel stack">
        <div>
          <h2>Local Read-Only Bridge &amp; Safe Simulator</h2>
          <p className="xsmall muted">
            <code>tools/bambu-bridge/bridge.mjs</code> connects outbound-only to this website with a hashed Bearer token. No inbound port forwarding, no printer access codes, no Wi-Fi SSIDs, and no LAN IPs are ever sent to Cloudflare. Bambu Handy continues working normally.
          </p>
        </div>

        <form className="row" style={{ gap: '8px', flexWrap: 'wrap' }} onSubmit={handleCreateToken}>
          <input
            id="bridge-token-label"
            className="input"
            style={{ flex: '1 1 200px' }}
            placeholder="e.g. Home PC Bambu Bridge"
            value={tokenLabel}
            onChange={(e) => setTokenLabel(e.target.value)}
          />
          <button
            id="create-bridge-token-btn"
            type="submit"
            className="btn btn-primary btn-sm"
            disabled={busyToken}
          >
            {busyToken ? 'Creating...' : 'Create Bridge Token'}
          </button>
        </form>

        {newPlaintextToken && (
          <div id="new-bridge-token-box" className="bridge-token-box stack-xs">
            <strong className="small">Copy this token now (shown once):</strong>
            <code className="small mono">{newPlaintextToken}</code>
            <div className="row" style={{ gap: '8px' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  void navigator.clipboard?.writeText(newPlaintextToken);
                  setNotice('Bridge token copied to clipboard.');
                }}
              >
                Copy token
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setNewPlaintextToken(null)}
              >
                Hide
              </button>
            </div>
          </div>
        )}

        {tokens.length > 0 && (
          <div className="stack-xs">
            {tokens.map((t) => (
              <div
                key={t.id}
                className="row-between workbench-plate"
                style={{ padding: '8px 12px', flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' }}
              >
                <div style={{ minWidth: 0 }}>
                  <div className="small" style={{ fontWeight: 600 }}>{t.label}</div>
                  <div className="xsmall mono soft">
                    {t.tokenPrefix}… · Last used: {formatShortTime(t.lastUsedAt)}
                  </div>
                </div>
                {t.isActive ? (
                  <button
                    id={`revoke-token-btn-${t.id}`}
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() => void handleRevokeToken(t.id)}
                  >
                    Revoke
                  </button>
                ) : (
                  <span className="badge badge-danger">Revoked</span>
                )}
              </div>
            ))}
          </div>
        )}

        <hr style={{ border: 'none', borderTop: '1px solid var(--color-border)', margin: '4px 0' }} />

        <details id="bridge-windows-commands" className="panel-subtle" style={{ padding: '12px 14px' }}>
          <summary
            className="small"
            style={{ fontWeight: 700, cursor: 'pointer', listStylePosition: 'inside' }}
          >
            Windows PowerShell Commands (Home PC Bridge Reference)
          </summary>
          <div className="stack-sm" style={{ marginTop: '12px' }}>
            <p className="xsmall muted" style={{ margin: 0 }}>
              Quick copy-paste commands for managing the read-only Bambu bridge in{' '}
              <code>C:\cv3dp-bridge</code> on your Windows PC. No secrets are stored here.
            </p>
            {WINDOWS_BRIDGE_COMMANDS.map((item) => (
              <div
                key={item.id}
                className="workbench-plate stack-xs"
                style={{ padding: '10px 12px', gap: '6px' }}
              >
                <div className="row-between" style={{ gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                  <strong className="small">{item.title}</strong>
                  <button
                    id={`copy-bridge-cmd-${item.id}`}
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      void navigator.clipboard?.writeText(item.command);
                      setCopiedCmdId(item.id);
                      setNotice(`Copied "${item.title}" to clipboard.`);
                      window.setTimeout(() => {
                        setCopiedCmdId((curr) => (curr === item.id ? null : curr));
                      }, 2200);
                    }}
                  >
                    {copiedCmdId === item.id ? 'Copied!' : 'Copy'}
                  </button>
                </div>
                <div className="xsmall muted">{item.description}</div>
                <pre
                  className="xsmall mono"
                  style={{
                    margin: 0,
                    padding: '8px 10px',
                    borderRadius: '10px',
                    background: 'var(--color-surface)',
                    border: '1px solid var(--color-border)',
                    overflowX: 'auto',
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    lineHeight: 1.45,
                  }}
                >
                  {item.command}
                </pre>
              </div>
            ))}
          </div>
        </details>

        <hr style={{ border: 'none', borderTop: '1px solid var(--color-border)', margin: '4px 0' }} />

        <div className="stack-sm">
          <div className="row-between" style={{ gap: '8px', flexWrap: 'wrap' }}>
            <div>
              <strong className="small">Test Simulator (Safe Dry Run)</strong>
              <div className="xsmall muted">
                Sends representative Bambu MQTT payloads without touching hardware or marking sync as hardware-verified.
              </div>
            </div>
            <select
              id="sim-printer-select"
              className="select"
              style={{ width: 'auto', minWidth: '150px' }}
              value={simPrinter}
              onChange={(e) => setSimPrinter(e.target.value)}
            >
              {printers.map((p) => (
                <option key={p.id} value={p.code}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <div className="row" style={{ gap: '8px', flexWrap: 'wrap' }}>
            {(
              [
                ['sim-ams-loaded', 'ams_loaded', 'Simulate AMS Loaded'],
                ['sim-spool-removed', 'spool_removed', 'Simulate Spool Removed'],
                ['sim-print-running', 'print_running', 'Simulate Print Running'],
                ['sim-print-completed', 'print_completed', 'Simulate Print Finished'],
                ['sim-print-failed', 'print_failed', 'Simulate Print Failed'],
                ['sim-stale-reading', 'stale_reading', 'Simulate Stale Reading'],
                ['sim-sync-error', 'sync_error', 'Simulate Sync Error'],
              ] as const
            ).map(([btnId, scenario, label]) => (
              <button
                key={btnId}
                id={btnId}
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={simBusy !== null}
                onClick={() => void runSimulation(scenario)}
              >
                {simBusy === scenario ? 'Running...' : label}
              </button>
            ))}
          </div>

          {simResult && (
            <div
              id="sim-result-msg"
              className={`callout xsmall ${simResult.ok ? 'callout-info' : 'callout-danger'}`}
            >
              {simResult.text}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
