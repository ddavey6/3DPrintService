import { useEffect, useState } from 'react';
import type { BusinessSettings } from '@cv3dp/core';
import { Link } from 'react-router-dom';
import { api } from '../../api/client.ts';
import { usePublicConfig } from '../../context/ConfigContext.tsx';

export function AdminSettingsPage() {
  const { refreshConfig } = usePublicConfig();
  const [settings, setSettings] = useState<BusinessSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getSettings()
      .then((res) => setSettings(res.settings))
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load settings.'));
  }, []);

  const handleSave = async () => {
    if (!settings) return;
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      const res = await api.saveSettings(settings);
      setSettings(res.settings);
      await refreshConfig();
      setMessage('Business settings saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  if (!settings) {
    return error ? <div className="callout callout-danger">{error}</div> : <p className="muted">Loading settings...</p>;
  }

  return (
    <div className="stack-lg">
      <div>
        <h1>Business Settings</h1>
        <p className="small muted">Configure brand details, private pickup address, Interac e-Transfer instructions, and policies.</p>
      </div>

      {message && <div className="callout callout-ok small">{message}</div>}
      {error && <div className="callout callout-danger small">{error}</div>}

      <div className="panel stack">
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

      <div className="panel stack">
        <h2>Private Owner-Only Details</h2>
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
        </div>
      </div>

      <div className="panel stack">
        <h2>Customer Policies</h2>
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
        ))}
      </div>

      {settings.notifications && (
        <div className="panel stack" id="notifications-settings-card">
          <div className="row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>
            <h2>Notifications &amp; Email Templates</h2>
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
          </div>
        </div>
      )}

      {settings.finance && (
        <div id="finance-settings-panel" className="panel stack">
          <div>
            <h2>Financial &amp; Operating Cost Defaults (Owner-Only)</h2>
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
          </div>
        </div>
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
    </div>
  );
}
