import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import type { BusinessSettings } from '@cv3dp/core';
import { Link } from 'react-router-dom';
import {
  api,
  type AdminBackupVerifyResponse,
  type AdminSecurityStatusResponse,
} from '../../api/client.ts';
import { usePublicConfig } from '../../context/ConfigContext.tsx';

export function AdminSettingsPage() {
  const { refreshConfig } = usePublicConfig();
  const [settings, setSettings] = useState<BusinessSettings | null>(null);
  const [savedSettings, setSavedSettings] = useState<BusinessSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [secStatus, setSecStatus] = useState<AdminSecurityStatusResponse | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupMsg, setBackupMsg] = useState<string | null>(null);
  const [backupErr, setBackupErr] = useState<string | null>(null);
  const [verifyResult, setVerifyResult] = useState<AdminBackupVerifyResponse | null>(null);
  const [cleanupBusy, setCleanupBusy] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [pwMsg, setPwMsg] = useState<string | null>(null);
  const [pwErr, setPwErr] = useState<string | null>(null);

  const loadSecurityStatus = () =>
    api
      .getSecurityStatus()
      .then((res) => setSecStatus(res))
      .catch(() => {
        // Non-blocking for settings editing
      });

  useEffect(() => {
    api
      .getSettings()
      .then((res) => { setSettings(res.settings); setSavedSettings(res.settings); })
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load settings.'));
    void loadSecurityStatus();
  }, []);

  const handleSave = async () => {
    if (!settings) return;
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      const res = await api.saveSettings(settings);
      setSettings(res.settings);
      setSavedSettings(res.settings);
      await refreshConfig();
      setMessage('Business settings saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleExportBackup = async () => {
    setBackupBusy(true);
    setBackupMsg(null);
    setBackupErr(null);
    try {
      const { blob, filename } = await api.exportBackupJson();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setBackupMsg(`Downloaded studio backup ${filename} (secrets & tokens excluded).`);
      await loadSecurityStatus();
    } catch (err) {
      setBackupErr(err instanceof Error ? err.message : 'Backup export failed.');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleVerifyBackupFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBackupBusy(true);
    setBackupMsg(null);
    setBackupErr(null);
    setVerifyResult(null);
    try {
      const text = await file.text();
      const res = await api.verifyBackupJson(text);
      setVerifyResult(res);
      if (res.valid && res.checksumMatch) {
        setBackupMsg(`Backup verified: SHA-256 checksum matches (schema v${res.schemaVersion}).`);
      } else {
        setBackupErr(res.warnings?.[0] ?? 'Backup verification failed.');
      }
    } catch (err) {
      setBackupErr(err instanceof Error ? err.message : 'Could not verify backup file.');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleCleanupExpiredFiles = async () => {
    setCleanupBusy(true);
    setBackupMsg(null);
    setBackupErr(null);
    try {
      const res = await api.cleanupExpiredFiles();
      setBackupMsg(`Expired file retention check complete — purged ${res.deletedCount} file(s). ${res.remainingCount} remaining.`);
      if (res.failedCount) setBackupErr(`${res.failedCount} deletion(s) could not be confirmed. Check storage and retry.`);
      await loadSecurityStatus();
    } catch (err) {
      setBackupErr(err instanceof Error ? err.message : 'Failed to purge expired files.');
    } finally {
      setCleanupBusy(false);
    }
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    setPwMsg(null);
    setPwErr(null);
    if (newPassword.length < 12) {
      setPwErr('New password must be at least 12 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwErr('New password confirmation does not match.');
      return;
    }
    setPwBusy(true);
    try {
      const res = await api.changeAdminPassword({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPwMsg(res.message);
      await loadSecurityStatus();
    } catch (err) {
      setPwErr(err instanceof Error ? err.message : 'Unable to change password.');
    } finally {
      setPwBusy(false);
    }
  };

  const dirty = JSON.stringify(settings) !== JSON.stringify(savedSettings);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  if (!settings) {
    return error ? <div className="callout callout-danger">{error}</div> : <p className="muted">Loading settings...</p>;
  }

  return (
    <div className="stack-lg">
      <div>
        <h1>Business Settings</h1>
        <p className="small muted">Configure brand details, private pickup address, Interac e-Transfer instructions, and policies.</p>
      </div>

      <nav onClick={event => {
        const target = (event.target as HTMLElement).closest('a');
        if (target?.hash) document.getElementById(target.hash.slice(1))?.setAttribute('open', '');
      }} className="section-jump-pills" aria-label="Settings sections">
        <a href="#settings-brand" className="chip">Brand &amp; Contact</a>
        <a href="#settings-private" className="chip">Private Details</a>
        <a href="#settings-policies" className="chip">Policies</a>
        <a href="#notifications-settings-card" className="chip">Notifications</a>
        <a href="#finance-settings-panel" className="chip">Finance</a>
        <a href="#backup-security-panel" className="chip">Backup &amp; Security</a>
      </nav>

      {dirty && <div role="status" className="callout callout-warn small">Unsaved changes · <a href="#settings-save-btn">Go to Save</a></div>}
      {!dirty && message && <div className="callout callout-ok small">{message}</div>}
      {error && <div className="callout callout-danger small">{error}</div>}

      <div id="settings-brand" className="panel stack">
        <h2>Public Brand &amp; Contact</h2>
        <div className="grid-2">
          <div className="field">
            <label htmlFor="set-name">Business Name</label>
            <input
              id="set-name"
              className="input"
              value={settings.businessName}
              onChange={(e) => setSettings({ ...settings, businessName: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="set-area">Public Pickup Area</label>
            <input
              id="set-area"
              className="input"
              value={settings.publicPickupArea}
              onChange={(e) => setSettings({ ...settings, publicPickupArea: e.target.value })}
            />
          </div>
        </div>
        <div className="field">
          <label htmlFor="set-tagline">Homepage Tagline</label>
          <input
            id="set-tagline"
            className="input"
            value={settings.tagline}
            onChange={(e) => setSettings({ ...settings, tagline: e.target.value })}
          />
        </div>
        <div className="grid-3">
          <div className="field">
            <label htmlFor="set-email">Public Contact Email</label>
            <input
              id="set-email"
              className="input"
              type="email"
              value={settings.contactEmail}
              onChange={(e) => setSettings({ ...settings, contactEmail: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="set-phone">Phone (optional)</label>
            <input
              id="set-phone"
              className="input"
              value={settings.contactPhone}
              onChange={(e) => setSettings({ ...settings, contactPhone: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="set-pickup-days">Pickup Deadline (days)</label>
            <input
              id="set-pickup-days"
              className="input mono"
              type="number"
              min="1"
              max="180"
              value={settings.pickupDeadlineDays}
              onChange={(e) =>
                setSettings({ ...settings, pickupDeadlineDays: Math.max(1, Number(e.target.value) || 14) })
              }
            />
          </div>
        </div>
      </div>

      <details id="settings-private" className="panel fold-section"><summary>Private Owner-Only Details</summary><div className="stack">

        <div className="callout callout-warn xsmall">
          These fields are <strong>never</strong> returned by the public API (<code>/api/public/config</code>).
        </div>
        <div className="field">
          <label htmlFor="set-private-addr">Private Pickup Address (Admin-Only)</label>
          <input
            id="set-private-addr"
            className="input"
            value={settings.privatePickupAddress}
            onChange={(e) => setSettings({ ...settings, privatePickupAddress: e.target.value })}
          />
        </div>
        <div className="field">
          <label htmlFor="set-interac-email">Interac e-Transfer Email (Admin-Only)</label>
          <input
            id="set-interac-email"
            className="input"
            type="email"
            value={settings.interacEmail}
            onChange={(e) => setSettings({ ...settings, interacEmail: e.target.value })}
          />
        </div>
        <div className="field">
          <label htmlFor="set-etransfer-template">e-Transfer Instructions Template</label>
          <textarea
            id="set-etransfer-template"
            className="textarea"
            value={settings.eTransferInstructionsTemplate}
            onChange={(e) =>
              setSettings({ ...settings, eTransferInstructionsTemplate: e.target.value })
            }
          />
        </div></div></details>

      <details id="settings-policies" className="panel fold-section"><summary>Customer Policies</summary><div className="stack">

        {settings.policies.map((pol, idx) => (
          <div key={pol.slug} className="field" style={{ paddingTop: idx > 0 ? '12px' : 0, borderTop: idx > 0 ? '1px solid var(--color-border)' : 'none' }}>
            <label htmlFor={`pol-${pol.slug}`}>{pol.title}</label>
            <textarea
              id={`pol-${pol.slug}`}
              className="textarea"
              value={pol.content}
              onChange={(e) => {
                const next = settings.policies.map((p, i) =>
                  i === idx ? { ...p, content: e.target.value } : p,
                );
                setSettings({ ...settings, policies: next });
              }}
            />
          </div>
        ))}</div></details>

      {settings.notifications && (
        <details id="notifications-settings-card" className="panel fold-section"><summary>Notifications &amp; Email Templates</summary><div className="stack">
          <div className="row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>

            <Link to="/admin/notifications" className="small">
              Test &amp; View Logs →
            </Link>
          </div>
          <p className="xsmall muted">
            Configure free Brevo transactional email and iPhone <code>ntfy</code> push alerts. Supported template placeholders: <code>{'{{BUSINESS_NAME}}'}</code>, <code>{'{{CUSTOMER_NAME}}'}</code>, <code>{'{{QUOTE_NUMBER}}'}</code>, <code>{'{{TOTAL}}'}</code>, <code>{'{{DEPOSIT}}'}</code>, <code>{'{{BALANCE}}'}</code>, <code>{'{{TRACKING_URL}}'}</code>, <code>{'{{PICKUP_ADDRESS}}'}</code>, <code>{'{{PICKUP_DEADLINE}}'}</code>, <code>{'{{FILAMENT_ETA}}'}</code>, <code>{'{{CUSTOM_NOTE}}'}</code>.
          </p>
          <div className="grid-2">
            <label className="checkbox-row">
              <input
                id="notif-customer-email-enabled"
                type="checkbox"
                checked={settings.notifications.customerEmailEnabled}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    notifications: { ...settings.notifications!, customerEmailEnabled: e.target.checked },
                  })
                }
              />
              <span className="small">Send customer lifecycle emails (Brevo)</span>
            </label>
            <label className="checkbox-row">
              <input
                id="notif-admin-email-enabled"
                type="checkbox"
                checked={settings.notifications.adminEmailEnabled}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    notifications: { ...settings.notifications!, adminEmailEnabled: e.target.checked },
                  })
                }
              />
              <span className="small">Send owner email alerts (Brevo)</span>
            </label>
            <label className="checkbox-row">
              <input
                id="notif-admin-push-enabled"
                type="checkbox"
                checked={settings.notifications.adminPushEnabled}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    notifications: { ...settings.notifications!, adminPushEnabled: e.target.checked },
                  })
                }
              />
              <span className="small">Send iPhone push alerts (ntfy)</span>
            </label>
            <div className="field">
              <label htmlFor="notif-reminder-days">Pickup Reminder Interval (days)</label>
              <input
                id="notif-reminder-days"
                className="input mono"
                type="number"
                min="1"
                max="90"
                value={settings.notifications.pickupReminderDays}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    notifications: {
                      ...settings.notifications!,
                      pickupReminderDays: Math.max(1, Math.min(90, Number(e.target.value) || 3)),
                    },
                  })
                }
              />
            </div>
          </div>

          <div className="stack-sm">
            {settings.notifications.templates.map((tmpl, idx) => (
              <div
                key={tmpl.eventType}
                className="panel-subtle stack-sm"
                style={{ padding: '12px' }}
              >
                <div className="xsmall mono muted" style={{ fontWeight: 700, textTransform: 'uppercase' }}>
                  {tmpl.eventType.replace(/_/g, ' ')}
                </div>
                <div className="field">
                  <label htmlFor={`tmpl-subj-${tmpl.eventType}`}>Subject</label>
                  <input
                    id={`tmpl-subj-${tmpl.eventType}`}
                    className="input"
                    value={tmpl.subject}
                    onChange={(e) => {
                      const next = settings.notifications!.templates.map((t, i) =>
                        i === idx ? { ...t, subject: e.target.value } : t,
                      );
                      setSettings({
                        ...settings,
                        notifications: { ...settings.notifications!, templates: next },
                      });
                    }}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`tmpl-body-${tmpl.eventType}`}>Body</label>
                  <textarea
                    id={`tmpl-body-${tmpl.eventType}`}
                    className="textarea"
                    rows={3}
                    value={tmpl.body}
                    onChange={(e) => {
                      const next = settings.notifications!.templates.map((t, i) =>
                        i === idx ? { ...t, body: e.target.value } : t,
                      );
                      setSettings({
                        ...settings,
                        notifications: { ...settings.notifications!, templates: next },
                      });
                    }}
                  />
                </div>
              </div>
            ))}
          </div></div></details>
      )}

      {settings.finance && (
        <details id="finance-settings-panel" className="panel fold-section"><summary>Financial &amp; Operating Cost Defaults (Owner-Only)</summary><div className="stack">
          <div>

            <p className="xsmall muted">
              These rates power internal profitability estimates and tax-threshold alerts only. They are never returned to public pages or customers.
            </p>
          </div>
          <div className="grid-4">
            <div className="field">
              <label htmlFor="fin-elec-rate">Electricity Rate (¢/kWh)</label>
              <input
                id="fin-elec-rate"
                className="input mono"
                type="number"
                min="0"
                max="500"
                value={settings.finance.electricityRateCentsPerKwh}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    finance: {
                      ...settings.finance!,
                      electricityRateCentsPerKwh: Math.max(0, Math.round(Number(e.target.value) || 0)),
                    },
                  })
                }
              />
            </div>
            <div className="field">
              <label htmlFor="fin-labour-rate">Labour Rate (CAD/hr)</label>
              <input
                id="fin-labour-rate"
                className="input mono"
                type="number"
                step="0.5"
                min="0"
                value={(settings.finance.labourHourlyRateCents / 100).toFixed(2)}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    finance: {
                      ...settings.finance!,
                      labourHourlyRateCents: Math.max(0, Math.round((Number(e.target.value) || 0) * 100)),
                    },
                  })
                }
              />
            </div>
            <div className="field">
              <label htmlFor="fin-contingency-pct">Est. Failure Contingency (%)</label>
              <input
                id="fin-contingency-pct"
                className="input mono"
                type="number"
                step="1"
                min="0"
                max="100"
                value={settings.finance.failedPrintContingencyPercent}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    finance: {
                      ...settings.finance!,
                      failedPrintContingencyPercent: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                    },
                  })
                }
              />
            </div>
            <div className="field">
              <label htmlFor="fin-fallback-spool">Fallback Spool Retail (CAD/kg)</label>
              <input
                id="fin-fallback-spool"
                className="input mono"
                type="number"
                step="0.01"
                min="0"
                value={(settings.finance.defaultFilamentReplacementCentsPerKg / 100).toFixed(2)}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    finance: {
                      ...settings.finance!,
                      defaultFilamentReplacementCentsPerKg: Math.max(
                        0,
                        Math.round((Number(e.target.value) || 0) * 100),
                      ),
                    },
                  })
                }
              />
            </div>
          </div>
          <div className="grid-4">
            <div className="field">
              <label htmlFor="fin-pst-warn">BC PST Warning (CAD)</label>
              <input
                id="fin-pst-warn"
                className="input mono"
                type="number"
                min="0"
                value={Math.round(settings.finance.pstSmallSellerWarningCents / 100)}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    finance: {
                      ...settings.finance!,
                      pstSmallSellerWarningCents: Math.max(0, Math.round((Number(e.target.value) || 0) * 100)),
                    },
                  })
                }
              />
            </div>
            <div className="field">
              <label htmlFor="fin-pst-limit">BC PST Threshold (CAD)</label>
              <input
                id="fin-pst-limit"
                className="input mono"
                type="number"
                min="1"
                value={Math.round(settings.finance.pstSmallSellerThresholdCents / 100)}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    finance: {
                      ...settings.finance!,
                      pstSmallSellerThresholdCents: Math.max(100, Math.round((Number(e.target.value) || 10000) * 100)),
                    },
                  })
                }
              />
            </div>
            <div className="field">
              <label htmlFor="fin-gst-warn">CRA GST Warning (CAD)</label>
              <input
                id="fin-gst-warn"
                className="input mono"
                type="number"
                min="0"
                value={Math.round(settings.finance.gstSmallSupplierWarningCents / 100)}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    finance: {
                      ...settings.finance!,
                      gstSmallSupplierWarningCents: Math.max(0, Math.round((Number(e.target.value) || 0) * 100)),
                    },
                  })
                }
              />
            </div>
            <div className="field">
              <label htmlFor="fin-gst-limit">CRA GST Threshold (CAD)</label>
              <input
                id="fin-gst-limit"
                className="input mono"
                type="number"
                min="1"
                value={Math.round(settings.finance.gstSmallSupplierThresholdCents / 100)}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    finance: {
                      ...settings.finance!,
                      gstSmallSupplierThresholdCents: Math.max(100, Math.round((Number(e.target.value) || 30000) * 100)),
                    },
                  })
                }
              />
            </div>
          </div></div></details>
      )}

      <div>
        <button
          id="settings-save-btn"
          type="button"
          className="btn btn-primary"
          onClick={handleSave}
          disabled={saving}
        >
          {saving ? 'Saving Settings...' : 'Save Settings'}
        </button>
      </div>

      <div id="backup-security-panel" className="panel stack">
        <div className="row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>
          <div>
            <h2>Backup, Data Retention &amp; Security</h2>
            <p className="xsmall muted">
              Download safe JSON snapshots (passwords, session hashes, and private links excluded), verify backup checksums, purge expired files, and rotate your owner password.
            </p>
          </div>
          <span className="badge badge-ok">$0 Zero-Billing Safeguards</span>
        </div>

        {secStatus && (
          <div className="security-status-grid">
            <div className="panel-subtle stack-sm" style={{ gap: '4px', padding: '12px' }}>
              <span className="xsmall soft">Environment</span>
              <strong className="mono small">{secStatus.environment}</strong>
            </div>
            <div className="panel-subtle stack-sm" style={{ gap: '4px', padding: '12px' }}>
              <span className="xsmall soft">File Storage</span>
              <strong className="mono small">{secStatus.storageProvider}</strong>
            </div>
            <div className="panel-subtle stack-sm" style={{ gap: '4px', padding: '12px' }}>
              <span className="xsmall soft">Bot Protection</span>
              <strong className="small">
                {secStatus.turnstileEnabled
                  ? 'Turnstile Active'
                  : secStatus.turnstileBypassActive
                    ? 'Local Bypass'
                    : 'Needs Keys'}
              </strong>
            </div>
            <div className="panel-subtle stack-sm" style={{ gap: '4px', padding: '12px' }}>
              <span className="xsmall soft">Brevo Daily Email Cap</span>
              <strong className="mono small">
                {secStatus.brevoSentToday} / {secStatus.brevoDailyLimit}
              </strong>
            </div>
            <div className="panel-subtle stack-sm" style={{ gap: '4px', padding: '12px' }}>
              <span className="xsmall soft">Active Admin Sessions</span>
              <strong className="mono small">{secStatus.activeAdminSessions}</strong>
            </div>
            <div className="panel-subtle stack-sm" style={{ gap: '4px', padding: '12px' }}>
              <span className="xsmall soft">Expired Customer Files</span>
              <strong className="mono small">{secStatus.expiredFileCount}</strong>
            </div>
          </div>
        )}

        {backupMsg && <div className="callout callout-ok small">{backupMsg}</div>}
        {backupErr && <div className="callout callout-danger small">{backupErr}</div>}

        <div className="row" style={{ flexWrap: 'wrap', gap: '10px' }}>
          <button
            id="backup-export-btn"
            type="button"
            className="btn btn-primary btn-sm"
            disabled={backupBusy}
            onClick={() => void handleExportBackup()}
          >
            {backupBusy ? 'Working...' : 'Download Studio Backup (.json)'}
          </button>

          <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer' }}>
            Verify Backup File
            <input
              id="backup-verify-input"
              type="file"
              accept=".json,application/json"
              style={{ display: 'none' }}
              disabled={backupBusy}
              onChange={(e) => void handleVerifyBackupFile(e)}
            />
          </label>

          <button
            id="cleanup-expired-files-btn"
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={cleanupBusy}
            onClick={() => void handleCleanupExpiredFiles()}
          >
            {cleanupBusy ? 'Purging...' : 'Purge Expired Customer Files'}
          </button>
        </div>

        {verifyResult && (
          <div
            id="backup-verify-result"
            className="panel-subtle stack-sm small"
            style={{ padding: '12px' }}
          >
            <div className="row-between" style={{ flexWrap: 'wrap', gap: '6px' }}>
              <strong>Checksum &amp; Structure Check</strong>
              <span className={`badge ${verifyResult.valid && verifyResult.checksumMatch ? 'badge-ok' : 'badge-danger'}`}>
                {verifyResult.valid && verifyResult.checksumMatch ? 'Verified Match' : 'Failed'}
              </span>
            </div>
            <div className="xsmall muted mono">
              Schema v{verifyResult.schemaVersion ?? '?'} · Exported: {verifyResult.exportedAt ?? 'unknown'} · Tables: {Object.keys(verifyResult.tableCounts).length} · Rows: {Object.values(verifyResult.tableCounts).reduce((a, b) => a + b, 0)}
            </div>
            {verifyResult.warnings.length > 0 && (
              <div className="xsmall" style={{ color: 'var(--color-danger-ink)' }}>
                {verifyResult.warnings.join(' ')}
              </div>
            )}
          </div>
        )}

        {secStatus?.lastBackupExportAt && (
          <p className="xsmall soft">
            Last JSON backup exported: <span className="mono">{secStatus.lastBackupExportAt}</span>
          </p>
        )}

        {secStatus && secStatus.zeroBillingSafeguards.length > 0 && (
          <div className="panel-subtle stack-sm" style={{ padding: '12px' }}>
            <strong className="xsmall" style={{ textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--color-ink-soft)' }}>
              Active Zero-Billing Safeguards
            </strong>
            <div className="stack-sm" style={{ gap: '4px' }}>
              {secStatus.zeroBillingSafeguards.map((s) => (
                <div key={s.id} className="xsmall row" style={{ gap: '8px', flexWrap: 'nowrap', alignItems: 'flex-start' }}>
                  <span style={{ color: 'var(--color-ok-ink)', fontWeight: 700, flexShrink: 0 }}>✓</span>
                  <span>{s.label}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        <form id="change-password-form" className="panel-subtle stack-sm" style={{ padding: '14px' }} onSubmit={handleChangePassword}>
          <h3>Rotate Owner Password</h3>
          <p className="xsmall muted">
            Updating your password immediately revokes all other signed-in admin sessions while keeping this browser signed in.
          </p>
          {pwMsg && <div className="callout callout-ok small">{pwMsg}</div>}
          {pwErr && <div className="callout callout-danger small">{pwErr}</div>}
          <div className="grid-3">
            <div className="field">
              <label htmlFor="pw-current">Current Password</label>
              <input
                id="pw-current"
                className="input"
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="pw-new">New Password (12+ chars)</label>
              <input
                id="pw-new"
                className="input"
                type="password"
                autoComplete="new-password"
                minLength={12}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="pw-confirm">Confirm New Password</label>
              <input
                id="pw-confirm"
                className="input"
                type="password"
                autoComplete="new-password"
                minLength={12}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
              />
            </div>
          </div>
          <div>
            <button id="change-password-btn" type="submit" className="btn btn-secondary btn-sm" disabled={pwBusy}>
              {pwBusy ? 'Updating Password...' : 'Update Password'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
