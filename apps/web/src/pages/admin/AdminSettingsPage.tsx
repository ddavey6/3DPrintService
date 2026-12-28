import { useEffect, useState } from 'react';
import type { BusinessSettings } from '@cv3dp/core';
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
